-- Abort without changing existing data if legacy profiles do not match Supabase Auth.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.user_profiles up
    LEFT JOIN auth.users au ON au.id = up.id
    WHERE au.id IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot add auth.users relationship: orphaned user_profiles exist. Reconcile these profiles before retrying this migration.';
  END IF;
END;
$$;

ALTER TABLE public.user_profiles
  ADD CONSTRAINT "user_profiles_auth_user_fk"
  FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.user_profiles
  VALIDATE CONSTRAINT "user_profiles_auth_user_fk";

-- Profiles may only be removed as part of deleting their authoritative Auth identity.
CREATE OR REPLACE FUNCTION public.prevent_direct_profile_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF pg_trigger_depth() <= 1 THEN
    RAISE EXCEPTION 'Delete the Supabase Auth identity to remove its profile; deactivate profiles instead';
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS prevent_direct_profile_delete_trigger ON public.user_profiles;
CREATE TRIGGER prevent_direct_profile_delete_trigger
BEFORE DELETE ON public.user_profiles
FOR EACH ROW EXECUTE FUNCTION public.prevent_direct_profile_delete();

CREATE TABLE IF NOT EXISTS public.business_owner_setup (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "business_owner_setup_user_tenant_fk"
    FOREIGN KEY (business_id, owner_user_id)
    REFERENCES public.user_profiles(business_id, id) ON DELETE RESTRICT,
  CONSTRAINT "business_owner_setup_business_owner_key"
    UNIQUE (business_id, owner_user_id)
);

DO $$
BEGIN
  IF EXISTS (
    SELECT ur.business_id
    FROM public.user_roles ur
    JOIN public.roles r ON r.id = ur.role_id AND r.business_id = ur.business_id
    WHERE r.key = 'owner'
    GROUP BY ur.business_id
    HAVING count(DISTINCT ur.user_id) > 1
  ) THEN
    RAISE EXCEPTION 'Multiple owners already exist for a business. Reconcile owners before retrying this migration.';
  END IF;
END;
$$;

INSERT INTO public.business_owner_setup (business_id, owner_user_id)
SELECT ur.business_id, min(ur.user_id::text)::uuid
FROM public.user_roles ur
JOIN public.roles r ON r.id = ur.role_id AND r.business_id = ur.business_id
WHERE r.key = 'owner'
GROUP BY ur.business_id
ON CONFLICT (business_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.reserve_business_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  configured_owner uuid;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.roles r
    WHERE r.id = NEW.role_id
      AND r.business_id = NEW.business_id
      AND r.key = 'owner'
  ) THEN
    INSERT INTO public.business_owner_setup (business_id, owner_user_id)
    VALUES (NEW.business_id, NEW.user_id)
    ON CONFLICT (business_id) DO NOTHING;

    SELECT owner_user_id INTO configured_owner
    FROM public.business_owner_setup
    WHERE business_id = NEW.business_id
    FOR UPDATE;

    IF configured_owner IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'Owner setup is already complete for this business';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_business_owner() FROM PUBLIC;
DROP TRIGGER IF EXISTS enforce_single_owner_trigger ON public.user_roles;
CREATE TRIGGER enforce_single_owner_trigger
BEFORE INSERT OR UPDATE ON public.user_roles
FOR EACH ROW EXECUTE FUNCTION public.reserve_business_owner();

CREATE TABLE IF NOT EXISTS public.owner_setup_rate_limits (
  key_hash text PRIMARY KEY,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count >= 1),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.can_access_branch(target_business_id uuid, target_branch_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.is_active_tenant_member(target_business_id)
    AND EXISTS (
      SELECT 1 FROM public.branches branch
      WHERE branch.business_id = target_business_id
        AND branch.id = target_branch_id
        AND branch.is_active
    )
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
        WHERE uba.business_id = target_business_id
          AND uba.branch_id = target_branch_id
          AND uba.user_id = auth.uid()
      )
    );
$$;
REVOKE ALL ON FUNCTION public.can_access_branch(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_branch(uuid, uuid) TO authenticated;

ALTER TABLE public.business_owner_setup ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owner_setup_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_owner_setup FROM anon, authenticated;
REVOKE ALL ON public.owner_setup_rate_limits FROM anon, authenticated;

-- Never allow authenticated browser roles to modify audit history.
GRANT SELECT ON public.audit_logs TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM anon, authenticated;
