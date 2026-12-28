import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { AuthContext } from "@/lib/auth/context";

export type AuditInput = {
  action: string;
  entityType: string;
  entityId: string;
  branchId?: string;
  metadata?: Prisma.InputJsonObject;
};

export async function writeAuditLog(context: AuthContext, input: AuditInput) {
  if (!input.action || !input.entityType || !input.entityId) {
    throw new Error("Invalid audit record");
  }
  if (input.branchId && !context.branchIds.has(input.branchId)) {
    throw new Error("Audit branch is outside the authenticated branch scope");
  }

  return prisma.auditLog.create({
    data: {
      businessId: context.businessId,
      actorId: context.userId,
      branchId: input.branchId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: input.metadata ?? {},
    },
  });
}
