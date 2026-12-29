import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import type { AuthContext } from "@/lib/auth/context";
import {
  assertMatchingProductionReplay,
  type ProductionEntryInput,
} from "./production";
import { InventoryIdempotencyConflictError } from "./movement-idempotency";

const input: ProductionEntryInput = {
  branchId: "branch-a",
  productId: "product-a",
  variantId: "variant-a",
  quantityProduced: 5,
  productionDate: new Date("2026-12-29T00:00:00.000Z"),
  totalBatchCost: new Prisma.Decimal(10),
  remarks: "Production batch",
  idempotencyKey: "production-key",
};

const context: AuthContext = {
  userId: "employee-a",
  email: null,
  businessId: "business-a",
  businessName: "Test",
  branchIds: new Set([input.branchId]),
  permissions: new Set(["inventory.production.create"]),
};

const existing = {
  id: input.idempotencyKey,
  employeeId: context.userId,
  branchId: input.branchId,
  productId: input.productId,
  variantId: input.variantId,
  quantityProduced: input.quantityProduced,
  productionDate: input.productionDate,
  totalBatchCost: input.totalBatchCost,
  unitCost: new Prisma.Decimal(2),
  costStatus: "RECORDED" as const,
  remarks: input.remarks ?? null,
};

describe("production-entry idempotency", () => {
  it("accepts an exact replay associated with the idempotency key", () => {
    expect(() => assertMatchingProductionReplay(
      existing,
      context,
      input,
      new Prisma.Decimal(2),
    )).not.toThrow();
  });

  it.each([
    ["branch", { branchId: "branch-b" }],
    ["product", { productId: "product-b" }],
    ["variant", { variantId: "variant-b" }],
    ["quantity", { quantityProduced: 6 }],
    ["production date", { productionDate: new Date("2026-12-30T00:00:00.000Z") }],
    ["batch cost", { totalBatchCost: new Prisma.Decimal(11) }],
    ["remarks", { remarks: "Changed remarks" }],
    ["idempotency key", { idempotencyKey: "other-key" }],
  ])("rejects a replay with different %s", (_field, changed) => {
    const changedInput = { ...input, ...changed };
    const unitCost = changedInput.totalBatchCost === null
      ? undefined
      : changedInput.totalBatchCost
        .div(new Prisma.Decimal(changedInput.quantityProduced))
        .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
    expect(() => assertMatchingProductionReplay(
      existing,
      context,
      changedInput,
      unitCost,
    )).toThrow(InventoryIdempotencyConflictError);
  });

  it("rejects a replay from a different actor", () => {
    expect(() => assertMatchingProductionReplay(
      existing,
      { ...context, userId: "employee-b" },
      input,
      new Prisma.Decimal(2),
    )).toThrow(InventoryIdempotencyConflictError);
  });
});
