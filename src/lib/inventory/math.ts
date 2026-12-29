import { Prisma } from "@prisma/client";

export function weightedAverageCost(
  oldCostedQuantity: Prisma.Decimal,
  oldAverageCost: Prisma.Decimal | null,
  receivedQuantity: Prisma.Decimal,
  receivedUnitCost: Prisma.Decimal,
) {
  const previousCost = oldAverageCost ?? new Prisma.Decimal(0);
  const totalCostedQuantity = oldCostedQuantity.plus(receivedQuantity);
  if (totalCostedQuantity.isZero()) {
    return { costedQuantity: totalCostedQuantity, averageCost: null };
  }

  const averageCost = oldCostedQuantity
    .mul(previousCost)
    .plus(receivedQuantity.mul(receivedUnitCost))
    .div(totalCostedQuantity)
    .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);

  return { costedQuantity: totalCostedQuantity, averageCost };
}

export function addInventoryCost(
  oldCostedQuantity: Prisma.Decimal,
  oldAverageCost: Prisma.Decimal | null,
  receivedQuantity: Prisma.Decimal,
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
  quantity: Prisma.Decimal,
  costedQuantity: Prisma.Decimal,
  reduction: Prisma.Decimal,
) {
  if (quantity.isZero() || reduction.gte(quantity)) return new Prisma.Decimal(0);
  return costedQuantity
    .mul(quantity.minus(reduction))
    .div(quantity)
    .toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
}
