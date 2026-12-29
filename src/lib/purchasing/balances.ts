import { Prisma } from "@prisma/client";

export function calculateOutstandingAmount(
  originalAmount: Prisma.Decimal,
  allocations: Array<{ amount: Prisma.Decimal; isReversed: boolean }>,
) {
  const paid = allocations.reduce((sum, allocation) => {
    if (allocation.amount.isNegative() || allocation.amount.isZero()) {
      throw new Error("Payment allocations must be positive.");
    }
    return allocation.isReversed ? sum : sum.plus(allocation.amount);
  }, new Prisma.Decimal(0));
  if (originalAmount.isNegative() || paid.greaterThan(originalAmount)) {
    throw new Error("Payment history exceeds the original payable.");
  }
  return originalAmount.minus(paid);
}
