CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE TYPE "branch_type" AS ENUM ('RETAIL', 'GROWING');

CREATE TABLE "businesses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "slug" text NOT NULL UNIQUE,
  "currency" text NOT NULL DEFAULT 'NPR',
  "timezone" text NOT NULL DEFAULT 'Asia/Kathmandu',
  "locale" text NOT NULL DEFAULT 'en-NP',
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE "branches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "code" text NOT NULL,
  "type" "branch_type" NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("business_id", "code")
);
CREATE INDEX "branches_business_id_is_active_idx" ON "branches" ("business_id", "is_active");

CREATE TABLE "user_profiles" (
  "id" uuid PRIMARY KEY,
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "first_name" text NOT NULL,
  "last_name" text NOT NULL,
  "phone" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "user_profiles_business_id_is_active_idx" ON "user_profiles" ("business_id", "is_active");

CREATE TABLE "roles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "key" text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "is_system" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("business_id", "key")
);
CREATE INDEX "roles_business_id_is_system_idx" ON "roles" ("business_id", "is_system");

CREATE TABLE "permissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "key" text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("business_id", "key")
);
CREATE INDEX "permissions_business_id_idx" ON "permissions" ("business_id");

CREATE TABLE "role_permissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "role_id" uuid NOT NULL REFERENCES "roles"("id") ON DELETE CASCADE,
  "permission_id" uuid NOT NULL REFERENCES "permissions"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("role_id", "permission_id")
);
CREATE INDEX "role_permissions_business_id_role_id_idx" ON "role_permissions" ("business_id", "role_id");
CREATE INDEX "role_permissions_business_id_permission_id_idx" ON "role_permissions" ("business_id", "permission_id");

CREATE TABLE "user_roles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "user_profiles"("id") ON DELETE CASCADE,
  "role_id" uuid NOT NULL REFERENCES "roles"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("business_id", "user_id", "role_id")
);
CREATE INDEX "user_roles_business_id_user_id_idx" ON "user_roles" ("business_id", "user_id");

CREATE TABLE "user_branch_assignments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "user_profiles"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "branches"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("business_id", "user_id", "branch_id")
);
CREATE INDEX "user_branch_assignments_business_id_branch_id_idx" ON "user_branch_assignments" ("business_id", "branch_id");
CREATE INDEX "user_branch_assignments_business_id_user_id_idx" ON "user_branch_assignments" ("business_id", "user_id");

CREATE TABLE "audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "branches"("id") ON DELETE SET NULL,
  "actor_id" uuid REFERENCES "user_profiles"("id") ON DELETE SET NULL,
  "action" text NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "audit_logs_business_id_created_at_idx" ON "audit_logs" ("business_id", "created_at");
CREATE INDEX "audit_logs_business_id_entity_type_entity_id_idx" ON "audit_logs" ("business_id", "entity_type", "entity_id");

CREATE TABLE "application_settings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "branches"("id") ON DELETE CASCADE,
  "key" text NOT NULL,
  "value" jsonb NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "application_settings_global_unique" ON "application_settings" ("business_id", "key") WHERE "branch_id" IS NULL;
CREATE UNIQUE INDEX "application_settings_branch_unique" ON "application_settings" ("business_id", "branch_id", "key") WHERE "branch_id" IS NOT NULL;

INSERT INTO "businesses" ("id", "name", "slug", "currency", "timezone", "locale")
VALUES ('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'The Evergreen Nursery', 'the-evergreen-nursery', 'NPR', 'Asia/Kathmandu', 'en-NP')
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "branches" ("id", "business_id", "name", "code", "type")
VALUES
  ('3f16bfbd-7f01-4c50-a7fa-7c89e0db2a11', 'd0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'Branch A - Retail', 'A', 'RETAIL'),
  ('7e57fa7d-cd1e-4eec-bef9-2fcb20c0a222', 'd0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'Branch B - Growing & Retail', 'B', 'GROWING')
ON CONFLICT ("business_id", "code") DO NOTHING;

INSERT INTO "permissions" ("business_id", "key", "name") VALUES
('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'purchases.view', 'View purchases'),
('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'purchases.create', 'Create purchases'),
('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'purchases.approve', 'Approve purchases'),
('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'purchases.edit', 'Edit purchases'),
('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'sales.record', 'Record sales'),
('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'finance.view', 'View finance'),
('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'expenses.record', 'Record expenses'),
('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'employees.manage', 'Manage employees'),
('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'stock.adjust', 'Perform stock adjustments'),
('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'reports.view', 'View reports')
ON CONFLICT ("business_id", "key") DO NOTHING;

INSERT INTO "roles" ("business_id", "key", "name", "description", "is_system")
VALUES
  ('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'owner', 'Owner / Super Admin', 'Full business access', true),
  ('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'branch_manager', 'Branch Manager', 'Manages an assigned branch', true),
  ('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'employee', 'Employee', 'Uses permissions assigned to the role', true)
ON CONFLICT ("business_id", "key") DO NOTHING;

INSERT INTO "role_permissions" ("business_id", "role_id", "permission_id")
SELECT 'd0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', r."id", p."id"
FROM "roles" r CROSS JOIN "permissions" p
WHERE r."business_id" = 'd0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11'
  AND p."business_id" = 'd0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11'
  AND r."key" = 'owner'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

INSERT INTO "application_settings" ("business_id", "key", "value")
VALUES
  ('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'regional.currency', '"NPR"'::jsonb),
  ('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'regional.timezone', '"Asia/Kathmandu"'::jsonb),
  ('d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11', 'regional.locale', '"en-NP"'::jsonb)
ON CONFLICT DO NOTHING;

ALTER TABLE "businesses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_branch_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "application_settings" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_business_read" ON "businesses" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "user_profiles" up WHERE up."id" = auth.uid() AND up."business_id" = "businesses"."id")
);
CREATE POLICY "tenant_branch_read" ON "branches" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "user_profiles" up WHERE up."id" = auth.uid() AND up."business_id" = "branches"."business_id")
);
CREATE POLICY "self_profile_read" ON "user_profiles" FOR SELECT USING ("id" = auth.uid());
CREATE POLICY "tenant_role_read" ON "roles" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "user_profiles" up WHERE up."id" = auth.uid() AND up."business_id" = "roles"."business_id")
);
CREATE POLICY "tenant_permission_read" ON "permissions" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "user_profiles" up WHERE up."id" = auth.uid() AND up."business_id" = "permissions"."business_id")
);
CREATE POLICY "tenant_role_permission_read" ON "role_permissions" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "user_profiles" up WHERE up."id" = auth.uid() AND up."business_id" = "role_permissions"."business_id")
);
CREATE POLICY "tenant_user_role_read" ON "user_roles" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "user_profiles" up WHERE up."id" = auth.uid() AND up."business_id" = "user_roles"."business_id")
);
CREATE POLICY "tenant_assignment_read" ON "user_branch_assignments" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "user_profiles" up WHERE up."id" = auth.uid() AND up."business_id" = "user_branch_assignments"."business_id")
);
CREATE POLICY "tenant_audit_read" ON "audit_logs" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "user_profiles" up WHERE up."id" = auth.uid() AND up."business_id" = "audit_logs"."business_id")
);
CREATE POLICY "tenant_setting_read" ON "application_settings" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "user_profiles" up WHERE up."id" = auth.uid() AND up."business_id" = "application_settings"."business_id")
);
