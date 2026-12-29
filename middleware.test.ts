import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getUser = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: { getUser },
  })),
}));

import { proxy } from "./proxy";

describe("route middleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  });

  it("fails closed with 503 when Supabase configuration is missing", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    const response = await proxy(new NextRequest("http://localhost/dashboard"));
    expect(response.status).toBe(503);
  });

  it("redirects unauthenticated protected route requests to login", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "publishable-test";
    getUser.mockResolvedValue({ data: { user: null } });
    const response = await proxy(new NextRequest("http://localhost/dashboard"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
  });

  it("does not make unrecognized auth routes public", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "publishable-test";
    getUser.mockResolvedValue({ data: { user: null } });
    const response = await proxy(new NextRequest("http://localhost/auth/private"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
  });

  it("allows unauthenticated requests to reach the token-protected owner setup endpoint", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "publishable-test";
    getUser.mockResolvedValue({ data: { user: null } });
    const response = await proxy(new NextRequest("http://localhost/api/setup-owner", {
      method: "POST",
    }));
    expect(response.status).toBe(200);
  });

  it("allows an authenticated request to continue", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "publishable-test";
    getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    const response = await proxy(new NextRequest("http://localhost/dashboard"));
    expect(response.status).toBe(200);
  });
});
