import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { calculateOutstandingAmount } from "./balances";

const decimal = (value: string) => new Prisma.Decimal(value);
const payment = (amount: string, isReversed = false) => ({
  amount: decimal(amount),
  isReversed,
});

describe("supplier payable balances", () => {
  it("calculates fully paid, partial, and multiple payments without floating-point math", () => {
    expect(calculateOutstandingAmount(decimal("100"), [payment("100")]).toFixed(4)).toBe("0.0000");
    expect(calculateOutstandingAmount(decimal("100"), [payment("40.125")]).toFixed(4)).toBe("59.8750");
    expect(calculateOutstandingAmount(
      decimal("100"),
      [payment("25.2500"), payment("34.7500")],
    ).toFixed(4)).toBe("40.0000");
  });

  it("restores outstanding balance after a payment reversal", () => {
    expect(calculateOutstandingAmount(
      decimal("100"),
      [payment("35", true), payment("25")],
    ).toFixed(4)).toBe("75.0000");
  });

  it("rejects allocation history exceeding the original payable", () => {
    expect(() => calculateOutstandingAmount(decimal("10"), [payment("10.0001")]))
      .toThrow(/exceeds the original payable/i);
  });
});
