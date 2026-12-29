import { InventoryMovementType, Prisma, type ProductionEntry } from "@prisma/client";
import { requireBranch, requirePermission, type AuthContext } from "@/lib/auth/context";
import { writeAuditLog } from "@/lib/audit";
import { InventoryIdempotencyConflictError } from "@/lib/inventory/movement-idempotency";
import { applyInventoryMovement } from "@/lib/inventory/service";

type Transaction = Prisma.TransactionClient;

export type ProductionEntryInput = {
  branchId: string;
  productId: string;
  variantId: string;
  quantityProduced: number;
  productionDate: Date;
  totalBatchCost: Prisma.Decimal | null;
  remarks?: string;
  idempotencyKey: string;
};

type ExistingProductionEntry = Pick<
  ProductionEntry,
  | "id"
  | "employeeId"
  | "branchId"
  | "productId"
  | "variantId"
  | "quantityProduced"
  | "productionDate"
  | "totalBatchCost"
  | "unitCost"
  | "costStatus"
  | "remarks"
>;

function calculateUnitCost(totalBatchCost: Prisma.Decimal | null, quantity: number) {
  return totalBatchCost === null
    ? undefined
    : totalBatchCost
      .div(new Prisma.Decimal(quantity))
      .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

export function assertMatchingProductionReplay(
  existing: ExistingProductionEntry,
  context: AuthContext,
  input: ProductionEntryInput,
  unitCost: Prisma.Decimal | undefined,
) {
  const sameBatchCost = existing.totalBatchCost === null
    ? input.totalBatchCost === null
    : input.totalBatchCost !== null && existing.totalBatchCost.equals(input.totalBatchCost);
  const sameUnitCost = existing.unitCost === null
    ? unitCost === undefined
    : unitCost !== undefined && existing.unitCost.equals(unitCost);
  const matches =
    existing.id === input.idempotencyKey
    && existing.employeeId === context.userId
    && existing.branchId === input.branchId
    && existing.productId === input.productId
    && existing.variantId === input.variantId
    && existing.quantityProduced === input.quantityProduced
    && existing.productionDate.getTime() === input.productionDate.getTime()
    && sameBatchCost
    && sameUnitCost
    && existing.costStatus === (input.totalBatchCost === null ? "UNRECORDED" : "RECORDED")
    && existing.remarks === (input.remarks ?? null);
  if (!matches) throw new InventoryIdempotencyConflictError();
}

export async function recordProductionEntry(
  tx: Transaction,
  context: AuthContext,
  input: ProductionEntryInput,
) {
  requirePermission(context, "inventory.production.create");
  requireBranch(context, input.branchId);
  if (!Number.isSafeInteger(input.quantityProduced) || input.quantityProduced <= 0) {
    throw new Error("Production quantity must be a positive whole number.");
  }
  if (!input.idempotencyKey.trim()) {
    throw new Error("Every production entry needs an idempotency key.");
  }

  const branch = await tx.branch.findFirst({
    where: {
      id: input.branchId,
      businessId: context.businessId,
      isActive: true,
      type: "GROWING",
    },
    select: { id: true },
  });
  if (!branch) throw new Error("Internal production must be recorded at an active growing branch.");
  const variant = await tx.productVariant.findFirst({
    where: {
      id: input.variantId,
      productId: input.productId,
      businessId: context.businessId,
      isActive: true,
      product: { isActive: true },
    },
    select: { id: true },
  });
  if (!variant) throw new Error("Active product variant was not found.");

  const unitCost = calculateUnitCost(input.totalBatchCost, input.quantityProduced);
  const movement = await applyInventoryMovement(tx, context, {
    branchId: branch.id,
    productId: input.productId,
    variantId: variant.id,
    type: InventoryMovementType.INTERNAL_PRODUCTION,
    quantityChange: input.quantityProduced,
    unitCost,
    reason: input.remarks || "Internal production",
    sourceType: "production_entry",
    sourceId: input.idempotencyKey,
    idempotencyKey: input.idempotencyKey,
    originalAt: input.productionDate,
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
    assertMatchingProductionReplay(existingEntry, context, input, unitCost);
    return existingEntry;
  }

  const entry = await tx.productionEntry.create({
    data: {
      id: input.idempotencyKey,
      businessId: context.businessId,
      branchId: branch.id,
      productId: input.productId,
      variantId: variant.id,
      employeeId: context.userId,
      movementId: movement.id,
      quantityProduced: input.quantityProduced,
      productionDate: input.productionDate,
      totalBatchCost: input.totalBatchCost,
      unitCost: unitCost ?? null,
      costStatus: input.totalBatchCost === null ? "UNRECORDED" : "RECORDED",
      remarks: input.remarks,
    },
  });
  await writeAuditLog(context, {
    action: "inventory.production.record",
    entityType: "production_entry",
    entityId: entry.id,
    branchId: branch.id,
    metadata: {
      quantityProduced: entry.quantityProduced.toString(),
      costStatus: entry.costStatus,
      totalBatchCost: input.totalBatchCost?.toString() ?? null,
    },
  }, tx);
  return entry;
}
