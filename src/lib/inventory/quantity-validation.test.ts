import { describe, expect, it } from "vitest";
import { positiveWholeQuantitySchema, wholeQuantitySchema } from "./quantity-validation";

describe("whole inventory quantities", () => {
  it.each(["1.5", "0.25", "2.001"])("rejects fractional quantity %s", (value) => {
    expect(wholeQuantitySchema.safeParse(value).success).toBe(false);
    expect(positiveWholeQuantitySchema.safeParse(value).success).toBe(false);
  });

  it("accepts whole quantities and permits zero only for non-positive-constrained fields", () => {
    expect(wholeQuantitySchema.safeParse("0").success).toBe(true);
    expect(wholeQuantitySchema.safeParse("17").success).toBe(true);
    expect(positiveWholeQuantitySchema.safeParse("0").success).toBe(false);
    expect(positiveWholeQuantitySchema.safeParse("17").success).toBe(true);
  });
});
