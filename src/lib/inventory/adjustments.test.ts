import { describe, expect, it } from "vitest";
import { adjustmentDirectionError } from "./adjustments";

describe("stock adjustment direction", () => {
  it.each(["DAMAGED", "DEAD", "ROTTEN", "MISSING", "UNSUITABLE_FOR_SALE"] as const)(
    "only permits %s adjustments to decrease stock",
    (reason) => {
      expect(adjustmentDirectionError(reason, "decrease")).toBeNull();
      expect(adjustmentDirectionError(reason, "increase")).toBeTruthy();
    },
  );

  it("allows approved correction increases but requires an explanation for Other", () => {
    expect(adjustmentDirectionError("STOCKTAKING", "increase")).toBeNull();
    expect(adjustmentDirectionError("OTHER", "increase")).toBeTruthy();
    expect(adjustmentDirectionError("OTHER", "increase", "Found on shelf")).toBeNull();
  });
});
