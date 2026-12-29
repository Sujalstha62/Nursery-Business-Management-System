"use server";

import { InventoryMovementType, Prisma, type StockAdjustmentReason } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  requireAuthContext,
  requireBranch,
  requirePermission,
} from "@/lib/auth/context";
import { writeAuditLog } from "@/lib/audit";
import { applyInventoryMovement } from "@/lib/inventory/service";
import { adjustmentDirectionError } from "@/lib/inventory/adjustments";
import { InventoryIdempotencyConflictError } from "@/lib/inventory/movement-idempotency";
import { positiveWholeQuantitySchema, wholeQuantitySchema } from "@/lib/inventory/quantity-validation";
import { withTenantTransaction } from "@/lib/tenant-db";

const uuid = z.string().uuid();
const quantity = wholeQuantitySchema;
const positiveQuantity = positiveWholeQuantitySchema;
const money = z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/);
const httpUrl = z.string().url().refine((input) => {
  try {
    return ["http:", "https:"].includes(new URL(input).protocol);
  } catch {
    return false;
  }
});
const adjustmentReasons = [
  "DAMAGED",
  "DEAD",
  "ROTTEN",
  "MISSING",
  "UNSUITABLE_FOR_SALE",
  "STOCKTAKING",
  "OTHER",
] as const;

function adjustmentMovementType(reason: StockAdjustmentReason): InventoryMovementType {
  switch (reason) {
    case "DAMAGED":
      return InventoryMovementType.DAMAGED;
    case "DEAD":
      return InventoryMovementType.DEAD;
    case "ROTTEN":
      return InventoryMovementType.ROTTEN;
    case "MISSING":
      return InventoryMovementType.MISSING;
    case "UNSUITABLE_FOR_SALE":
      return InventoryMovementType.UNSUITABLE_FOR_SALE;
    default:
      return InventoryMovementType.STOCK_ADJUSTMENT;
  }
}

function value(formData: FormData, key: string) {
  const input = formData.get(key);
  return typeof input === "string" ? input.trim() : "";
}

function optional(formData: FormData, key: string) {
  return value(formData, key) || undefined;
}

function refreshInventory() {
  for (const path of [
    "/inventory",
    "/inventory/low-stock",
    "/inventory/movements",
    "/inventory/adjustments",
    "/inventory/stocktaking",
    "/inventory/production",
  ]) {
    revalidatePath(path);
  }
}

export async function setLowStockThreshold(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "inventory.threshold.edit");
  const parsed = z.object({
    branchId: uuid,
    variantId: uuid,
    threshold: quantity,
  }).safeParse({
    branchId: value(formData, "branchId"),
    variantId: value(formData, "variantId"),
    threshold: value(formData, "threshold"),
  });
  if (!parsed.success) redirect("/inventory?error=threshold");
  requireBranch(context, parsed.data.branchId);

  await withTenantTransaction(context, async (tx) => {
    const balance = await tx.inventoryBalance.findFirst({
      where: {
        businessId: context.businessId,
        branchId: parsed.data.branchId,
        variantId: parsed.data.variantId,
      },
      include: { variant: { select: { productId: true } } },
    });
    if (!balance) throw new Error("Inventory balance not found for this branch.");
    const threshold = Number(parsed.data.threshold);
    await tx.inventoryBalance.update({
      where: { id: balance.id },
      data: { lowStockThreshold: threshold },
    });
    await writeAuditLog(context, {
      action: "inventory.threshold.update",
      entityType: "inventory_balance",
      entityId: balance.id,
      branchId: parsed.data.branchId,
      metadata: { lowStockThreshold: threshold.toString() },
    }, tx);
  });
  refreshInventory();
}

export async function createStockAdjustment(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "inventory.adjust");
  const parsed = z.object({
    branchId: uuid,
    productId: uuid,
    variantId: uuid,
    direction: z.enum(["increase", "decrease"]),
    quantity: quantity.refine((item) => Number(item) > 0),
    reason: z.enum(adjustmentReasons),
    customReason: z.string().trim().max(300).optional(),
    remarks: z.string().trim().max(1000).optional(),
    evidenceUrl: httpUrl.max(2048).optional().or(z.literal("")),
  }).safeParse({
    branchId: value(formData, "branchId"),
    productId: value(formData, "productId"),
    variantId: value(formData, "variantId"),
    direction: value(formData, "direction"),
    quantity: value(formData, "quantity"),
    reason: value(formData, "reason"),
    customReason: optional(formData, "customReason"),
    remarks: optional(formData, "remarks"),
    evidenceUrl: optional(formData, "evidenceUrl") ?? "",
  });
  if (!parsed.success) redirect("/inventory/adjustments?error=adjustment");
  requireBranch(context, parsed.data.branchId);
  if (parsed.data.reason === "OTHER" && !parsed.data.customReason) {
    redirect("/inventory/adjustments?error=reason");
  }
  if (adjustmentDirectionError(
    parsed.data.reason,
    parsed.data.direction,
    parsed.data.customReason,
  )) {
    redirect("/inventory/adjustments?error=direction");
  }
  await withTenantTransaction(context, async (tx) => {
    const variant = await tx.productVariant.findFirst({
      where: {
        businessId: context.businessId,
        id: parsed.data.variantId,
        productId: parsed.data.productId,
        isActive: true,
        product: { isActive: true },
      },
      select: { id: true },
    });
    if (!variant) throw new Error("Active product variant was not found.");
    const signedQuantity = Number(parsed.data.quantity)
      * (parsed.data.direction === "increase" ? 1 : -1);
    const adjustment = await tx.stockAdjustment.create({
      data: {
        businessId: context.businessId,
        branchId: parsed.data.branchId,
        productId: parsed.data.productId,
        variantId: parsed.data.variantId,
        createdById: context.userId,
        quantityChange: signedQuantity,
        reason: parsed.data.reason,
        customReason: parsed.data.customReason,
        remarks: parsed.data.remarks,
        evidenceUrl: parsed.data.evidenceUrl || null,
      },
    });
    await writeAuditLog(context, {
      action: "inventory.adjustment.submit",
      entityType: "stock_adjustment",
      entityId: adjustment.id,
      branchId: parsed.data.branchId,
      metadata: {
        quantityChange: signedQuantity.toString(),
        reason: parsed.data.reason,
      },
    }, tx);
  });
  refreshInventory();
}

export async function decideStockAdjustment(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "inventory.adjust.approve");
  const parsed = z.object({
    adjustmentId: uuid,
    decision: z.enum(["approve", "reject"]),
  }).safeParse({
    adjustmentId: value(formData, "adjustmentId"),
    decision: value(formData, "decision"),
  });
  if (!parsed.success) redirect("/inventory/adjustments?error=adjustment");

  await withTenantTransaction(context, async (tx) => {
    const adjustment = await tx.stockAdjustment.findFirst({
      where: { id: parsed.data.adjustmentId, businessId: context.businessId },
    });
    if (!adjustment) throw new Error("Adjustment not found in the authenticated business.");
    requireBranch(context, adjustment.branchId);
    if (adjustment.status !== "PENDING") throw new Error("This adjustment has already been decided.");

    if (parsed.data.decision === "reject") {
      await tx.stockAdjustment.update({
        where: { id: adjustment.id },
        data: {
          status: "REJECTED",
          approvedById: context.userId,
          approvedAt: new Date(),
        },
      });
      await writeAuditLog(context, {
        action: "inventory.adjustment.reject",
        entityType: "stock_adjustment",
        entityId: adjustment.id,
        branchId: adjustment.branchId,
      }, tx);
      return;
    }

    const movement = await applyInventoryMovement(tx, context, {
      branchId: adjustment.branchId,
      productId: adjustment.productId,
      variantId: adjustment.variantId,
      type: adjustmentMovementType(adjustment.reason),
      quantityChange: adjustment.quantityChange,
      reason: adjustment.reason === "OTHER"
        ? adjustment.customReason ?? "Other approved correction"
        : adjustment.reason.toLowerCase().replaceAll("_", " "),
      sourceType: "stock_adjustment",
      sourceId: adjustment.id,
      idempotencyKey: `stock-adjustment:${adjustment.id}`,
      originalAt: adjustment.createdAt,
    });
    await tx.stockAdjustment.update({
      where: { id: adjustment.id },
      data: {
        status: "APPROVED",
        approvedById: context.userId,
        approvedAt: new Date(),
        movementId: movement.id,
      },
    });
    await writeAuditLog(context, {
      action: "inventory.adjustment.approve",
      entityType: "stock_adjustment",
      entityId: adjustment.id,
      branchId: adjustment.branchId,
      metadata: { movementId: movement.id },
    }, tx);
  });
  refreshInventory();
}

export async function startStocktake(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "inventory.stocktake");
  const branchId = uuid.safeParse(value(formData, "branchId"));
  if (!branchId.success) redirect("/inventory/stocktaking?error=branch");
  requireBranch(context, branchId.data);

  await withTenantTransaction(context, async (tx) => {
    const session = await tx.stocktakeSession.create({
      data: {
        businessId: context.businessId,
        branchId: branchId.data,
        startedById: context.userId,
      },
    });
    const variants = await tx.productVariant.findMany({
      where: {
        businessId: context.businessId,
        isActive: true,
        product: { isActive: true },
      },
      select: { id: true, productId: true },
    });
    const balances = await tx.inventoryBalance.findMany({
      where: {
        businessId: context.businessId,
        branchId: branchId.data,
        variantId: { in: variants.map(({ id }) => id) },
      },
      select: { variantId: true, quantity: true },
    });
    const balanceByVariant = new Map(balances.map((balance) => [balance.variantId, balance.quantity]));
    await tx.stocktakeLine.createMany({
      data: variants.map((variant) => ({
        businessId: context.businessId,
        sessionId: session.id,
        productId: variant.productId,
        variantId: variant.id,
        systemQuantity: balanceByVariant.get(variant.id) ?? 0,
      })),
    });
    await writeAuditLog(context, {
      action: "inventory.stocktake.start",
      entityType: "stocktake_session",
      entityId: session.id,
      branchId: branchId.data,
      metadata: { itemCount: variants.length },
    }, tx);
  });
  refreshInventory();
}

export async function submitStocktake(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "inventory.stocktake");
  const sessionId = uuid.safeParse(value(formData, "sessionId"));
  if (!sessionId.success) redirect("/inventory/stocktaking?error=session");

  let staleSession = false;
  await withTenantTransaction(context, async (tx) => {
    const session = await tx.stocktakeSession.findFirst({
      where: { id: sessionId.data, businessId: context.businessId },
      include: { lines: true },
    });
    if (!session) throw new Error("Stocktake session not found in this business.");
    requireBranch(context, session.branchId);
    if (session.status !== "PENDING" || session.submittedAt) {
      throw new Error("This stocktake session is no longer open.");
    }
    const movementDuringCount = await tx.inventoryMovement.count({
      where: {
        businessId: context.businessId,
        branchId: session.branchId,
        recordedAt: { gte: session.startedAt },
      },
    });
    if (movementDuringCount > 0) {
      await tx.stocktakeSession.update({
        where: { id: session.id },
        data: {
          status: "REJECTED",
          approvedAt: new Date(),
          remarks: "Count invalidated because stock movements occurred after the session started.",
        },
      });
      await writeAuditLog(context, {
        action: "inventory.stocktake.invalidate",
        entityType: "stocktake_session",
        entityId: session.id,
        branchId: session.branchId,
        metadata: { reason: "movement_during_count" },
      }, tx);
      staleSession = true;
      return;
    }
    if (!session.lines.length) throw new Error("There are no active variants to count.");

    const counts = session.lines.map((line) => {
      const count = quantity.safeParse(value(formData, `counted:${line.id}`));
      const reason = value(formData, `reason:${line.id}`);
      if (!count.success) throw new Error("Enter a valid non-negative quantity for every item.");
      const countedQuantity = Number(count.data);
      const difference = countedQuantity - line.systemQuantity;
      if (difference !== 0 && !reason) {
        throw new Error("Add a reason for each stocktake discrepancy.");
      }
      return { line, countedQuantity, difference, reason };
    });
    for (const item of counts) {
      await tx.stocktakeLine.update({
        where: { id: item.line.id },
        data: {
          countedById: context.userId,
          countedQuantity: item.countedQuantity,
          difference: item.difference,
          reason: item.reason || null,
          countedAt: new Date(),
        },
      });
    }
    await tx.stocktakeSession.update({
      where: { id: session.id },
      data: { submittedAt: new Date() },
    });
    await writeAuditLog(context, {
      action: "inventory.stocktake.submit",
      entityType: "stocktake_session",
      entityId: session.id,
      branchId: session.branchId,
      metadata: {
        lineCount: counts.length,
        discrepancyCount: counts.filter(({ difference }) => difference !== 0).length,
      },
    }, tx);
  });
  refreshInventory();
  if (staleSession) redirect("/inventory/stocktaking?error=stale");
}

export async function decideStocktake(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "inventory.stocktake.approve");
  const parsed = z.object({
    sessionId: uuid,
    decision: z.enum(["approve", "reject"]),
    remarks: z.string().trim().max(1000).optional(),
  }).safeParse({
    sessionId: value(formData, "sessionId"),
    decision: value(formData, "decision"),
    remarks: optional(formData, "remarks"),
  });
  if (!parsed.success) redirect("/inventory/stocktaking?error=session");

  let staleSession = false;
  await withTenantTransaction(context, async (tx) => {
    const session = await tx.stocktakeSession.findFirst({
      where: { id: parsed.data.sessionId, businessId: context.businessId },
      include: { lines: { include: { variant: { select: { name: true } } } } },
    });
    if (!session) throw new Error("Stocktake session not found in this business.");
    requireBranch(context, session.branchId);
    if (session.status !== "PENDING" || !session.submittedAt) {
      throw new Error("Only submitted stocktakes can be decided.");
    }
    if (parsed.data.decision === "reject") {
      await tx.stocktakeSession.update({
        where: { id: session.id },
        data: {
          status: "REJECTED",
          approvedById: context.userId,
          approvedAt: new Date(),
          remarks: parsed.data.remarks,
        },
      });
      await writeAuditLog(context, {
        action: "inventory.stocktake.reject",
        entityType: "stocktake_session",
        entityId: session.id,
        branchId: session.branchId,
        metadata: { remarks: parsed.data.remarks ?? null },
      }, tx);
      return;
    }
    const movementDuringCount = await tx.inventoryMovement.count({
      where: {
        businessId: context.businessId,
        branchId: session.branchId,
        recordedAt: { gte: session.startedAt },
      },
    });
    if (movementDuringCount > 0) {
      await tx.stocktakeSession.update({
        where: { id: session.id },
        data: {
          status: "REJECTED",
          approvedById: context.userId,
          approvedAt: new Date(),
          remarks: "Count rejected because stock movements occurred after the session started.",
        },
      });
      await writeAuditLog(context, {
        action: "inventory.stocktake.invalidate",
        entityType: "stocktake_session",
        entityId: session.id,
        branchId: session.branchId,
        metadata: { reason: "movement_after_count" },
      }, tx);
      staleSession = true;
      return;
    }
    const variantIds = session.lines.map((line) => Prisma.sql`${line.variantId}::uuid`);
    if (variantIds.length) {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM public.inventory_balances
        WHERE business_id = ${context.businessId}::uuid
          AND branch_id = ${session.branchId}::uuid
          AND variant_id IN (${Prisma.join(variantIds)})
        FOR UPDATE
      `;
    }
    const balances = await tx.inventoryBalance.findMany({
      where: {
        businessId: context.businessId,
        branchId: session.branchId,
        variantId: { in: session.lines.map((line) => line.variantId) },
      },
      select: { variantId: true, quantity: true },
    });
    const currentByVariant = new Map(balances.map((balance) => [balance.variantId, balance.quantity]));
    if (session.lines.some((line) => currentByVariant.get(line.variantId) !== line.systemQuantity)) {
      await tx.stocktakeSession.update({
        where: { id: session.id },
        data: {
          status: "REJECTED",
          approvedById: context.userId,
          approvedAt: new Date(),
          remarks: "Count rejected because a stock balance changed after the session started.",
        },
      });
      await writeAuditLog(context, {
        action: "inventory.stocktake.invalidate",
        entityType: "stocktake_session",
        entityId: session.id,
        branchId: session.branchId,
        metadata: { reason: "balance_changed_after_count" },
      }, tx);
      staleSession = true;
      return;
    }
    for (const line of session.lines) {
      if (line.countedQuantity === null || line.difference === 0) continue;
      if (!line.difference) throw new Error("Stocktake discrepancy was not calculated.");
      await applyInventoryMovement(tx, context, {
        branchId: session.branchId,
        productId: line.productId,
        variantId: line.variantId,
        type: InventoryMovementType.STOCK_ADJUSTMENT,
        quantityChange: line.difference,
        reason: line.reason ?? "Stocktake count difference",
        sourceType: "stocktake_line",
        sourceId: line.id,
        idempotencyKey: `stocktake:${session.id}:${line.id}`,
        originalAt: line.countedAt ?? session.submittedAt,
      });
    }
    await tx.stocktakeSession.update({
      where: { id: session.id },
      data: {
        status: "APPROVED",
        approvedById: context.userId,
        approvedAt: new Date(),
        remarks: parsed.data.remarks,
      },
    });
    await writeAuditLog(context, {
      action: "inventory.stocktake.approve",
      entityType: "stocktake_session",
      entityId: session.id,
      branchId: session.branchId,
    }, tx);
  });
  refreshInventory();
  if (staleSession) redirect("/inventory/stocktaking?error=stale");
}

export async function recordProduction(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "inventory.production.create");
  const parsed = z.object({
    branchId: uuid,
    productId: uuid,
    variantId: uuid,
    quantity: positiveQuantity,
    productionDate: z.string().date(),
    totalBatchCost: money.optional().or(z.literal("")),
    remarks: z.string().trim().max(1000).optional(),
    idempotencyKey: uuid,
  }).safeParse({
    branchId: value(formData, "branchId"),
    productId: value(formData, "productId"),
    variantId: value(formData, "variantId"),
    quantity: value(formData, "quantity"),
    productionDate: value(formData, "productionDate"),
    totalBatchCost: optional(formData, "totalBatchCost") ?? "",
    remarks: optional(formData, "remarks"),
    idempotencyKey: value(formData, "idempotencyKey"),
  });
  if (!parsed.success) redirect("/inventory/production?error=production");
  requireBranch(context, parsed.data.branchId);

  const productionDate = new Date(`${parsed.data.productionDate}T00:00:00.000Z`);
  const quantityProduced = Number(parsed.data.quantity);
  const totalBatchCost = parsed.data.totalBatchCost
    ? new Prisma.Decimal(parsed.data.totalBatchCost)
    : null;
  const unitCost = totalBatchCost
    ? totalBatchCost.div(new Prisma.Decimal(quantityProduced)).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP)
    : undefined;

  await withTenantTransaction(context, async (tx) => {
    const branch = await tx.branch.findFirst({
      where: {
        id: parsed.data.branchId,
        businessId: context.businessId,
        isActive: true,
        type: "GROWING",
      },
      select: { id: true },
    });
    if (!branch) throw new Error("Internal production must be recorded at an active growing branch.");
    const variant = await tx.productVariant.findFirst({
      where: {
        id: parsed.data.variantId,
        productId: parsed.data.productId,
        businessId: context.businessId,
        isActive: true,
        product: { isActive: true },
      },
      select: { id: true },
    });
    if (!variant) throw new Error("Active product variant was not found.");

    const entryId = parsed.data.idempotencyKey;
    const movement = await applyInventoryMovement(tx, context, {
      branchId: branch.id,
      productId: parsed.data.productId,
      variantId: variant.id,
      type: InventoryMovementType.INTERNAL_PRODUCTION,
      quantityChange: quantityProduced,
      unitCost,
      reason: parsed.data.remarks || "Internal production",
      sourceType: "production_entry",
      sourceId: entryId,
      idempotencyKey: parsed.data.idempotencyKey,
      originalAt: productionDate,
    });
    const existingEntry = await tx.productionEntry.findUnique({
      where: {
        businessId_movementId: {
          businessId: context.businessId,
          movementId: movement.id,
        },
      },
    });
    if (existingEntry) {
      const sameBatchCost = existingEntry.totalBatchCost === null
        ? totalBatchCost === null
        : totalBatchCost !== null && existingEntry.totalBatchCost.equals(totalBatchCost);
      const sameProduction =
        existingEntry.id === entryId
        && existingEntry.employeeId === context.userId
        && existingEntry.branchId === branch.id
        && existingEntry.productId === parsed.data.productId
        && existingEntry.variantId === variant.id
        && existingEntry.quantityProduced === quantityProduced
        && existingEntry.productionDate.getTime() === productionDate.getTime()
        && sameBatchCost
        && existingEntry.costStatus === (totalBatchCost ? "RECORDED" : "UNRECORDED")
        && existingEntry.remarks === (parsed.data.remarks ?? null);
      if (!sameProduction) throw new InventoryIdempotencyConflictError();
      return;
    }
    const entry = await tx.productionEntry.create({
      data: {
        id: entryId,
        businessId: context.businessId,
        branchId: branch.id,
        productId: parsed.data.productId,
        variantId: variant.id,
        employeeId: context.userId,
        movementId: movement.id,
        quantityProduced,
        productionDate,
        totalBatchCost,
        unitCost: unitCost ?? null,
        costStatus: totalBatchCost ? "RECORDED" : "UNRECORDED",
        remarks: parsed.data.remarks,
      },
    });
    await writeAuditLog(context, {
      action: "inventory.production.record",
      entityType: "production_entry",
      entityId: entry.id,
      branchId: branch.id,
      metadata: {
        quantityProduced: quantityProduced.toString(),
        costStatus: entry.costStatus,
        totalBatchCost: totalBatchCost?.toString() ?? null,
      },
    }, tx);
  });
  refreshInventory();
}
