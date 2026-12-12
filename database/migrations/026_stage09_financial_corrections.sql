-- Up Migration
-- DEVELOPMENT ONLY - DO NOT APPLY TO PRODUCTION.
-- =============================================================================
-- Migration 026: Stage 09 — Owner-Controlled Financial Corrections
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Extends idempotency_records.operation_type with Stage 09 correction
--     operations while preserving all historical Stage 01–08 operation types.
--   • Adds auditable 1:1 replacement invoice linkage (invoices.replaced_from_invoice_id
--     and invoice_issuance_intents.replaces_invoice_id) enforced by immutable,
--     Owner-only SECURITY DEFINER triggers and partial unique index.
--   • Adds strictly append-only operational_expense_adjustments ledger supporting
--     ENTRY_REVERSAL and CASH_RECOVERY plus optional 1:1 replacement linkage.
--   • Adds strictly append-only worker_advance_adjustments ledger supporting
--     AMOUNT_CORRECTION and VOID while blocking unsafe changes once an advance
--     date falls inside an APPROVED payroll entry's period.
--   • Preserves migrations 001–025 untouched and enforces FORCE ROW LEVEL SECURITY
--     and least-privilege npr_app_user grants.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extend idempotency_records operation types (preserve all existing 8 types)
-- -----------------------------------------------------------------------------
ALTER TABLE public.idempotency_records
    DROP CONSTRAINT IF EXISTS idempotency_records_operation_type_check;

ALTER TABLE public.idempotency_records
    ADD CONSTRAINT idempotency_records_operation_type_check CHECK (
        operation_type IN (
            'ISSUE_INVOICE',
            'RECORD_PAYMENT',
            'PAYMENT_ADJUSTMENT',
            'ISSUE_CREDIT_NOTE',
            'UPDATE_MATERIAL_PRICE',
            'RECORD_WORKER_ADVANCE',
            'RECORD_SALARY_PAYMENT',
            'RECORD_EXPENSE',
            'CANCEL_INVOICE',
            'ADJUST_EXPENSE',
            'ADJUST_WORKER_ADVANCE'
        )
    );

-- -----------------------------------------------------------------------------
-- 2. Auditable 1:1 Linked Replacement Invoice Relationship
-- -----------------------------------------------------------------------------
ALTER TABLE public.invoices
    ADD COLUMN replaced_from_invoice_id BIGINT NULL
        REFERENCES public.invoices(id) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE public.invoices
    ADD CONSTRAINT chk_invoices_not_self_replaced
        CHECK (replaced_from_invoice_id IS NULL OR replaced_from_invoice_id <> id);

CREATE UNIQUE INDEX uq_invoices_replaced_from_invoice_id
    ON public.invoices (replaced_from_invoice_id)
    WHERE replaced_from_invoice_id IS NOT NULL;

ALTER TABLE public.invoice_issuance_intents
    ADD COLUMN replaces_invoice_id BIGINT NULL
        REFERENCES public.invoices(id) ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE INDEX idx_invoice_intents_replaces_invoice_id
    ON public.invoice_issuance_intents (replaces_invoice_id)
    WHERE replaces_invoice_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.enforce_invoice_replacement_link()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;
    v_orig_status VARCHAR(20);
    v_intent_replaces BIGINT;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.replaced_from_invoice_id IS DISTINCT FROM OLD.replaced_from_invoice_id THEN
            RAISE EXCEPTION 'Invoice replacement linkage is permanently immutable'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.replaced_from_invoice_id IS NULL THEN
        IF NEW.invoice_issuance_intent_id IS NOT NULL THEN
            SELECT replaces_invoice_id
            INTO v_intent_replaces
            FROM public.invoice_issuance_intents
            WHERE id = NEW.invoice_issuance_intent_id;

            IF v_intent_replaces IS NOT NULL THEN
                RAISE EXCEPTION 'Replacement issuance intent % must populate replaced_from_invoice_id on the created invoice',
                    NEW.invoice_issuance_intent_id
                    USING ERRCODE = '23514';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    SELECT role, is_active
    INTO v_actor_role, v_actor_active
    FROM public.users
    WHERE id = NEW.issued_by_user_id;

    IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Only active OWNER accounts can issue linked replacement invoices'
            USING ERRCODE = '42501';
    END IF;

    SELECT status
    INTO v_orig_status
    FROM public.invoices
    WHERE id = NEW.replaced_from_invoice_id
    FOR UPDATE;

    IF v_orig_status IS NULL THEN
        RAISE EXCEPTION 'Original invoice % does not exist for replacement', NEW.replaced_from_invoice_id
            USING ERRCODE = '23503';
    END IF;

    IF v_orig_status IS DISTINCT FROM 'CANCELLED' THEN
        RAISE EXCEPTION 'Replacement invoice can only link to a CANCELLED invoice (id: %, status: %)',
            NEW.replaced_from_invoice_id, v_orig_status
            USING ERRCODE = '23514';
    END IF;

    IF NEW.invoice_issuance_intent_id IS NOT NULL THEN
        SELECT replaces_invoice_id
        INTO v_intent_replaces
        FROM public.invoice_issuance_intents
        WHERE id = NEW.invoice_issuance_intent_id;

        IF v_intent_replaces IS DISTINCT FROM NEW.replaced_from_invoice_id THEN
            RAISE EXCEPTION 'Invoice replaced_from_invoice_id (%) must match issuance intent replaces_invoice_id (%)',
                NEW.replaced_from_invoice_id, v_intent_replaces
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_invoices_replacement_link
    BEFORE INSERT OR UPDATE ON invoices
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_invoice_replacement_link();

CREATE OR REPLACE FUNCTION public.enforce_intent_replacement_link()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;
    v_orig_status VARCHAR(20);
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.replaces_invoice_id IS DISTINCT FROM OLD.replaces_invoice_id THEN
            RAISE EXCEPTION 'Issuance intent replaces_invoice_id linkage is permanently immutable'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.replaces_invoice_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT role, is_active
    INTO v_actor_role, v_actor_active
    FROM public.users
    WHERE id = NEW.created_by_user_id;

    IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Only active OWNER accounts can initiate linked replacement invoice intents'
            USING ERRCODE = '42501';
    END IF;

    SELECT status
    INTO v_orig_status
    FROM public.invoices
    WHERE id = NEW.replaces_invoice_id;

    IF v_orig_status IS NULL THEN
        RAISE EXCEPTION 'Target invoice % does not exist for replacement', NEW.replaces_invoice_id
            USING ERRCODE = '23503';
    END IF;

    IF v_orig_status IS DISTINCT FROM 'CANCELLED' THEN
        RAISE EXCEPTION 'Linked replacement intent requires original invoice % to be CANCELLED (current status: %)',
            NEW.replaces_invoice_id, v_orig_status
            USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.invoices i
        WHERE i.replaced_from_invoice_id = NEW.replaces_invoice_id
    ) THEN
        RAISE EXCEPTION 'Invoice % already has a linked replacement invoice', NEW.replaces_invoice_id
            USING ERRCODE = '23505';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_invoice_intents_replacement_link
    BEFORE INSERT OR UPDATE ON invoice_issuance_intents
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_intent_replacement_link();

-- -----------------------------------------------------------------------------
-- 3. Append-Only Operational Expense Adjustments Ledger
-- -----------------------------------------------------------------------------
CREATE SEQUENCE expense_adjustment_number_seq START WITH 1 INCREMENT BY 1 NO CYCLE;

CREATE TABLE operational_expense_adjustments (
    id BIGSERIAL PRIMARY KEY,
    adjustment_number VARCHAR(32) NOT NULL UNIQUE
        DEFAULT ('NPR-EADJ-' || LPAD(nextval('public.expense_adjustment_number_seq'::regclass)::text, 6, '0')),
    original_expense_id BIGINT NOT NULL
        REFERENCES public.operational_expenses(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    adjustment_type VARCHAR(20) NOT NULL
        CHECK (adjustment_type IN ('ENTRY_REVERSAL', 'CASH_RECOVERY')),
    adjustment_amount NUMERIC(12, 2) NOT NULL CHECK (adjustment_amount > 0.00),
    replacement_expense_id BIGINT NULL
        REFERENCES public.operational_expenses(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    authorized_by_owner_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    reason TEXT NOT NULL CHECK (length(trim(reason)) >= 10),
    idempotency_key VARCHAR(64) NOT NULL UNIQUE CHECK (length(trim(idempotency_key)) >= 16),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_expense_adj_not_self_replacement
        CHECK (replacement_expense_id IS NULL OR replacement_expense_id <> original_expense_id)
);

CREATE INDEX idx_operational_expense_adjustments_orig
    ON operational_expense_adjustments (original_expense_id, id DESC);
CREATE INDEX idx_operational_expense_adjustments_created
    ON operational_expense_adjustments (created_at DESC);
CREATE UNIQUE INDEX uq_operational_expense_adjustments_replacement
    ON operational_expense_adjustments (replacement_expense_id)
    WHERE replacement_expense_id IS NOT NULL;
CREATE UNIQUE INDEX uq_operational_expense_adjustments_orig_replacement
    ON operational_expense_adjustments (original_expense_id)
    WHERE replacement_expense_id IS NOT NULL;

CREATE TRIGGER trg_operational_expense_adjustments_append_only
    BEFORE UPDATE OR DELETE ON operational_expense_adjustments
    FOR EACH ROW
    EXECUTE FUNCTION public.forbid_append_only_mutation();

CREATE OR REPLACE FUNCTION public.enforce_expense_adjustment_bounds()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;
    v_original_amount NUMERIC(12, 2);
    v_prior_adjusted NUMERIC(12, 2);
BEGIN
    SELECT role, is_active
    INTO v_actor_role, v_actor_active
    FROM public.users
    WHERE id = NEW.authorized_by_owner_id;

    IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Only active OWNER accounts can authorize operational expense corrections'
            USING ERRCODE = '42501';
    END IF;

    SELECT amount
    INTO v_original_amount
    FROM public.operational_expenses
    WHERE id = NEW.original_expense_id
    FOR UPDATE;

    IF v_original_amount IS NULL THEN
        RAISE EXCEPTION 'Original operational expense % does not exist', NEW.original_expense_id
            USING ERRCODE = '23503';
    END IF;

    SELECT COALESCE(SUM(adjustment_amount), 0.00)::NUMERIC(12, 2)
    INTO v_prior_adjusted
    FROM public.operational_expense_adjustments
    WHERE original_expense_id = NEW.original_expense_id;

    IF v_prior_adjusted + NEW.adjustment_amount > v_original_amount THEN
        RAISE EXCEPTION 'Total expense adjustments (%) cannot exceed original expense amount (%) for expense %',
            (v_prior_adjusted + NEW.adjustment_amount), v_original_amount, NEW.original_expense_id
            USING ERRCODE = '23514';
    END IF;

    IF NEW.replacement_expense_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.operational_expenses oe WHERE oe.id = NEW.replacement_expense_id
        ) THEN
            RAISE EXCEPTION 'Replacement operational expense % does not exist', NEW.replacement_expense_id
                USING ERRCODE = '23503';
        END IF;

        IF (v_prior_adjusted + NEW.adjustment_amount) <> v_original_amount THEN
            RAISE EXCEPTION 'Linking a replacement expense requires fully reversing the remaining balance of original expense %',
                NEW.original_expense_id
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_operational_expense_adjustments_before_insert
    BEFORE INSERT ON operational_expense_adjustments
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_expense_adjustment_bounds();

-- -----------------------------------------------------------------------------
-- 4. Append-Only Worker Advance Adjustments Ledger
-- -----------------------------------------------------------------------------
CREATE SEQUENCE advance_adjustment_number_seq START WITH 1 INCREMENT BY 1 NO CYCLE;

CREATE TABLE worker_advance_adjustments (
    id BIGSERIAL PRIMARY KEY,
    adjustment_number VARCHAR(32) NOT NULL UNIQUE
        DEFAULT ('NPR-AADJ-' || LPAD(nextval('public.advance_adjustment_number_seq'::regclass)::text, 6, '0')),
    worker_advance_id BIGINT NOT NULL
        REFERENCES public.worker_advances(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    worker_id BIGINT NOT NULL
        REFERENCES public.workers(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    adjustment_type VARCHAR(20) NOT NULL
        CHECK (adjustment_type IN ('VOID', 'AMOUNT_CORRECTION')),
    prior_effective_amount NUMERIC(12, 2) NOT NULL CHECK (prior_effective_amount >= 0.00),
    corrected_amount NUMERIC(12, 2) NOT NULL CHECK (corrected_amount >= 0.00),
    adjustment_delta NUMERIC(12, 2) NOT NULL,
    authorized_by_owner_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    reason TEXT NOT NULL CHECK (length(trim(reason)) >= 10),
    idempotency_key VARCHAR(64) NOT NULL UNIQUE CHECK (length(trim(idempotency_key)) >= 16),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_advance_adj_delta
        CHECK (adjustment_delta = (corrected_amount - prior_effective_amount)),
    CONSTRAINT chk_advance_adj_amounts CHECK (
        (adjustment_type = 'VOID' AND corrected_amount = 0.00 AND prior_effective_amount > 0.00) OR
        (adjustment_type = 'AMOUNT_CORRECTION' AND corrected_amount > 0.00 AND corrected_amount <> prior_effective_amount)
    )
);

CREATE INDEX idx_worker_advance_adjustments_adv
    ON worker_advance_adjustments (worker_advance_id, id DESC);
CREATE INDEX idx_worker_advance_adjustments_worker
    ON worker_advance_adjustments (worker_id, created_at DESC);
CREATE INDEX idx_worker_advance_adjustments_created
    ON worker_advance_adjustments (created_at DESC);

CREATE TRIGGER trg_worker_advance_adjustments_append_only
    BEFORE UPDATE OR DELETE ON worker_advance_adjustments
    FOR EACH ROW
    EXECUTE FUNCTION public.forbid_append_only_mutation();

CREATE OR REPLACE FUNCTION public.enforce_worker_advance_adjustment_bounds()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;
    v_adv_worker_id BIGINT;
    v_adv_date DATE;
    v_original_amount NUMERIC(12, 2);
    v_last_adj_type VARCHAR(20);
    v_last_corrected NUMERIC(12, 2);
    v_current_effective NUMERIC(12, 2);
    v_settled_period_label VARCHAR(100);
BEGIN
    SELECT role, is_active
    INTO v_actor_role, v_actor_active
    FROM public.users
    WHERE id = NEW.authorized_by_owner_id;

    IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Only active OWNER accounts can authorize salary advance corrections'
            USING ERRCODE = '42501';
    END IF;

    SELECT worker_id, advance_date, amount
    INTO v_adv_worker_id, v_adv_date, v_original_amount
    FROM public.worker_advances
    WHERE id = NEW.worker_advance_id
    FOR UPDATE;

    IF v_adv_worker_id IS NULL THEN
        RAISE EXCEPTION 'Worker advance % does not exist', NEW.worker_advance_id
            USING ERRCODE = '23503';
    END IF;

    IF NEW.worker_id IS DISTINCT FROM v_adv_worker_id THEN
        RAISE EXCEPTION 'Worker advance adjustment worker_id (%) does not match advance worker_id (%)',
            NEW.worker_id, v_adv_worker_id
            USING ERRCODE = '23514';
    END IF;

    -- Prevent unsafe modifications once an APPROVED payroll entry incorporates this advance date
    SELECT pp.period_label
    INTO v_settled_period_label
    FROM public.payroll_entries pe
    JOIN public.payroll_periods pp ON pp.id = pe.payroll_period_id
    WHERE pe.worker_id = v_adv_worker_id
      AND pe.status = 'APPROVED'
      AND v_adv_date >= pp.start_date
      AND v_adv_date <= pp.end_date
    LIMIT 1;

    IF v_settled_period_label IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot adjust worker advance % because it is already incorporated into APPROVED payroll period "%"',
            NEW.worker_advance_id, v_settled_period_label
            USING ERRCODE = '23514';
    END IF;

    SELECT adjustment_type, corrected_amount
    INTO v_last_adj_type, v_last_corrected
    FROM public.worker_advance_adjustments
    WHERE worker_advance_id = NEW.worker_advance_id
    ORDER BY id DESC
    LIMIT 1;

    IF v_last_adj_type = 'VOID' THEN
        RAISE EXCEPTION 'Cannot adjust worker advance % because it has already been voided',
            NEW.worker_advance_id
            USING ERRCODE = '23514';
    END IF;

    IF v_last_adj_type IS NOT NULL THEN
        v_current_effective := v_last_corrected;
    ELSE
        v_current_effective := v_original_amount;
    END IF;

    IF NEW.prior_effective_amount IS DISTINCT FROM v_current_effective THEN
        RAISE EXCEPTION 'Stale prior effective amount for worker advance %: expected %, got %',
            NEW.worker_advance_id, v_current_effective, NEW.prior_effective_amount
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_worker_advance_adjustments_before_insert
    BEFORE INSERT ON worker_advance_adjustments
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_worker_advance_adjustment_bounds();

-- -----------------------------------------------------------------------------
-- 5. Row-Level Security (FORCE RLS) & Least-Privilege Runtime Permissions
-- -----------------------------------------------------------------------------
ALTER TABLE public.operational_expense_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operational_expense_adjustments FORCE ROW LEVEL SECURITY;

ALTER TABLE public.worker_advance_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.worker_advance_adjustments FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.operational_expense_adjustments FROM PUBLIC;
REVOKE ALL ON TABLE public.worker_advance_adjustments FROM PUBLIC;
REVOKE ALL ON SEQUENCE
    public.expense_adjustment_number_seq,
    public.operational_expense_adjustments_id_seq,
    public.advance_adjustment_number_seq,
    public.worker_advance_adjustments_id_seq
FROM PUBLIC;

REVOKE ALL ON FUNCTION
    public.enforce_invoice_replacement_link(),
    public.enforce_intent_replacement_link(),
    public.enforce_expense_adjustment_bounds(),
    public.enforce_worker_advance_adjustment_bounds()
FROM PUBLIC;

DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.operational_expense_adjustments FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON TABLE public.worker_advance_adjustments FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.expense_adjustment_number_seq FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.operational_expense_adjustments_id_seq FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.advance_adjustment_number_seq FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.worker_advance_adjustments_id_seq FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_invoice_replacement_link() FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_intent_replacement_link() FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_expense_adjustment_bounds() FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_worker_advance_adjustment_bounds() FROM %I', v_role);
        END IF;
    END LOOP;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'npr_app_user') THEN
        REVOKE ALL ON FUNCTION
            public.enforce_invoice_replacement_link(),
            public.enforce_intent_replacement_link(),
            public.enforce_expense_adjustment_bounds(),
            public.enforce_worker_advance_adjustment_bounds()
        FROM npr_app_user;

        GRANT USAGE, SELECT ON SEQUENCE
            public.expense_adjustment_number_seq,
            public.operational_expense_adjustments_id_seq,
            public.advance_adjustment_number_seq,
            public.worker_advance_adjustments_id_seq
        TO npr_app_user;

        GRANT SELECT, INSERT ON TABLE
            public.operational_expense_adjustments,
            public.worker_advance_adjustments
        TO npr_app_user;

        DROP POLICY IF EXISTS app_expense_adjustments_select ON public.operational_expense_adjustments;
        DROP POLICY IF EXISTS app_expense_adjustments_insert ON public.operational_expense_adjustments;
        CREATE POLICY app_expense_adjustments_select
            ON public.operational_expense_adjustments
            FOR SELECT TO npr_app_user
            USING (true);
        CREATE POLICY app_expense_adjustments_insert
            ON public.operational_expense_adjustments
            FOR INSERT TO npr_app_user
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = authorized_by_owner_id
                      AND u.role = 'OWNER'
                      AND u.is_active = true
                )
            );

        DROP POLICY IF EXISTS app_worker_advance_adjustments_select ON public.worker_advance_adjustments;
        DROP POLICY IF EXISTS app_worker_advance_adjustments_insert ON public.worker_advance_adjustments;
        CREATE POLICY app_worker_advance_adjustments_select
            ON public.worker_advance_adjustments
            FOR SELECT TO npr_app_user
            USING (true);
        CREATE POLICY app_worker_advance_adjustments_insert
            ON public.worker_advance_adjustments
            FOR INSERT TO npr_app_user
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = authorized_by_owner_id
                      AND u.role = 'OWNER'
                      AND u.is_active = true
                )
            );
    END IF;
END;
$$;

