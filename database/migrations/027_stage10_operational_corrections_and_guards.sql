-- Up Migration
-- DEVELOPMENT ONLY - DO NOT APPLY TO PRODUCTION.
-- =============================================================================
-- Migration 027: Stage 10 — Operational Corrections Ledger & Payroll Guards
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Extends idempotency_records.operation_type with 'CORRECT_OPERATIONAL_RECORD'
--     while preserving all historical Stage 01–09 operation types.
--   • Extends operational_approval_history.action with 'VOIDED' and 'CORRECTED'
--     while preserving all historical actions.
--   • Adds strictly append-only operational_record_corrections ledger enabling
--     Owner-controlled VOID or 1:1 REPLACEMENT of APPROVED attendance,
--     machine work logs, and production logs without mutating immutable rows.
--   • Blocks APPROVED attendance void/replacement whenever the worker already has
--     an APPROVED payroll entry covering that attendance date.
--   • Preserves migrations 001–026 untouched and enforces FORCE ROW LEVEL SECURITY
--     and least-privilege npr_app_user grants.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extend idempotency_records operation types (preserve all existing 11 types)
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
            'ADJUST_WORKER_ADVANCE',
            'CORRECT_OPERATIONAL_RECORD'
        )
    );

-- -----------------------------------------------------------------------------
-- 2. Extend operational_approval_history.action for VOIDED / CORRECTED entries
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_con_name TEXT;
BEGIN
    SELECT c.conname
    INTO v_con_name
    FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = 'public.operational_approval_history'::regclass
      AND c.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%UPDATED_DRAFT%'
    LIMIT 1;

    IF v_con_name IS NOT NULL THEN
        EXECUTE format(
            'ALTER TABLE public.operational_approval_history DROP CONSTRAINT %I',
            v_con_name
        );
    END IF;
END;
$$;

ALTER TABLE public.operational_approval_history
    ADD CONSTRAINT chk_operational_approval_history_action CHECK (
        action IN (
            'CREATED',
            'UPDATED_DRAFT',
            'SUBMITTED',
            'APPROVED',
            'RETURNED_FOR_CORRECTION',
            'CANCELLED',
            'VOIDED',
            'CORRECTED'
        )
    );

-- -----------------------------------------------------------------------------
-- 3. Append-Only Operational Record Corrections Ledger (Attendance / Machine / Production)
-- -----------------------------------------------------------------------------
CREATE SEQUENCE operational_record_correction_seq START WITH 1 INCREMENT BY 1 NO CYCLE;

CREATE TABLE operational_record_corrections (
    id BIGSERIAL PRIMARY KEY,
    correction_number VARCHAR(32) NOT NULL UNIQUE
        DEFAULT ('NPR-OCOR-' || LPAD(nextval('public.operational_record_correction_seq'::regclass)::text, 6, '0')),
    record_type VARCHAR(30) NOT NULL
        CHECK (record_type IN ('ATTENDANCE', 'MACHINE_LOG', 'PRODUCTION_LOG')),
    original_record_id BIGINT NOT NULL CHECK (original_record_id > 0),
    correction_type VARCHAR(20) NOT NULL
        CHECK (correction_type IN ('VOID', 'REPLACEMENT')),
    replacement_record_id BIGINT NULL CHECK (replacement_record_id IS NULL OR replacement_record_id > 0),
    authorized_by_owner_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    reason TEXT NOT NULL CHECK (length(trim(reason)) >= 10),
    idempotency_key VARCHAR(64) NOT NULL UNIQUE CHECK (length(trim(idempotency_key)) >= 16),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_op_corr_repl_consistency CHECK (
        (correction_type = 'VOID' AND replacement_record_id IS NULL) OR
        (correction_type = 'REPLACEMENT' AND replacement_record_id IS NOT NULL AND replacement_record_id <> original_record_id)
    )
);

CREATE UNIQUE INDEX uq_operational_record_corrections_orig
    ON operational_record_corrections (record_type, original_record_id);

CREATE UNIQUE INDEX uq_operational_record_corrections_repl
    ON operational_record_corrections (record_type, replacement_record_id)
    WHERE replacement_record_id IS NOT NULL;

CREATE INDEX idx_operational_record_corrections_created
    ON operational_record_corrections (created_at DESC);

CREATE TRIGGER trg_operational_record_corrections_append_only
    BEFORE UPDATE OR DELETE ON operational_record_corrections
    FOR EACH ROW
    EXECUTE FUNCTION public.forbid_append_only_mutation();

CREATE OR REPLACE FUNCTION public.enforce_operational_record_correction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;
    v_orig_status VARCHAR(30);
    v_repl_status VARCHAR(30);
    v_att_worker_id BIGINT;
    v_att_work_date DATE;
    v_settled_period_label VARCHAR(100);
BEGIN
    SELECT role, is_active
    INTO v_actor_role, v_actor_active
    FROM public.users
    WHERE id = NEW.authorized_by_owner_id;

    IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Only active OWNER accounts can correct approved operational records'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.record_type = 'ATTENDANCE' THEN
        SELECT approval_status, worker_id, work_date
        INTO v_orig_status, v_att_worker_id, v_att_work_date
        FROM public.worker_attendance
        WHERE id = NEW.original_record_id
        FOR UPDATE;

        IF v_orig_status IS NULL THEN
            RAISE EXCEPTION 'Attendance record % does not exist', NEW.original_record_id
                USING ERRCODE = '23503';
        END IF;

        IF v_orig_status IS DISTINCT FROM 'APPROVED' THEN
            RAISE EXCEPTION 'Attendance record % must be APPROVED before Owner correction (status: %)',
                NEW.original_record_id, v_orig_status
                USING ERRCODE = '23514';
        END IF;

        -- Block silent/unsafe changes to approved attendance already incorporated into APPROVED payroll
        SELECT pp.period_label
        INTO v_settled_period_label
        FROM public.payroll_entries pe
        JOIN public.payroll_periods pp ON pp.id = pe.payroll_period_id
        WHERE pe.worker_id = v_att_worker_id
          AND pe.status = 'APPROVED'
          AND v_att_work_date >= pp.start_date
          AND v_att_work_date <= pp.end_date
        LIMIT 1;

        IF v_settled_period_label IS NOT NULL THEN
            RAISE EXCEPTION 'Cannot correct approved attendance % because it falls inside APPROVED payroll period "%"',
                NEW.original_record_id, v_settled_period_label
                USING ERRCODE = '23514';
        END IF;

        IF NEW.replacement_record_id IS NOT NULL THEN
            SELECT approval_status
            INTO v_repl_status
            FROM public.worker_attendance
            WHERE id = NEW.replacement_record_id;

            IF v_repl_status IS DISTINCT FROM 'APPROVED' THEN
                RAISE EXCEPTION 'Replacement attendance record % must be APPROVED', NEW.replacement_record_id
                    USING ERRCODE = '23514';
            END IF;
        END IF;

    ELSIF NEW.record_type = 'MACHINE_LOG' THEN
        SELECT approval_status
        INTO v_orig_status
        FROM public.machine_work_logs
        WHERE id = NEW.original_record_id
        FOR UPDATE;

        IF v_orig_status IS NULL THEN
            RAISE EXCEPTION 'Machine work log % does not exist', NEW.original_record_id
                USING ERRCODE = '23503';
        END IF;

        IF v_orig_status IS DISTINCT FROM 'APPROVED' THEN
            RAISE EXCEPTION 'Machine work log % must be APPROVED before Owner correction (status: %)',
                NEW.original_record_id, v_orig_status
                USING ERRCODE = '23514';
        END IF;

        IF NEW.replacement_record_id IS NOT NULL THEN
            SELECT approval_status
            INTO v_repl_status
            FROM public.machine_work_logs
            WHERE id = NEW.replacement_record_id;

            IF v_repl_status IS DISTINCT FROM 'APPROVED' THEN
                RAISE EXCEPTION 'Replacement machine work log % must be APPROVED', NEW.replacement_record_id
                    USING ERRCODE = '23514';
            END IF;
        END IF;

    ELSIF NEW.record_type = 'PRODUCTION_LOG' THEN
        SELECT approval_status
        INTO v_orig_status
        FROM public.production_logs
        WHERE id = NEW.original_record_id
        FOR UPDATE;

        IF v_orig_status IS NULL THEN
            RAISE EXCEPTION 'Production log % does not exist', NEW.original_record_id
                USING ERRCODE = '23503';
        END IF;

        IF v_orig_status IS DISTINCT FROM 'APPROVED' THEN
            RAISE EXCEPTION 'Production log % must be APPROVED before Owner correction (status: %)',
                NEW.original_record_id, v_orig_status
                USING ERRCODE = '23514';
        END IF;

        IF NEW.replacement_record_id IS NOT NULL THEN
            SELECT approval_status
            INTO v_repl_status
            FROM public.production_logs
            WHERE id = NEW.replacement_record_id;

            IF v_repl_status IS DISTINCT FROM 'APPROVED' THEN
                RAISE EXCEPTION 'Replacement production log % must be APPROVED', NEW.replacement_record_id
                    USING ERRCODE = '23514';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_operational_record_corrections_before_insert
    BEFORE INSERT ON operational_record_corrections
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_operational_record_correction();

-- -----------------------------------------------------------------------------
-- 4. Row-Level Security (FORCE RLS) & Least-Privilege Runtime Permissions
-- -----------------------------------------------------------------------------
ALTER TABLE public.operational_record_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operational_record_corrections FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.operational_record_corrections FROM PUBLIC;
REVOKE ALL ON SEQUENCE
    public.operational_record_correction_seq,
    public.operational_record_corrections_id_seq
FROM PUBLIC;

REVOKE ALL ON FUNCTION public.enforce_operational_record_correction() FROM PUBLIC;

DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.operational_record_corrections FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.operational_record_correction_seq FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.operational_record_corrections_id_seq FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_operational_record_correction() FROM %I', v_role);
        END IF;
    END LOOP;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'npr_app_user') THEN
        REVOKE ALL ON FUNCTION public.enforce_operational_record_correction() FROM npr_app_user;

        GRANT USAGE, SELECT ON SEQUENCE
            public.operational_record_correction_seq,
            public.operational_record_corrections_id_seq
        TO npr_app_user;

        GRANT SELECT, INSERT ON TABLE public.operational_record_corrections TO npr_app_user;

        DROP POLICY IF EXISTS app_operational_record_corrections_select ON public.operational_record_corrections;
        DROP POLICY IF EXISTS app_operational_record_corrections_insert ON public.operational_record_corrections;
        CREATE POLICY app_operational_record_corrections_select
            ON public.operational_record_corrections
            FOR SELECT TO npr_app_user
            USING (true);
        CREATE POLICY app_operational_record_corrections_insert
            ON public.operational_record_corrections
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
