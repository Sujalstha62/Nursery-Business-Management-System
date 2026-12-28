import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("database security migration", () => {
  const migration = readFileSync(
    join(process.cwd(), "prisma/migrations/20261229000000_security_remediation/migration.sql"),
    "utf8",
  );

  it("contains composite tenant foreign keys", () => {
    expect(migration).toContain("role_permissions_role_tenant_fk");
    expect(migration).toContain("user_roles_role_tenant_fk");
    expect(migration).toContain("user_branch_assignments_branch_tenant_fk");
  });

  it("contains active-user RLS and branch assignment checks", () => {
    expect(migration).toContain("is_active_tenant_member");
    expect(migration).toContain("can_access_branch");
  });

  it("contains an owner uniqueness trigger", () => {
    expect(migration).toContain("enforce_single_owner");
  });
});
