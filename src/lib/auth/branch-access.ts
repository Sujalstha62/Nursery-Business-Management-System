import { prisma } from "@/lib/prisma";

export async function resolveBranchAccess(
  businessId: string,
  isOwner: boolean,
  assignedBranchIds: string[],
) {
  if (!isOwner) return new Set(assignedBranchIds);

  const activeBranches = await prisma.branch.findMany({
    where: { businessId, isActive: true },
    select: { id: true },
  });
  return new Set(activeBranches.map(({ id }) => id));
}
