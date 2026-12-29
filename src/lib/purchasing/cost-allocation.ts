import { Prisma } from "@prisma/client";

export type PurchaseCostLineInput = {
  quantity: number;
  unitRate: Prisma.Decimal;
};

export type AllocatedPurchaseCost = {
  lineSubtotal: Prisma.Decimal;
  allocatedDiscount: Prisma.Decimal;
  allocatedCharges: Prisma.Decimal;
  landedLineTotal: Prisma.Decimal;
  landedUnitCost: Prisma.Decimal;
};

const scale = new Prisma.Decimal(10_000);

export class PurchaseCostAllocationError extends Error {}

function sum(values: Prisma.Decimal[]) {
  return values.reduce((total, value) => total.plus(value), new Prisma.Decimal(0));
}

function moneyFromTicks(ticks: bigint) {
  return new Prisma.Decimal(ticks.toString()).div(scale).toDecimalPlaces(4);
}

function allocateAmount(
  amount: Prisma.Decimal,
  weights: Prisma.Decimal[],
  totalWeight: Prisma.Decimal,
) {
  const totalTicks = BigInt(amount.mul(scale).toFixed(0));
  const totalWeightTicks = BigInt(totalWeight.mul(scale).toFixed(0));
  const shares = weights.map((weight) => {
    const numerator = totalTicks * BigInt(weight.mul(scale).toFixed(0));
    return {
      floorTicks: numerator / totalWeightTicks,
      remainder: numerator % totalWeightTicks,
    };
  });
  let remaining = totalTicks - shares.reduce((total, share) => total + share.floorTicks, BigInt(0));
  const ranking = shares
    .map((share, index) => ({ index, remainder: share.remainder }))
    .sort((left, right) =>
      left.remainder === right.remainder ? left.index - right.index
        : left.remainder > right.remainder ? -1 : 1,
    );
  for (let index = 0; remaining > BigInt(0); index += 1, remaining -= BigInt(1)) {
    if (index >= ranking.length) {
      throw new PurchaseCostAllocationError("Unable to reconcile purchase cost allocation.");
    }
    shares[ranking[index].index].floorTicks += BigInt(1);
  }
  return shares.map(({ floorTicks }) => moneyFromTicks(floorTicks));
}

export function allocatePurchaseCosts(
  lines: PurchaseCostLineInput[],
  discount: Prisma.Decimal,
  additionalCharges: Prisma.Decimal,
) {
  if (!lines.length) throw new PurchaseCostAllocationError("A purchase requires at least one line.");
  if (discount.isNegative() || additionalCharges.isNegative()) {
    throw new PurchaseCostAllocationError("Discounts and additional charges cannot be negative.");
  }
  if (discount.decimalPlaces() > 4 || additionalCharges.decimalPlaces() > 4) {
    throw new PurchaseCostAllocationError("Purchase amounts support at most four decimal places.");
  }
  if (lines.some(({ quantity }) => !Number.isSafeInteger(quantity) || quantity <= 0)) {
    throw new PurchaseCostAllocationError("Purchase quantities must be positive whole numbers.");
  }
  if (lines.some(({ unitRate }) => unitRate.isNegative() || unitRate.decimalPlaces() > 4)) {
    throw new PurchaseCostAllocationError("Purchase rates must be non-negative with at most four decimal places.");
  }

  const lineSubtotals = lines.map(({ quantity, unitRate }) =>
    unitRate.mul(quantity).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP),
  );
  const subtotal = sum(lineSubtotals);
  if (discount.greaterThan(subtotal)) {
    throw new PurchaseCostAllocationError("Discount cannot exceed the purchase subtotal.");
  }

  const allocationWeights = subtotal.isZero()
    ? lines.map(() => new Prisma.Decimal(1))
    : lineSubtotals;
  const allocationTotal = subtotal.isZero()
    ? new Prisma.Decimal(lines.length)
    : subtotal;
  const discounts = allocateAmount(discount, allocationWeights, allocationTotal);
  const charges = allocateAmount(additionalCharges, allocationWeights, allocationTotal);
  const allocated = lines.map(({ quantity }, index) => {
    const landedLineTotal = lineSubtotals[index]
      .minus(discounts[index])
      .plus(charges[index])
      .toDecimalPlaces(4);
    return {
      lineSubtotal: lineSubtotals[index],
      allocatedDiscount: discounts[index],
      allocatedCharges: charges[index],
      landedLineTotal,
      landedUnitCost: landedLineTotal
        .div(quantity)
        .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP),
    };
  });

  const total = subtotal.minus(discount).plus(additionalCharges).toDecimalPlaces(4);
  if (
    !sum(allocated.map(({ allocatedDiscount }) => allocatedDiscount)).equals(discount)
    || !sum(allocated.map(({ allocatedCharges }) => allocatedCharges)).equals(additionalCharges)
    || !sum(allocated.map(({ landedLineTotal }) => landedLineTotal)).equals(total)
  ) {
    throw new PurchaseCostAllocationError("Purchase cost allocations do not reconcile.");
  }
  return { subtotal, total, lines: allocated };
}
