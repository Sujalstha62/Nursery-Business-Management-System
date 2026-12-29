import type { AuthContext } from "@/lib/auth/context";

export type PermissionKey = string;

export function getUserPermissions(context: AuthContext) {
  return context.permissions;
}

export function hasPermission(context: AuthContext, permission: PermissionKey) {
  return context.permissions.has(permission);
}
