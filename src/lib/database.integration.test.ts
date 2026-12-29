import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { writeAuditLog } from "@/lib/audit";
import { applyInventoryMovement } from "@/lib/inventory/service";
import type { AuthContext } from "@/lib/auth/context";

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
        quantityChange: new Prisma.Decimal(4),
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
      data: { quantity: new Prisma.Decimal(1) },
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
