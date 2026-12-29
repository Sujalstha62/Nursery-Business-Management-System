import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  findUnique: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    userProfile: { findUnique: mocks.findUnique },
    branch: { findMany: mocks.findMany },
  },
}));

import {
  InactiveAccountError,
  MissingProfileError,
  requireAuthContext,
  requireBranch,
  requirePermission,
  UnauthenticatedError,
} from "./context";

describe("server-side authentication context", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("denies unauthenticated users", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: new Error("missing session") });
    await expect(requireAuthContext()).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it("denies authenticated users without profiles", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1", email: "a@example.com" } }, error: null });
    mocks.findUnique.mockResolvedValue(null);
    await expect(requireAuthContext()).rejects.toBeInstanceOf(MissingProfileError);
  });

  it("denies inactive users", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1", email: "a@example.com" } }, error: null });
    mocks.findUnique.mockResolvedValue({
      id: "user-1",
      businessId: "business-1",
      isActive: false,
      business: { id: "business-1", name: "Test", isActive: true },
      branches: [],
      roles: [],
    });
    await expect(requireAuthContext()).rejects.toBeInstanceOf(InactiveAccountError);
  });

  it("accepts active profiles and enforces cross-branch access", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1", email: "a@example.com" } }, error: null });
    mocks.findUnique.mockResolvedValue({
      id: "user-1",
      businessId: "business-1",
      isActive: true,
      business: { id: "business-1", name: "Test", isActive: true },
      branches: [{ branchId: "branch-a", branch: { id: "branch-a", isActive: true } }],
      roles: [{
        role: {
          rolePermissions: [{ permission: { key: "purchases.view" } }],
        },
      }],
    });

    const context = await requireAuthContext();
    expect(requireBranch(context, "branch-a")).toBe(context);
    expect(requirePermission(context, "purchases.view")).toBe(context);
    expect(() => requireBranch(context, "branch-b")).toThrow("Branch access denied");
  });

  it("denies permission not granted to the active user", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1", email: "a@example.com" } }, error: null });
    mocks.findUnique.mockResolvedValue({
      id: "user-1",
      businessId: "business-1",
      isActive: true,
      business: { id: "business-1", name: "Test", isActive: true },
      branches: [],
      roles: [],
    });
    const context = await requireAuthContext();
    expect(() => requirePermission(context, "purchases.view")).toThrow("Permission denied");
  });

  it("does not honor an assignment to an inactive branch", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: "user-1", email: "a@example.com" } },
      error: null,
    });
    mocks.findUnique.mockResolvedValue({
      id: "user-1",
      businessId: "business-1",
      isActive: true,
      business: { id: "business-1", name: "Test", isActive: true },
      branches: [{
        branchId: "closed-branch",
        branch: { id: "closed-branch", isActive: false },
      }],
      roles: [],
    });

    await expect(requireAuthContext("closed-branch")).rejects.toThrow("not assigned");
  });
});
