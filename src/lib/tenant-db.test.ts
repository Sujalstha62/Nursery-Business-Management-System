import { describe, expect, it } from "vitest";
import { branchTenantWhere, tenantScope, tenantWhere } from "./tenant-db";
import type { AuthContext } from "@/lib/auth/context";

const context: AuthContext = {
  userId: "verified-user",
  email: null,
  businessId: "trusted-business",
  businessName: "Test business",
  branchIds: new Set(["assigned-branch"]),
  permissions: new Set(),
};

describe("tenant-scoped database helpers", () => {
  it("overrides any caller-supplied business and branch values", () => {
    expect(tenantWhere(context, {
      businessId: "attacker-business",
      branchId: "attacker-branch",
      active: true,
    })).toEqual({
      businessId: "trusted-business",
      active: true,
    });
  });

  it("overrides caller tenant and branch values on branch-scoped queries", () => {
    expect(branchTenantWhere(context, "assigned-branch", {
      businessId: "attacker-business",
      branchId: "attacker-branch",
    })).toEqual({
      businessId: "trusted-business",
      branchId: "assigned-branch",
    });
  });

  it("rejects a branch not assigned in trusted server context", () => {
    expect(() => branchTenantWhere(context, "another-branch", {})).toThrow("Branch access denied");
  });

  it("creates a tenant-only scope from trusted context", () => {
    expect(tenantScope(context)).toEqual({ businessId: "trusted-business" });
  });
});
