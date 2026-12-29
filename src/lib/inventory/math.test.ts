import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { addInventoryCost, reduceCostedQuantity, weightedAverageCost } from "./math";

const decimal = (value: string) => new Prisma.Decimal(value);

describe("inventory cost calculations", () => {
  it("uses decimal weighted-average arithmetic and rounds to four places", () => {
    const result = weightedAverageCost(4, decimal("2.5"), 2, decimal("5"));

    expect(result.costedQuantity).toBe(6);
    expect(result.averageCost?.toString()).toBe("3.3333");
  });

  it("does not assign a zero cost to unrecorded production", () => {
    const previousAverage = decimal("12.3456");
    const result = addInventoryCost(3, previousAverage, 8);

    expect(result.costedQuantity).toBe(3);
    expect(result.averageCost).toBe(previousAverage);
  });

  it("keeps costed quantities whole while drawing down unrecorded-cost stock first", () => {
    expect(reduceCostedQuantity(10, 5, 2)).toBe(5);
    expect(reduceCostedQuantity(10, 5, 7)).toBe(3);
    expect(reduceCostedQuantity(2, 1, 2)).toBe(0);
  });
});
