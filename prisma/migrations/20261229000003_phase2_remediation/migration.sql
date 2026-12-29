DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.inventory_balances
    WHERE quantity <> trunc(quantity) OR low_stock_threshold <> trunc(low_stock_threshold)
      OR costed_quantity <> trunc(costed_quantity)
      OR quantity > 2147483647 OR quantity < -2147483648
      OR low_stock_threshold > 2147483647 OR low_stock_threshold < -2147483648
      OR costed_quantity > 2147483647 OR costed_quantity < -2147483648
    UNION ALL
    SELECT 1 FROM public.inventory_movements
    WHERE quantity_change <> trunc(quantity_change)
      OR previous_quantity <> trunc(previous_quantity)
      OR new_quantity <> trunc(new_quantity)
      OR quantity_change > 2147483647 OR quantity_change < -2147483648
      OR previous_quantity > 2147483647 OR previous_quantity < -2147483648
      OR new_quantity > 2147483647 OR new_quantity < -2147483648
    UNION ALL
    SELECT 1 FROM public.stock_adjustments
    WHERE quantity_change <> trunc(quantity_change)
      OR quantity_change > 2147483647 OR quantity_change < -2147483648
    UNION ALL
    SELECT 1 FROM public.stocktake_lines
    WHERE system_quantity <> trunc(system_quantity)
      OR counted_quantity <> trunc(counted_quantity)
      OR difference <> trunc(difference)
      OR system_quantity > 2147483647 OR system_quantity < -2147483648
      OR counted_quantity > 2147483647 OR counted_quantity < -2147483648
      OR difference > 2147483647 OR difference < -2147483648
    UNION ALL
    SELECT 1 FROM public.production_entries
    WHERE quantity_produced <> trunc(quantity_produced)
      OR quantity_produced > 2147483647 OR quantity_produced < -2147483648
    UNION ALL
    SELECT 1 FROM public.variant_cost_history
    WHERE quantity <> trunc(quantity)
      OR quantity > 2147483647 OR quantity < -2147483648
  ) THEN
    RAISE EXCEPTION 'Phase 2 remediation requires all existing stock quantities to be whole integers within the PostgreSQL integer range; reconcile fractional or oversized values before retrying';
  END IF;
END;
$$;

ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'UNSUITABLE_FOR_SALE';

ALTER TABLE public.inventory_balances
  ALTER COLUMN quantity TYPE integer USING quantity::integer,
  ALTER COLUMN low_stock_threshold TYPE integer USING low_stock_threshold::integer,
  ALTER COLUMN costed_quantity TYPE integer USING costed_quantity::integer;
ALTER TABLE public.inventory_movements
  ALTER COLUMN quantity_change TYPE integer USING quantity_change::integer,
  ALTER COLUMN previous_quantity TYPE integer USING previous_quantity::integer,
  ALTER COLUMN new_quantity TYPE integer USING new_quantity::integer;
ALTER TABLE public.stock_adjustments
  ALTER COLUMN quantity_change TYPE integer USING quantity_change::integer;
ALTER TABLE public.stocktake_lines
  ALTER COLUMN system_quantity TYPE integer USING system_quantity::integer,
  ALTER COLUMN counted_quantity TYPE integer USING counted_quantity::integer,
  ALTER COLUMN difference TYPE integer USING difference::integer;
ALTER TABLE public.production_entries
  ALTER COLUMN quantity_produced TYPE integer USING quantity_produced::integer;
ALTER TABLE public.variant_cost_history
  ALTER COLUMN quantity TYPE integer USING quantity::integer;

ALTER TABLE public.production_entries
  ADD CONSTRAINT production_entries_quantity_positive CHECK (quantity_produced > 0);
ALTER TABLE public.stocktake_lines
  ADD CONSTRAINT stocktake_lines_quantities_consistent CHECK (
    system_quantity >= 0
    AND (counted_quantity IS NULL OR counted_quantity >= 0)
    AND (
      (counted_quantity IS NULL AND difference IS NULL)
      OR (counted_quantity IS NOT NULL AND difference IS NOT NULL
        AND difference = counted_quantity - system_quantity)
    )
  );
ALTER TABLE public.stock_adjustments
  ADD CONSTRAINT stock_adjustments_reason_direction CHECK (
    (
      reason NOT IN ('DAMAGED', 'DEAD', 'ROTTEN', 'MISSING', 'UNSUITABLE_FOR_SALE')
      OR quantity_change < 0
    )
    AND (quantity_change <= 0 OR reason IN ('STOCKTAKING', 'OTHER'))
  ),
  ADD CONSTRAINT stock_adjustments_approval_consistency CHECK (
    (status = 'PENDING' AND approved_by_id IS NULL AND approved_at IS NULL AND movement_id IS NULL)
    OR (status = 'APPROVED' AND approved_by_id IS NOT NULL AND approved_at IS NOT NULL AND movement_id IS NOT NULL)
    OR (status = 'REJECTED' AND approved_by_id IS NOT NULL AND approved_at IS NOT NULL AND movement_id IS NULL)
  );

CREATE TYPE public.product_attribute_type AS ENUM ('TEXT', 'NUMBER', 'BOOLEAN', 'OPTION');
CREATE TYPE public.product_attribute_scope AS ENUM ('PRODUCT', 'VARIANT', 'BOTH');

ALTER TABLE public.products
  ADD CONSTRAINT products_business_id_id_category_id_key UNIQUE (business_id, id, category_id);

CREATE TABLE public.product_attribute_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  category_id uuid NOT NULL,
  key text NOT NULL CHECK (length(trim(key)) BETWEEN 1 AND 80),
  label text NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 100),
  value_type public.product_attribute_type NOT NULL,
  scope public.product_attribute_scope NOT NULL DEFAULT 'BOTH',
  options text[] NOT NULL DEFAULT '{}',
  is_required boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, id),
  UNIQUE (business_id, category_id, id),
  UNIQUE (business_id, category_id, key),
  CONSTRAINT product_attribute_definitions_category_tenant_fk
    FOREIGN KEY (business_id, category_id)
    REFERENCES public.product_categories(business_id, id) ON DELETE CASCADE,
  CONSTRAINT product_attribute_definitions_option_values CHECK (
    (value_type = 'OPTION' AND cardinality(options) > 0)
    OR (value_type <> 'OPTION' AND cardinality(options) = 0)
  )
);
CREATE INDEX product_attribute_definitions_business_category_active_idx
  ON public.product_attribute_definitions(business_id, category_id, is_active);

CREATE TABLE public.product_attribute_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  category_id uuid NOT NULL,
  product_id uuid NOT NULL,
  definition_id uuid NOT NULL,
  value text NOT NULL CHECK (length(value) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, product_id, definition_id),
  CONSTRAINT product_attribute_values_product_category_fk
    FOREIGN KEY (business_id, product_id, category_id)
    REFERENCES public.products(business_id, id, category_id) ON DELETE CASCADE,
  CONSTRAINT product_attribute_values_definition_fk
    FOREIGN KEY (business_id, category_id, definition_id)
    REFERENCES public.product_attribute_definitions(business_id, category_id, id) ON DELETE CASCADE
);
CREATE INDEX product_attribute_values_business_category_definition_idx
  ON public.product_attribute_values(business_id, category_id, definition_id);

CREATE TABLE public.variant_attribute_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  category_id uuid NOT NULL,
  product_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  definition_id uuid NOT NULL,
  value text NOT NULL CHECK (length(value) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, variant_id, definition_id),
  CONSTRAINT variant_attribute_values_product_category_fk
    FOREIGN KEY (business_id, product_id, category_id)
    REFERENCES public.products(business_id, id, category_id) ON DELETE CASCADE,
  CONSTRAINT variant_attribute_values_variant_fk
    FOREIGN KEY (business_id, product_id, variant_id)
    REFERENCES public.product_variants(business_id, product_id, id) ON DELETE CASCADE,
  CONSTRAINT variant_attribute_values_definition_fk
    FOREIGN KEY (business_id, category_id, definition_id)
    REFERENCES public.product_attribute_definitions(business_id, category_id, id) ON DELETE CASCADE
);
CREATE INDEX variant_attribute_values_business_category_definition_idx
  ON public.variant_attribute_values(business_id, category_id, definition_id);

CREATE TABLE public.variant_price_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  previous_selling_price decimal(14,4) NOT NULL CHECK (previous_selling_price >= 0),
  new_selling_price decimal(14,4) NOT NULL CHECK (new_selling_price >= 0),
  effective_at timestamptz NOT NULL DEFAULT now(),
  reason text,
  UNIQUE (business_id, id),
  CONSTRAINT variant_price_history_product_tenant_fk
    FOREIGN KEY (business_id, product_id)
    REFERENCES public.products(business_id, id) ON DELETE RESTRICT,
  CONSTRAINT variant_price_history_variant_product_tenant_fk
    FOREIGN KEY (business_id, product_id, variant_id)
    REFERENCES public.product_variants(business_id, product_id, id) ON DELETE RESTRICT,
  CONSTRAINT variant_price_history_actor_tenant_fk
    FOREIGN KEY (business_id, actor_id)
    REFERENCES public.user_profiles(business_id, id) ON DELETE RESTRICT,
  CONSTRAINT variant_price_history_prices_differ CHECK (
    previous_selling_price <> new_selling_price
  )
);
CREATE INDEX variant_price_history_business_variant_effective_idx
  ON public.variant_price_history(business_id, variant_id, effective_at);
CREATE INDEX variant_price_history_business_product_effective_idx
  ON public.variant_price_history(business_id, product_id, effective_at);

ALTER TABLE public.product_attribute_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_attribute_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.variant_attribute_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.variant_price_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY product_attribute_definitions_tenant_read
  ON public.product_attribute_definitions FOR SELECT
  USING (public.is_active_tenant_member(business_id));
CREATE POLICY product_attribute_values_tenant_read
  ON public.product_attribute_values FOR SELECT
  USING (public.is_active_tenant_member(business_id));
CREATE POLICY variant_attribute_values_tenant_read
  ON public.variant_attribute_values FOR SELECT
  USING (public.is_active_tenant_member(business_id));
CREATE POLICY variant_price_history_tenant_read
  ON public.variant_price_history FOR SELECT
  USING (public.is_active_tenant_member(business_id));

REVOKE ALL ON public.product_attribute_definitions, public.product_attribute_values,
  public.variant_attribute_values, public.variant_price_history FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.reject_variant_price_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'Selling-price history is permanent';
END;
$$;
CREATE TRIGGER variant_price_history_is_immutable
BEFORE UPDATE OR DELETE ON public.variant_price_history
FOR EACH ROW EXECUTE FUNCTION public.reject_variant_price_history_mutation();

INSERT INTO public.permissions (business_id, key, name, description)
SELECT b.id, permission.key, permission.name, permission.description
FROM public.businesses b
CROSS JOIN (VALUES
  ('products.price.change', 'Change selling prices', 'Change variant selling prices.'),
  ('products.cost.change', 'Change purchase costs', 'Change variant purchase costs.')
) AS permission(key, name, description)
ON CONFLICT (business_id, key) DO NOTHING;

INSERT INTO public.role_permissions (business_id, role_id, permission_id)
SELECT role.business_id, role.id, permission.id
FROM public.roles role
JOIN public.permissions permission
  ON permission.business_id = role.business_id
WHERE role.key = 'owner'
  AND permission.key IN ('products.price.change', 'products.cost.change')
ON CONFLICT (role_id, permission_id) DO NOTHING;

UPDATE public.permissions
SET description = 'Edit product details, SKU, and status; financial changes require separate permissions.'
WHERE key = 'products.edit';

CREATE OR REPLACE FUNCTION public.update_products_edit_description_for_new_business()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  UPDATE public.permissions
  SET description = 'Edit product details, SKU, and status; financial changes require separate permissions.'
  WHERE business_id = NEW.id AND key = 'products.edit';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.update_products_edit_description_for_new_business() FROM PUBLIC;
CREATE TRIGGER zzz_phase2_products_edit_description_after_business_insert
AFTER INSERT ON public.businesses
FOR EACH ROW EXECUTE FUNCTION public.update_products_edit_description_for_new_business();

CREATE OR REPLACE FUNCTION public.seed_phase2_financial_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  INSERT INTO public.permissions (business_id, key, name, description)
  VALUES
    (NEW.id, 'products.price.change', 'Change selling prices', 'Change variant selling prices.'),
    (NEW.id, 'products.cost.change', 'Change purchase costs', 'Change variant purchase costs.')
  ON CONFLICT (business_id, key) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.seed_phase2_financial_permissions() FROM PUBLIC;
CREATE TRIGGER seed_phase2_financial_permissions_after_business_insert
AFTER INSERT ON public.businesses
FOR EACH ROW EXECUTE FUNCTION public.seed_phase2_financial_permissions();
