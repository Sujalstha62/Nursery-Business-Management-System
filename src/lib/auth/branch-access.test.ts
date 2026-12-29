import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: { branch: { findMany: mocks.findMany } },
}));

import { resolveBranchAccess } from "./branch-access";

describe("branch access resolution", () => {
  beforeEach(() => mocks.findMany.mockReset());

  it("gives owners every currently active branch, including newly created branches", async () => {
    mocks.findMany.mockResolvedValue([
      { id: "branch-a" },
      { id: "branch-b" },
      { id: "branch-c-created-later" },
    ]);
    const allowed = await resolveBranchAccess("business-1", true, ["branch-a"]);
    expect([...allowed]).toEqual(["branch-a", "branch-b", "branch-c-created-later"]);
    expect(mocks.findMany).toHaveBeenCalledWith({
      where: { businessId: "business-1", isActive: true },
      select: { id: true },
    });
  });

  it("keeps non-owners limited to active assigned branch IDs", async () => {
    const allowed = await resolveBranchAccess("business-1", false, ["branch-a"]);
    expect([...allowed]).toEqual(["branch-a"]);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });
});
