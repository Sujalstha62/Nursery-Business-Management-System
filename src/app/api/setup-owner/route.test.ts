import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  consumeAttempt: vi.fn(),
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  transaction: vi.fn(),
  ownerSetup: vi.fn(),
  role: vi.fn(),
  branches: vi.fn(),
  profile: vi.fn(),
  userRole: vi.fn(),
  assignments: vi.fn(),
}));

vi.mock("@/lib/auth/setup-rate-limit", () => ({
  consumeOwnerSetupAttempt: mocks.consumeAttempt,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: { admin: { createUser: mocks.createUser, deleteUser: mocks.deleteUser } },
  })),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { $transaction: mocks.transaction },
}));

import { POST } from "./route";

describe("owner setup endpoint guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key-placeholder";
    process.env.OWNER_SETUP_TOKEN = "a".repeat(48);
    mocks.consumeAttempt.mockResolvedValue(true);
    mocks.transaction.mockImplementation(async (callback) => callback({
      $queryRaw: vi.fn(),
      businessOwnerSetup: { findUnique: mocks.ownerSetup },
      role: { findUnique: mocks.role },
      branch: { findMany: mocks.branches },
      userProfile: { create: mocks.profile },
      userRole: { create: mocks.userRole },
      userBranchAssignment: { createMany: mocks.assignments },
    }));
    mocks.ownerSetup.mockResolvedValue(null);
    mocks.role.mockResolvedValue({ id: "owner-role" });
    mocks.branches.mockResolvedValue([{ id: "branch-a" }, { id: "branch-b" }]);
    mocks.profile.mockResolvedValue({});
    mocks.userRole.mockResolvedValue({});
    mocks.assignments.mockResolvedValue({});
    mocks.createUser.mockResolvedValue({ data: { user: { id: "auth-user-1" } }, error: null });
    mocks.deleteUser.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.OWNER_SETUP_TOKEN;
  });

  it("fails safely when server setup configuration is incomplete", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const response = await POST(new NextRequest("http://localhost/api/setup-owner", {
      method: "POST",
      body: "{}",
    }));
    expect(response.status).toBe(503);
    expect(mocks.consumeAttempt).not.toHaveBeenCalled();
  });

  it("rate limits repeated public setup requests before creating Auth users", async () => {
    mocks.consumeAttempt.mockResolvedValue(false);
    const response = await POST(new NextRequest("http://localhost/api/setup-owner", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "192.0.2.10" },
      body: JSON.stringify({
        setupToken: "a".repeat(48),
        email: "owner@example.com",
        password: "a-secure-password",
        firstName: "Owner",
        lastName: "Account",
      }),
    }));
    expect(response.status).toBe(429);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it("rejects setup after the persistent owner record exists", async () => {
    mocks.ownerSetup.mockResolvedValue({ businessId: "business-1" });
    const response = await POST(new NextRequest("http://localhost/api/setup-owner", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        setupToken: "a".repeat(48),
        email: "owner@example.com",
        password: "a-secure-password",
        firstName: "Owner",
        lastName: "Account",
      }),
    }));
    expect(response.status).toBe(409);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it("logs a failed Auth cleanup without exposing internal details", async () => {
    mocks.userRole.mockRejectedValue(new Error("database connection string must not leak"));
    mocks.deleteUser.mockResolvedValue({ error: { status: 503 } });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await POST(new NextRequest("http://localhost/api/setup-owner", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        setupToken: "a".repeat(48),
        email: "owner@example.com",
        password: "a-secure-password",
        firstName: "Owner",
        lastName: "Account",
      }),
    }));

    expect(response.status).toBe(500);
    expect(await response.json()).not.toHaveProperty("details");
    expect(log).toHaveBeenCalledWith("owner_setup_auth_cleanup_failed", { status: 503 });
    expect(mocks.deleteUser).toHaveBeenCalledWith("auth-user-1");
    log.mockRestore();
  });
});
