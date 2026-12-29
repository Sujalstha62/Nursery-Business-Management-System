CREATE TYPE "inventory_movement_type" AS ENUM (
  'OPENING_STOCK', 'PURCHASE_RECEIPT', 'SALE', 'CUSTOMER_RETURN', 'DAMAGED',
  'DEAD', 'ROTTEN', 'MISSING', 'INTERNAL_PRODUCTION', 'STOCK_ADJUSTMENT',
  'TRANSFER_DISPATCH', 'TRANSFER_RECEIPT', 'REVERSAL'
);
CREATE TYPE "stock_adjustment_reason" AS ENUM (
  'DAMAGED', 'DEAD', 'ROTTEN', 'MISSING', 'UNSUITABLE_FOR_SALE', 'STOCKTAKING', 'OTHER'
);
CREATE TYPE "inventory_workflow_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "production_cost_status" AS ENUM ('RECORDED', 'UNRECORDED');

CREATE TABLE "product_categories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "description" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("business_id", "id"),
  UNIQUE ("business_id", "name")
);
CREATE INDEX "product_categories_business_id_is_active_name_idx"
  ON "product_categories" ("business_id", "is_active", "name");
CREATE UNIQUE INDEX "product_categories_business_id_name_case_insensitive_key"
  ON "product_categories" ("business_id", lower("name"));

CREATE TABLE "products" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "category_id" uuid NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "image_url" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("business_id", "id"),
  CONSTRAINT "products_category_tenant_fk"
    FOREIGN KEY ("business_id", "category_id")
    REFERENCES "product_categories"("business_id", "id") ON DELETE RESTRICT
);
CREATE INDEX "products_business_id_category_id_is_active_idx"
  ON "products" ("business_id", "category_id", "is_active");
CREATE INDEX "products_business_id_name_idx" ON "products" ("business_id", "name");

CREATE TABLE "product_variants" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL,
  "sku" text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "image_url" text,
  "unit" text NOT NULL DEFAULT 'each',
  "purchase_cost" decimal(14,4),
  "selling_price" decimal(14,4) NOT NULL DEFAULT 0,
  "is_default" boolean NOT NULL DEFAULT false,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("business_id", "id"),
  UNIQUE ("business_id", "sku"),
  UNIQUE ("business_id", "product_id", "id"),
  CONSTRAINT "product_variants_product_tenant_fk"
    FOREIGN KEY ("business_id", "product_id")
    REFERENCES "products"("business_id", "id") ON DELETE RESTRICT
);
CREATE INDEX "product_variants_business_id_product_id_is_active_idx"
  ON "product_variants" ("business_id", "product_id", "is_active");
CREATE INDEX "product_variants_business_id_name_idx" ON "product_variants" ("business_id", "name");
CREATE UNIQUE INDEX "product_variants_business_id_sku_case_insensitive_key"
  ON "product_variants" ("business_id", lower("sku"));

CREATE TABLE "inventory_balances" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL,
  "variant_id" uuid NOT NULL,
  "quantity" decimal(14,3) NOT NULL DEFAULT 0 CHECK ("quantity" >= 0),
  "low_stock_threshold" decimal(14,3) NOT NULL DEFAULT 0 CHECK ("low_stock_threshold" >= 0),
  "costed_quantity" decimal(14,3) NOT NULL DEFAULT 0 CHECK ("costed_quantity" >= 0 AND "costed_quantity" <= "quantity"),
  "average_cost" decimal(14,4),
  "last_movement_id" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("business_id", "branch_id", "variant_id"),
  CONSTRAINT "inventory_balances_branch_tenant_fk"
    FOREIGN KEY ("business_id", "branch_id")
    REFERENCES "branches"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "inventory_balances_variant_tenant_fk"
    FOREIGN KEY ("business_id", "variant_id")
    REFERENCES "product_variants"("business_id", "id") ON DELETE RESTRICT
);
CREATE INDEX "inventory_balances_business_id_branch_id_quantity_idx"
  ON "inventory_balances" ("business_id", "branch_id", "quantity");
CREATE INDEX "inventory_balances_business_id_variant_id_idx"
  ON "inventory_balances" ("business_id", "variant_id");

CREATE OR REPLACE FUNCTION public.create_inventory_balances_for_branch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  INSERT INTO public.inventory_balances (business_id, branch_id, variant_id)
  SELECT NEW.business_id, NEW.id, variant.id
  FROM public.product_variants variant
  WHERE variant.business_id = NEW.business_id
  ON CONFLICT (business_id, branch_id, variant_id) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.create_inventory_balances_for_branch() FROM PUBLIC;
CREATE TRIGGER create_inventory_balances_after_branch_insert
AFTER INSERT ON public.branches
FOR EACH ROW EXECUTE FUNCTION public.create_inventory_balances_for_branch();

CREATE OR REPLACE FUNCTION public.create_inventory_balances_for_variant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  INSERT INTO public.inventory_balances (business_id, branch_id, variant_id)
  SELECT NEW.business_id, branch.id, NEW.id
  FROM public.branches branch
  WHERE branch.business_id = NEW.business_id AND branch.is_active
  ON CONFLICT (business_id, branch_id, variant_id) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.create_inventory_balances_for_variant() FROM PUBLIC;
CREATE TRIGGER create_inventory_balances_after_variant_insert
AFTER INSERT ON public.product_variants
FOR EACH ROW EXECUTE FUNCTION public.create_inventory_balances_for_variant();

CREATE TABLE "inventory_movements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "variant_id" uuid NOT NULL,
  "actor_id" uuid NOT NULL,
  "type" "inventory_movement_type" NOT NULL,
  "quantity_change" decimal(14,3) NOT NULL CHECK ("quantity_change" <> 0),
  "previous_quantity" decimal(14,3) NOT NULL,
  "new_quantity" decimal(14,3) NOT NULL CHECK ("new_quantity" >= 0),
  "unit_cost" decimal(14,4),
  "source_type" text,
  "source_id" uuid,
  "idempotency_key" text NOT NULL,
  "original_at" timestamptz NOT NULL,
  "recorded_at" timestamptz NOT NULL DEFAULT now(),
  "reason" text NOT NULL CHECK (length(trim("reason")) > 0),
  UNIQUE ("business_id", "id"),
  UNIQUE ("business_id", "idempotency_key"),
  CONSTRAINT "inventory_movements_branch_tenant_fk"
    FOREIGN KEY ("business_id", "branch_id")
    REFERENCES "branches"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "inventory_movements_product_tenant_fk"
    FOREIGN KEY ("business_id", "product_id")
    REFERENCES "products"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "inventory_movements_variant_product_tenant_fk"
    FOREIGN KEY ("business_id", "product_id", "variant_id")
    REFERENCES "product_variants"("business_id", "product_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "inventory_movements_actor_tenant_fk"
    FOREIGN KEY ("business_id", "actor_id")
    REFERENCES "user_profiles"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "inventory_movements_quantity_consistency"
    CHECK ("previous_quantity" + "quantity_change" = "new_quantity"),
  CONSTRAINT "inventory_movements_positive_source_required"
    CHECK ("quantity_change" <= 0 OR ("source_type" IS NOT NULL AND "source_id" IS NOT NULL))
);
CREATE INDEX "inventory_movements_business_id_branch_id_recorded_at_idx"
  ON "inventory_movements" ("business_id", "branch_id", "recorded_at");
CREATE INDEX "inventory_movements_business_id_variant_id_recorded_at_idx"
  ON "inventory_movements" ("business_id", "variant_id", "recorded_at");
CREATE INDEX "inventory_movements_business_id_source_type_source_id_idx"
  ON "inventory_movements" ("business_id", "source_type", "source_id");

CREATE OR REPLACE FUNCTION public.require_movement_for_balance_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.quantity IS DISTINCT FROM OLD.quantity AND NOT EXISTS (
    SELECT 1
    FROM public.inventory_movements movement
    WHERE movement.business_id = NEW.business_id
      AND movement.id = NEW.last_movement_id
      AND movement.branch_id = NEW.branch_id
      AND movement.variant_id = NEW.variant_id
      AND movement.previous_quantity = OLD.quantity
      AND movement.new_quantity = NEW.quantity
  ) THEN
    RAISE EXCEPTION 'Every inventory balance change requires a matching stock movement';
  END IF;
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER inventory_balance_requires_movement
AFTER UPDATE OF "quantity" ON public.inventory_balances
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.require_movement_for_balance_change();

CREATE TABLE "stock_adjustments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "variant_id" uuid NOT NULL,
  "created_by_id" uuid NOT NULL,
  "approved_by_id" uuid,
  "movement_id" uuid,
  "quantity_change" decimal(14,3) NOT NULL CHECK ("quantity_change" <> 0),
  "reason" "stock_adjustment_reason" NOT NULL,
  "custom_reason" text,
  "remarks" text,
  "evidence_url" text,
  "status" "inventory_workflow_status" NOT NULL DEFAULT 'PENDING',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "approved_at" timestamptz,
  UNIQUE ("business_id", "id"),
  UNIQUE ("business_id", "movement_id"),
  CONSTRAINT "stock_adjustments_branch_tenant_fk"
    FOREIGN KEY ("business_id", "branch_id")
    REFERENCES "branches"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "stock_adjustments_variant_product_tenant_fk"
    FOREIGN KEY ("business_id", "product_id", "variant_id")
    REFERENCES "product_variants"("business_id", "product_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "stock_adjustments_creator_tenant_fk"
    FOREIGN KEY ("business_id", "created_by_id")
    REFERENCES "user_profiles"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "stock_adjustments_approver_tenant_fk"
    FOREIGN KEY ("business_id", "approved_by_id")
    REFERENCES "user_profiles"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "stock_adjustments_movement_tenant_fk"
    FOREIGN KEY ("business_id", "movement_id")
    REFERENCES "inventory_movements"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "stock_adjustments_other_reason"
    CHECK ("reason" <> 'OTHER' OR length(trim(coalesce("custom_reason", ''))) > 0)
);
CREATE INDEX "stock_adjustments_business_id_branch_id_status_created_at_idx"
  ON "stock_adjustments" ("business_id", "branch_id", "status", "created_at");

CREATE TABLE "stocktake_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL,
  "started_by_id" uuid NOT NULL,
  "approved_by_id" uuid,
  "status" "inventory_workflow_status" NOT NULL DEFAULT 'PENDING',
  "remarks" text,
  "started_at" timestamptz NOT NULL DEFAULT now(),
  "submitted_at" timestamptz,
  "approved_at" timestamptz,
  UNIQUE ("business_id", "id"),
  CONSTRAINT "stocktake_sessions_branch_tenant_fk"
    FOREIGN KEY ("business_id", "branch_id")
    REFERENCES "branches"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "stocktake_sessions_starter_tenant_fk"
    FOREIGN KEY ("business_id", "started_by_id")
    REFERENCES "user_profiles"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "stocktake_sessions_approver_tenant_fk"
    FOREIGN KEY ("business_id", "approved_by_id")
    REFERENCES "user_profiles"("business_id", "id") ON DELETE RESTRICT
);
CREATE INDEX "stocktake_sessions_business_id_branch_id_status_started_at_idx"
  ON "stocktake_sessions" ("business_id", "branch_id", "status", "started_at");

CREATE TABLE "stocktake_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "session_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "variant_id" uuid NOT NULL,
  "counted_by_id" uuid,
  "system_quantity" decimal(14,3) NOT NULL,
  "counted_quantity" decimal(14,3),
  "difference" decimal(14,3),
  "reason" text,
  "counted_at" timestamptz,
  UNIQUE ("business_id", "session_id", "variant_id"),
  CONSTRAINT "stocktake_lines_session_tenant_fk"
    FOREIGN KEY ("business_id", "session_id")
    REFERENCES "stocktake_sessions"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "stocktake_lines_variant_product_tenant_fk"
    FOREIGN KEY ("business_id", "product_id", "variant_id")
    REFERENCES "product_variants"("business_id", "product_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "stocktake_lines_counter_tenant_fk"
    FOREIGN KEY ("business_id", "counted_by_id")
    REFERENCES "user_profiles"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "stocktake_lines_count_consistency"
    CHECK (
      ("counted_quantity" IS NULL AND "difference" IS NULL)
      OR ("counted_quantity" >= 0 AND "difference" = "counted_quantity" - "system_quantity")
    )
);
CREATE INDEX "stocktake_lines_business_id_session_id_idx"
  ON "stocktake_lines" ("business_id", "session_id");

CREATE TABLE "production_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "variant_id" uuid NOT NULL,
  "employee_id" uuid NOT NULL,
  "movement_id" uuid NOT NULL,
  "quantity_produced" decimal(14,3) NOT NULL CHECK ("quantity_produced" > 0),
  "production_date" timestamptz NOT NULL,
  "total_batch_cost" decimal(14,4),
  "unit_cost" decimal(14,4),
  "cost_status" "production_cost_status" NOT NULL,
  "remarks" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("business_id", "id"),
  UNIQUE ("business_id", "movement_id"),
  CONSTRAINT "production_entries_branch_tenant_fk"
    FOREIGN KEY ("business_id", "branch_id")
    REFERENCES "branches"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "production_entries_variant_product_tenant_fk"
    FOREIGN KEY ("business_id", "product_id", "variant_id")
    REFERENCES "product_variants"("business_id", "product_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "production_entries_employee_tenant_fk"
    FOREIGN KEY ("business_id", "employee_id")
    REFERENCES "user_profiles"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "production_entries_movement_tenant_fk"
    FOREIGN KEY ("business_id", "movement_id")
    REFERENCES "inventory_movements"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "production_entries_cost_consistency"
    CHECK (
      ("cost_status" = 'RECORDED' AND "total_batch_cost" IS NOT NULL
        AND "unit_cost" IS NOT NULL AND "total_batch_cost" >= 0 AND "unit_cost" >= 0)
      OR ("cost_status" = 'UNRECORDED' AND "total_batch_cost" IS NULL AND "unit_cost" IS NULL)
    )
);
CREATE INDEX "production_entries_business_id_branch_id_production_date_idx"
  ON "production_entries" ("business_id", "branch_id", "production_date");

CREATE TABLE "variant_cost_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "branch_id" uuid,
  "variant_id" uuid NOT NULL,
  "source_type" text NOT NULL,
  "source_id" uuid,
  "quantity" decimal(14,3),
  "unit_cost" decimal(14,4),
  "recorded_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "variant_cost_history_branch_tenant_fk"
    FOREIGN KEY ("business_id", "branch_id")
    REFERENCES "branches"("business_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "variant_cost_history_variant_tenant_fk"
    FOREIGN KEY ("business_id", "variant_id")
    REFERENCES "product_variants"("business_id", "id") ON DELETE RESTRICT
);
CREATE INDEX "variant_cost_history_business_id_variant_id_recorded_at_idx"
  ON "variant_cost_history" ("business_id", "variant_id", "recorded_at");
CREATE INDEX "variant_cost_history_business_id_branch_id_recorded_at_idx"
  ON "variant_cost_history" ("business_id", "branch_id", "recorded_at");

ALTER TABLE "inventory_movements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inventory_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stocktake_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stocktake_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "variant_cost_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_variants" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "catalogue_tenant_read" ON "product_categories" FOR SELECT USING (
  public.is_active_tenant_member("business_id")
);
CREATE POLICY "products_tenant_read" ON "products" FOR SELECT USING (
  public.is_active_tenant_member("business_id")
);
CREATE POLICY "variants_tenant_read" ON "product_variants" FOR SELECT USING (
  public.is_active_tenant_member("business_id")
);
CREATE POLICY "balances_branch_read" ON "inventory_balances" FOR SELECT USING (
  public.can_access_branch("business_id", "branch_id")
);
CREATE POLICY "movements_branch_read" ON "inventory_movements" FOR SELECT USING (
  public.can_access_branch("business_id", "branch_id")
);
CREATE POLICY "adjustments_branch_read" ON "stock_adjustments" FOR SELECT USING (
  public.can_access_branch("business_id", "branch_id")
);
CREATE POLICY "stocktake_sessions_branch_read" ON "stocktake_sessions" FOR SELECT USING (
  public.can_access_branch("business_id", "branch_id")
);
CREATE POLICY "stocktake_lines_branch_read" ON "stocktake_lines" FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM "stocktake_sessions" session
    WHERE session."business_id" = "stocktake_lines"."business_id"
      AND session."id" = "stocktake_lines"."session_id"
      AND public.can_access_branch(session."business_id", session."branch_id")
  )
);
CREATE POLICY "production_branch_read" ON "production_entries" FOR SELECT USING (
  public.can_access_branch("business_id", "branch_id")
);
CREATE POLICY "cost_history_tenant_read" ON "variant_cost_history" FOR SELECT USING (
  public.is_active_tenant_member("business_id")
  AND ("branch_id" IS NULL OR public.can_access_branch("business_id", "branch_id"))
);

REVOKE ALL ON "product_categories", "products", "product_variants",
  "inventory_balances", "inventory_movements", "stock_adjustments",
  "stocktake_sessions", "stocktake_lines", "production_entries",
  "variant_cost_history" FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.seed_product_categories()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  INSERT INTO public.product_categories (business_id, name)
  VALUES
    (NEW.id, 'Plants'),
    (NEW.id, 'Pots and Planters'),
    (NEW.id, 'Fertilisers'),
    (NEW.id, 'Soil and Growing Media'),
    (NEW.id, 'Coco Peat'),
    (NEW.id, 'Seeds'),
    (NEW.id, 'Gardening Tools'),
    (NEW.id, 'Accessories'),
    (NEW.id, 'Other Materials')
  ON CONFLICT (business_id, name) DO NOTHING;
  INSERT INTO public.permissions (business_id, key, name, description)
  VALUES
    (NEW.id, 'products.view', 'View products', 'View the product catalogue.'),
    (NEW.id, 'products.view_price', 'View selling prices', 'View product selling prices.'),
    (NEW.id, 'products.create', 'Create products', 'Create products and variants.'),
    (NEW.id, 'products.edit', 'Edit products', 'Edit products, prices, costs, and status.'),
    (NEW.id, 'products.manage_categories', 'Manage product categories', 'Create and manage product categories.'),
    (NEW.id, 'inventory.view', 'View inventory', 'View stock quantities by accessible branch.'),
    (NEW.id, 'inventory.view_cost', 'View inventory costs', 'View purchase and average costs.'),
    (NEW.id, 'inventory.view_valuation', 'View inventory valuation', 'View inventory valuation.'),
    (NEW.id, 'inventory.adjust', 'Request stock adjustments', 'Submit stock adjustments for approval.'),
    (NEW.id, 'inventory.adjust.approve', 'Approve stock adjustments', 'Approve or reject stock adjustments.'),
    (NEW.id, 'inventory.stocktake', 'Conduct stocktaking', 'Start and submit stocktaking sessions.'),
    (NEW.id, 'inventory.stocktake.approve', 'Approve stocktaking', 'Approve or reject stocktaking sessions.'),
    (NEW.id, 'inventory.production.create', 'Record internal production', 'Record produced stock.'),
    (NEW.id, 'inventory.movements.view', 'View stock movements', 'View the permanent inventory movement ledger.'),
    (NEW.id, 'inventory.threshold.edit', 'Manage low-stock thresholds', 'Change branch-specific low-stock thresholds.')
  ON CONFLICT (business_id, key) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.seed_product_categories() FROM PUBLIC;
CREATE TRIGGER seed_product_categories_after_business_insert
AFTER INSERT ON public.businesses
FOR EACH ROW EXECUTE FUNCTION public.seed_product_categories();

INSERT INTO "product_categories" ("business_id", "name")
SELECT b."id", category."name"
FROM "businesses" b
CROSS JOIN (VALUES
  ('Plants'), ('Pots and Planters'), ('Fertilisers'), ('Soil and Growing Media'),
  ('Coco Peat'), ('Seeds'), ('Gardening Tools'), ('Accessories'), ('Other Materials')
) AS category("name")
ON CONFLICT ("business_id", "name") DO NOTHING;

INSERT INTO "permissions" ("business_id", "key", "name", "description")
SELECT b."id", permission."key", permission."name", permission."description"
FROM "businesses" b
CROSS JOIN (VALUES
  ('products.view', 'View products', 'View the product catalogue.'),
  ('products.view_price', 'View selling prices', 'View product selling prices.'),
  ('products.create', 'Create products', 'Create products and variants.'),
  ('products.edit', 'Edit products', 'Edit products, prices, costs, and status.'),
  ('products.manage_categories', 'Manage product categories', 'Create and manage product categories.'),
  ('inventory.view', 'View inventory', 'View stock quantities by accessible branch.'),
  ('inventory.view_cost', 'View inventory costs', 'View purchase and average costs.'),
  ('inventory.view_valuation', 'View inventory valuation', 'View inventory valuation.'),
  ('inventory.adjust', 'Request stock adjustments', 'Submit stock adjustments for approval.'),
  ('inventory.adjust.approve', 'Approve stock adjustments', 'Approve or reject stock adjustments.'),
  ('inventory.stocktake', 'Conduct stocktaking', 'Start and submit stocktaking sessions.'),
  ('inventory.stocktake.approve', 'Approve stocktaking', 'Approve or reject stocktaking sessions.'),
  ('inventory.production.create', 'Record internal production', 'Record produced stock.'),
  ('inventory.movements.view', 'View stock movements', 'View the permanent inventory movement ledger.'),
  ('inventory.threshold.edit', 'Manage low-stock thresholds', 'Change branch-specific low-stock thresholds.')
) AS permission("key", "name", "description")
ON CONFLICT ("business_id", "key") DO NOTHING;

INSERT INTO "role_permissions" ("business_id", "role_id", "permission_id")
SELECT role."business_id", role."id", permission."id"
FROM "roles" role
JOIN "permissions" permission ON permission."business_id" = role."business_id"
WHERE role."key" = 'owner'
  AND permission."key" IN (
    'products.view', 'products.view_price', 'products.create', 'products.edit', 'products.manage_categories',
    'inventory.view', 'inventory.view_cost', 'inventory.view_valuation',
    'inventory.adjust', 'inventory.adjust.approve', 'inventory.stocktake',
    'inventory.stocktake.approve', 'inventory.production.create', 'inventory.movements.view',
    'inventory.threshold.edit'
  )
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

INSERT INTO storage.buckets ("id", "name", "public", "file_size_limit", "allowed_mime_types")
VALUES (
  'product-images',
  'product-images',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT ("id") DO UPDATE SET
  "public" = EXCLUDED."public",
  "file_size_limit" = EXCLUDED."file_size_limit",
  "allowed_mime_types" = EXCLUDED."allowed_mime_types";

CREATE OR REPLACE FUNCTION public.can_manage_product_images(target_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT target_business_id IS NOT NULL
    AND public.is_active_tenant_member(target_business_id)
    AND EXISTS (
      SELECT 1
      FROM public.user_roles user_role
      JOIN public.role_permissions role_permission
        ON role_permission.business_id = user_role.business_id
        AND role_permission.role_id = user_role.role_id
      JOIN public.permissions permission
        ON permission.business_id = role_permission.business_id
        AND permission.id = role_permission.permission_id
      WHERE user_role.business_id = target_business_id
        AND user_role.user_id = auth.uid()
        AND permission.key IN ('products.create', 'products.edit')
    );
$$;
REVOKE ALL ON FUNCTION public.can_manage_product_images(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_manage_product_images(uuid) TO authenticated;

CREATE POLICY "tenant_product_image_upload"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'product-images'
  AND (storage.foldername(name))[1] = (
    SELECT profile.business_id::text
    FROM public.user_profiles profile
    WHERE profile.id = auth.uid() AND profile.is_active
  )
  AND public.can_manage_product_images((
    SELECT profile.business_id
    FROM public.user_profiles profile
    WHERE profile.id = auth.uid() AND profile.is_active
  ))
);

CREATE OR REPLACE FUNCTION public.grant_inventory_permissions_to_new_owner_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW."key" = 'owner' THEN
    INSERT INTO public.role_permissions (business_id, role_id, permission_id)
    SELECT NEW.business_id, NEW.id, permission.id
    FROM public.permissions permission
    WHERE permission.business_id = NEW.business_id
      AND (permission.key LIKE 'products.%' OR permission.key LIKE 'inventory.%')
    ON CONFLICT (role_id, permission_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.grant_inventory_permissions_to_new_owner_role() FROM PUBLIC;
CREATE TRIGGER grant_inventory_permissions_to_new_owner_role
AFTER INSERT ON public.roles
FOR EACH ROW EXECUTE FUNCTION public.grant_inventory_permissions_to_new_owner_role();

CREATE OR REPLACE FUNCTION public.reject_inventory_movement_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF pg_trigger_depth() > 1 AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Inventory history is permanent; record a reversal or correction movement';
END;
$$;
CREATE TRIGGER inventory_movements_are_immutable
BEFORE UPDATE OR DELETE ON public.inventory_movements
FOR EACH ROW EXECUTE FUNCTION public.reject_inventory_movement_mutation();
CREATE TRIGGER variant_cost_history_is_immutable
BEFORE UPDATE OR DELETE ON public.variant_cost_history
FOR EACH ROW EXECUTE FUNCTION public.reject_inventory_movement_mutation();
