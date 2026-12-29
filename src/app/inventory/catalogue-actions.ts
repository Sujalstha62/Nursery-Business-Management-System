"use server";

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAuthContext, requirePermission } from "@/lib/auth/context";
import { writeAuditLog } from "@/lib/audit";
import { withTenantTransaction } from "@/lib/tenant-db";

const httpUrl = z.string().url().refine((value) => {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
});
const categorySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  isActive: z.boolean(),
});
const productSchema = z.object({
  name: z.string().trim().min(1).max(160),
  categoryId: z.string().uuid(),
  description: z.string().trim().max(1000).optional(),
  imageUrl: httpUrl.max(2048).optional().or(z.literal("")),
  purchaseCost: z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/).optional().or(z.literal("")),
  sellingPrice: z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/),
  unit: z.string().trim().min(1).max(30),
});
const variantSchema = z.object({
  productId: z.string().uuid(),
  name: z.string().trim().min(1).max(160),
  sku: z.string().trim().max(100).optional().or(z.literal("")),
  description: z.string().trim().max(1000).optional(),
  imageUrl: httpUrl.max(2048).optional().or(z.literal("")),
  purchaseCost: z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/).optional().or(z.literal("")),
  sellingPrice: z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/),
  unit: z.string().trim().min(1).max(30),
});
const uuidSchema = z.string().uuid();

function formValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function optionalValue(formData: FormData, key: string) {
  return formValue(formData, key) || undefined;
}

function decimalOrNull(value: string | undefined) {
  return value ? new Prisma.Decimal(value) : null;
}

function generatedSku() {
  return `SKU-${randomUUID().replaceAll("-", "").toUpperCase()}`;
}

async function handleUniqueConstraint(operation: () => Promise<void>) {
  try {
    await operation();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      redirect("/inventory/products?error=duplicate");
    }
    throw error;
  }
}

function refreshCatalogue() {
  revalidatePath("/inventory/products");
  revalidatePath("/inventory");
  revalidatePath("/inventory/low-stock");
}

export async function saveCategory(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "products.manage_categories");
  const parsed = categorySchema.safeParse({
    id: optionalValue(formData, "id"),
    name: formValue(formData, "name"),
    description: optionalValue(formData, "description"),
    isActive: formData.get("isActive") === "on",
  });
  if (!parsed.success) redirect("/inventory/products?error=category");

  await handleUniqueConstraint(() => withTenantTransaction(context, async (tx) => {
    const { id, ...data } = parsed.data;
    if (id) {
      const before = await tx.productCategory.findFirst({
        where: { id, businessId: context.businessId },
      });
      if (!before) throw new Error("Category not found in the authenticated business.");
      const updated = await tx.productCategory.update({
        where: { id },
        data: { ...data, description: data.description ?? null },
      });
      await writeAuditLog(context, {
        action: "products.category.update",
        entityType: "product_category",
        entityId: updated.id,
        metadata: { before: { name: before.name, isActive: before.isActive }, after: data },
      }, tx);
    } else {
      const created = await tx.productCategory.create({
        data: {
          businessId: context.businessId,
          ...data,
          description: data.description ?? null,
        },
      });
      await writeAuditLog(context, {
        action: "products.category.create",
        entityType: "product_category",
        entityId: created.id,
        metadata: { name: created.name },
      }, tx);
    }
  }));
  refreshCatalogue();
}

export async function createProduct(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "products.create");
  const parsed = productSchema.safeParse({
    name: formValue(formData, "name"),
    categoryId: formValue(formData, "categoryId"),
    description: optionalValue(formData, "description"),
    imageUrl: optionalValue(formData, "imageUrl") ?? "",
    purchaseCost: optionalValue(formData, "purchaseCost") ?? "",
    sellingPrice: formValue(formData, "sellingPrice"),
    unit: formValue(formData, "unit") || "each",
  });
  if (!parsed.success) redirect("/inventory/products?error=product");
  if (parsed.data.purchaseCost && !context.permissions.has("products.edit")) {
    throw new Error("Product edit permission is required to set purchase cost.");
  }
  if (!context.permissions.has("products.edit") && new Prisma.Decimal(parsed.data.sellingPrice).gt(0)) {
    throw new Error("Product edit permission is required to set a selling price.");
  }

  await handleUniqueConstraint(() => withTenantTransaction(context, async (tx) => {
    const category = await tx.productCategory.findFirst({
      where: { id: parsed.data.categoryId, businessId: context.businessId, isActive: true },
      select: { id: true },
    });
    if (!category) throw new Error("Choose an active category in this business.");

    const productId = randomUUID();
    const variantId = randomUUID();
    const initialCost = decimalOrNull(parsed.data.purchaseCost);
    const product = await tx.product.create({
      data: {
        id: productId,
        businessId: context.businessId,
        categoryId: category.id,
        name: parsed.data.name,
        description: parsed.data.description,
        imageUrl: parsed.data.imageUrl || null,
      },
    });
    const variant = await tx.productVariant.create({
      data: {
        id: variantId,
        businessId: context.businessId,
        productId,
        sku: generatedSku(),
        name: "Standard",
        unit: parsed.data.unit,
        purchaseCost: initialCost,
        sellingPrice: new Prisma.Decimal(parsed.data.sellingPrice),
        isDefault: true,
      },
    });
    const branches = await tx.branch.findMany({
      where: { businessId: context.businessId, isActive: true },
      select: { id: true },
    });
    await tx.inventoryBalance.createMany({
      data: branches.map(({ id: branchId }) => ({
        businessId: context.businessId,
        branchId,
        variantId,
      })),
      skipDuplicates: true,
    });
    if (initialCost) {
      await tx.variantCostHistory.create({
        data: {
          businessId: context.businessId,
          variantId,
          sourceType: "CATALOGUE",
          sourceId: variantId,
          unitCost: initialCost,
        },
      });
    }
    await writeAuditLog(context, {
      action: "products.create",
      entityType: "product",
      entityId: product.id,
      metadata: { name: product.name, categoryId: product.categoryId },
    }, tx);
    await writeAuditLog(context, {
      action: "products.variant.create",
      entityType: "product_variant",
      entityId: variant.id,
      metadata: { sku: variant.sku, isDefault: true },
    }, tx);
    if (initialCost) {
      await writeAuditLog(context, {
        action: "products.cost.update",
        entityType: "product_variant",
        entityId: variant.id,
        metadata: { purchaseCost: initialCost.toString() },
      }, tx);
    }
  }));
  refreshCatalogue();
}

export async function createVariant(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "products.create");
  const parsed = variantSchema.safeParse({
    productId: formValue(formData, "productId"),
    name: formValue(formData, "name"),
    sku: optionalValue(formData, "sku") ?? "",
    description: optionalValue(formData, "description"),
    imageUrl: optionalValue(formData, "imageUrl") ?? "",
    purchaseCost: optionalValue(formData, "purchaseCost") ?? "",
    sellingPrice: formValue(formData, "sellingPrice"),
    unit: formValue(formData, "unit") || "each",
  });
  if (!parsed.success) redirect("/inventory/products?error=variant");
  if (parsed.data.purchaseCost && !context.permissions.has("products.edit")) {
    throw new Error("Product edit permission is required to set purchase cost.");
  }
  if (!context.permissions.has("products.edit") && new Prisma.Decimal(parsed.data.sellingPrice).gt(0)) {
    throw new Error("Product edit permission is required to set a selling price.");
  }

  await handleUniqueConstraint(() => withTenantTransaction(context, async (tx) => {
    const product = await tx.product.findFirst({
      where: { id: parsed.data.productId, businessId: context.businessId, isActive: true },
      select: { id: true },
    });
    if (!product) throw new Error("Active product was not found.");

    const variantId = randomUUID();
    const initialCost = decimalOrNull(parsed.data.purchaseCost);
    const variant = await tx.productVariant.create({
      data: {
        id: variantId,
        businessId: context.businessId,
        productId: product.id,
        sku: parsed.data.sku?.toUpperCase() || generatedSku(),
        name: parsed.data.name,
        description: parsed.data.description,
        imageUrl: parsed.data.imageUrl || null,
        unit: parsed.data.unit,
        purchaseCost: initialCost,
        sellingPrice: new Prisma.Decimal(parsed.data.sellingPrice),
      },
    });
    const branches = await tx.branch.findMany({
      where: { businessId: context.businessId, isActive: true },
      select: { id: true },
    });
    await tx.inventoryBalance.createMany({
      data: branches.map(({ id: branchId }) => ({
        businessId: context.businessId,
        branchId,
        variantId,
      })),
      skipDuplicates: true,
    });
    if (initialCost) {
      await tx.variantCostHistory.create({
        data: {
          businessId: context.businessId,
          variantId,
          sourceType: "CATALOGUE",
          sourceId: variantId,
          unitCost: initialCost,
        },
      });
    }
    await writeAuditLog(context, {
      action: "products.variant.create",
      entityType: "product_variant",
      entityId: variant.id,
      metadata: { sku: variant.sku },
    }, tx);
    if (initialCost) {
      await writeAuditLog(context, {
        action: "products.cost.update",
        entityType: "product_variant",
        entityId: variant.id,
        metadata: { purchaseCost: initialCost.toString() },
      }, tx);
    }
  }));
  refreshCatalogue();
}

export async function updateProduct(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "products.edit");
  const id = uuidSchema.safeParse(formValue(formData, "id"));
  const parsed = productSchema.pick({
    name: true,
    categoryId: true,
    description: true,
    imageUrl: true,
  }).safeParse({
    name: formValue(formData, "name"),
    categoryId: formValue(formData, "categoryId"),
    description: optionalValue(formData, "description"),
    imageUrl: optionalValue(formData, "imageUrl") ?? "",
  });
  if (!id.success || !parsed.success) redirect("/inventory/products?error=product");

  await withTenantTransaction(context, async (tx) => {
    const category = await tx.productCategory.findFirst({
      where: { id: parsed.data.categoryId, businessId: context.businessId, isActive: true },
      select: { id: true },
    });
    if (!category) throw new Error("Choose an active category in this business.");
    const before = await tx.product.findFirst({
      where: { id: id.data, businessId: context.businessId },
    });
    if (!before) throw new Error("Product not found in the authenticated business.");
    const product = await tx.product.update({
      where: { id: before.id },
      data: {
        ...parsed.data,
        imageUrl: parsed.data.imageUrl || null,
        description: parsed.data.description ?? null,
      },
    });
    await writeAuditLog(context, {
      action: "products.update",
      entityType: "product",
      entityId: product.id,
      metadata: { before: { name: before.name, categoryId: before.categoryId }, after: parsed.data },
    }, tx);
  });
  refreshCatalogue();
}

export async function updateVariant(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "products.edit");
  const id = uuidSchema.safeParse(formValue(formData, "id"));
  const parsed = variantSchema.omit({ productId: true, sellingPrice: true }).extend({
    sellingPrice: z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/).optional(),
  }).safeParse({
    name: formValue(formData, "name"),
    sku: formValue(formData, "sku"),
    description: optionalValue(formData, "description"),
    imageUrl: optionalValue(formData, "imageUrl") ?? "",
    purchaseCost: optionalValue(formData, "purchaseCost"),
    sellingPrice: optionalValue(formData, "sellingPrice"),
    unit: formValue(formData, "unit"),
  });
  if (!id.success || !parsed.success) redirect("/inventory/products?error=variant");

  await handleUniqueConstraint(() => withTenantTransaction(context, async (tx) => {
    const before = await tx.productVariant.findFirst({
      where: { id: id.data, businessId: context.businessId },
    });
    if (!before) throw new Error("Variant not found in the authenticated business.");
    const purchaseCost = parsed.data.purchaseCost === undefined
      ? before.purchaseCost
      : decimalOrNull(parsed.data.purchaseCost);
    const sellingPrice = parsed.data.sellingPrice === undefined
      ? before.sellingPrice
      : new Prisma.Decimal(parsed.data.sellingPrice);
    const variant = await tx.productVariant.update({
      where: { id: before.id },
      data: {
        name: parsed.data.name,
        sku: parsed.data.sku?.toUpperCase() || generatedSku(),
        description: parsed.data.description ?? null,
        imageUrl: parsed.data.imageUrl || null,
        unit: parsed.data.unit,
        purchaseCost,
        sellingPrice,
      },
    });
    await writeAuditLog(context, {
      action: "products.variant.update",
      entityType: "product_variant",
      entityId: variant.id,
      metadata: { name: { before: before.name, after: variant.name } },
    }, tx);
    if (before.sku !== variant.sku) {
      await writeAuditLog(context, {
        action: "products.sku.change",
        entityType: "product_variant",
        entityId: variant.id,
        metadata: { before: before.sku, after: variant.sku },
      }, tx);
    }
    if (
      before.purchaseCost?.toString() !== purchaseCost?.toString() ||
      before.sellingPrice.toString() !== sellingPrice.toString()
    ) {
      if (before.purchaseCost?.toString() !== purchaseCost?.toString() && purchaseCost) {
        await tx.variantCostHistory.create({
          data: {
            businessId: context.businessId,
            variantId: variant.id,
            sourceType: "CATALOGUE_EDIT",
            sourceId: variant.id,
            unitCost: purchaseCost,
          },
        });
      }
      await writeAuditLog(context, {
        action: "products.price_cost.change",
        entityType: "product_variant",
        entityId: variant.id,
        metadata: {
          purchaseCost: { before: before.purchaseCost?.toString() ?? null, after: purchaseCost?.toString() ?? null },
          sellingPrice: { before: before.sellingPrice.toString(), after: sellingPrice.toString() },
        },
      }, tx);
    }
  }));
  refreshCatalogue();
}

export async function setProductActive(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "products.edit");
  const parsed = z.object({ id: uuidSchema, active: z.enum(["true", "false"]) }).safeParse({
    id: formValue(formData, "id"),
    active: formValue(formData, "active"),
  });
  if (!parsed.success) redirect("/inventory/products?error=product");

  await withTenantTransaction(context, async (tx) => {
    const product = await tx.product.findFirst({
      where: { id: parsed.data.id, businessId: context.businessId },
    });
    if (!product) throw new Error("Product not found in the authenticated business.");
    const active = parsed.data.active === "true";
    const updated = await tx.product.update({
      where: { id: product.id },
      data: { isActive: active },
    });
    await writeAuditLog(context, {
      action: active ? "products.activate" : "products.deactivate",
      entityType: "product",
      entityId: product.id,
    }, tx);
    if (!active) {
      const variants = await tx.productVariant.findMany({
        where: { businessId: context.businessId, productId: product.id, isActive: true },
        select: { id: true },
      });
      await tx.productVariant.updateMany({
        where: { businessId: context.businessId, productId: product.id },
        data: { isActive: false },
      });
      for (const variant of variants) {
        await writeAuditLog(context, {
          action: "products.variant.deactivate",
          entityType: "product_variant",
          entityId: variant.id,
        }, tx);
      }
    }
    return updated;
  });
  refreshCatalogue();
}

export async function setVariantActive(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "products.edit");
  const parsed = z.object({ id: uuidSchema, active: z.enum(["true", "false"]) }).safeParse({
    id: formValue(formData, "id"),
    active: formValue(formData, "active"),
  });
  if (!parsed.success) redirect("/inventory/products?error=variant");
  const active = parsed.data.active === "true";
  await withTenantTransaction(context, async (tx) => {
    const variant = await tx.productVariant.findFirst({
      where: { id: parsed.data.id, businessId: context.businessId },
      select: { id: true, product: { select: { isActive: true } } },
    });
    if (!variant) throw new Error("Variant not found in the authenticated business.");
    if (active && !variant.product.isActive) {
      throw new Error("Activate the parent product before activating a variant.");
    }
    await tx.productVariant.update({
      where: { id: variant.id },
      data: { isActive: active },
    });
    await writeAuditLog(context, {
      action: active ? "products.variant.activate" : "products.variant.deactivate",
      entityType: "product_variant",
      entityId: variant.id,
    }, tx);
  });
  refreshCatalogue();
}
