import { Prisma } from "@prisma/client";
import type { AuthContext } from "@/lib/auth/context";
import { requirePermission } from "@/lib/auth/context";
import { writeAuditLog } from "@/lib/audit";

type Transaction = Prisma.TransactionClient;

export async function recordVariantPriceChange(
  tx: Transaction,
  context: AuthContext,
  input: {
    productId: string;
    variantId: string;
    previousPrice: Prisma.Decimal;
    newPrice: Prisma.Decimal;
    reason?: string;
  },
) {
  if (input.previousPrice.equals(input.newPrice)) return null;
  requirePermission(context, "products.price.change");

  const reason = input.reason?.trim() || null;
  const history = await tx.variantPriceHistory.create({
    data: {
      businessId: context.businessId,
      productId: input.productId,
      variantId: input.variantId,
      actorId: context.userId,
      previousSellingPrice: input.previousPrice,
      newSellingPrice: input.newPrice,
      reason,
    },
  });
  await writeAuditLog(context, {
    action: "products.price.change",
    entityType: "product_variant",
    entityId: input.variantId,
    metadata: {
      historyId: history.id,
      previousSellingPrice: input.previousPrice.toString(),
      newSellingPrice: input.newPrice.toString(),
      reason,
    },
  }, tx);
  return history;
}
