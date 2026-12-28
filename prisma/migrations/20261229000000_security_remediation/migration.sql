-- Composite keys make cross-business relationships impossible at the database level.
ALTER TABLE "branches" ADD CONSTRAINT "branches_business_id_id_key" UNIQUE ("business_id", "id");
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_business_id_id_key" UNIQUE ("business_id", "id");
ALTER TABLE "roles" ADD CONSTRAINT "roles_business_id_id_key" UNIQUE ("business_id", "id");
ALTER TABLE "permissions" ADD CONSTRAINT "permissions_business_id_id_key" UNIQUE ("business_id", "id");

ALTER TABLE "role_permissions"
  DROP CONSTRAINT IF EXISTS "role_permissions_role_id_fkey",
  DROP CONSTRAINT IF EXISTS "role_permissions_permission_id_fkey";
ALTER TABLE "role_permissions"
  ADD CONSTRAINT "role_permissions_role_tenant_fk"
    FOREIGN KEY ("business_id", "role_id") REFERENCES "roles" ("business_id", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "role_permissions_permission_tenant_fk"
    FOREIGN KEY ("business_id", "permission_id") REFERENCES "permissions" ("business_id", "id") ON DELETE CASCADE;

ALTER TABLE "user_roles"
  DROP CONSTRAINT IF EXISTS "user_roles_user_id_fkey",
  DROP CONSTRAINT IF EXISTS "user_roles_role_id_fkey";
ALTER TABLE "user_roles"
  ADD CONSTRAINT "user_roles_user_tenant_fk"
    FOREIGN KEY ("business_id", "user_id") REFERENCES "user_profiles" ("business_id", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "user_roles_role_tenant_fk"
    FOREIGN KEY ("business_id", "role_id") REFERENCES "roles" ("business_id", "id") ON DELETE CASCADE;

ALTER TABLE "user_branch_assignments"
  DROP CONSTRAINT IF EXISTS "user_branch_assignments_user_id_fkey",
  DROP CONSTRAINT IF EXISTS "user_branch_assignments_branch_id_fkey";
ALTER TABLE "user_branch_assignments"
  ADD CONSTRAINT "user_branch_assignments_user_tenant_fk"
    FOREIGN KEY ("business_id", "user_id") REFERENCES "user_profiles" ("business_id", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "user_branch_assignments_branch_tenant_fk"
    FOREIGN KEY ("business_id", "branch_id") REFERENCES "branches" ("business_id", "id") ON DELETE CASCADE;

ALTER TABLE "audit_logs"
  DROP CONSTRAINT IF EXISTS "audit_logs_branch_id_fkey",
  DROP CONSTRAINT IF EXISTS "audit_logs_actor_id_fkey";
ALTER TABLE "audit_logs"
  ADD CONSTRAINT "audit_logs_branch_tenant_fk"
    FOREIGN KEY ("business_id", "branch_id") REFERENCES "branches" ("business_id", "id") ON DELETE RESTRICT,
  ADD CONSTRAINT "audit_logs_actor_tenant_fk"
    FOREIGN KEY ("business_id", "actor_id") REFERENCES "user_profiles" ("business_id", "id") ON DELETE RESTRICT;

ALTER TABLE "application_settings"
  DROP CONSTRAINT IF EXISTS "application_settings_branch_id_fkey";
ALTER TABLE "application_settings"
  ADD CONSTRAINT "application_settings_branch_tenant_fk"
    FOREIGN KEY ("business_id", "branch_id") REFERENCES "branches" ("business_id", "id") ON DELETE CASCADE;

-- A business may have only one owner role assignment.
CREATE OR REPLACE FUNCTION enforce_single_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM roles r
    WHERE r.id = NEW.role_id
      AND r.business_id = NEW.business_id
      AND r.key = 'owner'
  ) AND EXISTS (
    SELECT 1
    FROM user_roles ur
    JOIN roles r ON r.id = ur.role_id AND r.business_id = ur.business_id
    WHERE ur.business_id = NEW.business_id
      AND r.key = 'owner'
      AND ur.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'A business may have only one owner';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_single_owner_trigger ON "user_roles";
CREATE TRIGGER enforce_single_owner_trigger
BEFORE INSERT OR UPDATE ON "user_roles"
FOR EACH ROW EXECUTE FUNCTION enforce_single_owner();

-- RLS helpers require active users and active businesses.
CREATE OR REPLACE FUNCTION public.is_active_tenant_member(target_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.businesses b
    JOIN public.user_profiles up ON up.business_id = b.id
    WHERE b.id = target_business_id
      AND b.is_active
      AND up.id = auth.uid()
      AND up.is_active
  );
$$;
REVOKE ALL ON FUNCTION public.is_active_tenant_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_tenant_member(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_access_branch(target_business_id uuid, target_branch_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.is_active_tenant_member(target_business_id)
    AND (
      EXISTS (
        SELECT 1
        FROM public.user_roles ur
        JOIN public.roles r ON r.id = ur.role_id AND r.business_id = ur.business_id
        WHERE ur.business_id = target_business_id
          AND ur.user_id = auth.uid()
          AND r.key = 'owner'
      )
      OR EXISTS (
        SELECT 1
        FROM public.user_branch_assignments uba
        JOIN public.branches br ON br.id = uba.branch_id AND br.business_id = uba.business_id
        WHERE uba.business_id = target_business_id
          AND uba.branch_id = target_branch_id
          AND uba.user_id = auth.uid()
          AND br.is_active
      )
    );
$$;
REVOKE ALL ON FUNCTION public.can_access_branch(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_branch(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS "tenant_business_read" ON "businesses";
DROP POLICY IF EXISTS "tenant_branch_read" ON "branches";
DROP POLICY IF EXISTS "self_profile_read" ON "user_profiles";
DROP POLICY IF EXISTS "tenant_role_read" ON "roles";
DROP POLICY IF EXISTS "tenant_permission_read" ON "permissions";
DROP POLICY IF EXISTS "tenant_role_permission_read" ON "role_permissions";
DROP POLICY IF EXISTS "tenant_user_role_read" ON "user_roles";
DROP POLICY IF EXISTS "tenant_assignment_read" ON "user_branch_assignments";
DROP POLICY IF EXISTS "tenant_audit_read" ON "audit_logs";
DROP POLICY IF EXISTS "tenant_setting_read" ON "application_settings";

CREATE POLICY "tenant_business_read" ON "businesses"
FOR SELECT USING (public.is_active_tenant_member("id"));

CREATE POLICY "tenant_branch_read" ON "branches"
FOR SELECT USING (public.can_access_branch("business_id", "id"));

CREATE POLICY "self_profile_read" ON "user_profiles"
FOR SELECT USING (
  "id" = auth.uid()
  AND "is_active"
  AND EXISTS (SELECT 1 FROM "businesses" b WHERE b.id = "business_id" AND b.is_active)
);

CREATE POLICY "tenant_role_read" ON "roles"
FOR SELECT USING (public.is_active_tenant_member("business_id"));

CREATE POLICY "tenant_permission_read" ON "permissions"
FOR SELECT USING (public.is_active_tenant_member("business_id"));

CREATE POLICY "tenant_role_permission_read" ON "role_permissions"
FOR SELECT USING (public.is_active_tenant_member("business_id"));

CREATE POLICY "tenant_user_role_read" ON "user_roles"
FOR SELECT USING (
  public.is_active_tenant_member("business_id")
  AND (
    "user_id" = auth.uid()
    OR EXISTS (
      SELECT 1 FROM "roles" r
      JOIN "user_roles" ur ON ur.role_id = r.id AND ur.business_id = r.business_id
      WHERE ur.business_id = "user_roles"."business_id"
        AND ur.user_id = auth.uid()
        AND r.key = 'owner'
    )
  )
);

CREATE POLICY "tenant_assignment_read" ON "user_branch_assignments"
FOR SELECT USING (
  public.is_active_tenant_member("business_id")
  AND (
    "user_id" = auth.uid()
    OR EXISTS (
      SELECT 1 FROM "roles" r
      JOIN "user_roles" ur ON ur.role_id = r.id AND ur.business_id = r.business_id
      WHERE ur.business_id = "user_branch_assignments"."business_id"
        AND ur.user_id = auth.uid()
        AND r.key = 'owner'
    )
  )
);

CREATE POLICY "tenant_audit_read" ON "audit_logs"
FOR SELECT USING (
  public.is_active_tenant_member("business_id")
  AND (
    "actor_id" = auth.uid()
    OR ("branch_id" IS NOT NULL AND public.can_access_branch("business_id", "branch_id"))
    OR EXISTS (
      SELECT 1 FROM "roles" r
      JOIN "user_roles" ur ON ur.role_id = r.id AND ur.business_id = r.business_id
      WHERE ur.business_id = "audit_logs"."business_id"
        AND ur.user_id = auth.uid()
        AND r.key = 'owner'
    )
  )
);

CREATE POLICY "tenant_setting_read" ON "application_settings"
FOR SELECT USING (
  public.is_active_tenant_member("business_id")
  AND (
    "branch_id" IS NULL
      AND EXISTS (
        SELECT 1 FROM "roles" r
        JOIN "user_roles" ur ON ur.role_id = r.id AND ur.business_id = r.business_id
        WHERE ur.business_id = "application_settings"."business_id"
          AND ur.user_id = auth.uid()
          AND r.key = 'owner'
      )
    OR ("branch_id" IS NOT NULL AND public.can_access_branch("business_id", "branch_id"))
  )
);
