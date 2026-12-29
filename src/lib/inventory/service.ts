import { randomUUID } from "node:crypto";
import { Prisma, type InventoryMovementType } from "@prisma/client";
import { requireBranch, type AuthContext } from "@/lib/auth/context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { addInventoryCost, reduceCostedQuantity } from "@/lib/inventory/math";

type Transaction = Prisma.TransactionClient;

export type MovementInput = {
  branchId: string;
  productId: string;
  variantId: string;
  type: InventoryMovementType;
  quantityChange: Prisma.Decimal;
  reason: string;
  sourceType: string;
  sourceId: string;
  idempotencyKey: string;
  originalAt: Date;
  unitCost?: Prisma.Decimal;
};

export async function applyInventoryMovement(
  tx: Transaction,
  context: AuthContext,
  input: MovementInput,
) {
  requireBranch(context, input.branchId);
  if (!input.reason.trim() || !input.sourceType.trim() || !input.sourceId) {
    throw new Error("Every stock movement needs a reason and authorised source.");
  }
  if (input.quantityChange.isZero()) throw new Error("Movement quantity must not be zero.");
  if (input.quantityChange.isPositive() && !input.sourceId) {
    throw new Error("Stock increases require an authorised source.");
  }

  const variant = await tx.productVariant.findFirst({
    where: {
      businessId: context.businessId,
      id: input.variantId,
      productId: input.productId,
      isActive: true,
      product: { isActive: true },
    },
    select: { id: true },
  });
  if (!variant) throw new Error("Active product variant was not found.");

  const key = {
    businessId: context.businessId,
    branchId: input.branchId,
    variantId: input.variantId,
  };
  await tx.inventoryBalance.upsert({
    where: { businessId_branchId_variantId: key },
    create: { ...key },
    update: {},
  });

  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM public.inventory_balances
    WHERE business_id = ${context.businessId}::uuid
      AND branch_id = ${input.branchId}::uuid
      AND variant_id = ${input.variantId}::uuid
    FOR UPDATE
  `;

  const existing = await tx.inventoryMovement.findUnique({
    where: {
      businessId_idempotencyKey: {
        businessId: context.businessId,
        idempotencyKey: input.idempotencyKey,
      },
    },
  });
  if (existing) return existing;

  const balance = await tx.inventoryBalance.findUniqueOrThrow({
    where: { businessId_branchId_variantId: key },
  });
  const previousQuantity = balance.quantity;
  const newQuantity = previousQuantity.plus(input.quantityChange);
  if (newQuantity.isNegative()) throw new Error("Stock cannot be reduced below zero.");

  let costedQuantity = balance.costedQuantity;
  let averageCost = balance.averageCost;
  if (input.quantityChange.isPositive()) {
    const cost = addInventoryCost(
      costedQuantity,
      averageCost,
      input.quantityChange,
      input.unitCost,
    );
    costedQuantity = cost.costedQuantity;
    averageCost = cost.averageCost;
  } else if (input.quantityChange.isNegative()) {
    costedQuantity = reduceCostedQuantity(
      previousQuantity,
      costedQuantity,
      input.quantityChange.abs(),
    );
    if (newQuantity.isZero()) averageCost = null;
  }

  const movementId = randomUUID();
  const movement = await tx.inventoryMovement.create({
    data: {
      id: movementId,
      businessId: context.businessId,
      branchId: input.branchId,
      productId: input.productId,
      variantId: input.variantId,
      actorId: context.userId,
      type: input.type,
      quantityChange: input.quantityChange,
      previousQuantity,
      newQuantity,
      unitCost: input.unitCost,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      idempotencyKey: input.idempotencyKey,
      originalAt: input.originalAt,
      reason: input.reason.trim(),
    },
  });

  await tx.inventoryBalance.update({
    where: { id: balance.id },
    data: {
      quantity: newQuantity,
      costedQuantity,
      averageCost,
      lastMovementId: movement.id,
    },
  });

  if (input.unitCost !== undefined) {
    await tx.variantCostHistory.create({
      data: {
        businessId: context.businessId,
        branchId: input.branchId,
        variantId: input.variantId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        quantity: input.quantityChange,
        unitCost: input.unitCost,
      },
    });
  }

  await writeAuditLog(context, {
    action: "inventory.movement.record",
    entityType: "inventory_movement",
    entityId: movement.id,
    branchId: input.branchId,
    metadata: {
      movementType: input.type,
      quantityChange: input.quantityChange.toString(),
      previousQuantity: previousQuantity.toString(),
      newQuantity: newQuantity.toString(),
      sourceType: input.sourceType,
      sourceId: input.sourceId,
    },
  }, tx);

  return movement;
}

export async function readScopedVariant(
  context: AuthContext,
  productId: string,
  variantId: string,
) {
  return prisma.productVariant.findFirst({
    where: {
      businessId: context.businessId,
      productId,
      id: variantId,
      isActive: true,
      product: { isActive: true },
    },
    select: { id: true, productId: true },
  });
}
