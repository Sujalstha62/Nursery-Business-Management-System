import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { writeAuditLog } from "@/lib/audit";
import { recordVariantPriceChange } from "@/lib/catalogue/price-history";
import { recordProductionEntry } from "@/lib/inventory/production";
import { applyInventoryMovement } from "@/lib/inventory/service";
import { InventoryIdempotencyConflictError } from "@/lib/inventory/movement-idempotency";
import type { AuthContext } from "@/lib/auth/context";
import {
  correctReceivedPurchase,
  createPurchaseDraft,
  decidePurchase,
  receivePurchase,
  recordSupplierPayment,
  reverseSupplierPayment,
  submitPurchase,
} from "@/lib/purchasing/service";
import { calculateOutstandingAmount } from "@/lib/purchasing/balances";

const databaseUrl = process.env.TEST_DATABASE_URL;
const enabled = process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" && !!databaseUrl;
const db = enabled
  ? new PrismaClient({ datasources: { db: { url: databaseUrl } } })
  : null;
const fixtures: Array<{ businessId: string; authUserIds: string[] }> = [];

function trackBusiness(businessId: string, authUserIds: string[] = []) {
  fixtures.push({ businessId, authUserIds });
}

async function createFixture() {
  if (!db) throw new Error("Database integration tests are disabled.");
  const suffix = randomUUID();
  const business = await db.business.create({
    data: { name: "Integration test", slug: `it-${suffix}` },
  });
  const authUserIds: string[] = [];
  trackBusiness(business.id, authUserIds);
  const branch = await db.branch.create({
    data: { businessId: business.id, name: "Test branch", code: "T", type: "RETAIL" },
  });
  const userId = randomUUID();
  authUserIds.push(userId);
  await db.$executeRaw`
    INSERT INTO auth.users (id, aud, role, email, encrypted_password, created_at, updated_at)
    VALUES (${userId}::uuid, 'authenticated', 'authenticated', ${`${suffix}@example.invalid`},
      '', now(), now())
  `;
  await db.userProfile.create({
    data: { id: userId, businessId: business.id, firstName: "Test", lastName: "User" },
  });
  return { business, branch, userId };
}

async function addAuthProfile(businessId: string) {
  if (!db) throw new Error("Database integration tests are disabled.");
  const userId = randomUUID();
  const fixture = fixtures.find((entry) => entry.businessId === businessId);
  fixture?.authUserIds.push(userId);
  await db.$executeRaw`
    INSERT INTO auth.users (id, aud, role, email, encrypted_password, created_at, updated_at)
    VALUES (${userId}::uuid, 'authenticated', 'authenticated', ${`${userId}@example.invalid`},
      '', now(), now())
  `;
  await db.userProfile.create({
    data: { id: userId, businessId, firstName: "Test", lastName: "User" },
  });
  return userId;
}

afterEach(async () => {
  if (!db) return;
  for (const fixture of fixtures.splice(0)) {
    await db.inventoryBalance.deleteMany({ where: { businessId: fixture.businessId } });
    await db.productVariant.deleteMany({ where: { businessId: fixture.businessId } });
    await db.product.deleteMany({ where: { businessId: fixture.businessId } });
    await db.productCategory.deleteMany({ where: { businessId: fixture.businessId } });
    await db.businessOwnerSetup.deleteMany({ where: { businessId: fixture.businessId } });
    await db.auditLog.deleteMany({ where: { businessId: fixture.businessId } });
    for (const authUserId of fixture.authUserIds) {
      await db.$executeRaw`DELETE FROM auth.users WHERE id = ${authUserId}::uuid`;
    }
    await db.business.deleteMany({ where: { id: fixture.businessId } });
  }
});

afterAll(async () => {
  await db?.$disconnect();
});

describe.skipIf(!enabled)("PostgreSQL security integration", () => {
  it("enforces business-scoped case-insensitive SKU uniqueness", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const fixture = await createFixture();
    const category = await db.productCategory.create({
      data: { businessId: fixture.business.id, name: `Plants ${randomUUID()}` },
    });
    const product = await db.product.create({
      data: {
        businessId: fixture.business.id,
        categoryId: category.id,
        name: "Integration plant",
      },
    });
    await db.productVariant.create({
      data: { businessId: fixture.business.id, productId: product.id, sku: "test-sku", name: "One" },
    });

    await expect(db.productVariant.create({
      data: { businessId: fixture.business.id, productId: product.id, sku: "TEST-SKU", name: "Two" },
    })).rejects.toThrow();
    expect(await db.inventoryBalance.count({
      where: { businessId: fixture.business.id, variant: { productId: product.id } },
    })).toBe(1);
  });

  it("rejects cross-business product and variant relationships", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const first = await createFixture();
    const second = await createFixture();
    const category = await db.productCategory.create({
      data: { businessId: second.business.id, name: `Plants ${randomUUID()}` },
    });
    const foreignProduct = await db.product.create({
      data: {
        businessId: second.business.id,
        categoryId: category.id,
        name: "Foreign product",
      },
    });

    await expect(db.productVariant.create({
      data: {
        businessId: first.business.id,
        productId: foreignProduct.id,
        sku: `foreign-${randomUUID()}`,
        name: "Invalid variant",
      },
    })).rejects.toThrow();
  });

  it("records immutable selling-price changes and rejects cross-business history", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const first = await createFixture();
    const second = await createFixture();
    const firstCategory = await db.productCategory.create({
      data: { businessId: first.business.id, name: `Price category ${randomUUID()}` },
    });
    const secondCategory = await db.productCategory.create({
      data: { businessId: second.business.id, name: `Price category ${randomUUID()}` },
    });
    const secondProduct = await db.product.create({
      data: {
        businessId: second.business.id,
        categoryId: secondCategory.id,
        name: "Other tenant product",
      },
    });
    const secondVariant = await db.productVariant.create({
      data: {
        businessId: second.business.id,
        productId: secondProduct.id,
        sku: `price-${randomUUID()}`,
        name: "Other tenant variant",
      },
    });
    await expect(db.variantPriceHistory.create({
      data: {
        businessId: first.business.id,
        productId: secondProduct.id,
        variantId: secondVariant.id,
        actorId: first.userId,
        previousSellingPrice: new Prisma.Decimal(1),
        newSellingPrice: new Prisma.Decimal(2),
      },
    })).rejects.toThrow();

    const context: AuthContext = {
      userId: first.userId,
      email: null,
      businessId: first.business.id,
      businessName: first.business.name,
      branchIds: new Set([first.branch.id]),
      permissions: new Set(["products.price.change"]),
    };
    await expect(db.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          businessId: first.business.id,
          categoryId: firstCategory.id,
          name: "Price history product",
        },
      });
      const variant = await tx.productVariant.create({
        data: {
          businessId: first.business.id,
          productId: product.id,
          sku: `history-${randomUUID()}`,
          name: "One",
          sellingPrice: new Prisma.Decimal(10),
        },
      });
      let currentPrice = variant.sellingPrice;
      for (const nextPrice of [12, 15]) {
        await tx.productVariant.update({
          where: { id: variant.id },
          data: { sellingPrice: new Prisma.Decimal(nextPrice) },
        });
        await recordVariantPriceChange(tx, context, {
          productId: product.id,
          variantId: variant.id,
          previousPrice: currentPrice,
          newPrice: new Prisma.Decimal(nextPrice),
          reason: `Adjustment to ${nextPrice}`,
        });
        currentPrice = new Prisma.Decimal(nextPrice);
      }
      const history = await tx.variantPriceHistory.findMany({
        where: { businessId: first.business.id, variantId: variant.id },
        orderBy: { effectiveAt: "asc" },
      });
      expect(history.map(({ previousSellingPrice, newSellingPrice }) => [
        previousSellingPrice.toString(),
        newSellingPrice.toString(),
      ])).toEqual([["10", "12"], ["12", "15"]]);
      expect(history.every(({ actorId, businessId }) =>
        actorId === first.userId && businessId === first.business.id,
      )).toBe(true);
      expect(history[0].effectiveAt).toBeInstanceOf(Date);
      expect(history.map(({ reason }) => reason)).toEqual(["Adjustment to 12", "Adjustment to 15"]);
      expect(await tx.auditLog.count({
        where: { businessId: first.business.id, entityId: variant.id, action: "products.price.change" },
      })).toBe(2);
      await expect(recordVariantPriceChange(tx, {
        ...context,
        permissions: new Set(),
      }, {
        productId: product.id,
        variantId: variant.id,
        previousPrice: currentPrice,
        newPrice: new Prisma.Decimal(20),
      })).rejects.toThrow();
      throw new Error("rollback price history assertions");
    })).rejects.toThrow("rollback price history assertions");
  });

  it("stores category attributes and rejects cross-tenant attribute values", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const first = await createFixture();
    const second = await createFixture();
    const firstCategory = await db.productCategory.create({
      data: { businessId: first.business.id, name: `Attribute category ${randomUUID()}` },
    });
    const secondCategory = await db.productCategory.create({
      data: { businessId: second.business.id, name: `Attribute category ${randomUUID()}` },
    });
    const firstProduct = await db.product.create({
      data: {
        businessId: first.business.id,
        categoryId: firstCategory.id,
        name: "Attributed product",
      },
    });
    const secondProduct = await db.product.create({
      data: {
        businessId: second.business.id,
        categoryId: secondCategory.id,
        name: "Foreign attributed product",
      },
    });
    const definition = await db.productAttributeDefinition.create({
      data: {
        businessId: first.business.id,
        categoryId: firstCategory.id,
        key: "colour",
        label: "Colour",
        valueType: "OPTION",
        options: ["Red", "White"],
        scope: "PRODUCT",
      },
    });
    await db.productAttributeValue.create({
      data: {
        businessId: first.business.id,
        categoryId: firstCategory.id,
        productId: firstProduct.id,
        definitionId: definition.id,
        value: "Red",
      },
    });
    await expect(db.productAttributeValue.create({
      data: {
        businessId: first.business.id,
        categoryId: firstCategory.id,
        productId: secondProduct.id,
        definitionId: definition.id,
        value: "White",
      },
    })).rejects.toThrow();
  });

  it("returns exact movement replays and rejects idempotency-key conflicts", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const fixture = await createFixture();
    const secondBranch = await db.branch.create({
      data: { businessId: fixture.business.id, name: "Second branch", code: "T2", type: "RETAIL" },
    });
    const category = await db.productCategory.create({
      data: { businessId: fixture.business.id, name: `Replay category ${randomUUID()}` },
    });
    const product = await db.product.create({
      data: {
        businessId: fixture.business.id,
        categoryId: category.id,
        name: "Replay product",
      },
    });
    const variants = await Promise.all(["One", "Two"].map((name) => db.productVariant.create({
      data: {
        businessId: fixture.business.id,
        productId: product.id,
        sku: `replay-${randomUUID()}`,
        name,
      },
    })));
    const context: AuthContext = {
      userId: fixture.userId,
      email: null,
      businessId: fixture.business.id,
      businessName: fixture.business.name,
      branchIds: new Set([fixture.branch.id, secondBranch.id]),
      permissions: new Set(),
    };
    const movementRequest = {
      branchId: fixture.branch.id,
      productId: product.id,
      variantId: variants[0].id,
      type: "INTERNAL_PRODUCTION" as const,
      quantityChange: 2,
      reason: "Integration replay",
      sourceType: "test",
      sourceId: randomUUID(),
      idempotencyKey: randomUUID(),
      originalAt: new Date("2026-12-29T00:00:00.000Z"),
    };
    await expect(db.$transaction(async (tx) => {
      const original = await applyInventoryMovement(tx, context, movementRequest);
      const replay = await applyInventoryMovement(tx, context, movementRequest);
      expect(replay.id).toBe(original.id);
      await expect(applyInventoryMovement(tx, context, {
        ...movementRequest,
        quantityChange: 3,
      })).rejects.toThrow(InventoryIdempotencyConflictError);
      await expect(applyInventoryMovement(tx, context, {
        ...movementRequest,
        variantId: variants[1].id,
      })).rejects.toThrow(InventoryIdempotencyConflictError);
      await expect(applyInventoryMovement(tx, context, {
        ...movementRequest,
        branchId: secondBranch.id,
      })).rejects.toThrow(InventoryIdempotencyConflictError);
      await expect(applyInventoryMovement(tx, context, {
        ...movementRequest,
        sourceId: randomUUID(),
      })).rejects.toThrow(InventoryIdempotencyConflictError);
      throw new Error("rollback movement replay assertions");
    })).rejects.toThrow("rollback movement replay assertions");
  });

  it("records production once, accepts exact retries, and rejects changed production details", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const fixture = await createFixture();
    const branch = await db.branch.create({
      data: { businessId: fixture.business.id, name: "Growing branch", code: "G", type: "GROWING" },
    });
    const otherBranch = await db.branch.create({
      data: { businessId: fixture.business.id, name: "Other growing branch", code: "G2", type: "GROWING" },
    });
    const category = await db.productCategory.create({
      data: { businessId: fixture.business.id, name: `Production category ${randomUUID()}` },
    });
    const product = await db.product.create({
      data: { businessId: fixture.business.id, categoryId: category.id, name: "Produced plant" },
    });
    const variants = await Promise.all(["One", "Two"].map((name) => db.productVariant.create({
      data: {
        businessId: fixture.business.id,
        productId: product.id,
        sku: `production-${randomUUID()}`,
        name,
      },
    })));
    const otherProduct = await db.product.create({
      data: { businessId: fixture.business.id, categoryId: category.id, name: "Other plant" },
    });
    const otherVariant = await db.productVariant.create({
      data: {
        businessId: fixture.business.id,
        productId: otherProduct.id,
        sku: `production-${randomUUID()}`,
        name: "Other",
      },
    });
    const otherActorId = await addAuthProfile(fixture.business.id);
    const context: AuthContext = {
      userId: fixture.userId,
      email: null,
      businessId: fixture.business.id,
      businessName: fixture.business.name,
      branchIds: new Set([branch.id, otherBranch.id]),
      permissions: new Set(["inventory.production.create"]),
    };
    const idempotencyKey = randomUUID();
    const input = {
      branchId: branch.id,
      productId: product.id,
      variantId: variants[0].id,
      quantityProduced: 4,
      productionDate: new Date("2026-12-29T00:00:00.000Z"),
      totalBatchCost: new Prisma.Decimal(12),
      remarks: "Propagation batch",
      idempotencyKey,
    };

    await expect(db.$transaction(async (tx) => {
      const first = await recordProductionEntry(tx, context, input);
      const retry = await recordProductionEntry(tx, context, input);
      expect(retry.id).toBe(first.id);
      expect(first.id).toBe(idempotencyKey);
      expect(retry.movementId).toBe(first.movementId);

      const conflictingRequests = [
        { ...input, branchId: otherBranch.id },
        { ...input, productId: otherProduct.id, variantId: otherVariant.id },
        { ...input, variantId: variants[1].id },
        { ...input, quantityProduced: 5 },
        { ...input, productionDate: new Date("2026-12-30T00:00:00.000Z") },
        { ...input, totalBatchCost: new Prisma.Decimal(13) },
        { ...input, remarks: "Different batch" },
      ];
      for (const changed of conflictingRequests) {
        await expect(recordProductionEntry(tx, context, changed))
          .rejects.toThrow(InventoryIdempotencyConflictError);
      }
      await expect(recordProductionEntry(tx, { ...context, userId: otherActorId }, input))
        .rejects.toThrow(InventoryIdempotencyConflictError);

      expect(await tx.productionEntry.count({
        where: { businessId: fixture.business.id, id: idempotencyKey },
      })).toBe(1);
      expect(await tx.inventoryMovement.count({
        where: { businessId: fixture.business.id, idempotencyKey },
      })).toBe(1);
      expect(await tx.variantCostHistory.count({
        where: {
          businessId: fixture.business.id,
          branchId: branch.id,
          variantId: variants[0].id,
          sourceType: "production_entry",
          sourceId: idempotencyKey,
        },
      })).toBe(1);
      expect(await tx.auditLog.count({
        where: {
          businessId: fixture.business.id,
          entityType: "production_entry",
          entityId: idempotencyKey,
        },
      })).toBe(1);
      expect(await tx.auditLog.count({
        where: {
          businessId: fixture.business.id,
          entityType: "inventory_movement",
          entityId: first.movementId,
        },
      })).toBe(1);
      expect(await tx.inventoryBalance.findUniqueOrThrow({
        where: {
          businessId_branchId_variantId: {
            businessId: fixture.business.id,
            branchId: branch.id,
            variantId: variants[0].id,
          },
        },
        select: { quantity: true },
      })).toEqual({ quantity: 4 });
      throw new Error("rollback production idempotency assertions");
    })).rejects.toThrow("rollback production idempotency assertions");
  });

  it("rolls back inventory balance, movement, and audit together", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const fixture = await createFixture();
    const category = await db.productCategory.create({
      data: { businessId: fixture.business.id, name: `Plants ${randomUUID()}` },
    });
    const product = await db.product.create({
      data: {
        businessId: fixture.business.id,
        categoryId: category.id,
        name: "Atomic test plant",
      },
    });
    const variant = await db.productVariant.create({
      data: {
        businessId: fixture.business.id,
        productId: product.id,
        sku: `atomic-${randomUUID()}`,
        name: "Small",
      },
    });
    const context: AuthContext = {
      userId: fixture.userId,
      email: null,
      businessId: fixture.business.id,
      businessName: fixture.business.name,
      branchIds: new Set([fixture.branch.id]),
      permissions: new Set(),
    };
    const sourceId = randomUUID();

    await expect(db.$transaction(async (tx) => {
      await applyInventoryMovement(tx, context, {
        branchId: fixture.branch.id,
        productId: product.id,
        variantId: variant.id,
        type: "INTERNAL_PRODUCTION",
        quantityChange: 4,
        reason: "Integration rollback",
        sourceType: "test",
        sourceId,
        idempotencyKey: randomUUID(),
        originalAt: new Date(),
      });
      throw new Error("rollback inventory transaction");
    })).rejects.toThrow("rollback inventory transaction");

    const balance = await db.inventoryBalance.findUnique({
      where: {
        businessId_branchId_variantId: {
          businessId: fixture.business.id,
          branchId: fixture.branch.id,
          variantId: variant.id,
        },
      },
    });
    expect(balance?.quantity.toString()).toBe("0");
    expect(await db.inventoryMovement.count({ where: { businessId: fixture.business.id } })).toBe(0);
    expect(await db.auditLog.count({
      where: { businessId: fixture.business.id, entityType: "inventory_movement" },
    })).toBe(0);
    await expect(db.inventoryBalance.update({
      where: {
        businessId_branchId_variantId: {
          businessId: fixture.business.id,
          branchId: fixture.branch.id,
          variantId: variant.id,
        },
      },
      data: { quantity: 1 },
    })).rejects.toThrow();
  });

  it("rejects cross-business role and branch relationships", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const first = await createFixture();
    const secondBusiness = await db.business.create({
      data: { name: "Other integration tenant", slug: `it-${randomUUID()}` },
    });
    trackBusiness(secondBusiness.id);
    const secondBranch = await db.branch.create({
      data: { businessId: secondBusiness.id, name: "Other branch", code: "T", type: "RETAIL" },
    });
    const secondUserId = await addAuthProfile(secondBusiness.id);
    const roleA = await db.role.create({
      data: { businessId: first.business.id, key: "employee", name: "Employee" },
    });
    const permissionB = await db.permission.create({
      data: { businessId: secondBusiness.id, key: "test.read", name: "Read" },
    });

    await expect(db.rolePermission.create({
      data: {
        businessId: first.business.id,
        roleId: roleA.id,
        permissionId: permissionB.id,
      },
    })).rejects.toThrow();

    await expect(db.userBranchAssignment.create({
      data: {
        businessId: first.business.id,
        userId: first.userId,
        branchId: secondBranch.id,
      },
    })).rejects.toThrow();

    await expect(db.userBranchAssignment.create({
      data: {
        businessId: first.business.id,
        userId: secondUserId,
        branchId: first.branch.id,
      },
    })).rejects.toThrow();
  });

  it("keeps profile/Auth identities in sync and blocks direct profile deletion", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const fixture = await createFixture();
    const missingAuthId = randomUUID();
    await expect(db.userProfile.create({
      data: {
        id: missingAuthId,
        businessId: fixture.business.id,
        firstName: "Orphan",
        lastName: "Profile",
      },
    })).rejects.toThrow();

    await expect(db.userProfile.delete({ where: { id: fixture.userId } })).rejects.toThrow();

    await db.$executeRaw`DELETE FROM auth.users WHERE id = ${fixture.userId}::uuid`;
    expect(await db.userProfile.findUnique({ where: { id: fixture.userId } })).toBeNull();
  });

  it("serializes concurrent owner assignments at the database boundary", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const fixture = await createFixture();
    const secondUserId = await addAuthProfile(fixture.business.id);
    const ownerRole = await db.role.create({
      data: { businessId: fixture.business.id, key: "owner", name: "Owner" },
    });

    const results = await Promise.allSettled([
      db.userRole.create({
        data: {
          businessId: fixture.business.id,
          userId: fixture.userId,
          roleId: ownerRole.id,
        },
      }),
      db.userRole.create({
        data: {
          businessId: fixture.business.id,
          userId: secondUserId,
          roleId: ownerRole.id,
        },
      }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await db.businessOwnerSetup.count({
      where: { businessId: fixture.business.id },
    })).toBe(1);
  });

  it("keeps purchase approval separate from receipt and reverses payment and receipt history safely", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const fixture = await createFixture();
    const context: AuthContext = {
      userId: fixture.userId,
      email: null,
      businessId: fixture.business.id,
      businessName: fixture.business.name,
      branchIds: new Set([fixture.branch.id]),
      permissions: new Set([
        "purchases.create",
        "purchases.submit",
        "purchases.approve",
        "purchases.receive",
        "purchases.correct",
        "supplier_payments.record",
        "supplier_payments.reverse",
      ]),
    };

    await expect(db.$transaction(async (tx) => {
      const supplier = await tx.supplier.create({
        data: {
          businessId: fixture.business.id,
          name: "Purchasing integration supplier",
          nameNormalized: "purchasing integration supplier",
        },
      });
      const inactiveSupplier = await tx.supplier.create({
        data: {
          businessId: fixture.business.id,
          name: "Inactive integration supplier",
          nameNormalized: "inactive integration supplier",
          isActive: false,
        },
      });
      const category = await tx.productCategory.create({
        data: { businessId: fixture.business.id, name: `Purchasing ${randomUUID()}` },
      });
      const product = await tx.product.create({
        data: { businessId: fixture.business.id, categoryId: category.id, name: "Purchase plant" },
      });
      const variant = await tx.productVariant.create({
        data: {
          businessId: fixture.business.id,
          productId: product.id,
          sku: `purchase-${randomUUID()}`,
          name: "Small pot",
        },
      });
      const otherProduct = await tx.product.create({
        data: { businessId: fixture.business.id, categoryId: category.id, name: "Different purchase plant" },
      });
      const otherVariant = await tx.productVariant.create({
        data: {
          businessId: fixture.business.id,
          productId: otherProduct.id,
          sku: `purchase-${randomUUID()}`,
          name: "Other pot",
        },
      });
      const invoiceDate = new Date("2026-12-29T00:00:00.000Z");
      const draftInput = {
        supplierId: supplier.id,
        branchId: fixture.branch.id,
        supplierInvoiceNumber: `PI-${randomUUID()}`,
        invoiceDate,
        dueDate: new Date("2027-01-15T00:00:00.000Z"),
        discount: new Prisma.Decimal("5"),
        additionalCharges: new Prisma.Decimal("5"),
        attachmentReference: null,
        remarks: "Integration purchase",
        lines: [{
          productId: product.id,
          variantId: variant.id,
          quantity: 4,
          unitRate: new Prisma.Decimal("25"),
        }],
      };
      await expect(createPurchaseDraft(tx, context, {
        ...draftInput,
        supplierId: inactiveSupplier.id,
      })).rejects.toThrow(/active supplier/i);
      await expect(createPurchaseDraft(tx, {
        ...context,
        permissions: new Set(),
      }, draftInput)).rejects.toThrow();
      await expect(createPurchaseDraft(tx, {
        ...context,
        branchIds: new Set(),
      }, draftInput)).rejects.toThrow();
      await expect(createPurchaseDraft(tx, context, {
        ...draftInput,
        supplierInvoiceNumber: `INVALID-${randomUUID()}`,
        lines: [{
          productId: product.id,
          variantId: otherVariant.id,
          quantity: 1,
          unitRate: new Prisma.Decimal("1"),
        }],
      })).rejects.toThrow(/active product and matching variant/i);

      const rejected = await createPurchaseDraft(tx, context, {
        ...draftInput,
        supplierInvoiceNumber: `REJECT-${randomUUID()}`,
      });
      await submitPurchase(tx, context, rejected.id);
      await decidePurchase(tx, context, rejected.id, "reject", "Price not accepted");
      expect(await tx.inventoryMovement.count({
        where: { businessId: fixture.business.id },
      })).toBe(0);
      expect(await tx.purchasePayable.count({
        where: { businessId: fixture.business.id },
      })).toBe(0);

      const purchase = await createPurchaseDraft(tx, context, draftInput);
      expect(purchase.total.toFixed(4)).toBe("100.0000");
      expect(await tx.inventoryBalance.count({
        where: { businessId: fixture.business.id, variantId: variant.id },
      })).toBe(0);
      await submitPurchase(tx, context, purchase.id);
      expect(await tx.inventoryBalance.count({
        where: { businessId: fixture.business.id, variantId: variant.id },
      })).toBe(0);
      await decidePurchase(tx, context, purchase.id, "approve");
      expect(await tx.purchasePayable.count({
        where: { businessId: fixture.business.id, purchaseId: purchase.id },
      })).toBe(0);

      const receipt = await receivePurchase(tx, context, purchase.id);
      expect(receipt.purchaseId).toBe(purchase.id);
      const balanceKey = {
        businessId_branchId_variantId: {
          businessId: fixture.business.id,
          branchId: fixture.branch.id,
          variantId: variant.id,
        },
      };
      expect(await tx.inventoryBalance.findUniqueOrThrow({
        where: balanceKey,
        select: { quantity: true, averageCost: true },
      })).toEqual({ quantity: 4, averageCost: new Prisma.Decimal("25.0000") });
      expect(await tx.purchasePayable.findUnique({
        where: { businessId_purchaseId: { businessId: fixture.business.id, purchaseId: purchase.id } },
      })).toMatchObject({ amount: new Prisma.Decimal("100.0000") });
      await expect(receivePurchase(tx, context, purchase.id)).rejects.toThrow(/received once/i);
      expect(await tx.inventoryMovement.count({
        where: { businessId: fixture.business.id, sourceType: "purchase", sourceId: purchase.id },
      })).toBe(1);

      const paymentDate = new Date("2026-12-29T00:00:00.000Z");
      const firstPaymentInput = {
        supplierId: supplier.id,
        branchId: fixture.branch.id,
        paymentDate,
        amount: new Prisma.Decimal("30"),
        method: "Cash",
        referenceNumber: "cash-1",
        remarks: null,
        idempotencyKey: randomUUID(),
        allocations: [{ purchaseId: purchase.id, amount: new Prisma.Decimal("30") }],
      };
      await expect(recordSupplierPayment(tx, context, {
        ...firstPaymentInput,
        amount: new Prisma.Decimal("101"),
        allocations: [{ purchaseId: purchase.id, amount: new Prisma.Decimal("101") }],
      })).rejects.toThrow(/outstanding balance/i);
      const firstPayment = await recordSupplierPayment(tx, context, firstPaymentInput);
      const replay = await recordSupplierPayment(tx, context, firstPaymentInput);
      expect(replay.id).toBe(firstPayment.id);
      const secondPayment = await recordSupplierPayment(tx, context, {
        ...firstPaymentInput,
        amount: new Prisma.Decimal("70"),
        referenceNumber: "cash-2",
        idempotencyKey: randomUUID(),
        allocations: [{ purchaseId: purchase.id, amount: new Prisma.Decimal("70") }],
      });
      const paid = [
        { amount: firstPayment.amount, isReversed: false },
        { amount: secondPayment.amount, isReversed: false },
      ];
      expect(calculateOutstandingAmount(new Prisma.Decimal("100"), paid).toFixed(4)).toBe("0.0000");
      await reverseSupplierPayment(tx, context, firstPayment.id, "Duplicate cash entry");
      await reverseSupplierPayment(tx, context, secondPayment.id, "Correcting payment batch");
      expect(calculateOutstandingAmount(new Prisma.Decimal("100"), [
        { amount: firstPayment.amount, isReversed: true },
        { amount: secondPayment.amount, isReversed: true },
      ]).toFixed(4)).toBe("100.0000");

      await correctReceivedPurchase(tx, context, purchase.id, "Supplier invoice was voided");
      expect(await tx.purchase.findUniqueOrThrow({
        where: { id: purchase.id },
        select: { status: true },
      })).toEqual({ status: "CORRECTED" });
      expect(await tx.inventoryBalance.findUniqueOrThrow({
        where: balanceKey,
        select: { quantity: true },
      })).toEqual({ quantity: 0 });
      expect(await tx.supplierPaymentReversal.count({
        where: { businessId: fixture.business.id },
      })).toBe(2);
      expect(await tx.auditLog.count({
        where: {
          businessId: fixture.business.id,
          entityType: "purchase",
          action: { in: ["purchases.create", "purchases.submit", "purchases.approve", "purchases.receive", "purchases.correct"] },
        },
      })).toBeGreaterThanOrEqual(6);
      throw new Error("rollback purchasing workflow assertions");
    })).rejects.toThrow("rollback purchasing workflow assertions");
  });

  it("isolates suppliers by business, prevents duplicate names, and enforces branch access", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const first = await createFixture();
    const second = await createFixture();
    const supplier = await db.supplier.create({
      data: {
        businessId: first.business.id,
        name: "Shared nursery wholesaler",
        nameNormalized: "shared nursery wholesaler",
      },
    });
    await expect(db.supplier.create({
      data: {
        businessId: first.business.id,
        name: "SHARED NURSERY WHOLESALER",
        nameNormalized: "shared nursery wholesaler",
      },
    })).rejects.toThrow();
    const otherBusinessSupplier = await db.supplier.create({
      data: {
        businessId: second.business.id,
        name: "Shared nursery wholesaler",
        nameNormalized: "shared nursery wholesaler",
      },
    });

    const context: AuthContext = {
      userId: first.userId,
      email: null,
      businessId: first.business.id,
      businessName: first.business.name,
      branchIds: new Set([first.branch.id]),
      permissions: new Set(["purchases.create"]),
    };
    const invalidDraft = {
      supplierId: otherBusinessSupplier.id,
      branchId: first.branch.id,
      supplierInvoiceNumber: `TENANT-${randomUUID()}`,
      invoiceDate: new Date("2026-12-29T00:00:00.000Z"),
      dueDate: null,
      discount: new Prisma.Decimal(0),
      additionalCharges: new Prisma.Decimal(0),
      attachmentReference: null,
      remarks: null,
      lines: [],
    };
    await expect(db.$transaction(async (tx) => {
      await expect(createPurchaseDraft(tx, context, invalidDraft))
        .rejects.toThrow(/active supplier/i);
      await expect(createPurchaseDraft(tx, {
        ...context,
        branchIds: new Set(),
      }, { ...invalidDraft, supplierId: supplier.id }))
        .rejects.toThrow();
    })).resolves.toBeUndefined();
  });

  it("rolls back an audit entry with its parent business operation", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const fixture = await createFixture();
    const context: AuthContext = {
      userId: fixture.userId,
      email: null,
      businessId: fixture.business.id,
      businessName: fixture.business.name,
      branchIds: new Set([fixture.branch.id]),
      permissions: new Set(),
    };
    const entityId = randomUUID();

    await expect(db.$transaction(async (tx) => {
      await tx.applicationSetting.create({
        data: {
          businessId: fixture.business.id,
          branchId: fixture.branch.id,
          key: `integration.${entityId}`,
          value: { created: true },
        },
      });
      await writeAuditLog(context, {
        action: "integration.create",
        entityType: "application_setting",
        entityId,
        branchId: fixture.branch.id,
      }, tx);
      throw new Error("rollback integration transaction");
    })).rejects.toThrow("rollback integration transaction");

    expect(await db.applicationSetting.count({
      where: { businessId: fixture.business.id, key: `integration.${entityId}` },
    })).toBe(0);
    expect(await db.auditLog.count({
      where: { businessId: fixture.business.id, entityId },
    })).toBe(0);
  });

  it("restricts audit reads to assigned branches and denies browser writes", async () => {
    if (!db) throw new Error("Database integration tests are disabled.");
    const fixture = await createFixture();
    const otherBranch = await db.branch.create({
      data: { businessId: fixture.business.id, name: "Other branch", code: "U", type: "RETAIL" },
    });
    const otherUserId = await addAuthProfile(fixture.business.id);
    await db.userBranchAssignment.create({
      data: {
        businessId: fixture.business.id,
        userId: fixture.userId,
        branchId: fixture.branch.id,
      },
    });
    await db.auditLog.createMany({
      data: [
        {
          businessId: fixture.business.id,
          branchId: fixture.branch.id,
          actorId: fixture.userId,
          action: "integration.read",
          entityType: "test",
          entityId: randomUUID(),
        },
        {
          businessId: fixture.business.id,
          branchId: otherBranch.id,
          actorId: otherUserId,
          action: "integration.read",
          entityType: "test",
          entityId: randomUUID(),
        },
      ],
    });

    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE authenticated`;
      await tx.$queryRaw`SELECT set_config('request.jwt.claim.sub', ${fixture.userId}, true)`;
      const visible = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM public.audit_logs WHERE business_id = ${fixture.business.id}::uuid
      `;
      expect(visible).toHaveLength(1);

      await tx.$executeRaw`SAVEPOINT attempt_audit_insert`;
      const insertDenied = await tx.$executeRaw`
        INSERT INTO public.audit_logs
          (business_id, actor_id, action, entity_type, entity_id)
        VALUES (
          ${fixture.business.id}::uuid,
          ${fixture.userId}::uuid,
          'integration.denied',
          'test',
          ${randomUUID()}::uuid
        )
      `.then(() => false).catch(() => true);
      if (insertDenied) await tx.$executeRaw`ROLLBACK TO SAVEPOINT attempt_audit_insert`;
      expect(insertDenied).toBe(true);
    });
  });
});
