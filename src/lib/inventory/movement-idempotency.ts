import type { InventoryMovement, Prisma } from "@prisma/client";

export type MovementReplayInput = {
  branchId: string;
  productId: string;
  variantId: string;
  actorId: string;
  type: InventoryMovement["type"];
  quantityChange: number;
  unitCost?: Prisma.Decimal;
  sourceType: string;
  sourceId: string;
  originalAt: Date;
  reason: string;
};

type ExistingMovement = Pick<
  InventoryMovement,
  | "branchId"
  | "productId"
  | "variantId"
  | "actorId"
  | "type"
  | "quantityChange"
  | "unitCost"
  | "sourceType"
  | "sourceId"
  | "originalAt"
  | "reason"
>;

export class InventoryIdempotencyConflictError extends Error {
  constructor() {
    super("Idempotency key was already used for a different inventory operation.");
    this.name = "InventoryIdempotencyConflictError";
  }
}

function sameUnitCost(existing: Prisma.Decimal | null, requested: Prisma.Decimal | undefined) {
  if (existing === null || requested === undefined) return existing === null && requested === undefined;
  return existing.equals(requested);
}

export function assertMatchingMovementReplay(
  existing: ExistingMovement,
  request: MovementReplayInput,
) {
  const matches =
    existing.branchId === request.branchId
    && existing.productId === request.productId
    && existing.variantId === request.variantId
    && existing.actorId === request.actorId
    && existing.type === request.type
    && existing.quantityChange === request.quantityChange
    && sameUnitCost(existing.unitCost, request.unitCost)
    && existing.sourceType === request.sourceType
    && existing.sourceId === request.sourceId
    && existing.originalAt.getTime() === request.originalAt.getTime()
    && existing.reason === request.reason.trim();
  if (!matches) throw new InventoryIdempotencyConflictError();
}
