import { prisma } from "@/lib/prisma";
import { requireBranch, type AuthContext } from "@/lib/auth/context";
import type { Prisma } from "@prisma/client";

export type TenantScope = Readonly<{
  businessId: string;
  branchId?: string;
}>;

export function tenantScope(context: AuthContext): TenantScope {
  return { businessId: context.businessId };
}

export function tenantWhere<T extends Record<string, unknown>>(
  context: AuthContext,
  where: T,
) {
  const filters = { ...where };
  delete filters.businessId;
  delete filters.branchId;
  return { ...filters, ...tenantScope(context) };
}

export function branchTenantWhere<T extends Record<string, unknown>>(
  context: AuthContext,
  branchId: string,
  where: T,
) {
  requireBranch(context, branchId);
  return { ...where, businessId: context.businessId, branchId };
}

export async function findAccessibleBranches(context: AuthContext) {
  return prisma.branch.findMany({
    where: tenantWhere(
      context,
      { isActive: true, id: { in: [...context.branchIds] } },
    ),
    orderBy: { code: "asc" },
  });
}

export async function withTenantTransaction<T>(
  context: AuthContext,
  operation: (
    tx: Prisma.TransactionClient,
    scope: {
      business: () => TenantScope;
      branch: (branchId: string) => TenantScope;
    },
  ) => Promise<T>,
) {
  return prisma.$transaction((tx) =>
    operation(tx, {
      business: () => tenantScope(context),
      branch: (branchId) => ({
        ...branchTenantWhere(context, branchId, {}),
      }),
    }),
  );
}
