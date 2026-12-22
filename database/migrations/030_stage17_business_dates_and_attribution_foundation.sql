-- Up Migration
-- =============================================================================
-- Migration 030: Stage 17B.1 â€” Business Dates, Bank Verification & Attribution Foundation
-- Project: NPR Metal Crusher â€” Billing & Management System
-- Notes:
--   â€¢ Forward-only additive transactional migration preserving 001â€“029.
--   â€¢ Preserves all existing financial rows, amounts, timestamps, and snapshots.
--   â€¢ Legacy records default to LEGACY_INFERRED / LEGACY_UNVERIFIED (never blindly
--     marked verified or inferred from invoice remarks).
--   â€¢ Supports CASH, BANK_DEPOSIT, and BANK_TRANSFER (CHEQUE excluded).
--   â€¢ NULL-safe CHECK constraints on all conditional late-entry validations.
--   â€¢ Append-only financial_attribution_batches & financial_event_attributions
--     with sequential revision locking, entity validation, collection-batch
--     consistency, Migration 029 worker-advance payroll guard, and fail-closed
--     FORCE ROW LEVEL SECURITY actor binding.
--   â€¢ Coexists safely with existing v1 backend until Stage 17B.2+ activation.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Invoices & Durable Invoice Issuance Intents (v2 Schema Foundation)
-- -----------------------------------------------------------------------------
ALTER TABLE public.invoice_issuance_intents
    ADD COLUMN intent_hash_version SMALLINT NOT NULL DEFAULT 1
        CHECK (intent_hash_version IN (1, 2)),
    ADD COLUMN actual_sale_date DATE NULL,
    ADD COLUMN sale_date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'SAME_DAY'
        CHECK (sale_date_entry_mode IN ('SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN sale_late_entry_reason_code VARCHAR(40) NULL,
    ADD COLUMN sale_late_entry_reason_note VARCHAR(300) NULL,
    ADD COLUMN initial_payment_date DATE NULL,
    ADD COLUMN initial_payment_date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'SAME_DAY'
        CHECK (initial_payment_date_entry_mode IN ('SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN initial_payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH'
        CHECK (initial_payment_method IN ('CASH', 'BANK_DEPOSIT', 'BANK_TRANSFER')),
    ADD COLUMN initial_payment_reference VARCHAR(120) NULL,
    ADD COLUMN initial_payment_late_reason_code VARCHAR(40) NULL,
    ADD COLUMN initial_payment_late_reason_note VARCHAR(300) NULL,
    ADD COLUMN designated_receiver_status VARCHAR(40) NOT NULL DEFAULT 'ACTOR_SELF'
        CHECK (
            designated_receiver_status IN (
                'ACTOR_SELF',
                'DESIGNATED_USER',
                'BANK_ACCOUNT',
                'PENDING_OWNER_CUSTODY_VERIFICATION',
                'UNKNOWN_HISTORICAL'
            )
        ),
    ADD COLUMN designated_receiver_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE public.invoices
    ADD COLUMN recorded_sale_date DATE NULL,
    ADD COLUMN sale_date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_INFERRED'
        CHECK (sale_date_entry_mode IN ('LEGACY_INFERRED', 'SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN late_entry_reason_code VARCHAR(40) NULL,
    ADD COLUMN late_entry_reason_note VARCHAR(300) NULL,
    ADD CONSTRAINT chk_invoices_late_entry_reason CHECK (
        sale_date_entry_mode <> 'LATE_ENTRY'
        OR (
            recorded_sale_date IS NOT NULL
            AND late_entry_reason_code IS NOT NULL
            AND late_entry_reason_code IN (
                'CASHIER_ON_LEAVE',
                'SYSTEM_UPDATE',
                'POWER_CUT',
                'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE',
                'DELAYED_MANUAL_RECORDS',
                'EMERGENCY_CLOSURE',
                'OTHER'
            )
            AND (
                late_entry_reason_code <> 'OTHER'
                OR (
                    late_entry_reason_note IS NOT NULL
                    AND length(btrim(late_entry_reason_note)) >= 5
                )
            )
        )
    );

-- -----------------------------------------------------------------------------
-- 2. Payments, Payment Intents & Collection Batches (CHEQUE Excluded)
-- -----------------------------------------------------------------------------
ALTER TABLE public.payments
    DROP CONSTRAINT IF EXISTS payments_payment_method_check;

ALTER TABLE public.payments
    ADD CONSTRAINT payments_payment_method_check
        CHECK (payment_method IN ('CASH', 'BANK_DEPOSIT', 'BANK_TRANSFER')),
    ADD COLUMN settlement_status VARCHAR(24) NOT NULL DEFAULT 'VERIFIED'
        CHECK (settlement_status = 'VERIFIED'),
    ADD COLUMN external_reference VARCHAR(120) NULL,
    ADD COLUMN recorded_payment_date DATE NULL,
    ADD COLUMN payment_date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_INFERRED'
        CHECK (payment_date_entry_mode IN ('LEGACY_INFERRED', 'SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN actual_receiver_status VARCHAR(40) NOT NULL DEFAULT 'LEGACY_UNVERIFIED'
        CHECK (
            actual_receiver_status IN (
                'LEGACY_UNVERIFIED',
                'RECORDED_USER',
                'DESIGNATED_USER',
                'BANK_ACCOUNT',
                'PENDING_OWNER_CUSTODY_VERIFICATION',
                'UNKNOWN_HISTORICAL'
            )
        ),
    ADD COLUMN actual_receiver_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN late_entry_reason_code VARCHAR(40) NULL,
    ADD COLUMN late_entry_reason_note VARCHAR(300) NULL,
    ADD CONSTRAINT chk_payments_late_entry_reason CHECK (
        payment_date_entry_mode <> 'LATE_ENTRY'
        OR (
            recorded_payment_date IS NOT NULL
            AND late_entry_reason_code IS NOT NULL
            AND late_entry_reason_code IN (
                'CASHIER_ON_LEAVE',
                'SYSTEM_UPDATE',
                'POWER_CUT',
                'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE',
                'DELAYED_MANUAL_RECORDS',
                'EMERGENCY_CLOSURE',
                'OTHER'
            )
            AND (
                late_entry_reason_code <> 'OTHER'
                OR (
                    late_entry_reason_note IS NOT NULL
                    AND length(btrim(late_entry_reason_note)) >= 5
                )
            )
        )
    ),
    ADD CONSTRAINT chk_payments_cash_settlement_invariants CHECK (
        (payment_method = 'CASH' AND settlement_status = 'VERIFIED')
        OR (
            payment_method IN ('BANK_DEPOSIT', 'BANK_TRANSFER')
            AND settlement_status = 'VERIFIED'
            AND external_reference IS NOT NULL
            AND length(btrim(external_reference)) >= 3
            AND COALESCE(change_returned, 0.00) = 0.00
            AND (cash_tendered IS NULL OR cash_tendered = amount)
        )
    );

ALTER TABLE public.payment_intents
    ADD COLUMN intent_hash_version SMALLINT NOT NULL DEFAULT 1
        CHECK (intent_hash_version IN (1, 2)),
    ADD COLUMN actual_payment_date DATE NULL,
    ADD COLUMN payment_date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'SAME_DAY'
        CHECK (payment_date_entry_mode IN ('SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH'
        CHECK (payment_method IN ('CASH', 'BANK_DEPOSIT', 'BANK_TRANSFER')),
    ADD COLUMN external_reference VARCHAR(120) NULL,
    ADD COLUMN late_entry_reason_code VARCHAR(40) NULL,
    ADD COLUMN late_entry_reason_note VARCHAR(300) NULL,
    ADD COLUMN designated_receiver_status VARCHAR(40) NOT NULL DEFAULT 'ACTOR_SELF'
        CHECK (
            designated_receiver_status IN (
                'ACTOR_SELF',
                'DESIGNATED_USER',
                'BANK_ACCOUNT',
                'PENDING_OWNER_CUSTODY_VERIFICATION',
                'UNKNOWN_HISTORICAL'
            )
        ),
    ADD COLUMN designated_receiver_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN bank_verification_status VARCHAR(32) NULL
        CHECK (
            bank_verification_status IS NULL
            OR bank_verification_status IN ('PENDING_BANK_VERIFICATION', 'VERIFIED', 'REJECTED')
        ),
    ADD COLUMN bank_verification_idempotency_key VARCHAR(128) NULL UNIQUE,
    ADD COLUMN verified_by_owner_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN verified_at TIMESTAMPTZ NULL,
    ADD COLUMN rejection_reason VARCHAR(300) NULL;

ALTER TABLE public.collection_batches
    ADD COLUMN payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH'
        CHECK (payment_method IN ('CASH', 'BANK_DEPOSIT', 'BANK_TRANSFER')),
    ADD COLUMN settlement_status VARCHAR(24) NOT NULL DEFAULT 'VERIFIED'
        CHECK (settlement_status = 'VERIFIED'),
    ADD COLUMN external_reference VARCHAR(120) NULL,
    ADD COLUMN recorded_payment_date DATE NULL,
    ADD COLUMN payment_date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_INFERRED'
        CHECK (payment_date_entry_mode IN ('LEGACY_INFERRED', 'SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN actual_receiver_status VARCHAR(40) NOT NULL DEFAULT 'LEGACY_UNVERIFIED'
        CHECK (
            actual_receiver_status IN (
                'LEGACY_UNVERIFIED',
                'RECORDED_USER',
                'DESIGNATED_USER',
                'BANK_ACCOUNT',
                'PENDING_OWNER_CUSTODY_VERIFICATION',
                'UNKNOWN_HISTORICAL'
            )
        ),
    ADD COLUMN actual_receiver_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN late_entry_reason_code VARCHAR(40) NULL,
    ADD COLUMN late_entry_reason_note VARCHAR(300) NULL,
    ADD CONSTRAINT chk_collection_batches_late_entry_reason CHECK (
        payment_date_entry_mode <> 'LATE_ENTRY'
        OR (
            recorded_payment_date IS NOT NULL
            AND late_entry_reason_code IS NOT NULL
            AND late_entry_reason_code IN (
                'CASHIER_ON_LEAVE',
                'SYSTEM_UPDATE',
                'POWER_CUT',
                'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE',
                'DELAYED_MANUAL_RECORDS',
                'EMERGENCY_CLOSURE',
                'OTHER'
            )
            AND (
                late_entry_reason_code <> 'OTHER'
                OR (
                    late_entry_reason_note IS NOT NULL
                    AND length(btrim(late_entry_reason_note)) >= 5
                )
            )
        )
    );

-- -----------------------------------------------------------------------------
-- 3. Operational Expenses, Worker Advances, Salary Payments, Adjustments & Credits
-- -----------------------------------------------------------------------------
ALTER TABLE public.operational_expenses
    ADD COLUMN expense_occurrence_date DATE NULL,
    ADD COLUMN actual_paid_date DATE NULL,
    ADD COLUMN date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_INFERRED'
        CHECK (date_entry_mode IN ('LEGACY_INFERRED', 'SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN paid_from_custody VARCHAR(24) NOT NULL DEFAULT 'LEGACY_UNVERIFIED'
        CHECK (paid_from_custody IN ('LEGACY_UNVERIFIED', 'CASHIER_DRAWER', 'OWNER_SAFE', 'BANK_ACCOUNT')),
    ADD COLUMN actual_payer_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN late_entry_reason_code VARCHAR(40) NULL,
    ADD COLUMN late_entry_reason_note VARCHAR(300) NULL,
    ADD CONSTRAINT chk_operational_expenses_dates_order CHECK (
        expense_occurrence_date IS NULL
        OR actual_paid_date IS NULL
        OR actual_paid_date >= expense_occurrence_date
    ),
    ADD CONSTRAINT chk_operational_expenses_late_entry_reason CHECK (
        date_entry_mode <> 'LATE_ENTRY'
        OR (
            actual_paid_date IS NOT NULL
            AND late_entry_reason_code IS NOT NULL
            AND late_entry_reason_code IN (
                'CASHIER_ON_LEAVE',
                'SYSTEM_UPDATE',
                'POWER_CUT',
                'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE',
                'DELAYED_MANUAL_RECORDS',
                'EMERGENCY_CLOSURE',
                'OTHER'
            )
            AND (
                late_entry_reason_code <> 'OTHER'
                OR (
                    late_entry_reason_note IS NOT NULL
                    AND length(btrim(late_entry_reason_note)) >= 5
                )
            )
        )
    );

ALTER TABLE public.worker_advances
    ADD COLUMN date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_INFERRED'
        CHECK (date_entry_mode IN ('LEGACY_INFERRED', 'SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN paid_from_custody VARCHAR(24) NOT NULL DEFAULT 'LEGACY_UNVERIFIED'
        CHECK (paid_from_custody IN ('LEGACY_UNVERIFIED', 'CASHIER_DRAWER', 'OWNER_SAFE', 'BANK_ACCOUNT')),
    ADD COLUMN actual_payer_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN late_entry_reason_code VARCHAR(40) NULL,
    ADD COLUMN late_entry_reason_note VARCHAR(300) NULL,
    ADD CONSTRAINT chk_worker_advances_late_entry_reason CHECK (
        date_entry_mode <> 'LATE_ENTRY'
        OR (
            advance_date IS NOT NULL
            AND late_entry_reason_code IS NOT NULL
            AND late_entry_reason_code IN (
                'CASHIER_ON_LEAVE',
                'SYSTEM_UPDATE',
                'POWER_CUT',
                'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE',
                'DELAYED_MANUAL_RECORDS',
                'EMERGENCY_CLOSURE',
                'OTHER'
            )
            AND (
                late_entry_reason_code <> 'OTHER'
                OR (
                    late_entry_reason_note IS NOT NULL
                    AND length(btrim(late_entry_reason_note)) >= 5
                )
            )
        )
    );

ALTER TABLE public.salary_payments
    DROP CONSTRAINT IF EXISTS salary_payments_payment_method_check;

ALTER TABLE public.salary_payments
    ADD CONSTRAINT salary_payments_payment_method_check
        CHECK (payment_method IN ('CASH', 'BANK_DEPOSIT', 'BANK_TRANSFER')),
    ADD COLUMN actual_paid_date DATE NULL,
    ADD COLUMN date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_INFERRED'
        CHECK (date_entry_mode IN ('LEGACY_INFERRED', 'SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN paid_from_custody VARCHAR(24) NOT NULL DEFAULT 'LEGACY_UNVERIFIED'
        CHECK (paid_from_custody IN ('LEGACY_UNVERIFIED', 'CASHIER_DRAWER', 'OWNER_SAFE', 'BANK_ACCOUNT')),
    ADD COLUMN actual_payer_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN external_reference VARCHAR(120) NULL,
    ADD COLUMN late_entry_reason_code VARCHAR(40) NULL,
    ADD COLUMN late_entry_reason_note VARCHAR(300) NULL,
    ADD CONSTRAINT chk_salary_payments_late_entry_reason CHECK (
        date_entry_mode <> 'LATE_ENTRY'
        OR (
            actual_paid_date IS NOT NULL
            AND late_entry_reason_code IS NOT NULL
            AND late_entry_reason_code IN (
                'CASHIER_ON_LEAVE',
                'SYSTEM_UPDATE',
                'POWER_CUT',
                'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE',
                'DELAYED_MANUAL_RECORDS',
                'EMERGENCY_CLOSURE',
                'OTHER'
            )
            AND (
                late_entry_reason_code <> 'OTHER'
                OR (
                    late_entry_reason_note IS NOT NULL
                    AND length(btrim(late_entry_reason_note)) >= 5
                )
            )
        )
    );

ALTER TABLE public.payment_adjustments
    ADD COLUMN actual_effective_date DATE NULL,
    ADD COLUMN refund_method VARCHAR(20) NULL
        CHECK (refund_method IS NULL OR refund_method IN ('CASH', 'BANK_DEPOSIT', 'BANK_TRANSFER')),
    ADD COLUMN external_reference VARCHAR(120) NULL,
    ADD COLUMN date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_INFERRED'
        CHECK (date_entry_mode IN ('LEGACY_INFERRED', 'SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN late_entry_reason_code VARCHAR(40) NULL,
    ADD COLUMN late_entry_reason_note VARCHAR(300) NULL,
    ADD CONSTRAINT chk_payment_adjustments_late_entry_reason CHECK (
        date_entry_mode <> 'LATE_ENTRY'
        OR (
            actual_effective_date IS NOT NULL
            AND late_entry_reason_code IS NOT NULL
            AND late_entry_reason_code IN (
                'CASHIER_ON_LEAVE',
                'SYSTEM_UPDATE',
                'POWER_CUT',
                'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE',
                'DELAYED_MANUAL_RECORDS',
                'EMERGENCY_CLOSURE',
                'OTHER'
            )
            AND (
                late_entry_reason_code <> 'OTHER'
                OR (
                    late_entry_reason_note IS NOT NULL
                    AND length(btrim(late_entry_reason_note)) >= 5
                )
            )
        )
    );

ALTER TABLE public.credit_notes
    ADD COLUMN effective_credit_date DATE NULL,
    ADD COLUMN credit_date_policy VARCHAR(32) NOT NULL DEFAULT 'CANCELLATION_DATE'
        CHECK (credit_date_policy IN ('CANCELLATION_DATE', 'ORIGINAL_SALE_DATE')),
    ADD COLUMN date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_INFERRED'
        CHECK (date_entry_mode IN ('LEGACY_INFERRED', 'SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN late_entry_reason_code VARCHAR(40) NULL,
    ADD COLUMN late_entry_reason_note VARCHAR(300) NULL,
    ADD CONSTRAINT chk_credit_notes_late_entry_reason CHECK (
        date_entry_mode <> 'LATE_ENTRY'
        OR (
            effective_credit_date IS NOT NULL
            AND late_entry_reason_code IS NOT NULL
            AND late_entry_reason_code IN (
                'CASHIER_ON_LEAVE',
                'SYSTEM_UPDATE',
                'POWER_CUT',
                'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE',
                'DELAYED_MANUAL_RECORDS',
                'EMERGENCY_CLOSURE',
                'OTHER'
            )
            AND (
                late_entry_reason_code <> 'OTHER'
                OR (
                    late_entry_reason_note IS NOT NULL
                    AND length(btrim(late_entry_reason_note)) >= 5
                )
            )
        )
    );

-- -----------------------------------------------------------------------------
-- 4. Append-Only Historical Attribution Batches & Event Attributions
-- -----------------------------------------------------------------------------
CREATE SEQUENCE public.financial_attribution_batch_seq START 1;

CREATE OR REPLACE FUNCTION public.format_attribution_batch_number(p_seq BIGINT)
RETURNS VARCHAR(32)
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
    SELECT (
        'NPR-ATTR-' ||
        CASE
            WHEN p_seq < 1000000 THEN LPAD(p_seq::text, 6, '0')
            ELSE p_seq::text
        END
    )::VARCHAR(32);
$$;

CREATE TABLE public.financial_attribution_batches (
    id BIGSERIAL PRIMARY KEY,
    batch_number VARCHAR(32) NOT NULL UNIQUE
        DEFAULT public.format_attribution_batch_number(nextval('public.financial_attribution_batch_seq')),
    authorized_by_owner_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    reason_code VARCHAR(40) NOT NULL
        CHECK (
            reason_code IN (
                'CASHIER_ON_LEAVE',
                'SYSTEM_UPDATE',
                'POWER_CUT',
                'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE',
                'DELAYED_MANUAL_RECORDS',
                'EMERGENCY_CLOSURE',
                'OTHER'
            )
        ),
    owner_review_note TEXT NOT NULL
        CHECK (length(btrim(owner_review_note)) >= 10),
    item_count INTEGER NOT NULL
        CHECK (item_count BETWEEN 1 AND 50),
    idempotency_key VARCHAR(128) NOT NULL UNIQUE
        CHECK (length(btrim(idempotency_key)) >= 16),
    reconciliation_proof JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.financial_event_attributions (
    id BIGSERIAL PRIMARY KEY,
    attribution_batch_id BIGINT NOT NULL
        REFERENCES public.financial_attribution_batches(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    entity_type VARCHAR(32) NOT NULL
        CHECK (
            entity_type IN (
                'INVOICE',
                'PAYMENT',
                'COLLECTION_BATCH',
                'OPERATIONAL_EXPENSE',
                'WORKER_ADVANCE',
                'SALARY_PAYMENT',
                'PAYMENT_ADJUSTMENT',
                'CREDIT_NOTE'
            )
        ),
    entity_id BIGINT NOT NULL CHECK (entity_id > 0),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    attribution_status VARCHAR(24) NOT NULL
        CHECK (attribution_status IN ('OWNER_VERIFIED', 'OWNER_CORRECTED')),
    previous_effective_date DATE NOT NULL,
    effective_business_date DATE NOT NULL,
    effective_secondary_date DATE NULL,
    previous_payment_method VARCHAR(20) NULL
        CHECK (
            previous_payment_method IS NULL
            OR previous_payment_method IN ('CASH', 'BANK_DEPOSIT', 'BANK_TRANSFER')
        ),
    effective_payment_method VARCHAR(20) NULL
        CHECK (
            effective_payment_method IS NULL
            OR effective_payment_method IN ('CASH', 'BANK_DEPOSIT', 'BANK_TRANSFER')
        ),
    effective_settlement_status VARCHAR(24) NULL
        CHECK (
            effective_settlement_status IS NULL
            OR effective_settlement_status = 'VERIFIED'
        ),
    effective_external_reference VARCHAR(120) NULL,
    effective_custody_status VARCHAR(40) NULL
        CHECK (
            effective_custody_status IS NULL
            OR effective_custody_status IN (
                'LEGACY_UNVERIFIED',
                'RECORDED_USER',
                'DESIGNATED_USER',
                'BANK_ACCOUNT',
                'PENDING_OWNER_CUSTODY_VERIFICATION',
                'UNKNOWN_HISTORICAL'
            )
        ),
    effective_custody_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    evidence_snapshot JSONB NOT NULL,
    authorized_by_owner_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (entity_type, entity_id, revision),
    CONSTRAINT chk_fin_attr_secondary_date_order CHECK (
        effective_secondary_date IS NULL
        OR effective_business_date >= effective_secondary_date
    )
);

-- -----------------------------------------------------------------------------
-- 5. Append-Only, Entity-Validation, Batch-Sync & Migration 029 Guard Triggers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_financial_attribution_batch_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_role VARCHAR(20);
    v_active BOOLEAN;
BEGIN
    SELECT role, is_active
    INTO v_role, v_active
    FROM public.users
    WHERE id = NEW.authorized_by_owner_id;

    IF v_role IS DISTINCT FROM 'OWNER' OR v_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Only active OWNER accounts can authorize historical attribution batches'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_financial_event_attribution_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_batch_owner UUID;
    v_role VARCHAR(20);
    v_active BOOLEAN;
    v_exists BOOLEAN := false;
    v_max_rev INTEGER;
    v_worker_id BIGINT;
    v_settled_period_label VARCHAR(100);
    v_collection_batch_id BIGINT;
    v_sibling_mismatch BOOLEAN := false;
BEGIN
    SELECT role, is_active
    INTO v_role, v_active
    FROM public.users
    WHERE id = NEW.authorized_by_owner_id;

    IF v_role IS DISTINCT FROM 'OWNER' OR v_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Only active OWNER accounts can create financial event attributions'
            USING ERRCODE = '42501';
    END IF;

    SELECT authorized_by_owner_id
    INTO v_batch_owner
    FROM public.financial_attribution_batches
    WHERE id = NEW.attribution_batch_id;

    IF v_batch_owner IS NULL OR v_batch_owner IS DISTINCT FROM NEW.authorized_by_owner_id THEN
        RAISE EXCEPTION 'Attribution event authorizer must match its parent attribution batch owner'
            USING ERRCODE = '42501';
    END IF;

    -- Serialize revisions per target entity
    PERFORM pg_advisory_xact_lock(
        ('x' || substr(md5('fin_attr:' || NEW.entity_type || ':' || NEW.entity_id::text), 1, 16))::bit(64)::bigint
    );

    -- Verify target entity exists in authoritative table
    IF NEW.entity_type = 'INVOICE' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.invoices WHERE id = NEW.entity_id AND status IN ('ISSUED', 'CANCELLED')
        ) INTO v_exists;
    ELSIF NEW.entity_type = 'PAYMENT' THEN
        SELECT EXISTS (SELECT 1 FROM public.payments WHERE id = NEW.entity_id) INTO v_exists;
    ELSIF NEW.entity_type = 'COLLECTION_BATCH' THEN
        SELECT EXISTS (SELECT 1 FROM public.collection_batches WHERE id = NEW.entity_id) INTO v_exists;
    ELSIF NEW.entity_type = 'OPERATIONAL_EXPENSE' THEN
        SELECT EXISTS (SELECT 1 FROM public.operational_expenses WHERE id = NEW.entity_id) INTO v_exists;
    ELSIF NEW.entity_type = 'WORKER_ADVANCE' THEN
        SELECT worker_id INTO v_worker_id FROM public.worker_advances WHERE id = NEW.entity_id;
        v_exists := v_worker_id IS NOT NULL;
    ELSIF NEW.entity_type = 'SALARY_PAYMENT' THEN
        SELECT EXISTS (SELECT 1 FROM public.salary_payments WHERE id = NEW.entity_id) INTO v_exists;
    ELSIF NEW.entity_type = 'PAYMENT_ADJUSTMENT' THEN
        SELECT EXISTS (SELECT 1 FROM public.payment_adjustments WHERE id = NEW.entity_id) INTO v_exists;
    ELSIF NEW.entity_type = 'CREDIT_NOTE' THEN
        SELECT EXISTS (SELECT 1 FROM public.credit_notes WHERE id = NEW.entity_id) INTO v_exists;
    END IF;

    IF NOT v_exists THEN
        RAISE EXCEPTION 'Referenced % entity % does not exist or is not eligible for attribution',
            NEW.entity_type, NEW.entity_id
            USING ERRCODE = '23503';
    END IF;

    -- Enforce strictly sequential revision numbers
    SELECT COALESCE(MAX(revision), 0)
    INTO v_max_rev
    FROM public.financial_event_attributions
    WHERE entity_type = NEW.entity_type
      AND entity_id = NEW.entity_id;

    IF NEW.revision <> v_max_rev + 1 THEN
        RAISE EXCEPTION 'Stale or non-sequential attribution revision for % %: expected %, got %',
            NEW.entity_type, NEW.entity_id, v_max_rev + 1, NEW.revision
            USING ERRCODE = '23514';
    END IF;

    -- Preserve Migration 029 worker-advance approved-payroll guard on BOTH original and target dates
    IF NEW.entity_type = 'WORKER_ADVANCE' THEN
        PERFORM pg_advisory_xact_lock(
            ('x' || substr(md5('worker_payroll_adv_lock:' || v_worker_id::text), 1, 16))::bit(64)::bigint
        );

        SELECT pp.period_label
        INTO v_settled_period_label
        FROM public.payroll_entries pe
        JOIN public.payroll_periods pp ON pp.id = pe.payroll_period_id
        WHERE pe.worker_id = v_worker_id
          AND pe.status = 'APPROVED'
          AND (
              (NEW.previous_effective_date >= pp.start_date AND NEW.previous_effective_date <= pp.end_date)
              OR (NEW.effective_business_date >= pp.start_date AND NEW.effective_business_date <= pp.end_date)
          )
        LIMIT 1;

        IF v_settled_period_label IS NOT NULL THEN
            RAISE EXCEPTION 'Cannot re-date worker advance % across APPROVED payroll period "%"',
                NEW.entity_id, v_settled_period_label
                USING ERRCODE = '23514';
        END IF;
    END IF;

    -- Enforce collection batch <-> child payment consistency within the same attribution batch
    IF NEW.entity_type = 'PAYMENT' THEN
        SELECT collection_batch_id
        INTO v_collection_batch_id
        FROM public.payments
        WHERE id = NEW.entity_id;

        IF v_collection_batch_id IS NOT NULL THEN
            SELECT EXISTS (
                SELECT 1
                FROM public.financial_event_attributions fea
                WHERE fea.attribution_batch_id = NEW.attribution_batch_id
                  AND fea.entity_type = 'COLLECTION_BATCH'
                  AND fea.entity_id = v_collection_batch_id
                  AND (
                      fea.effective_business_date IS DISTINCT FROM NEW.effective_business_date
                      OR fea.effective_payment_method IS DISTINCT FROM NEW.effective_payment_method
                      OR fea.effective_custody_status IS DISTINCT FROM NEW.effective_custody_status
                      OR fea.effective_custody_user_id IS DISTINCT FROM NEW.effective_custody_user_id
                  )
            ) INTO v_sibling_mismatch;

            IF v_sibling_mismatch THEN
                RAISE EXCEPTION 'Payment % attribution conflicts with its parent collection batch % in batch %',
                    NEW.entity_id, v_collection_batch_id, NEW.attribution_batch_id
                    USING ERRCODE = '23514';
            END IF;
        END IF;
    ELSIF NEW.entity_type = 'COLLECTION_BATCH' THEN
        SELECT EXISTS (
            SELECT 1
            FROM public.payments p
            JOIN public.financial_event_attributions fea
              ON fea.entity_type = 'PAYMENT'
             AND fea.entity_id = p.id
             AND fea.attribution_batch_id = NEW.attribution_batch_id
            WHERE p.collection_batch_id = NEW.entity_id
              AND (
                  fea.effective_business_date IS DISTINCT FROM NEW.effective_business_date
                  OR fea.effective_payment_method IS DISTINCT FROM NEW.effective_payment_method
                  OR fea.effective_custody_status IS DISTINCT FROM NEW.effective_custody_status
                  OR fea.effective_custody_user_id IS DISTINCT FROM NEW.effective_custody_user_id
              )
        ) INTO v_sibling_mismatch;

        IF v_sibling_mismatch THEN
            RAISE EXCEPTION 'Collection batch % attribution conflicts with child payment attribution in batch %',
                NEW.entity_id, NEW.attribution_batch_id
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_financial_attribution_batches_insert_guard
    BEFORE INSERT ON public.financial_attribution_batches
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_financial_attribution_batch_insert();

CREATE TRIGGER trg_financial_attribution_batches_append_only
    BEFORE UPDATE OR DELETE ON public.financial_attribution_batches
    FOR EACH ROW
    EXECUTE FUNCTION public.forbid_append_only_mutation();

CREATE TRIGGER trg_financial_event_attributions_insert_guard
    BEFORE INSERT ON public.financial_event_attributions
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_financial_event_attribution_insert();

CREATE TRIGGER trg_financial_event_attributions_append_only
    BEFORE UPDATE OR DELETE ON public.financial_event_attributions
    FOR EACH ROW
    EXECUTE FUNCTION public.forbid_append_only_mutation();

REVOKE ALL ON FUNCTION public.enforce_financial_attribution_batch_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_financial_event_attribution_insert() FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- 6. Indexes for Business-Date Reporting & Attribution Lookups
-- -----------------------------------------------------------------------------
CREATE INDEX idx_invoices_recorded_sale_date
    ON public.invoices (recorded_sale_date)
    WHERE status IN ('ISSUED', 'CANCELLED');

CREATE INDEX idx_payments_recorded_payment_date_method
    ON public.payments (recorded_payment_date, payment_method);

CREATE INDEX idx_fin_event_attr_entity_rev
    ON public.financial_event_attributions (entity_type, entity_id, revision DESC);

CREATE INDEX idx_fin_event_attr_effective_date
    ON public.financial_event_attributions (entity_type, effective_business_date);

-- -----------------------------------------------------------------------------
-- 7. Row-Level Security & Least-Privilege Grants for New Tables
-- -----------------------------------------------------------------------------
ALTER TABLE public.financial_attribution_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_attribution_batches FORCE ROW LEVEL SECURITY;

ALTER TABLE public.financial_event_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_event_attributions FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.financial_attribution_batches FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON TABLE public.financial_event_attributions FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.financial_attribution_batch_seq FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.financial_attribution_batches_id_seq FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.financial_event_attributions_id_seq FROM %I', v_role);
        END IF;
    END LOOP;

    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_financial_attribution_batch_insert() FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_financial_event_attribution_insert() FROM %I', v_role);
        END IF;
    END LOOP;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'npr_app_user') THEN
        GRANT USAGE, SELECT ON SEQUENCE
            public.financial_attribution_batch_seq,
            public.financial_attribution_batches_id_seq,
            public.financial_event_attributions_id_seq
        TO npr_app_user;

        GRANT SELECT, INSERT ON TABLE
            public.financial_attribution_batches,
            public.financial_event_attributions
        TO npr_app_user;

        EXECUTE 'DROP POLICY IF EXISTS app_fin_attr_batches_select ON public.financial_attribution_batches';
        EXECUTE 'DROP POLICY IF EXISTS app_fin_attr_batches_insert ON public.financial_attribution_batches';
        EXECUTE $pol$
            CREATE POLICY app_fin_attr_batches_select
                ON public.financial_attribution_batches
                FOR SELECT TO npr_app_user
                USING (true)
        $pol$;
        EXECUTE $pol$
            CREATE POLICY app_fin_attr_batches_insert
                ON public.financial_attribution_batches
                FOR INSERT TO npr_app_user
                WITH CHECK (
                    NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
                    AND current_setting('app.current_user_role', true) = 'OWNER'
                    AND authorized_by_owner_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
                    AND EXISTS (
                        SELECT 1 FROM public.users u
                        WHERE u.id = authorized_by_owner_id
                          AND u.role = 'OWNER'
                          AND u.is_active = true
                    )
                )
        $pol$;

        EXECUTE 'DROP POLICY IF EXISTS app_fin_event_attr_select ON public.financial_event_attributions';
        EXECUTE 'DROP POLICY IF EXISTS app_fin_event_attr_insert ON public.financial_event_attributions';
        EXECUTE $pol$
            CREATE POLICY app_fin_event_attr_select
                ON public.financial_event_attributions
                FOR SELECT TO npr_app_user
                USING (true)
        $pol$;
        EXECUTE $pol$
            CREATE POLICY app_fin_event_attr_insert
                ON public.financial_event_attributions
                FOR INSERT TO npr_app_user
                WITH CHECK (
                    NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
                    AND current_setting('app.current_user_role', true) = 'OWNER'
                    AND authorized_by_owner_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
                    AND EXISTS (
                        SELECT 1 FROM public.users u
                        WHERE u.id = authorized_by_owner_id
                          AND u.role = 'OWNER'
                          AND u.is_active = true
                    )
                )
        $pol$;
    END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 8. Update Issuance Intent Lifecycle Trigger for Pending Initial Bank Payments
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_invoice_issuance_intent_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;

    v_receiver_role VARCHAR(20);
    v_receiver_active BOOLEAN;

    v_payload_changed BOOLEAN;

BEGIN

    -- Durable financial intents must never be deleted.

    IF TG_OP = 'DELETE' THEN

        RAISE EXCEPTION
            'Invoice issuance intents cannot be deleted'
            USING ERRCODE = '23514';

    END IF;


    -- =====================================================
    -- INSERT: New intents must begin as DRAFT.
    -- =====================================================

    IF TG_OP = 'INSERT' THEN

        IF NEW.status IS DISTINCT FROM 'DRAFT'
           OR NEW.revision IS DISTINCT FROM 1 THEN

            RAISE EXCEPTION
                'New issuance intent must begin as DRAFT revision 1'
                USING ERRCODE = '23514';

        END IF;


        SELECT role, is_active
        INTO v_actor_role, v_actor_active
        FROM public.users
        WHERE id = NEW.created_by_user_id;


        IF NOT FOUND
           OR v_actor_active IS NOT TRUE
           OR v_actor_role NOT IN ('OWNER', 'CASHIER') THEN

            RAISE EXCEPTION
                'Issuance intent requires an active authorized creator';

        END IF;


        IF NEW.ready_at IS NOT NULL
           OR NEW.committed_invoice_id IS NOT NULL
           OR NEW.committed_payment_id IS NOT NULL
           OR NEW.committed_by_user_id IS NOT NULL
           OR NEW.cash_receiver_user_id IS NOT NULL
           OR NEW.receiver_confirmation_reason IS NOT NULL
           OR NEW.committed_at IS NOT NULL
           OR NEW.cancelled_by_user_id IS NOT NULL
           OR NEW.cancelled_at IS NOT NULL
           OR NEW.cancellation_reason IS NOT NULL
           OR NEW.cash_reconciliation_decision IS NOT NULL THEN

            RAISE EXCEPTION
                'New DRAFT cannot contain terminal or READY metadata';

        END IF;


        PERFORM public.validate_issuance_customer_payload(
            NEW.customer_id,
            NEW.new_customer_payload
        );


        PERFORM public.validate_invoice_issuance_payload_jsonb(
            NEW.issuance_payload,
            NEW.grand_total
        );


        NEW.created_at := NOW();
        NEW.updated_at := NOW();

        NEW.expires_at :=
            NEW.created_at + INTERVAL '24 hours';


        RETURN NEW;

    END IF;


    -- =====================================================
    -- UPDATE: Permanent identity protection.
    -- =====================================================

    IF OLD.status IN ('COMMITTED', 'CANCELLED') THEN

        RAISE EXCEPTION
            'Terminal issuance intents are permanently immutable'
            USING ERRCODE = '23514';

    END IF;


    IF NEW.id IS DISTINCT FROM OLD.id

       OR NEW.client_intent_key
            IS DISTINCT FROM OLD.client_intent_key

       OR NEW.created_by_user_id
            IS DISTINCT FROM OLD.created_by_user_id

       OR NEW.initial_request_hash
            IS DISTINCT FROM OLD.initial_request_hash

       OR NEW.created_at
            IS DISTINCT FROM OLD.created_at

       OR NEW.expires_at
            IS DISTINCT FROM OLD.expires_at THEN

        RAISE EXCEPTION
            'Issuance intent identity and original fingerprint are immutable';

    END IF;


    NEW.updated_at := NOW();


    -- Identify any change to the commercial payload.

    v_payload_changed := (

        NEW.customer_id
            IS DISTINCT FROM OLD.customer_id

        OR NEW.new_customer_payload
            IS DISTINCT FROM OLD.new_customer_payload

        OR NEW.issuance_payload
            IS DISTINCT FROM OLD.issuance_payload

        OR NEW.grand_total
            IS DISTINCT FROM OLD.grand_total

        OR NEW.initial_payment_amount
            IS DISTINCT FROM OLD.initial_payment_amount

        OR NEW.initial_cash_tendered
            IS DISTINCT FROM OLD.initial_cash_tendered

        OR NEW.initial_payment_notes
            IS DISTINCT FROM OLD.initial_payment_notes

        OR NEW.request_hash
            IS DISTINCT FROM OLD.request_hash

    );


    -- =====================================================
    -- DRAFT -> DRAFT / READY
    -- =====================================================

    IF OLD.status = 'DRAFT'
       AND NEW.status IN ('DRAFT', 'READY') THEN


        IF clock_timestamp() >= OLD.expires_at THEN

            RAISE EXCEPTION
                'Issuance intent DRAFT has expired';

        END IF;


        IF NEW.revision IS DISTINCT FROM
            (OLD.revision + 1) THEN

            RAISE EXCEPTION
                'Issuance intent revision must increase by exactly one';

        END IF;


        PERFORM public.validate_issuance_customer_payload(
            NEW.customer_id,
            NEW.new_customer_payload
        );


        PERFORM public.validate_invoice_issuance_payload_jsonb(
            NEW.issuance_payload,
            NEW.grand_total
        );


        IF NEW.status = 'READY' THEN

            NEW.ready_at := NOW();

        ELSE

            NEW.ready_at := NULL;

        END IF;


        RETURN NEW;

    END IF;


    -- =====================================================
    -- DRAFT -> CANCELLED
    -- =====================================================

    IF OLD.status = 'DRAFT'
       AND NEW.status = 'CANCELLED' THEN


        IF v_payload_changed
           OR NEW.revision IS DISTINCT FROM OLD.revision
           OR NEW.ready_at IS DISTINCT FROM OLD.ready_at THEN

            RAISE EXCEPTION
                'DRAFT cancellation cannot rewrite financial payload or revision';

        END IF;


        SELECT role, is_active
        INTO v_actor_role, v_actor_active
        FROM public.users
        WHERE id = NEW.cancelled_by_user_id;


        IF NOT FOUND
           OR v_actor_active IS NOT TRUE THEN

            RAISE EXCEPTION
                'DRAFT cancellation requires an active user';

        END IF;


        IF NEW.cancelled_by_user_id
                IS DISTINCT FROM OLD.created_by_user_id

           AND v_actor_role IS DISTINCT FROM 'OWNER' THEN

            RAISE EXCEPTION
                'Only creator or OWNER may cancel a DRAFT issuance intent';

        END IF;


        IF NEW.cash_reconciliation_decision IS NOT NULL THEN

            RAISE EXCEPTION
                'DRAFT cancellation cannot include a cash reconciliation decision';

        END IF;


        NEW.cancelled_at := NOW();

        RETURN NEW;

    END IF;


    -- =====================================================
    -- READY: All financial values are frozen.
    -- =====================================================

    IF OLD.status = 'READY' THEN


        IF v_payload_changed
           OR NEW.revision IS DISTINCT FROM OLD.revision
           OR NEW.ready_at IS DISTINCT FROM OLD.ready_at THEN

            RAISE EXCEPTION
                'READY issuance intent financial payload is immutable';

        END IF;


        -- =================================================
        -- READY -> COMMITTED
        -- =================================================

        IF NEW.status = 'COMMITTED' THEN


            SELECT role, is_active
            INTO v_actor_role, v_actor_active
            FROM public.users
            WHERE id = NEW.committed_by_user_id;


            IF NOT FOUND
               OR v_actor_active IS NOT TRUE
               OR v_actor_role NOT IN ('OWNER', 'CASHIER') THEN

                RAISE EXCEPTION
                    'Issuance submitter must be an active authorized user';

            END IF;


            IF NEW.committed_by_user_id
                    IS DISTINCT FROM OLD.created_by_user_id

               AND v_actor_role IS DISTINCT FROM 'OWNER' THEN

                RAISE EXCEPTION
                    'Only OWNER may submit another user''s issuance intent';

            END IF;


            IF NEW.committed_invoice_id IS NULL THEN

                RAISE EXCEPTION
                    'Committed issuance requires permanent invoice linkage';

            END IF;


            -- Positive initial payment requires an
            -- explicit physical cash receiver.

            IF NEW.initial_payment_amount > 0.00 THEN
                IF NEW.committed_payment_id IS NULL THEN
                    IF NEW.initial_payment_method NOT IN ('BANK_DEPOSIT', 'BANK_TRANSFER')
                       OR NEW.cash_receiver_user_id IS NOT NULL
                       OR NOT EXISTS (
                           SELECT 1 FROM public.payment_intents pi
                           WHERE pi.client_intent_key = 'initbank:' || NEW.id::text
                             AND pi.status = 'READY'
                             AND pi.bank_verification_status = 'PENDING_BANK_VERIFICATION'
                       ) THEN
                        RAISE EXCEPTION 'Positive initial payment requires committed payment linkage';
                    END IF;
                ELSE
                    SELECT role, is_active INTO v_receiver_role, v_receiver_active
                    FROM public.users WHERE id = NEW.cash_receiver_user_id;
                    IF NOT FOUND OR v_receiver_role NOT IN ('OWNER', 'CASHIER') THEN
                        RAISE EXCEPTION 'Valid physical cash receiver is required';
                    END IF;
                    IF v_actor_role = 'CASHIER' THEN
                        IF NEW.cash_receiver_user_id IS DISTINCT FROM NEW.committed_by_user_id
                           OR NEW.cash_receiver_user_id IS DISTINCT FROM OLD.created_by_user_id
                           OR v_receiver_active IS NOT TRUE THEN
                            RAISE EXCEPTION 'Cashier must submit and receive cash for own issuance intent';
                        END IF;
                    ELSE
                        IF NEW.cash_receiver_user_id IS DISTINCT FROM NEW.committed_by_user_id
                           AND NEW.cash_receiver_user_id IS DISTINCT FROM OLD.created_by_user_id THEN
                            RAISE EXCEPTION 'OWNER recovery receiver must be OWNER or original creator';
                        END IF;
                        IF NEW.committed_by_user_id IS DISTINCT FROM OLD.created_by_user_id
                           OR NEW.cash_receiver_user_id IS DISTINCT FROM NEW.committed_by_user_id THEN
                            IF NEW.receiver_confirmation_reason IS NULL
                               OR length(trim(NEW.receiver_confirmation_reason)) NOT BETWEEN 5 AND 500 THEN
                                RAISE EXCEPTION 'OWNER recovery requires explicit receiver confirmation';
                            END IF;
                        END IF;
                    END IF;
                END IF;


            ELSE


                IF NEW.committed_payment_id IS NOT NULL
                   OR NEW.cash_receiver_user_id IS NOT NULL
                   OR NEW.receiver_confirmation_reason IS NOT NULL THEN

                    RAISE EXCEPTION
                        'Zero-payment issuance cannot contain cash receipt metadata';

                END IF;


            END IF;


            NEW.committed_at := NOW();

            -- Record in-flight transaction commit guard (restore-safe & savepoint-safe).
            DELETE FROM public.tx_issuance_commit_guards
            WHERE backend_pid = pg_backend_pid()
              AND (xact_id <> pg_current_xact_id() OR tx_start <> NOW());

            INSERT INTO public.tx_issuance_commit_guards (
                intent_id,
                xact_id,
                tx_start,
                backend_pid
            )
            VALUES (
                OLD.id,
                pg_current_xact_id(),
                NOW(),
                pg_backend_pid()
            )
            ON CONFLICT DO NOTHING;

            RETURN NEW;

        END IF;


        -- =================================================
        -- READY -> CANCELLED
        -- =================================================

        IF NEW.status = 'CANCELLED' THEN


            SELECT role, is_active
            INTO v_actor_role, v_actor_active
            FROM public.users
            WHERE id = NEW.cancelled_by_user_id;


            IF NOT FOUND
               OR v_actor_active IS NOT TRUE
               OR v_actor_role IS DISTINCT FROM 'OWNER' THEN

                RAISE EXCEPTION
                    'Only active OWNER may cancel a READY issuance intent';

            END IF;


            IF OLD.initial_payment_amount > 0.00 THEN


                IF NEW.cash_reconciliation_decision IS NULL

                   OR NEW.cash_reconciliation_decision NOT IN (
                       'NOT_COLLECTED',
                       'RETURNED_TO_CUSTOMER'
                   ) THEN

                    RAISE EXCEPTION
                        'READY cancellation requires explicit cash reconciliation';

                END IF;


            ELSE


                IF NEW.cash_reconciliation_decision IS NOT NULL THEN

                    RAISE EXCEPTION
                        'Zero-payment issuance does not require cash reconciliation';

                END IF;


            END IF;


            NEW.cancelled_at := NOW();

            RETURN NEW;

        END IF;


        RAISE EXCEPTION
            'Invalid transition from READY issuance intent';

    END IF;


    RAISE EXCEPTION
        'Invalid invoice issuance intent lifecycle transition'
        USING ERRCODE = '23514';

END;
$$;


-- Allow COMMITTED issuance intents with positive initial BANK_DEPOSIT/BANK_TRANSFER
-- payment to defer committed_payment_id and cash_receiver_user_id until Owner verification.
ALTER TABLE public.invoice_issuance_intents
    DROP CONSTRAINT IF EXISTS chk_issuance_intent_commit_metadata;

ALTER TABLE public.invoice_issuance_intents
    ADD CONSTRAINT chk_issuance_intent_commit_metadata
    CHECK (
        (
            status = 'COMMITTED'
            AND committed_invoice_id IS NOT NULL
            AND committed_by_user_id IS NOT NULL
            AND committed_at IS NOT NULL
            AND (
                (
                    initial_payment_amount = 0.00
                    AND committed_payment_id IS NULL
                    AND cash_receiver_user_id IS NULL
                    AND receiver_confirmation_reason IS NULL
                )
                OR
                (
                    initial_payment_amount > 0.00
                    AND committed_payment_id IS NOT NULL
                    AND cash_receiver_user_id IS NOT NULL
                )
                OR
                (
                    initial_payment_amount > 0.00
                    AND initial_payment_method IN ('BANK_DEPOSIT', 'BANK_TRANSFER')
                    AND committed_payment_id IS NULL
                    AND cash_receiver_user_id IS NULL
                    AND receiver_confirmation_reason IS NULL
                )
            )
        )
        OR
        (
            status <> 'COMMITTED'
            AND committed_invoice_id IS NULL
            AND committed_payment_id IS NULL
            AND committed_by_user_id IS NULL
            AND cash_receiver_user_id IS NULL
            AND receiver_confirmation_reason IS NULL
            AND committed_at IS NULL
        )
    );

-- Update verify_invoice_issuance_commit() to support Cashier initial pending bank verifications
-- (0 payments at issuance + linked PENDING_BANK_VERIFICATION payment_intent) and Owner direct bank payments.
CREATE OR REPLACE FUNCTION public.verify_invoice_issuance_commit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_intent public.invoice_issuance_intents%ROWTYPE;
    v_invoice public.invoices%ROWTYPE;
    v_payment public.payments%ROWTYPE;
    v_customer public.customers%ROWTYPE;
    v_expected_vehicle TEXT;
    v_expected_unit TEXT;
    v_expected_key TEXT;
    v_expected_change NUMERIC;
    v_expected_notes TEXT;
    v_payment_count BIGINT;
    v_expected_subtotal NUMERIC;
BEGIN
    SELECT *
    INTO v_intent
    FROM public.invoice_issuance_intents
    WHERE id = NEW.id;

    IF NOT FOUND
       OR v_intent.status IS DISTINCT FROM 'COMMITTED' THEN
        RAISE EXCEPTION
            'Issuance commit requires final COMMITTED state';
    END IF;

    SELECT *
    INTO v_invoice
    FROM public.invoices
    WHERE id = v_intent.committed_invoice_id;

    IF NOT FOUND
       OR v_invoice.status IS DISTINCT FROM 'ISSUED'
       OR v_invoice.invoice_issuance_intent_id
            IS DISTINCT FROM v_intent.id THEN
        RAISE EXCEPTION
            'Committed issuance invoice linkage is invalid'
            USING ERRCODE = '23514';
    END IF;

    SELECT *
    INTO v_customer
    FROM public.customers
    WHERE id = v_invoice.customer_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Committed invoice customer is missing';
    END IF;

    IF v_intent.customer_id IS NOT NULL THEN
        IF v_invoice.customer_id
                IS DISTINCT FROM v_intent.customer_id THEN
            RAISE EXCEPTION
                'Committed invoice customer mismatch';
        END IF;
    ELSE
        IF v_customer.name IS DISTINCT FROM
                trim(v_intent.new_customer_payload ->> 'name')
           OR v_customer.phone IS DISTINCT FROM
                trim(v_intent.new_customer_payload ->> 'phone')
           OR v_customer.location IS DISTINCT FROM
                trim(v_intent.new_customer_payload ->> 'location')
           OR v_customer.notes IS DISTINCT FROM
                NULLIF(
                    trim(v_intent.new_customer_payload ->> 'notes'),
                    ''
                ) THEN
            RAISE EXCEPTION
                'Created customer does not match confirmed payload';
        END IF;
    END IF;

    IF v_invoice.customer_name_snapshot
            IS DISTINCT FROM v_customer.name
       OR v_invoice.customer_phone_snapshot
            IS DISTINCT FROM v_customer.phone
       OR v_invoice.customer_location_snapshot
            IS DISTINCT FROM v_customer.location THEN
        RAISE EXCEPTION
            'Invoice customer snapshots are inconsistent';
    END IF;

    SELECT
        CASE
            WHEN COUNT(DISTINCT item ->> 'vehicleCategory') = 1
            THEN MIN(item ->> 'vehicleCategory')
            ELSE 'MIXED'
        END,
        CASE
            WHEN COUNT(DISTINCT item ->> 'pricingUnit') > 1
            THEN 'MIXED'
            WHEN MIN(item ->> 'pricingUnit') = 'LOAD'
            THEN 'LOAD'
            ELSE 'ft³'
        END,
        SUM((item ->> 'lineTotal')::NUMERIC)
    INTO
        v_expected_vehicle,
        v_expected_unit,
        v_expected_subtotal
    FROM jsonb_array_elements(
        v_intent.issuance_payload -> 'items'
    ) AS x(item);

    IF v_invoice.grand_total
            IS DISTINCT FROM v_intent.grand_total
       OR v_invoice.subtotal
            IS DISTINCT FROM v_expected_subtotal
       OR v_invoice.has_transport IS DISTINCT FROM
            (v_intent.issuance_payload ->> 'hasTransport')::BOOLEAN
       OR v_invoice.transport_fee IS DISTINCT FROM
            (v_intent.issuance_payload ->> 'transportFee')::NUMERIC
       OR v_invoice.invoice_remarks IS DISTINCT FROM
            NULLIF(trim(v_intent.issuance_payload ->> 'remarks'), '')
       OR v_invoice.vehicle_category
            IS DISTINCT FROM v_expected_vehicle
       OR v_invoice.unit_snapshot
            IS DISTINCT FROM v_expected_unit
       OR v_invoice.issued_by_user_id
            IS DISTINCT FROM v_intent.committed_by_user_id THEN
        RAISE EXCEPTION
            'Committed invoice header differs from confirmed issuance payload'
            USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        SELECT
            (item ->> 'materialId')::INTEGER,
            item ->> 'materialName',
            (item ->> 'quantity')::NUMERIC,
            (item ->> 'unitPrice')::NUMERIC,
            (item ->> 'lineTotal')::NUMERIC,
            CASE
                WHEN item ->> 'pricingUnit' = 'LOAD' THEN 'LOAD'
                ELSE 'ft³'
            END,
            item ->> 'vehicleCategory'
        FROM jsonb_array_elements(v_intent.issuance_payload -> 'items') AS x(item)
        EXCEPT ALL
        SELECT
            material_id,
            material_name_snapshot::TEXT,
            quantity,
            unit_price,
            line_total,
            unit_snapshot::TEXT,
            vehicle_category_snapshot::TEXT
        FROM public.invoice_items
        WHERE invoice_id = v_invoice.id
    )
    OR EXISTS (
        SELECT
            material_id,
            material_name_snapshot::TEXT,
            quantity,
            unit_price,
            line_total,
            unit_snapshot::TEXT,
            vehicle_category_snapshot::TEXT
        FROM public.invoice_items
        WHERE invoice_id = v_invoice.id
        EXCEPT ALL
        SELECT
            (item ->> 'materialId')::INTEGER,
            item ->> 'materialName',
            (item ->> 'quantity')::NUMERIC,
            (item ->> 'unitPrice')::NUMERIC,
            (item ->> 'lineTotal')::NUMERIC,
            CASE
                WHEN item ->> 'pricingUnit' = 'LOAD' THEN 'LOAD'
                ELSE 'ft³'
            END,
            item ->> 'vehicleCategory'
        FROM jsonb_array_elements(v_intent.issuance_payload -> 'items') AS x(item)
    ) THEN
        RAISE EXCEPTION
            'Committed invoice items differ from confirmed issuance payload'
            USING ERRCODE = '23514';
    END IF;

    SELECT COUNT(*)
    INTO v_payment_count
    FROM public.payments
    WHERE invoice_id = v_invoice.id;

    IF v_intent.initial_payment_amount = 0.00 THEN
        IF v_payment_count <> 0 THEN
            RAISE EXCEPTION
                'Zero-payment issuance contains unexpected payment records';
        END IF;
        RETURN NULL;
    END IF;

    IF v_intent.committed_payment_id IS NULL THEN
        IF v_payment_count <> 0
           OR v_intent.initial_payment_method NOT IN ('BANK_DEPOSIT', 'BANK_TRANSFER')
           OR NOT EXISTS (
               SELECT 1
               FROM public.payment_intents pi
               WHERE pi.client_intent_key = 'initbank:' || v_intent.id::TEXT
                 AND pi.status = 'READY'
                 AND pi.bank_verification_status = 'PENDING_BANK_VERIFICATION'
           ) THEN
            RAISE EXCEPTION
                'Positive initial payment requires exactly one payment during issuance';
        END IF;
        RETURN NULL;
    END IF;

    IF v_payment_count <> 1 THEN
        RAISE EXCEPTION
            'Positive initial payment requires exactly one payment during issuance';
    END IF;

    SELECT *
    INTO v_payment
    FROM public.payments
    WHERE id = v_intent.committed_payment_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Committed initial payment is missing';
    END IF;

    v_expected_key := encode(
        sha256(convert_to('issuance-initpay:' || v_intent.id::TEXT, 'UTF8')),
        'hex'
    );

    v_expected_change :=
        CASE
            WHEN v_intent.initial_cash_tendered IS NULL THEN NULL
            ELSE v_intent.initial_cash_tendered - v_intent.initial_payment_amount
        END;

    v_expected_notes := COALESCE(
        NULLIF(trim(v_intent.initial_payment_notes), ''),
        'Initial cash payment at invoice issue'
    );

    IF v_payment.invoice_id IS DISTINCT FROM v_invoice.id
       OR v_payment.idempotency_key IS DISTINCT FROM v_expected_key
       OR v_payment.amount IS DISTINCT FROM v_intent.initial_payment_amount
       OR v_payment.payment_method IS DISTINCT FROM COALESCE(v_intent.initial_payment_method, 'CASH')
       OR v_payment.cashier_user_id IS DISTINCT FROM v_intent.cash_receiver_user_id
       OR v_payment.collection_batch_id IS NOT NULL
       OR v_payment.cash_tendered IS DISTINCT FROM v_intent.initial_cash_tendered
       OR v_payment.change_returned IS DISTINCT FROM v_expected_change
       OR v_payment.notes IS DISTINCT FROM v_expected_notes
       OR v_payment.previous_balance_snapshot IS DISTINCT FROM v_intent.grand_total
       OR v_payment.effective_invoice_liability_snapshot IS DISTINCT FROM v_intent.grand_total
       OR v_payment.resulting_balance_snapshot IS DISTINCT FROM (v_intent.grand_total - v_intent.initial_payment_amount)
       OR v_payment.snapshot_version IS DISTINCT FROM 1
       OR v_payment.received_by_name_snapshot IS NULL THEN
        RAISE EXCEPTION
            'Initial payment differs from confirmed issuance payload'
            USING ERRCODE = '23514';
    END IF;

    RETURN NULL;
END;
$$;

-- Update enforce_payment_intent_lifecycle() to allow READY -> READY transition exclusively
-- when a Cashier submits a non-cash bank payment into PENDING_BANK_VERIFICATION without altering payload.
CREATE OR REPLACE FUNCTION public.enforce_payment_intent_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_succ public.payment_intents%ROWTYPE;
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Deleting payment_intents records is forbidden; use CANCELLED status';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.status IS DISTINCT FROM 'DRAFT' THEN
            RAISE EXCEPTION 'Payment intents must be inserted in DRAFT status (attempted %)', NEW.status
                USING ERRCODE = '23514';
        END IF;
        IF NEW.revision IS DISTINCT FROM 1 THEN
            RAISE EXCEPTION 'Initial payment intent revision must be 1' USING ERRCODE = '23514';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id = NEW.created_by_user_id AND u.is_active = true
        ) THEN
            RAISE EXCEPTION 'Intent creator % must be an active user', NEW.created_by_user_id
                USING ERRCODE = '23514';
        END IF;

        NEW.created_at := NOW();
        NEW.updated_at := NEW.created_at;
        NEW.expires_at := NEW.created_at + INTERVAL '24 hours';
        NEW.ready_at := NULL;
        NEW.committed_batch_id := NULL;
        NEW.committed_at := NULL;

        PERFORM public.validate_planned_allocations_jsonb(
            NEW.planned_allocations,
            NEW.allocation_mode,
            NEW.payment_amount,
            NEW.customer_id
        );
        RETURN NEW;
    END IF;

    -- TG_OP = 'UPDATE'
    IF OLD.status IN ('COMMITTED', 'CANCELLED') THEN
        RAISE EXCEPTION 'Payment intent % is in terminal status % and cannot be modified',
            OLD.id, OLD.status;
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.client_intent_key IS DISTINCT FROM OLD.client_intent_key
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
        RAISE EXCEPTION 'Immutable identity/expiry fields on payment_intents cannot be modified';
    END IF;

    NEW.updated_at := NOW();

    IF OLD.status = 'DRAFT' THEN
        IF NEW.status = 'COMMITTED' THEN
            RAISE EXCEPTION 'Payment intent % cannot transition directly from DRAFT to COMMITTED', OLD.id;
        END IF;

        IF NEW.status IN ('DRAFT', 'READY') THEN
            IF clock_timestamp() >= OLD.expires_at THEN
                RAISE EXCEPTION 'Expired DRAFT payment intent % cannot be edited or confirmed', OLD.id;
            END IF;
            IF NEW.revision IS DISTINCT FROM (OLD.revision + 1) THEN
                RAISE EXCEPTION 'Stale draft revision for intent % (expected %, got %)',
                    OLD.id, OLD.revision + 1, NEW.revision;
            END IF;

            PERFORM public.validate_planned_allocations_jsonb(
                NEW.planned_allocations,
                NEW.allocation_mode,
                NEW.payment_amount,
                NEW.customer_id
            );

            IF NEW.status = 'READY' THEN
                NEW.ready_at := NOW();
            ELSE
                NEW.ready_at := NULL;
            END IF;
        ELSIF NEW.status = 'CANCELLED' THEN
            NEW.cancelled_at := NOW();
            SELECT role, is_active INTO v_actor_role, v_actor_active
            FROM public.users WHERE id = NEW.cancelled_by_user_id;
            IF v_actor_active IS NOT TRUE OR (NEW.cancelled_by_user_id IS DISTINCT FROM OLD.created_by_user_id AND v_actor_role IS DISTINCT FROM 'OWNER') THEN
                RAISE EXCEPTION 'Cancelling DRAFT intent % requires creator or active OWNER', OLD.id;
            END IF;
        END IF;

    ELSIF OLD.status = 'READY' THEN
        IF NEW.status = 'READY'
           AND OLD.bank_verification_status IS NULL
           AND NEW.bank_verification_status = 'PENDING_BANK_VERIFICATION'
           AND NEW.payment_method IN ('BANK_DEPOSIT', 'BANK_TRANSFER') THEN
            IF NEW.allocation_mode IS DISTINCT FROM OLD.allocation_mode
               OR NEW.payment_amount IS DISTINCT FROM OLD.payment_amount
               OR NEW.cash_tendered IS DISTINCT FROM OLD.cash_tendered
               OR NEW.planned_allocations IS DISTINCT FROM OLD.planned_allocations
               OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
               OR NEW.ready_at IS DISTINCT FROM OLD.ready_at
               OR NEW.revision IS DISTINCT FROM OLD.revision
               OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
               OR NEW.external_reference IS DISTINCT FROM OLD.external_reference
               OR NEW.actual_payment_date IS DISTINCT FROM OLD.actual_payment_date THEN
                RAISE EXCEPTION 'Locked READY payment intent % payload cannot be modified', OLD.id;
            END IF;
            RETURN NEW;
        END IF;

        IF NEW.status IN ('DRAFT', 'READY') THEN
            RAISE EXCEPTION 'READY payment intent % cannot revert to DRAFT or be edited', OLD.id;
        END IF;

        IF NEW.allocation_mode IS DISTINCT FROM OLD.allocation_mode
           OR NEW.payment_amount IS DISTINCT FROM OLD.payment_amount
           OR NEW.cash_tendered IS DISTINCT FROM OLD.cash_tendered
           OR NEW.planned_allocations IS DISTINCT FROM OLD.planned_allocations
           OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
           OR NEW.ready_at IS DISTINCT FROM OLD.ready_at
           OR NEW.revision IS DISTINCT FROM OLD.revision THEN
            RAISE EXCEPTION 'Locked READY payment intent % payload cannot be modified', OLD.id;
        END IF;

        IF NEW.status = 'COMMITTED' THEN
            NEW.committed_at := NOW();
        ELSIF NEW.status = 'CANCELLED' THEN
            NEW.cancelled_at := NOW();
            IF NEW.superseded_by_intent_id IS NOT NULL THEN
                IF NEW.superseded_by_intent_id = OLD.id THEN
                    RAISE EXCEPTION 'Payment intent % cannot supersede itself', OLD.id;
                END IF;

                SELECT * INTO v_succ
                FROM public.payment_intents
                WHERE id = NEW.superseded_by_intent_id
                FOR UPDATE;

                IF NOT FOUND THEN
                    RAISE EXCEPTION 'Superseding intent % does not exist', NEW.superseded_by_intent_id;
                END IF;

                IF v_succ.status NOT IN ('DRAFT', 'READY') OR v_succ.superseded_by_intent_id IS NOT NULL THEN
                    RAISE EXCEPTION 'Superseding intent % must be an active uncommitted non-superseded intent',
                        NEW.superseded_by_intent_id;
                END IF;

                IF v_succ.customer_id IS DISTINCT FROM OLD.customer_id
                   OR v_succ.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
                   OR v_succ.payment_amount IS DISTINCT FROM OLD.payment_amount
                   OR v_succ.cash_tendered IS DISTINCT FROM OLD.cash_tendered THEN
                    RAISE EXCEPTION 'Superseding intent % must preserve customer, creator, payment_amount, and cash_tendered',
                        NEW.superseded_by_intent_id;
                END IF;

                SELECT role, is_active INTO v_actor_role, v_actor_active
                FROM public.users WHERE id = NEW.cancelled_by_user_id;
                IF v_actor_active IS NOT TRUE OR (NEW.cancelled_by_user_id IS DISTINCT FROM OLD.created_by_user_id AND v_actor_role IS DISTINCT FROM 'OWNER') THEN
                    RAISE EXCEPTION 'Superseding READY intent % requires creator or active OWNER', OLD.id;
                END IF;
            ELSE
                IF NEW.cash_reconciliation_decision NOT IN ('NOT_COLLECTED', 'RETURNED_TO_CUSTOMER') THEN
                    RAISE EXCEPTION 'Cancelling READY intent % requires NOT_COLLECTED or RETURNED_TO_CUSTOMER', OLD.id;
                END IF;
                IF NOT EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = NEW.cancelled_by_user_id
                      AND u.role = 'OWNER'
                      AND u.is_active = true
                ) THEN
                    RAISE EXCEPTION 'Cancelling READY payment intent % requires an active OWNER', OLD.id;
                END IF;
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
