import { prisma } from "@/lib/prisma";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PermissionKey } from "@/lib/auth/permissions";
import { resolveBranchAccess } from "@/lib/auth/branch-access";

export class AuthError extends Error {}
export class UnauthenticatedError extends AuthError {}
export class MissingProfileError extends AuthError {}
export class InactiveAccountError extends AuthError {}
export class ForbiddenError extends AuthError {}

export type AuthContext = {
  userId: string;
  email: string | null;
  businessId: string;
  businessName: string;
  branchIds: Set<string>;
  permissions: Set<string>;
};

export async function requireAuthContext(branchId?: string): Promise<AuthContext> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new UnauthenticatedError("Unauthenticated");

  const profile = await prisma.userProfile.findUnique({
    where: { id: data.user.id },
    include: {
      business: true,
      branches: { include: { branch: true } },
      roles: {
        include: {
          role: { include: { rolePermissions: { include: { permission: true } } } },
        },
      },
    },
  });

  if (!profile) throw new MissingProfileError("Employee profile not found");
  if (!profile.isActive || !profile.business.isActive) {
    throw new InactiveAccountError("Employee or business is inactive");
  }

  const isOwner = profile.roles.some(({ role }) => role.key === "owner");
  const branchIds = await resolveBranchAccess(
    profile.businessId,
    isOwner,
    profile.branches
      .filter(({ branch }) => branch.isActive)
      .map(({ branchId: assignedBranchId }) => assignedBranchId),
  );

  if (branchId && !branchIds.has(branchId)) {
    throw new ForbiddenError("User is not assigned to this branch");
  }

  const permissions = new Set(
    profile.roles.flatMap(({ role }) =>
      role.rolePermissions.map(({ permission }) => permission.key),
    ),
  );

  return {
    userId: data.user.id,
    email: data.user.email ?? null,
    businessId: profile.businessId,
    businessName: profile.business.name,
    branchIds,
    permissions,
  };
}

export function requirePermission(context: AuthContext, permission: PermissionKey) {
  if (!context.permissions.has(permission)) {
    throw new ForbiddenError("Permission denied");
  }
  return context;
}

export function requireBranch(context: AuthContext, branchId: string) {
  if (!context.branchIds.has(branchId)) {
    throw new ForbiddenError("Branch access denied");
  }
  return context;
}
