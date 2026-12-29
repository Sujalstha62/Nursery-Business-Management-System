import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  transaction: vi.fn(),
  txCreate: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    auditLog: { create: mocks.create },
    $transaction: mocks.transaction,
  },
}));

import { withAuditedTenantTransaction, writeAuditLog } from "./audit";
import type { AuthContext } from "./auth/context";

describe("audit foundation", () => {
  beforeEach(() => vi.clearAllMocks());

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

  it("writes the audit row through the supplied transaction client", async () => {
    const context: AuthContext = {
      userId: "user-1",
      email: "owner@example.com",
      businessId: "business-1",
      businessName: "Test",
      branchIds: new Set(["branch-a"]),
      permissions: new Set(["employees.manage"]),
    };
    mocks.txCreate.mockResolvedValue({ id: "audit-transaction" });
    mocks.transaction.mockImplementation(async (callback) =>
      callback({ auditLog: { create: mocks.txCreate } }),
    );

    await withAuditedTenantTransaction(context, async (_tx, audit) => {
      await audit({
        action: "employee.update",
        entityType: "user_profile",
        entityId: "00000000-0000-0000-0000-000000000001",
        branchId: "branch-a",
      });
    });

    expect(mocks.txCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        businessId: context.businessId,
        actorId: context.userId,
        branchId: "branch-a",
      }),
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
