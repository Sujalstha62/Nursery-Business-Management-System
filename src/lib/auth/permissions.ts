import type { AuthContext } from "@/lib/auth/context";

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

export function getUserPermissions(context: AuthContext) {
  return context.permissions;
}

export function hasPermission(context: AuthContext, permission: PermissionKey) {
  return context.permissions.has(permission);
}
