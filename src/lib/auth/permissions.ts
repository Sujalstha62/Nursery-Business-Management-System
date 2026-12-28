import { prisma } from "@/lib/prisma";

export type PermissionKey =
  | "purchases.view"
  | "purchases.create"
  | "purchases.approve"
  | "purchases.edit"
  | "sales.record"
  | "finance.view"
  | "expenses.record"
  | "employees.manage"
  | "stock.adjust"
  | "reports.view";

export async function getUserPermissions(userId: string, businessId: string) {
  const assignments = await prisma.userRole.findMany({
    where: { userId, businessId },
    select: {
      role: {
        select: {
          rolePermissions: {
            select: { permission: { select: { key: true } } },
          },
        },
      },
    },
  });

  return new Set(
    assignments.flatMap((assignment) =>
      assignment.role.rolePermissions.map(({ permission }) => permission.key),
    ),
  );
}

export async function hasPermission(
  userId: string,
  businessId: string,
  permission: PermissionKey,
) {
  const permissions = await getUserPermissions(userId, businessId);
  return permissions.has(permission);
}
