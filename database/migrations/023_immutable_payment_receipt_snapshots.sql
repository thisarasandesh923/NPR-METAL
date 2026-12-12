-- Up Migration
-- =============================================================================
-- Migration 023: Immutable Payment-Time Balance Snapshots
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Forward-only transactional schema migration following 022.
--   • Preserves all existing pre-023 payment rows with NULL snapshot fields
--     (no speculative historical backfill).
--   • Enforces completeness, exact arithmetic, and authoritative balance/actor
--     matching on all new payments inserted after migration 023 via
--     public.enforce_payment_insert_bounds() under canonical invoice FOR UPDATE lock.
--   • Preserves existing append-only protections, RLS policies, and
--     least-privilege grants for npr_app_user.
-- =============================================================================

ALTER TABLE public.payments
  ADD COLUMN previous_balance_snapshot NUMERIC(12, 2) NULL,
  ADD COLUMN resulting_balance_snapshot NUMERIC(12, 2) NULL,
  ADD COLUMN effective_invoice_liability_snapshot NUMERIC(12, 2) NULL,
  ADD COLUMN received_by_name_snapshot VARCHAR(100) NULL,
  ADD COLUMN snapshot_version SMALLINT NULL;

ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_amount_finite
    CHECK (
      amount <> 'NaN'::numeric
      AND amount <> 'Infinity'::numeric
      AND amount <> '-Infinity'::numeric
      AND amount <= 9999999999.99
    ),
  ADD CONSTRAINT chk_payments_snapshot_completeness
    CHECK (
      (
        previous_balance_snapshot IS NULL
        AND resulting_balance_snapshot IS NULL
        AND effective_invoice_liability_snapshot IS NULL
        AND received_by_name_snapshot IS NULL
        AND snapshot_version IS NULL
      )
      OR
      (
        previous_balance_snapshot IS NOT NULL
        AND resulting_balance_snapshot IS NOT NULL
        AND effective_invoice_liability_snapshot IS NOT NULL
        AND received_by_name_snapshot IS NOT NULL
        AND length(trim(received_by_name_snapshot)) >= 2
        AND snapshot_version IS NOT NULL
        AND snapshot_version = 1
      )
    ),
  ADD CONSTRAINT chk_payments_snapshot_arithmetic
    CHECK (
      previous_balance_snapshot IS NULL
      OR (
        effective_invoice_liability_snapshot <> 'NaN'::numeric
        AND effective_invoice_liability_snapshot <> 'Infinity'::numeric
        AND effective_invoice_liability_snapshot <> '-Infinity'::numeric
        AND previous_balance_snapshot <> 'NaN'::numeric
        AND previous_balance_snapshot <> 'Infinity'::numeric
        AND previous_balance_snapshot <> '-Infinity'::numeric
        AND resulting_balance_snapshot <> 'NaN'::numeric
        AND resulting_balance_snapshot <> 'Infinity'::numeric
        AND resulting_balance_snapshot <> '-Infinity'::numeric
        AND effective_invoice_liability_snapshot >= 0.00
        AND effective_invoice_liability_snapshot <= 9999999999.99
        AND previous_balance_snapshot >= amount
        AND previous_balance_snapshot <= effective_invoice_liability_snapshot
        AND resulting_balance_snapshot >= 0.00
        AND resulting_balance_snapshot <= 9999999999.99
        AND resulting_balance_snapshot = (previous_balance_snapshot - amount)
      )
    );

CREATE OR REPLACE FUNCTION public.enforce_payment_insert_bounds()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_grand_total NUMERIC(12, 2);
    v_inv_status VARCHAR(20);
    v_credited NUMERIC(12, 2);
    v_gross_paid NUMERIC(12, 2);
    v_adjusted NUMERIC(12, 2);
    v_effective_total NUMERIC(12, 2);
    v_effective_paid NUMERIC(12, 2);
    v_remaining_balance NUMERIC(12, 2);
    v_actor_name VARCHAR(100);
BEGIN
    -- Acquire exclusive lock on parent invoice first (canonical lock order)
    SELECT grand_total, status
    INTO v_grand_total, v_inv_status
    FROM public.invoices
    WHERE id = NEW.invoice_id
    FOR UPDATE;

    IF v_inv_status IS DISTINCT FROM 'ISSUED' THEN
        RAISE EXCEPTION 'Cash payments can only be recorded against ISSUED invoices (current status: %)',
            COALESCE(v_inv_status, 'NOT_FOUND');
    END IF;

    SELECT COALESCE(SUM(credit_amount), 0.00)::NUMERIC(12, 2)
    INTO v_credited
    FROM public.credit_notes
    WHERE invoice_id = NEW.invoice_id;

    SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12, 2)
    INTO v_gross_paid
    FROM public.payments
    WHERE invoice_id = NEW.invoice_id;

    SELECT COALESCE(SUM(pa.adjustment_amount), 0.00)::NUMERIC(12, 2)
    INTO v_adjusted
    FROM public.payment_adjustments pa
    JOIN public.payments py ON py.id = pa.payment_id
    WHERE py.invoice_id = NEW.invoice_id;

    v_effective_total := v_grand_total - v_credited;
    v_effective_paid := v_gross_paid - v_adjusted;
    v_remaining_balance := v_effective_total - v_effective_paid;

    IF NEW.amount > v_remaining_balance THEN
        RAISE EXCEPTION 'Payment amount (%) exceeds effective outstanding balance (%) for invoice %',
            NEW.amount, v_remaining_balance, NEW.invoice_id;
    END IF;

    -- Post-023 payments MUST carry complete, authoritative immutable snapshots
    IF NEW.previous_balance_snapshot IS NULL
       OR NEW.resulting_balance_snapshot IS NULL
       OR NEW.effective_invoice_liability_snapshot IS NULL
       OR NEW.received_by_name_snapshot IS NULL
       OR NEW.snapshot_version IS NULL THEN
        RAISE EXCEPTION 'New payments after migration 023 require complete immutable balance snapshots.'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.snapshot_version <> 1 THEN
        RAISE EXCEPTION 'Unsupported payment snapshot_version (%). Expected 1.', NEW.snapshot_version
            USING ERRCODE = '23514';
    END IF;

    SELECT full_name
    INTO v_actor_name
    FROM public.users
    WHERE id = NEW.cashier_user_id;

    IF v_actor_name IS NULL OR NEW.received_by_name_snapshot IS DISTINCT FROM v_actor_name THEN
        RAISE EXCEPTION 'Payment received_by_name_snapshot does not match authoritative actor full_name.'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.effective_invoice_liability_snapshot IS DISTINCT FROM v_effective_total THEN
        RAISE EXCEPTION 'Payment effective_invoice_liability_snapshot (%) does not match authoritative invoice liability (%).',
            NEW.effective_invoice_liability_snapshot, v_effective_total
            USING ERRCODE = '23514';
    END IF;

    IF NEW.previous_balance_snapshot IS DISTINCT FROM v_remaining_balance THEN
        RAISE EXCEPTION 'Payment previous_balance_snapshot (%) does not match authoritative remaining balance (%).',
            NEW.previous_balance_snapshot, v_remaining_balance
            USING ERRCODE = '23514';
    END IF;

    IF NEW.resulting_balance_snapshot IS DISTINCT FROM (v_remaining_balance - NEW.amount) THEN
        RAISE EXCEPTION 'Payment resulting_balance_snapshot (%) does not match expected balance (%).',
            NEW.resulting_balance_snapshot, (v_remaining_balance - NEW.amount)
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_payment_insert_bounds() FROM PUBLIC, anon, authenticated;
