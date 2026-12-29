import { describe, expect, it } from "vitest";
import {
  assertMatchingMovementReplay,
  InventoryIdempotencyConflictError,
  type MovementReplayInput,
} from "./movement-idempotency";

const request: MovementReplayInput = {
  branchId: "branch-a",
  productId: "product-a",
  variantId: "variant-a",
  actorId: "user-a",
  type: "INTERNAL_PRODUCTION",
  quantityChange: 3,
  sourceType: "production_entry",
  sourceId: "source-a",
  originalAt: new Date("2026-12-29T00:00:00.000Z"),
  reason: "Internal production",
};

const prior = {
  branchId: request.branchId,
  productId: request.productId,
  variantId: request.variantId,
  actorId: request.actorId,
  type: request.type,
  quantityChange: request.quantityChange,
  unitCost: null,
  sourceType: request.sourceType,
  sourceId: request.sourceId,
  originalAt: request.originalAt,
  reason: request.reason,
};

describe("inventory movement idempotency", () => {
  it("accepts a replay of the same immutable movement request", () => {
    expect(() => assertMatchingMovementReplay(prior, request)).not.toThrow();
  });

  it.each([
    ["quantity", { quantityChange: 4 }],
    ["variant", { variantId: "variant-b" }],
    ["branch", { branchId: "branch-b" }],
    ["source", { sourceId: "source-b" }],
  ])("rejects a reused key with a different %s", (_field, changed) => {
    expect(() => assertMatchingMovementReplay(prior, { ...request, ...changed }))
      .toThrow(InventoryIdempotencyConflictError);
  });
});
