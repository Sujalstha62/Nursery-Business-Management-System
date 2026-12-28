import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: { auditLog: { create: mocks.create } },
}));

import { writeAuditLog } from "./audit";
import type { AuthContext } from "./auth/context";

describe("audit foundation", () => {
  it("rejects audit writes for a branch outside the authenticated tenant context", async () => {
    const context: AuthContext = {
      userId: "user-1",
      email: "owner@example.com",
      businessId: "business-1",
      businessName: "Test",
      branchIds: new Set(["branch-a"]),
      permissions: new Set(["employees.manage"]),
    };
    await expect(writeAuditLog(context, {
      action: "employee.update",
      entityType: "user_profile",
      entityId: "00000000-0000-0000-0000-000000000001",
      branchId: "branch-b",
    })).rejects.toThrow("Audit branch is outside");
  });

  it("writes an audit record with the server-derived actor and business", async () => {
    const context: AuthContext = {
      userId: "user-1",
      email: "owner@example.com",
      businessId: "business-1",
      businessName: "Test",
      branchIds: new Set(["branch-a"]),
      permissions: new Set(["employees.manage"]),
    };
    mocks.create.mockResolvedValue({ id: "audit-1" });
    await writeAuditLog(context, {
      action: "employee.update",
      entityType: "user_profile",
      entityId: "00000000-0000-0000-0000-000000000001",
      branchId: "branch-a",
    });
    expect(mocks.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        businessId: "business-1",
        actorId: "user-1",
        branchId: "branch-a",
      }),
    });
  });
});
