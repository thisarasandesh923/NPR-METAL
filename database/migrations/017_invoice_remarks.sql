-- Up Migration
-- =============================================================================
-- Migration 017: Optional Invoice Remarks
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Stores optional per-invoice commercial remarks permanently on invoices.
--   • Completely independent from customers.notes.
--   • Backward-compatible: nullable column, historical invoices retain NULL.
--   • Permanent immutability: protected by enforce_invoice_before_update trigger.
--   • Exposed through invoice_ledger_view.
-- =============================================================================

-- 1. Add nullable invoice_remarks column
ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS invoice_remarks TEXT NULL;

-- 2. Extend Invoice Immutability Trigger to Protect invoice_remarks
CREATE OR REPLACE FUNCTION enforce_invoice_before_update()
RETURNS TRIGGER AS $$
DECLARE
    v_item_count BIGINT;
    v_items_subtotal NUMERIC(12, 2);
    v_total_credited NUMERIC(12, 2);
BEGIN
    -- Transition 1: Finalizing DRAFT -> ISSUED inside original issuance transaction
    IF OLD.status = 'DRAFT' AND NEW.status = 'ISSUED' THEN
        IF (NEW.id IS DISTINCT FROM OLD.id OR
            NEW.invoice_number IS DISTINCT FROM OLD.invoice_number OR
            NEW.customer_id IS DISTINCT FROM OLD.customer_id OR
            NEW.customer_name_snapshot IS DISTINCT FROM OLD.customer_name_snapshot OR
            NEW.customer_phone_snapshot IS DISTINCT FROM OLD.customer_phone_snapshot OR
            NEW.customer_location_snapshot IS DISTINCT FROM OLD.customer_location_snapshot OR
            NEW.has_transport IS DISTINCT FROM OLD.has_transport OR
            NEW.transport_fee IS DISTINCT FROM OLD.transport_fee OR
            NEW.issued_by_user_id IS DISTINCT FROM OLD.issued_by_user_id OR
            NEW.created_at IS DISTINCT FROM OLD.created_at OR
            NEW.vehicle_category IS DISTINCT FROM OLD.vehicle_category OR
            NEW.unit_snapshot IS DISTINCT FROM OLD.unit_snapshot OR
            NEW.invoice_remarks IS DISTINCT FROM OLD.invoice_remarks) THEN
            RAISE EXCEPTION 'Invoice customer, number, vehicle, unit, transport, and remarks attributes cannot be altered during finalization';
        END IF;

        SELECT COUNT(*), COALESCE(SUM(line_total), 0.00)::NUMERIC(12, 2)
        INTO v_item_count, v_items_subtotal
        FROM invoice_items
        WHERE invoice_id = NEW.id;

        IF v_item_count = 0 THEN
            RAISE EXCEPTION 'Cannot finalize invoice % with zero line items', OLD.invoice_number;
        END IF;

        IF NEW.subtotal <> v_items_subtotal THEN
            RAISE EXCEPTION 'Invoice subtotal (%) does not match sum of line items (%)',
                NEW.subtotal, v_items_subtotal;
        END IF;

        NEW.issued_at := COALESCE(NEW.issued_at, NOW());
        RETURN NEW;
    END IF;

    IF OLD.status = 'DRAFT' THEN
        RAISE EXCEPTION 'DRAFT invoice % can only transition directly to ISSUED', OLD.invoice_number;
    END IF;

    -- Transition 2: Authorized Cancellation (ISSUED -> CANCELLED) backed by full credit note
    IF OLD.status = 'ISSUED' AND NEW.status = 'CANCELLED' THEN
        IF (NEW.id IS DISTINCT FROM OLD.id OR
            NEW.invoice_number IS DISTINCT FROM OLD.invoice_number OR
            NEW.customer_id IS DISTINCT FROM OLD.customer_id OR
            NEW.customer_name_snapshot IS DISTINCT FROM OLD.customer_name_snapshot OR
            NEW.customer_phone_snapshot IS DISTINCT FROM OLD.customer_phone_snapshot OR
            NEW.customer_location_snapshot IS DISTINCT FROM OLD.customer_location_snapshot OR
            NEW.has_transport IS DISTINCT FROM OLD.has_transport OR
            NEW.transport_fee IS DISTINCT FROM OLD.transport_fee OR
            NEW.subtotal IS DISTINCT FROM OLD.subtotal OR
            NEW.grand_total IS DISTINCT FROM OLD.grand_total OR
            NEW.issued_by_user_id IS DISTINCT FROM OLD.issued_by_user_id OR
            NEW.issued_at IS DISTINCT FROM OLD.issued_at OR
            NEW.created_at IS DISTINCT FROM OLD.created_at OR
            NEW.vehicle_category IS DISTINCT FROM OLD.vehicle_category OR
            NEW.unit_snapshot IS DISTINCT FROM OLD.unit_snapshot OR
            NEW.invoice_remarks IS DISTINCT FROM OLD.invoice_remarks) THEN
            RAISE EXCEPTION 'Issued invoice commercial details and remarks are permanently immutable';
        END IF;

        SELECT COALESCE(SUM(credit_amount), 0.00)::NUMERIC(12, 2)
        INTO v_total_credited
        FROM credit_notes
        WHERE invoice_id = NEW.id;

        IF v_total_credited <> OLD.grand_total THEN
            RAISE EXCEPTION 'Cannot cancel invoice % without full credit note coverage (credited: %, grand_total: %)',
                OLD.invoice_number, v_total_credited, OLD.grand_total;
        END IF;

        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Issued or cancelled invoice commercial terms are permanently immutable';
END;
$$ LANGUAGE plpgsql;

-- 3. Update invoice_ledger_view to Expose invoice_remarks
CREATE OR REPLACE VIEW invoice_ledger_view AS
WITH payment_totals AS (
    SELECT
        invoice_id,
        COALESCE(SUM(amount), 0.00)::NUMERIC(12, 2) AS gross_paid
    FROM payments
    GROUP BY invoice_id
),
adjustment_totals AS (
    SELECT
        py.invoice_id,
        COALESCE(SUM(pa.adjustment_amount) FILTER (WHERE pa.adjustment_type = 'ENTRY_REVERSAL'), 0.00)::NUMERIC(12, 2) AS total_entry_reversals,
        COALESCE(SUM(pa.adjustment_amount) FILTER (WHERE pa.adjustment_type = 'CASH_REFUND'), 0.00)::NUMERIC(12, 2) AS total_cash_refunded,
        COALESCE(SUM(pa.adjustment_amount), 0.00)::NUMERIC(12, 2) AS total_adjustments
    FROM payment_adjustments pa
    JOIN payments py ON py.id = pa.payment_id
    GROUP BY py.invoice_id
),
credit_totals AS (
    SELECT
        invoice_id,
        COALESCE(SUM(credit_amount), 0.00)::NUMERIC(12, 2) AS total_credited
    FROM credit_notes
    GROUP BY invoice_id
)
SELECT
    i.id AS invoice_id,
    i.invoice_number,
    i.customer_id,
    i.customer_name_snapshot,
    i.customer_phone_snapshot,
    i.customer_location_snapshot,
    i.has_transport,
    i.transport_fee,
    i.subtotal,
    i.grand_total AS original_grand_total,
    COALESCE(ct.total_credited, 0.00)::NUMERIC(12, 2) AS total_credited,
    (i.grand_total - COALESCE(ct.total_credited, 0.00))::NUMERIC(12, 2) AS effective_grand_total,
    COALESCE(pt.gross_paid, 0.00)::NUMERIC(12, 2) AS gross_recorded_receipts,
    COALESCE(at.total_entry_reversals, 0.00)::NUMERIC(12, 2) AS total_entry_reversals,
    (COALESCE(pt.gross_paid, 0.00) - COALESCE(at.total_entry_reversals, 0.00))::NUMERIC(12, 2) AS corrected_net_receipts,
    COALESCE(at.total_cash_refunded, 0.00)::NUMERIC(12, 2) AS total_cash_refunded,
    (COALESCE(pt.gross_paid, 0.00) - COALESCE(at.total_adjustments, 0.00))::NUMERIC(12, 2) AS effective_paid,
    ((i.grand_total - COALESCE(ct.total_credited, 0.00))
        - (COALESCE(pt.gross_paid, 0.00) - COALESCE(at.total_adjustments, 0.00)))::NUMERIC(12, 2) AS signed_balance,
    CASE
        WHEN ((i.grand_total - COALESCE(ct.total_credited, 0.00))
            - (COALESCE(pt.gross_paid, 0.00) - COALESCE(at.total_adjustments, 0.00))) > 0.00
        THEN ((i.grand_total - COALESCE(ct.total_credited, 0.00))
            - (COALESCE(pt.gross_paid, 0.00) - COALESCE(at.total_adjustments, 0.00)))::NUMERIC(12, 2)
        ELSE 0.00::NUMERIC(12, 2)
    END AS balance_due,
    CASE
        WHEN ((i.grand_total - COALESCE(ct.total_credited, 0.00))
            - (COALESCE(pt.gross_paid, 0.00) - COALESCE(at.total_adjustments, 0.00))) < 0.00
        THEN ABS((i.grand_total - COALESCE(ct.total_credited, 0.00))
            - (COALESCE(pt.gross_paid, 0.00) - COALESCE(at.total_adjustments, 0.00)))::NUMERIC(12, 2)
        ELSE 0.00::NUMERIC(12, 2)
    END AS refund_due_to_customer,
    CASE
        WHEN ((i.grand_total - COALESCE(ct.total_credited, 0.00))
            - (COALESCE(pt.gross_paid, 0.00) - COALESCE(at.total_adjustments, 0.00))) < 0.00
            THEN 'REFUND_DUE'
        WHEN i.status = 'CANCELLED'
            THEN 'CANCELLED'
        WHEN ((i.grand_total - COALESCE(ct.total_credited, 0.00))
            - (COALESCE(pt.gross_paid, 0.00) - COALESCE(at.total_adjustments, 0.00))) = 0.00
            THEN 'PAID'
        WHEN (COALESCE(pt.gross_paid, 0.00) - COALESCE(at.total_adjustments, 0.00)) = 0.00
            THEN 'UNPAID'
        ELSE 'PARTIALLY_PAID'
    END AS payment_status,
    i.status AS invoice_status,
    i.issued_by_user_id,
    i.issued_at,
    DATE(i.issued_at AT TIME ZONE 'Asia/Colombo') AS business_date,
    i.vehicle_category,
    i.unit_snapshot,
    i.invoice_remarks
FROM invoices i
LEFT JOIN payment_totals pt ON pt.invoice_id = i.id
LEFT JOIN adjustment_totals at ON at.invoice_id = i.id
LEFT JOIN credit_totals ct ON ct.invoice_id = i.id
WHERE i.status IN ('ISSUED', 'CANCELLED');

ALTER VIEW invoice_ledger_view SET (security_invoker = true);
