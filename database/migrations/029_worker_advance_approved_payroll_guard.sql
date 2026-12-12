-- Up Migration
-- =============================================================================
-- Migration 029: Worker Advance Approved Payroll Guard & Concurrency Serialization
-- Purpose:
--   - Enforce database-level protection preventing insertion of new worker
--     advances whose advance_date falls within an already APPROVED payroll
--     entry's period for the same worker.
--   - Acquire the shared worker-level transaction advisory lock
--     ('worker_payroll_adv_lock:<worker_id>') inside the trigger so even direct
--     SQL inserts serialize safely against concurrent payroll approval.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.enforce_worker_advance_approved_payroll_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_settled_period_label VARCHAR(100);
BEGIN
    -- Serialize concurrent advance inserts vs payroll approval / adjustments for this worker
    PERFORM pg_advisory_xact_lock(
        ('x' || substr(md5('worker_payroll_adv_lock:' || NEW.worker_id::text), 1, 16))::bit(64)::bigint
    );

    SELECT pp.period_label
    INTO v_settled_period_label
    FROM public.payroll_entries pe
    JOIN public.payroll_periods pp ON pp.id = pe.payroll_period_id
    WHERE pe.worker_id = NEW.worker_id
      AND pe.status = 'APPROVED'
      AND NEW.advance_date >= pp.start_date
      AND NEW.advance_date <= pp.end_date
    LIMIT 1;

    IF v_settled_period_label IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot record worker advance on % because it falls inside APPROVED payroll period "%"',
            NEW.advance_date, v_settled_period_label
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_worker_advance_approved_payroll_guard() FROM PUBLIC;

DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
            EXECUTE format(
                'REVOKE ALL ON FUNCTION public.enforce_worker_advance_approved_payroll_guard() FROM %I',
                v_role
            );
        END IF;
    END LOOP;
END
$$;

DROP TRIGGER IF EXISTS trg_worker_advances_approved_payroll_guard ON public.worker_advances;

CREATE TRIGGER trg_worker_advances_approved_payroll_guard
    BEFORE INSERT ON public.worker_advances
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_worker_advance_approved_payroll_guard();
