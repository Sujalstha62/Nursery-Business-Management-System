import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { addInventoryCost, reduceCostedQuantity, weightedAverageCost } from "./math";

const decimal = (value: string) => new Prisma.Decimal(value);

describe("inventory cost calculations", () => {
  it("uses decimal weighted-average arithmetic and rounds to four places", () => {
    const result = weightedAverageCost(decimal("4"), decimal("2.5"), decimal("2"), decimal("5"));

    expect(result.costedQuantity.toString()).toBe("6");
    expect(result.averageCost?.toString()).toBe("3.3333");
  });

  it("does not assign a zero cost to unrecorded production", () => {
    const previousAverage = decimal("12.3456");
    const result = addInventoryCost(decimal("3"), previousAverage, decimal("8"));

    expect(result.costedQuantity.toString()).toBe("3");
    expect(result.averageCost).toBe(previousAverage);
  });

  it("reduces the costed quantity proportionally when stock is lost", () => {
    expect(reduceCostedQuantity(decimal("10"), decimal("5"), decimal("2")).toString()).toBe("4");
    expect(reduceCostedQuantity(decimal("2"), decimal("1"), decimal("2")).toString()).toBe("0");
  });
});
