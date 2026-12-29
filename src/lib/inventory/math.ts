import { Prisma } from "@prisma/client";

export function weightedAverageCost(
  oldCostedQuantity: number,
  oldAverageCost: Prisma.Decimal | null,
  receivedQuantity: number,
  receivedUnitCost: Prisma.Decimal,
) {
  const previousCost = oldAverageCost ?? new Prisma.Decimal(0);
  const totalCostedQuantity = oldCostedQuantity + receivedQuantity;
  if (totalCostedQuantity === 0) {
    return { costedQuantity: totalCostedQuantity, averageCost: null };
  }

  const averageCost = new Prisma.Decimal(oldCostedQuantity)
    .mul(previousCost)
    .plus(new Prisma.Decimal(receivedQuantity).mul(receivedUnitCost))
    .div(totalCostedQuantity)
    .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);

  return { costedQuantity: totalCostedQuantity, averageCost };
}

export function addInventoryCost(
  oldCostedQuantity: number,
  oldAverageCost: Prisma.Decimal | null,
  receivedQuantity: number,
  receivedUnitCost?: Prisma.Decimal,
) {
  if (receivedUnitCost === undefined) {
    return { costedQuantity: oldCostedQuantity, averageCost: oldAverageCost };
  }
  return weightedAverageCost(
    oldCostedQuantity,
    oldAverageCost,
    receivedQuantity,
    receivedUnitCost,
  );
}

export function reduceCostedQuantity(
  quantity: number,
  costedQuantity: number,
  reduction: number,
) {
  if (quantity === 0 || reduction >= quantity) return 0;
  const uncostedQuantity = quantity - costedQuantity;
  const reductionFromCostedStock = Math.max(0, reduction - uncostedQuantity);
  return Math.max(0, costedQuantity - reductionFromCostedStock);
}
