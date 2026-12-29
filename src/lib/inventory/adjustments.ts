import type { StockAdjustmentReason } from "@prisma/client";

const LOSS_REASONS = new Set<StockAdjustmentReason>([
  "DAMAGED",
  "DEAD",
  "ROTTEN",
  "MISSING",
  "UNSUITABLE_FOR_SALE",
]);

export function adjustmentDirectionError(
  reason: StockAdjustmentReason,
  direction: "increase" | "decrease",
  customReason?: string,
) {
  if (LOSS_REASONS.has(reason) && direction !== "decrease") {
    return "Loss reasons can only decrease stock.";
  }
  if (direction === "increase" && reason !== "STOCKTAKING" && reason !== "OTHER") {
    return "Stock increases require a stocktaking or other correction reason.";
  }
  if (reason === "OTHER" && !customReason?.trim()) {
    return "A custom explanation is required for an Other adjustment.";
  }
  return null;
}
