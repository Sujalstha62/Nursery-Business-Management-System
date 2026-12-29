"use server";

import { randomUUID } from "node:crypto";
import { Prisma, type ProductAttributeDefinition } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAuthContext, requirePermission } from "@/lib/auth/context";
import { writeAuditLog } from "@/lib/audit";
import {
  AttributeValidationError,
  collectAttributeValues,
  validateAttributeValue,
} from "@/lib/catalogue/attributes";
import { recordVariantPriceChange } from "@/lib/catalogue/price-history";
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
  sellingPrice: z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/).optional().or(z.literal("")),
  priceChangeReason: z.string().trim().max(500).optional(),
  unit: z.string().trim().min(1).max(30),
});
const variantSchema = z.object({
  productId: z.string().uuid(),
  name: z.string().trim().min(1).max(160),
  sku: z.string().trim().max(100).optional().or(z.literal("")),
  description: z.string().trim().max(1000).optional(),
  imageUrl: httpUrl.max(2048).optional().or(z.literal("")),
  purchaseCost: z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/).optional().or(z.literal("")),
  sellingPrice: z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/).optional().or(z.literal("")),
  priceChangeReason: z.string().trim().max(500).optional(),
  unit: z.string().trim().min(1).max(30),
});
const attributeDefinitionSchema = z.object({
  id: z.string().uuid().optional(),
  categoryId: z.string().uuid(),
  key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,79}$/),
  label: z.string().trim().min(1).max(100),
  valueType: z.enum(["TEXT", "NUMBER", "BOOLEAN", "OPTION"]),
  scope: z.enum(["PRODUCT", "VARIANT", "BOTH"]),
  options: z.string().max(1000).optional(),
  isRequired: z.boolean(),
  isActive: z.boolean(),
});
const uuidSchema = z.string().uuid();

function formValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function optionalValue(formData: FormData, key: string) {
  return formValue(formData, key) || undefined;
}

function presentValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : undefined;
}

function decimalOrNull(value: string | undefined) {
  return value ? new Prisma.Decimal(value) : null;
}

function definitionsForScope(
  definitions: ProductAttributeDefinition[],
  scope: "PRODUCT" | "VARIANT",
) {
  return definitions.filter((definition) =>
    definition.isActive && (definition.scope === scope || definition.scope === "BOTH"),
  );
}

async function saveAttributeValues(
  tx: Prisma.TransactionClient,
  businessId: string,
  categoryId: string,
  productId: string,
  definitions: ProductAttributeDefinition[],
  values: Array<{ definitionId: string; value: string }>,
  replaceAll = false,
) {
  const activeIds = definitionsForScope(definitions, "PRODUCT").map(({ id }) => id);
  if (replaceAll || activeIds.length) {
    await tx.productAttributeValue.deleteMany({
      where: {
        businessId,
        productId,
        ...(replaceAll ? {} : { definitionId: { in: activeIds } }),
      },
    });
  }
  if (values.length) {
    await tx.productAttributeValue.createMany({
      data: values.map(({ definitionId, value }) => ({
        businessId,
        categoryId,
        productId,
        definitionId,
        value,
      })),
    });
  }
}

async function saveVariantAttributeValues(
  tx: Prisma.TransactionClient,
  businessId: string,
  categoryId: string,
  productId: string,
  variantId: string,
  definitions: ProductAttributeDefinition[],
  values: Array<{ definitionId: string; value: string }>,
  replaceAll = false,
) {
  const activeIds = definitionsForScope(definitions, "VARIANT").map(({ id }) => id);
  if (replaceAll || activeIds.length) {
    await tx.variantAttributeValue.deleteMany({
      where: {
        businessId,
        variantId,
        ...(replaceAll ? {} : { definitionId: { in: activeIds } }),
      },
    });
  }
  if (values.length) {
    await tx.variantAttributeValue.createMany({
      data: values.map(({ definitionId, value }) => ({
        businessId,
        categoryId,
        productId,
        variantId,
        definitionId,
        value,
      })),
    });
  }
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

async function handleAttributeValidation<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof AttributeValidationError) {
      redirect("/inventory/products?error=attribute");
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

export async function saveAttributeDefinition(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "products.manage_categories");
  const parsed = attributeDefinitionSchema.safeParse({
    id: optionalValue(formData, "id"),
    categoryId: formValue(formData, "categoryId"),
    key: formValue(formData, "key"),
    label: formValue(formData, "label"),
    valueType: formValue(formData, "valueType"),
    scope: formValue(formData, "scope"),
    options: formValue(formData, "options"),
    isRequired: formData.get("isRequired") === "on",
    isActive: formData.get("isActive") === "on",
  });
  if (!parsed.success) redirect("/inventory/products?error=attribute-definition");

  const options = parsed.data.valueType === "OPTION"
    ? [...new Set((parsed.data.options ?? "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean))]
    : [];
  if (parsed.data.valueType === "OPTION" && options.length === 0) {
    redirect("/inventory/products?error=attribute-definition");
  }

  await handleUniqueConstraint(() => withTenantTransaction(context, async (tx) => {
    const category = await tx.productCategory.findFirst({
      where: { id: parsed.data.categoryId, businessId: context.businessId },
      select: { id: true },
    });
    if (!category) throw new Error("Category not found in the authenticated business.");

    const before = parsed.data.id
      ? await tx.productAttributeDefinition.findFirst({
        where: {
          id: parsed.data.id,
          businessId: context.businessId,
          categoryId: category.id,
        },
      })
      : null;
    if (parsed.data.id && !before) {
      throw new Error("Attribute definition not found in the authenticated category.");
    }

    const definition = {
      key: parsed.data.key,
      label: parsed.data.label,
      valueType: parsed.data.valueType,
      scope: parsed.data.scope,
      options,
      isRequired: parsed.data.isRequired,
      isActive: parsed.data.isActive,
    };
    if (before) {
      const [productValues, variantValues] = await Promise.all([
        tx.productAttributeValue.findMany({
          where: { businessId: context.businessId, definitionId: before.id },
          select: { value: true },
        }),
        tx.variantAttributeValue.findMany({
          where: { businessId: context.businessId, definitionId: before.id },
          select: { value: true },
        }),
      ]);
      if (
        (definition.scope === "VARIANT" && productValues.length > 0)
        || (definition.scope === "PRODUCT" && variantValues.length > 0)
        || productValues.some(({ value }) => validateAttributeValue(definition, value).error)
        || variantValues.some(({ value }) => validateAttributeValue(definition, value).error)
      ) {
        throw new Error("Update or remove saved attribute values before changing this definition.");
      }
      await tx.productAttributeDefinition.update({
        where: { id: before.id },
        data: definition,
      });
      await writeAuditLog(context, {
        action: "products.attribute.update",
        entityType: "product_attribute_definition",
        entityId: before.id,
        metadata: {
          before: { key: before.key, label: before.label, valueType: before.valueType, scope: before.scope },
          after: definition,
        },
      }, tx);
    } else {
      const created = await tx.productAttributeDefinition.create({
        data: {
          businessId: context.businessId,
          categoryId: category.id,
          ...definition,
        },
      });
      await writeAuditLog(context, {
        action: "products.attribute.create",
        entityType: "product_attribute_definition",
        entityId: created.id,
        metadata: { key: created.key, label: created.label, categoryId: category.id },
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
    purchaseCost: presentValue(formData, "purchaseCost"),
    sellingPrice: presentValue(formData, "sellingPrice"),
    priceChangeReason: presentValue(formData, "priceChangeReason"),
    unit: formValue(formData, "unit") || "each",
  });
  if (!parsed.success) redirect("/inventory/products?error=product");
  const initialPrice = new Prisma.Decimal(parsed.data.sellingPrice || "0");
  const initialCost = decimalOrNull(parsed.data.purchaseCost);
  if (initialCost && !context.permissions.has("products.cost.change")) {
    throw new Error("products.cost.change permission is required to set purchase cost.");
  }
  if (!initialPrice.isZero() && !context.permissions.has("products.price.change")) {
    throw new Error("products.price.change permission is required to set a selling price.");
  }

  await handleUniqueConstraint(() => handleAttributeValidation(() => withTenantTransaction(context, async (tx) => {
    const category = await tx.productCategory.findFirst({
      where: { id: parsed.data.categoryId, businessId: context.businessId, isActive: true },
      include: { attributeDefinitions: true },
    });
    if (!category) throw new Error("Choose an active category in this business.");
    const productAttributeValues = collectAttributeValues(
      formData,
      category.attributeDefinitions,
      "PRODUCT",
    );
    const variantAttributeValues = collectAttributeValues(
      formData,
      category.attributeDefinitions,
      "VARIANT",
    );

    const productId = randomUUID();
    const variantId = randomUUID();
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
        sellingPrice: initialPrice,
        isDefault: true,
      },
    });
    await saveAttributeValues(
      tx,
      context.businessId,
      category.id,
      product.id,
      category.attributeDefinitions,
      productAttributeValues,
    );
    await saveVariantAttributeValues(
      tx,
      context.businessId,
      category.id,
      product.id,
      variant.id,
      category.attributeDefinitions,
      variantAttributeValues,
    );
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
    await recordVariantPriceChange(tx, context, {
      productId: product.id,
      variantId: variant.id,
      previousPrice: new Prisma.Decimal(0),
      newPrice: initialPrice,
      reason: parsed.data.priceChangeReason,
    });
  })));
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
    purchaseCost: presentValue(formData, "purchaseCost"),
    sellingPrice: presentValue(formData, "sellingPrice"),
    priceChangeReason: presentValue(formData, "priceChangeReason"),
    unit: formValue(formData, "unit") || "each",
  });
  if (!parsed.success) redirect("/inventory/products?error=variant");
  const initialPrice = new Prisma.Decimal(parsed.data.sellingPrice || "0");
  const initialCost = decimalOrNull(parsed.data.purchaseCost);
  if (initialCost && !context.permissions.has("products.cost.change")) {
    throw new Error("products.cost.change permission is required to set purchase cost.");
  }
  if (!initialPrice.isZero() && !context.permissions.has("products.price.change")) {
    throw new Error("products.price.change permission is required to set a selling price.");
  }

  await handleUniqueConstraint(() => handleAttributeValidation(() => withTenantTransaction(context, async (tx) => {
    const product = await tx.product.findFirst({
      where: { id: parsed.data.productId, businessId: context.businessId, isActive: true },
      include: { category: { include: { attributeDefinitions: true } } },
    });
    if (!product) throw new Error("Active product was not found.");
    const variantAttributeValues = collectAttributeValues(
      formData,
      product.category.attributeDefinitions,
      "VARIANT",
    );

    const variantId = randomUUID();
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
        sellingPrice: initialPrice,
      },
    });
    await saveVariantAttributeValues(
      tx,
      context.businessId,
      product.categoryId,
      product.id,
      variant.id,
      product.category.attributeDefinitions,
      variantAttributeValues,
    );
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
    await recordVariantPriceChange(tx, context, {
      productId: product.id,
      variantId: variant.id,
      previousPrice: new Prisma.Decimal(0),
      newPrice: initialPrice,
      reason: parsed.data.priceChangeReason,
    });
  })));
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

  await handleAttributeValidation(() => withTenantTransaction(context, async (tx) => {
    const category = await tx.productCategory.findFirst({
      where: { id: parsed.data.categoryId, businessId: context.businessId, isActive: true },
      include: { attributeDefinitions: true },
    });
    if (!category) throw new Error("Choose an active category in this business.");
    const before = await tx.product.findFirst({
      where: { id: id.data, businessId: context.businessId },
    });
    if (!before) throw new Error("Product not found in the authenticated business.");
    const categoryChanged = before.categoryId !== category.id;
    const productAttributeValues = collectAttributeValues(
      formData,
      category.attributeDefinitions,
      "PRODUCT",
    );
    if (categoryChanged) {
      const [productValueCount, variantValueCount] = await Promise.all([
        tx.productAttributeValue.count({
          where: { businessId: context.businessId, productId: before.id },
        }),
        tx.variantAttributeValue.count({
          where: { businessId: context.businessId, productId: before.id },
        }),
      ]);
      if (
        productValueCount > 0
        || variantValueCount > 0
        || category.attributeDefinitions.some((definition) =>
          definition.isActive
          && definition.isRequired
          && (definition.scope === "VARIANT" || definition.scope === "BOTH"),
        )
      ) {
        throw new Error("Reassign or clear category attributes before changing this product's category.");
      }
    }
    if (categoryChanged) {
      await tx.variantAttributeValue.deleteMany({
        where: { businessId: context.businessId, productId: before.id },
      });
    }
    const product = await tx.product.update({
      where: { id: before.id },
      data: {
        ...parsed.data,
        imageUrl: parsed.data.imageUrl || null,
        description: parsed.data.description ?? null,
      },
    });
    await saveAttributeValues(
      tx,
      context.businessId,
      category.id,
      product.id,
      category.attributeDefinitions,
      productAttributeValues,
      categoryChanged,
    );
    await writeAuditLog(context, {
      action: "products.update",
      entityType: "product",
      entityId: product.id,
      metadata: {
        before: { name: before.name, categoryId: before.categoryId },
        after: parsed.data,
        attributeValues: productAttributeValues,
      },
    }, tx);
  }));
  refreshCatalogue();
}

export async function updateVariant(formData: FormData) {
  const context = await requireAuthContext();
  const canEditDetails = context.permissions.has("products.edit");
  const canChangePrice = context.permissions.has("products.price.change");
  const canChangeCost = context.permissions.has("products.cost.change");
  if (!canEditDetails && !canChangePrice && !canChangeCost) {
    throw new Error("A product or financial-edit permission is required.");
  }
  const id = uuidSchema.safeParse(formValue(formData, "id"));
  const parsed = z.object({
    name: z.string().trim().min(1).max(160).optional(),
    sku: z.string().trim().max(100).optional(),
    description: z.string().trim().max(1000).optional(),
    imageUrl: httpUrl.max(2048).optional().or(z.literal("")),
    purchaseCost: z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/).optional().or(z.literal("")),
    sellingPrice: z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/).optional().or(z.literal("")),
    priceChangeReason: z.string().trim().max(500).optional(),
    unit: z.string().trim().min(1).max(30).optional(),
  }).safeParse({
    name: presentValue(formData, "name"),
    sku: presentValue(formData, "sku"),
    description: presentValue(formData, "description"),
    imageUrl: presentValue(formData, "imageUrl"),
    purchaseCost: presentValue(formData, "purchaseCost"),
    sellingPrice: presentValue(formData, "sellingPrice"),
    priceChangeReason: presentValue(formData, "priceChangeReason"),
    unit: presentValue(formData, "unit"),
  });
  if (!id.success || !parsed.success) redirect("/inventory/products?error=variant");

  const coreFields = ["name", "sku", "description", "imageUrl", "unit"] as const;
  const coreSubmitted = coreFields.some((field) => parsed.data[field] !== undefined);
  if (coreSubmitted && !canEditDetails) {
    throw new Error("products.edit permission is required to edit variant details.");
  }

  await handleUniqueConstraint(() => handleAttributeValidation(() => withTenantTransaction(context, async (tx) => {
    const before = await tx.productVariant.findFirst({
      where: { id: id.data, businessId: context.businessId },
      include: { product: { include: { category: { include: { attributeDefinitions: true } } } } },
    });
    if (!before) throw new Error("Variant not found in the authenticated business.");
    const purchaseCost = !parsed.data.purchaseCost
      ? before.purchaseCost
      : new Prisma.Decimal(parsed.data.purchaseCost);
    const sellingPrice = !parsed.data.sellingPrice
      ? before.sellingPrice
      : new Prisma.Decimal(parsed.data.sellingPrice);
    const costChanged = before.purchaseCost?.toString() !== purchaseCost?.toString();
    if (costChanged && !canChangeCost) {
      throw new Error("products.cost.change permission is required to change purchase cost.");
    }
    const priceChanged = !before.sellingPrice.equals(sellingPrice);
    if (priceChanged && !canChangePrice) {
      throw new Error("products.price.change permission is required to change selling price.");
    }
    const coreData = {
      ...(parsed.data.name === undefined ? {} : { name: parsed.data.name }),
      ...(parsed.data.sku === undefined ? {} : { sku: parsed.data.sku.toUpperCase() || generatedSku() }),
      ...(parsed.data.description === undefined ? {} : { description: parsed.data.description || null }),
      ...(parsed.data.imageUrl === undefined ? {} : { imageUrl: parsed.data.imageUrl || null }),
      ...(parsed.data.unit === undefined ? {} : { unit: parsed.data.unit }),
    };
    const attributeValues = canEditDetails
      ? collectAttributeValues(formData, before.product.category.attributeDefinitions, "VARIANT")
      : [];
    const variant = await tx.productVariant.update({
      where: { id: before.id },
      data: {
        ...coreData,
        purchaseCost,
        sellingPrice,
      },
    });
    if (canEditDetails) {
      await saveVariantAttributeValues(
        tx,
        context.businessId,
        before.product.categoryId,
        before.product.id,
        variant.id,
        before.product.category.attributeDefinitions,
        attributeValues,
      );
    }
    if (Object.keys(coreData).length) {
      await writeAuditLog(context, {
        action: "products.variant.update",
        entityType: "product_variant",
        entityId: variant.id,
        metadata: { name: { before: before.name, after: variant.name } },
      }, tx);
    }
    if (before.sku !== variant.sku) {
      await writeAuditLog(context, {
        action: "products.sku.change",
        entityType: "product_variant",
        entityId: variant.id,
        metadata: { before: before.sku, after: variant.sku },
      }, tx);
    }
    if (costChanged) {
      await tx.variantCostHistory.create({
        data: {
          businessId: context.businessId,
          variantId: variant.id,
          sourceType: "CATALOGUE_EDIT",
          sourceId: variant.id,
          unitCost: purchaseCost,
        },
      });
      await writeAuditLog(context, {
        action: "products.cost.change",
        entityType: "product_variant",
        entityId: variant.id,
        metadata: { before: before.purchaseCost?.toString() ?? null, after: purchaseCost?.toString() ?? null },
      }, tx);
    }
    if (priceChanged) {
      await recordVariantPriceChange(tx, context, {
        productId: variant.productId,
        variantId: variant.id,
        previousPrice: before.sellingPrice,
        newPrice: sellingPrice,
        reason: parsed.data.priceChangeReason,
      });
    }
  })));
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
