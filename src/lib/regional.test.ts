import { describe, expect, it } from "vitest";
import { DEFAULT_REGIONAL_SETTINGS, formatCurrency, formatDate } from "./regional";

describe("regional settings", () => {
  it("uses Nepal regional defaults", () => {
    expect(DEFAULT_REGIONAL_SETTINGS).toEqual({
      locale: "en-NP",
      currency: "NPR",
      timezone: "Asia/Kathmandu",
    });
  });

  it("formats currency and dates for the configured region", () => {
    expect(formatCurrency(1250)).toContain("1,250");
    expect(formatDate(new Date("2026-12-28T12:00:00Z"))).toContain("2026");
  });
});
