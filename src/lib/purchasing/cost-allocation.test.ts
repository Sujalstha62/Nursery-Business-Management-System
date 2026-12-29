import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { allocatePurchaseCosts } from "./cost-allocation";

const decimal = (value: string) => new Prisma.Decimal(value);

describe("purchase landed-cost allocation", () => {
  it("allocates discounts and charges proportionally and reconciles every 0.0001 NPR", () => {
    const result = allocatePurchaseCosts(
      [
        { quantity: 2, unitRate: decimal("10.0000") },
        { quantity: 1, unitRate: decimal("30.0000") },
      ],
      decimal("1.0000"),
      decimal("2.0000"),
    );

    expect(result.subtotal.toFixed(4)).toBe("50.0000");
    expect(result.total.toFixed(4)).toBe("51.0000");
    expect(result.lines.map((line) => line.allocatedDiscount.toFixed(4))).toEqual([
      "0.4000",
      "0.6000",
    ]);
    expect(result.lines.map((line) => line.allocatedCharges.toFixed(4))).toEqual([
      "0.8000",
      "1.2000",
    ]);
    expect(result.lines.reduce(
      (total, line) => total.plus(line.landedLineTotal),
      decimal("0"),
    ).toFixed(4)).toBe("51.0000");
  });

  it("allocates charges evenly by line when every line is free", () => {
    const result = allocatePurchaseCosts(
      [
        { quantity: 3, unitRate: decimal("0") },
        { quantity: 1, unitRate: decimal("0") },
      ],
      decimal("0"),
      decimal("0.0001"),
    );

    expect(result.lines.map((line) => line.allocatedCharges.toFixed(4))).toEqual([
      "0.0001",
      "0.0000",
    ]);
    expect(result.total.toFixed(4)).toBe("0.0001");
  });

  it("breaks equal fractional allocation ties by input line order", () => {
    const result = allocatePurchaseCosts(
      [
        { quantity: 1, unitRate: decimal("1") },
        { quantity: 1, unitRate: decimal("1") },
        { quantity: 1, unitRate: decimal("1") },
      ],
      decimal("0.0001"),
      decimal("0"),
    );

    expect(result.lines.map((line) => line.allocatedDiscount.toFixed(4))).toEqual([
      "0.0001",
      "0.0000",
      "0.0000",
    ]);
  });

  it("rejects discounts above subtotal, negative money, and fractional quantities", () => {
    expect(() => allocatePurchaseCosts(
      [{ quantity: 1, unitRate: decimal("10") }],
      decimal("10.0001"),
      decimal("0"),
    )).toThrow(/discount cannot exceed/i);
    expect(() => allocatePurchaseCosts(
      [{ quantity: 1.5, unitRate: decimal("10") }],
      decimal("0"),
      decimal("0"),
    )).toThrow(/whole numbers/i);
    expect(() => allocatePurchaseCosts(
      [{ quantity: 1, unitRate: decimal("10") }],
      decimal("0"),
      decimal("-1"),
    )).toThrow(/cannot be negative/i);
  });
});
