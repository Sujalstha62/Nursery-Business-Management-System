import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("database security migration", () => {
  const migration = readFileSync(
    join(process.cwd(), "prisma/migrations/20261229000000_security_remediation/migration.sql"),
    "utf8",
  );
  const finalMigration = readFileSync(
    join(process.cwd(), "prisma/migrations/20261229000001_final_hardening/migration.sql"),
    "utf8",
  );
  const inventoryMigration = readFileSync(
    join(process.cwd(), "prisma/migrations/20261229000002_catalogue_inventory/migration.sql"),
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
    expect(finalMigration).toContain("reserve_business_owner");
    expect(finalMigration).toContain("business_owner_setup");
  });

  it("ties employee profiles to Supabase Auth identities", () => {
    expect(finalMigration).toContain("user_profiles_auth_user_fk");
    expect(finalMigration).toContain("REFERENCES auth.users(id) ON DELETE CASCADE");
    expect(finalMigration).toContain("prevent_direct_profile_delete");
  });

  it("provides database-backed setup rate limiting", () => {
    expect(finalMigration).toContain("owner_setup_rate_limits");
  });

  it("blocks access to inactive branches in RLS", () => {
    expect(finalMigration).toContain("branch.is_active");
    expect(migration).toContain("can_access_branch");
  });

  it("adds tenant-composite catalogue and inventory constraints with branch RLS", () => {
    expect(inventoryMigration).toContain("products_category_tenant_fk");
    expect(inventoryMigration).toContain("product_variants_product_tenant_fk");
    expect(inventoryMigration).toContain("inventory_movements_variant_product_tenant_fk");
    expect(inventoryMigration).toContain("inventory_balances_branch_tenant_fk");
    expect(inventoryMigration).toContain("public.can_access_branch");
    expect(inventoryMigration).toContain("product_variants_business_id_sku_case_insensitive_key");
    expect(inventoryMigration).toContain("inventory_movements_are_immutable");
    expect(inventoryMigration).toContain("tenant_product_image_upload");
    expect(inventoryMigration).toContain("can_manage_product_images");
  });

  it("seeds universal categories and inventory permissions for new businesses", () => {
    expect(inventoryMigration).toContain("seed_product_categories_after_business_insert");
    expect(inventoryMigration).toContain("'Soil and Growing Media'");
    expect(inventoryMigration).toContain("'inventory.stocktake.approve'");
    expect(inventoryMigration).toContain("grant_inventory_permissions_to_new_owner_role");
  });
});
