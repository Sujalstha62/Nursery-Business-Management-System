CREATE TYPE public.purchase_status AS ENUM (
  'DRAFT', 'SUBMITTED', 'APPROVED', 'RECEIVED', 'REJECTED', 'CORRECTED'
);

CREATE TABLE public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE ON UPDATE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  name_normalized text NOT NULL,
  phone text,
  address text,
  contact_person text,
  remarks text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, id),
  UNIQUE (business_id, name_normalized),
  CHECK (name_normalized = lower(trim(name)))
);
CREATE INDEX suppliers_business_active_name_idx
  ON public.suppliers(business_id, is_active, name);

CREATE TABLE public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE ON UPDATE CASCADE,
  supplier_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  created_by_id uuid NOT NULL,
  submitted_by_id uuid,
  approved_by_id uuid,
  rejected_by_id uuid,
  supplier_invoice_number text NOT NULL CHECK (length(trim(supplier_invoice_number)) BETWEEN 1 AND 120),
  invoice_number_normalized text NOT NULL,
  invoice_date date NOT NULL,
  due_date date,
  status public.purchase_status NOT NULL DEFAULT 'DRAFT',
  subtotal decimal(14,4) NOT NULL CHECK (subtotal >= 0),
  discount decimal(14,4) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  additional_charges decimal(14,4) NOT NULL DEFAULT 0 CHECK (additional_charges >= 0),
  total decimal(14,4) NOT NULL CHECK (total >= 0),
  attachment_reference text,
  remarks text,
  submitted_at timestamptz,
  approved_at timestamptz,
  rejected_at timestamptz,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, id),
  UNIQUE (business_id, supplier_id, id),
  UNIQUE (business_id, supplier_id, branch_id, id),
  UNIQUE (business_id, supplier_id, invoice_number_normalized),
  CONSTRAINT purchases_supplier_fk FOREIGN KEY (business_id, supplier_id)
    REFERENCES public.suppliers(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT purchases_branch_fk FOREIGN KEY (business_id, branch_id)
    REFERENCES public.branches(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT purchases_creator_fk FOREIGN KEY (business_id, created_by_id)
    REFERENCES public.user_profiles(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT purchases_submitter_fk FOREIGN KEY (business_id, submitted_by_id)
    REFERENCES public.user_profiles(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT purchases_approver_fk FOREIGN KEY (business_id, approved_by_id)
    REFERENCES public.user_profiles(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT purchases_rejector_fk FOREIGN KEY (business_id, rejected_by_id)
    REFERENCES public.user_profiles(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CHECK (invoice_number_normalized = lower(trim(supplier_invoice_number))),
  CHECK (discount <= subtotal),
  CHECK (total = subtotal - discount + additional_charges),
  CHECK ((status = 'DRAFT' AND submitted_by_id IS NULL AND submitted_at IS NULL
      AND approved_by_id IS NULL AND approved_at IS NULL AND rejected_by_id IS NULL
      AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR (status = 'SUBMITTED' AND submitted_by_id IS NOT NULL AND submitted_at IS NOT NULL
      AND approved_by_id IS NULL AND approved_at IS NULL AND rejected_by_id IS NULL
      AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR (status = 'APPROVED' AND submitted_by_id IS NOT NULL AND submitted_at IS NOT NULL
      AND approved_by_id IS NOT NULL AND approved_at IS NOT NULL AND rejected_by_id IS NULL
      AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR (status = 'REJECTED' AND submitted_by_id IS NOT NULL AND submitted_at IS NOT NULL
      AND approved_by_id IS NULL AND approved_at IS NULL AND rejected_by_id IS NOT NULL
      AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL)
    OR (status IN ('RECEIVED', 'CORRECTED') AND submitted_by_id IS NOT NULL AND submitted_at IS NOT NULL
      AND approved_by_id IS NOT NULL AND approved_at IS NOT NULL AND rejected_by_id IS NULL
      AND rejected_at IS NULL AND rejection_reason IS NULL))
);
CREATE INDEX purchases_business_branch_status_created_idx
  ON public.purchases(business_id, branch_id, status, created_at DESC);
CREATE INDEX purchases_business_supplier_invoice_idx
  ON public.purchases(business_id, supplier_id, invoice_date);
CREATE INDEX purchases_business_status_due_idx
  ON public.purchases(business_id, status, due_date);

CREATE TABLE public.purchase_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE ON UPDATE CASCADE,
  purchase_id uuid NOT NULL,
  line_number integer NOT NULL CHECK (line_number > 0),
  product_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_rate decimal(14,4) NOT NULL CHECK (unit_rate >= 0),
  line_subtotal decimal(14,4) NOT NULL CHECK (line_subtotal = quantity * unit_rate),
  allocated_discount decimal(14,4) NOT NULL DEFAULT 0 CHECK (allocated_discount >= 0),
  allocated_charges decimal(14,4) NOT NULL DEFAULT 0 CHECK (allocated_charges >= 0),
  landed_line_total decimal(14,4) NOT NULL DEFAULT 0 CHECK (
    landed_line_total = line_subtotal - allocated_discount + allocated_charges
    AND landed_line_total >= 0
  ),
  UNIQUE (business_id, id),
  UNIQUE (business_id, purchase_id, id),
  UNIQUE (business_id, purchase_id, line_number),
  UNIQUE (business_id, purchase_id, variant_id),
  CONSTRAINT purchase_lines_purchase_fk FOREIGN KEY (business_id, purchase_id)
    REFERENCES public.purchases(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT purchase_lines_variant_fk FOREIGN KEY (business_id, product_id, variant_id)
    REFERENCES public.product_variants(business_id, product_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX purchase_lines_business_purchase_idx
  ON public.purchase_lines(business_id, purchase_id);

CREATE TABLE public.purchase_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE ON UPDATE CASCADE,
  purchase_id uuid NOT NULL,
  received_by_id uuid NOT NULL,
  idempotency_key text NOT NULL CHECK (length(trim(idempotency_key)) > 0),
  received_at timestamptz NOT NULL DEFAULT now(),
  remarks text,
  UNIQUE (business_id, id),
  UNIQUE (business_id, purchase_id, id),
  UNIQUE (business_id, purchase_id),
  UNIQUE (business_id, idempotency_key),
  CONSTRAINT purchase_receipts_purchase_fk FOREIGN KEY (business_id, purchase_id)
    REFERENCES public.purchases(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT purchase_receipts_receiver_fk FOREIGN KEY (business_id, received_by_id)
    REFERENCES public.user_profiles(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE public.purchase_receipt_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE ON UPDATE CASCADE,
  purchase_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  purchase_line_id uuid NOT NULL,
  received_quantity integer NOT NULL CHECK (received_quantity > 0),
  UNIQUE (business_id, id),
  UNIQUE (business_id, receipt_id, purchase_line_id),
  CONSTRAINT purchase_receipt_lines_receipt_fk FOREIGN KEY (business_id, purchase_id, receipt_id)
    REFERENCES public.purchase_receipts(business_id, purchase_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT purchase_receipt_lines_purchase_line_fk FOREIGN KEY (business_id, purchase_id, purchase_line_id)
    REFERENCES public.purchase_lines(business_id, purchase_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX purchase_receipt_lines_business_purchase_idx
  ON public.purchase_receipt_lines(business_id, purchase_id);

CREATE TABLE public.purchase_payables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE ON UPDATE CASCADE,
  purchase_id uuid NOT NULL,
  amount decimal(14,4) NOT NULL CHECK (amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, id),
  UNIQUE (business_id, purchase_id),
  CONSTRAINT purchase_payables_purchase_fk FOREIGN KEY (business_id, purchase_id)
    REFERENCES public.purchases(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE public.purchase_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE ON UPDATE CASCADE,
  purchase_id uuid NOT NULL,
  corrected_by_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  corrected_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, id),
  UNIQUE (business_id, purchase_id),
  CONSTRAINT purchase_corrections_purchase_fk FOREIGN KEY (business_id, purchase_id)
    REFERENCES public.purchases(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT purchase_corrections_actor_fk FOREIGN KEY (business_id, corrected_by_id)
    REFERENCES public.user_profiles(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE public.supplier_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE ON UPDATE CASCADE,
  supplier_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  recorded_by_id uuid NOT NULL,
  payment_date date NOT NULL,
  amount decimal(14,4) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (length(trim(method)) BETWEEN 1 AND 80),
  reference_number text,
  remarks text,
  idempotency_key text NOT NULL CHECK (length(trim(idempotency_key)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, id),
  UNIQUE (business_id, supplier_id, id),
  UNIQUE (business_id, supplier_id, branch_id, id),
  UNIQUE (business_id, idempotency_key),
  CONSTRAINT supplier_payments_supplier_fk FOREIGN KEY (business_id, supplier_id)
    REFERENCES public.suppliers(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT supplier_payments_branch_fk FOREIGN KEY (business_id, branch_id)
    REFERENCES public.branches(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT supplier_payments_recorder_fk FOREIGN KEY (business_id, recorded_by_id)
    REFERENCES public.user_profiles(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX supplier_payments_business_branch_date_idx
  ON public.supplier_payments(business_id, branch_id, payment_date DESC);
CREATE INDEX supplier_payments_business_supplier_date_idx
  ON public.supplier_payments(business_id, supplier_id, payment_date DESC);

CREATE TABLE public.supplier_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE ON UPDATE CASCADE,
  supplier_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  purchase_id uuid NOT NULL,
  amount decimal(14,4) NOT NULL CHECK (amount > 0),
  UNIQUE (business_id, id),
  UNIQUE (business_id, payment_id, purchase_id),
  CONSTRAINT supplier_payment_allocations_payment_fk FOREIGN KEY (business_id, supplier_id, branch_id, payment_id)
    REFERENCES public.supplier_payments(business_id, supplier_id, branch_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT supplier_payment_allocations_purchase_fk FOREIGN KEY (business_id, supplier_id, branch_id, purchase_id)
    REFERENCES public.purchases(business_id, supplier_id, branch_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX supplier_payment_allocations_business_purchase_idx
  ON public.supplier_payment_allocations(business_id, purchase_id);

CREATE TABLE public.supplier_payment_reversals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE ON UPDATE CASCADE,
  payment_id uuid NOT NULL,
  reversed_by_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  reversed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, id),
  UNIQUE (business_id, payment_id),
  CONSTRAINT supplier_payment_reversals_payment_fk FOREIGN KEY (business_id, payment_id)
    REFERENCES public.supplier_payments(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT supplier_payment_reversals_actor_fk FOREIGN KEY (business_id, reversed_by_id)
    REFERENCES public.user_profiles(business_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE OR REPLACE FUNCTION public.guard_purchase_status_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF OLD.business_id <> NEW.business_id OR OLD.supplier_id <> NEW.supplier_id
    OR OLD.branch_id <> NEW.branch_id OR OLD.created_by_id <> NEW.created_by_id
    OR OLD.supplier_invoice_number <> NEW.supplier_invoice_number
    OR OLD.invoice_number_normalized <> NEW.invoice_number_normalized
    OR OLD.invoice_date <> NEW.invoice_date OR OLD.due_date IS DISTINCT FROM NEW.due_date
    OR OLD.subtotal <> NEW.subtotal OR OLD.discount <> NEW.discount
    OR OLD.additional_charges <> NEW.additional_charges OR OLD.total <> NEW.total
    OR OLD.attachment_reference IS DISTINCT FROM NEW.attachment_reference
    OR OLD.remarks IS DISTINCT FROM NEW.remarks THEN
    RAISE EXCEPTION 'Purchase details cannot be edited after workflow submission';
  END IF;
  IF OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;

  IF NOT (
    (OLD.status = 'DRAFT' AND NEW.status = 'SUBMITTED')
    OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('APPROVED', 'REJECTED'))
    OR (OLD.status = 'APPROVED' AND NEW.status = 'RECEIVED'
      AND EXISTS (
        SELECT 1
        FROM public.purchase_receipts r
        JOIN public.purchase_payables payable
          ON payable.business_id = r.business_id AND payable.purchase_id = r.purchase_id
        WHERE r.business_id = NEW.business_id AND r.purchase_id = NEW.id
          AND payable.amount = NEW.total
          AND (SELECT count(*) FROM public.purchase_receipt_lines receipt_line
            WHERE receipt_line.business_id = r.business_id AND receipt_line.purchase_id = r.purchase_id)
            = (SELECT count(*) FROM public.purchase_lines purchase_line
              WHERE purchase_line.business_id = r.business_id AND purchase_line.purchase_id = r.purchase_id)
          AND NOT EXISTS (
            SELECT 1
            FROM public.purchase_receipt_lines receipt_line
            JOIN public.purchase_lines purchase_line
              ON purchase_line.business_id = receipt_line.business_id
              AND purchase_line.purchase_id = receipt_line.purchase_id
              AND purchase_line.id = receipt_line.purchase_line_id
            WHERE receipt_line.business_id = r.business_id
              AND receipt_line.purchase_id = r.purchase_id
              AND receipt_line.received_quantity <> purchase_line.quantity
          )
      ))
    OR (OLD.status = 'RECEIVED' AND NEW.status = 'CORRECTED'
      AND EXISTS (SELECT 1 FROM public.purchase_corrections c
        WHERE c.business_id = NEW.business_id AND c.purchase_id = NEW.id))
  ) THEN
    RAISE EXCEPTION 'Invalid purchase workflow transition';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchases_status_guard
BEFORE UPDATE ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_status_change();

CREATE OR REPLACE FUNCTION public.guard_purchase_line_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  target_business_id uuid;
  target_purchase_id uuid;
BEGIN
  target_business_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.business_id ELSE NEW.business_id END;
  target_purchase_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.purchase_id ELSE NEW.purchase_id END;
  IF EXISTS (
    SELECT 1 FROM public.purchases p
    WHERE p.business_id = target_business_id AND p.id = target_purchase_id
      AND p.status <> 'DRAFT'
  ) THEN
    RAISE EXCEPTION 'Submitted purchase lines are immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchase_lines_are_draft_only
BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_lines
FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_line_mutation();

CREATE OR REPLACE FUNCTION public.guard_purchase_receipt_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.purchases purchase
    WHERE purchase.business_id = NEW.business_id AND purchase.id = NEW.purchase_id
      AND purchase.status = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'Only approved purchases can be received';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchase_receipts_require_approval
BEFORE INSERT ON public.purchase_receipts
FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_receipt_insert();

CREATE OR REPLACE FUNCTION public.guard_purchase_receipt_line_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.purchase_receipts receipt
    JOIN public.purchase_lines purchase_line
      ON purchase_line.business_id = NEW.business_id
      AND purchase_line.purchase_id = NEW.purchase_id
      AND purchase_line.id = NEW.purchase_line_id
    WHERE receipt.business_id = NEW.business_id
      AND receipt.purchase_id = NEW.purchase_id
      AND receipt.id = NEW.receipt_id
      AND purchase_line.quantity = NEW.received_quantity
  ) THEN
    RAISE EXCEPTION 'Full receipt quantity must match the approved purchase line quantity';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchase_receipt_lines_require_full_quantity
BEFORE INSERT ON public.purchase_receipt_lines
FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_receipt_line_insert();

CREATE OR REPLACE FUNCTION public.guard_purchase_payable_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.purchases purchase
    JOIN public.purchase_receipts receipt
      ON receipt.business_id = purchase.business_id AND receipt.purchase_id = purchase.id
    WHERE purchase.business_id = NEW.business_id AND purchase.id = NEW.purchase_id
      AND purchase.status = 'APPROVED' AND purchase.total = NEW.amount
  ) THEN
    RAISE EXCEPTION 'Payables can only be created for an approved, fully received purchase';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchase_payables_require_full_receipt
BEFORE INSERT ON public.purchase_payables
FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_payable_insert();

CREATE OR REPLACE FUNCTION public.reject_purchasing_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Purchasing history is permanent; use an authorised reversal or correction';
END;
$$;
CREATE TRIGGER purchase_receipts_are_immutable
BEFORE UPDATE OR DELETE ON public.purchase_receipts
FOR EACH ROW EXECUTE FUNCTION public.reject_purchasing_history_mutation();
CREATE TRIGGER purchase_receipt_lines_are_immutable
BEFORE UPDATE OR DELETE ON public.purchase_receipt_lines
FOR EACH ROW EXECUTE FUNCTION public.reject_purchasing_history_mutation();
CREATE TRIGGER purchase_payables_are_immutable
BEFORE UPDATE OR DELETE ON public.purchase_payables
FOR EACH ROW EXECUTE FUNCTION public.reject_purchasing_history_mutation();
CREATE TRIGGER purchase_corrections_are_immutable
BEFORE UPDATE OR DELETE ON public.purchase_corrections
FOR EACH ROW EXECUTE FUNCTION public.reject_purchasing_history_mutation();
CREATE TRIGGER supplier_payments_are_immutable
BEFORE UPDATE OR DELETE ON public.supplier_payments
FOR EACH ROW EXECUTE FUNCTION public.reject_purchasing_history_mutation();
CREATE TRIGGER supplier_payment_allocations_are_immutable
BEFORE UPDATE OR DELETE ON public.supplier_payment_allocations
FOR EACH ROW EXECUTE FUNCTION public.reject_purchasing_history_mutation();
CREATE TRIGGER supplier_payment_reversals_are_immutable
BEFORE UPDATE OR DELETE ON public.supplier_payment_reversals
FOR EACH ROW EXECUTE FUNCTION public.reject_purchasing_history_mutation();

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_receipt_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_payables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_payment_reversals ENABLE ROW LEVEL SECURITY;

CREATE POLICY suppliers_tenant_read ON public.suppliers FOR SELECT
  USING (public.is_active_tenant_member(business_id));
CREATE POLICY purchases_tenant_read ON public.purchases FOR SELECT
  USING (public.is_active_tenant_member(business_id) AND public.can_access_branch(business_id, branch_id));
CREATE POLICY purchase_lines_tenant_read ON public.purchase_lines FOR SELECT
  USING (public.is_active_tenant_member(business_id));
CREATE POLICY purchase_receipts_tenant_read ON public.purchase_receipts FOR SELECT
  USING (public.is_active_tenant_member(business_id));
CREATE POLICY purchase_receipt_lines_tenant_read ON public.purchase_receipt_lines FOR SELECT
  USING (public.is_active_tenant_member(business_id));
CREATE POLICY purchase_payables_tenant_read ON public.purchase_payables FOR SELECT
  USING (public.is_active_tenant_member(business_id));
CREATE POLICY purchase_corrections_tenant_read ON public.purchase_corrections FOR SELECT
  USING (public.is_active_tenant_member(business_id));
CREATE POLICY supplier_payments_tenant_read ON public.supplier_payments FOR SELECT
  USING (public.is_active_tenant_member(business_id) AND public.can_access_branch(business_id, branch_id));
CREATE POLICY supplier_payment_allocations_tenant_read ON public.supplier_payment_allocations FOR SELECT
  USING (public.is_active_tenant_member(business_id));
CREATE POLICY supplier_payment_reversals_tenant_read ON public.supplier_payment_reversals FOR SELECT
  USING (public.is_active_tenant_member(business_id));

REVOKE ALL ON public.suppliers, public.purchases, public.purchase_lines, public.purchase_receipts,
  public.purchase_receipt_lines, public.purchase_payables, public.purchase_corrections, public.supplier_payments,
  public.supplier_payment_allocations, public.supplier_payment_reversals FROM anon, authenticated;

INSERT INTO public.permissions (business_id, key, name, description)
SELECT b.id, permission.key, permission.name, permission.description
FROM public.businesses b
CROSS JOIN (VALUES
  ('suppliers.view', 'View suppliers', 'View suppliers within the business.'),
  ('suppliers.manage', 'Manage suppliers', 'Create and edit business suppliers.'),
  ('purchases.view', 'View purchases', 'View purchase bills for accessible branches.'),
  ('purchases.create', 'Create purchases', 'Create draft purchase bills.'),
  ('purchases.submit', 'Submit purchases', 'Submit draft purchases for approval.'),
  ('purchases.approve', 'Approve purchases', 'Approve or reject submitted purchases.'),
  ('purchases.receive', 'Receive purchases', 'Post physically received purchase stock and payable.'),
  ('purchases.correct', 'Correct purchases', 'Reverse received purchases with reason and audit history.'),
  ('supplier_payments.view', 'View supplier payments', 'View supplier payments and balances for accessible branches.'),
  ('supplier_payments.record', 'Record supplier payments', 'Record and allocate supplier payments.'),
  ('supplier_payments.reverse', 'Reverse supplier payments', 'Reverse posted supplier payments with reason.')
) AS permission(key, name, description)
ON CONFLICT (business_id, key) DO UPDATE SET
  name = EXCLUDED.name, description = EXCLUDED.description;

INSERT INTO public.role_permissions (business_id, role_id, permission_id)
SELECT role.business_id, role.id, permission.id
FROM public.roles role
JOIN public.permissions permission ON permission.business_id = role.business_id
WHERE role.key = 'owner'
  AND permission.key IN (
    'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create',
    'purchases.submit', 'purchases.approve', 'purchases.receive', 'purchases.correct',
    'supplier_payments.view', 'supplier_payments.record', 'supplier_payments.reverse'
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.seed_purchasing_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  INSERT INTO public.permissions (business_id, key, name, description)
  VALUES
    (NEW.id, 'suppliers.view', 'View suppliers', 'View suppliers within the business.'),
    (NEW.id, 'suppliers.manage', 'Manage suppliers', 'Create and edit business suppliers.'),
    (NEW.id, 'purchases.view', 'View purchases', 'View purchase bills for accessible branches.'),
    (NEW.id, 'purchases.create', 'Create purchases', 'Create draft purchase bills.'),
    (NEW.id, 'purchases.submit', 'Submit purchases', 'Submit draft purchases for approval.'),
    (NEW.id, 'purchases.approve', 'Approve purchases', 'Approve or reject submitted purchases.'),
    (NEW.id, 'purchases.receive', 'Receive purchases', 'Post physically received purchase stock and payable.'),
    (NEW.id, 'purchases.correct', 'Correct purchases', 'Reverse received purchases with reason and audit history.'),
    (NEW.id, 'supplier_payments.view', 'View supplier payments', 'View supplier payments and balances for accessible branches.'),
    (NEW.id, 'supplier_payments.record', 'Record supplier payments', 'Record and allocate supplier payments.'),
    (NEW.id, 'supplier_payments.reverse', 'Reverse supplier payments', 'Reverse posted supplier payments with reason.')
  ON CONFLICT (business_id, key) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.seed_purchasing_permissions() FROM PUBLIC;
CREATE TRIGGER seed_purchasing_permissions_after_business_insert
AFTER INSERT ON public.businesses
FOR EACH ROW EXECUTE FUNCTION public.seed_purchasing_permissions();

CREATE OR REPLACE FUNCTION public.grant_purchasing_permissions_to_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.key = 'owner' THEN
    INSERT INTO public.role_permissions (business_id, role_id, permission_id)
    SELECT NEW.business_id, NEW.id, permission.id
    FROM public.permissions permission
    WHERE permission.business_id = NEW.business_id
      AND permission.key IN (
        'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create',
        'purchases.submit', 'purchases.approve', 'purchases.receive', 'purchases.correct',
        'supplier_payments.view', 'supplier_payments.record', 'supplier_payments.reverse'
      )
    ON CONFLICT (role_id, permission_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.grant_purchasing_permissions_to_owner() FROM PUBLIC;
CREATE TRIGGER grant_purchasing_permissions_to_owner_after_insert
AFTER INSERT ON public.roles
FOR EACH ROW EXECUTE FUNCTION public.grant_purchasing_permissions_to_owner();
