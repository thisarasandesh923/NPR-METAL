-- Up Migration
-- =============================================================================
-- Migration 024: Persistent Payment Intents & Multi-Invoice Collection Batches
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Forward-only additive transactional migration preserving 001–023.
--   • Unified batch-based representation for SINGLE, FIFO, and MANUAL intents.
--   • Strict 1:1 mutual FK linkage: payment_intents <-> collection_batches.
--   • Non-truncating collection receipt numbering beyond 999,999.
--   • Strict JSONB NULL/type/finite validation + 1-to-1 allocation matching.
--   • Child payments in a batch leave cash_tendered & change_returned NULL.
--   • DRAFT expires after 24h (clock_timestamp()); READY never auto-expires and
--     requires active OWNER + NOT_COLLECTED/RETURNED_TO_CUSTOMER (or atomic
--     same-cash STALE_PREVIEW supersede) to cancel.
-- =============================================================================

-- 1. Non-Truncating Collection Batch Number Sequence & Formatter
CREATE SEQUENCE public.collection_number_seq START 1;

CREATE OR REPLACE FUNCTION public.format_collection_number(p_seq BIGINT)
RETURNS VARCHAR(32)
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_catalog
AS $$
    SELECT (
        'NPR-COL-' ||
        CASE
            WHEN p_seq < 1000000 THEN LPAD(p_seq::text, 6, '0')
            ELSE p_seq::text
        END
    )::VARCHAR(32);
$$;

-- 2. Persistent Payment Intents Table
CREATE TABLE public.payment_intents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_intent_key VARCHAR(64) NOT NULL UNIQUE,
    customer_id BIGINT NOT NULL
        REFERENCES public.customers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    created_by_user_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    allocation_mode VARCHAR(16) NOT NULL
        CHECK (allocation_mode IN ('SINGLE', 'FIFO', 'MANUAL')),
    payment_amount NUMERIC(12, 2) NOT NULL
        CHECK (
            payment_amount <> 'NaN'::numeric
            AND payment_amount <> 'Infinity'::numeric
            AND payment_amount <> '-Infinity'::numeric
            AND payment_amount > 0.00
            AND payment_amount <= 9999999999.99
        ),
    cash_tendered NUMERIC(12, 2) NULL
        CHECK (
            cash_tendered IS NULL
            OR (
                cash_tendered <> 'NaN'::numeric
                AND cash_tendered <> 'Infinity'::numeric
                AND cash_tendered <> '-Infinity'::numeric
                AND cash_tendered >= payment_amount
                AND cash_tendered <= 9999999999.99
            )
        ),
    planned_allocations JSONB NOT NULL,
    request_hash VARCHAR(64) NOT NULL
        CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    revision INTEGER NOT NULL DEFAULT 1
        CHECK (revision >= 1),
    status VARCHAR(16) NOT NULL
        CHECK (status IN ('DRAFT', 'READY', 'COMMITTED', 'CANCELLED')),
    ready_at TIMESTAMPTZ NULL,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
    committed_batch_id BIGINT NULL UNIQUE,
    committed_at TIMESTAMPTZ NULL,
    cancelled_by_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    cancelled_at TIMESTAMPTZ NULL,
    cancellation_reason TEXT NULL,
    cash_reconciliation_decision VARCHAR(32) NULL
        CHECK (
            cash_reconciliation_decision IS NULL
            OR cash_reconciliation_decision IN (
                'NOT_COLLECTED',
                'RETURNED_TO_CUSTOMER'
            )
        ),
    superseded_by_intent_id UUID NULL UNIQUE
        REFERENCES public.payment_intents(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_payment_intents_no_self_supersede CHECK (
        superseded_by_intent_id IS NULL OR superseded_by_intent_id <> id
    ),
    CONSTRAINT chk_payment_intents_ready_at CHECK (
        (status = 'DRAFT' AND ready_at IS NULL)
        OR (status IN ('READY', 'COMMITTED') AND ready_at IS NOT NULL)
        OR (status = 'CANCELLED')
    ),
    CONSTRAINT chk_payment_intents_committed CHECK (
        (
            status = 'COMMITTED'
            AND committed_at IS NOT NULL
            AND committed_batch_id IS NOT NULL
        )
        OR (
            status <> 'COMMITTED'
            AND committed_at IS NULL
            AND committed_batch_id IS NULL
        )
    ),
    CONSTRAINT chk_payment_intents_cancelled CHECK (
        (
            status = 'CANCELLED'
            AND cancelled_by_user_id IS NOT NULL
            AND cancelled_at IS NOT NULL
            AND cancellation_reason IS NOT NULL
            AND length(trim(cancellation_reason)) >= 5
            AND (
                (ready_at IS NULL AND cash_reconciliation_decision IS NULL AND superseded_by_intent_id IS NULL)
                OR (
                    ready_at IS NOT NULL
                    AND (
                        (cash_reconciliation_decision IN ('NOT_COLLECTED', 'RETURNED_TO_CUSTOMER') AND superseded_by_intent_id IS NULL)
                        OR (superseded_by_intent_id IS NOT NULL AND cash_reconciliation_decision IS NULL)
                    )
                )
            )
        )
        OR (
            status <> 'CANCELLED'
            AND cancelled_by_user_id IS NULL
            AND cancelled_at IS NULL
            AND cancellation_reason IS NULL
            AND cash_reconciliation_decision IS NULL
            AND superseded_by_intent_id IS NULL
        )
    )
);

CREATE INDEX idx_payment_intents_unresolved_customer
    ON public.payment_intents(customer_id, created_at DESC)
    WHERE status IN ('DRAFT', 'READY');

CREATE INDEX idx_payment_intents_creator_status
    ON public.payment_intents(created_by_user_id, status, updated_at DESC);

CREATE INDEX idx_payment_intents_aged_ready
    ON public.payment_intents(ready_at ASC)
    WHERE status = 'READY';

CREATE INDEX idx_payment_intents_recent_committed
    ON public.payment_intents(created_by_user_id, committed_at DESC)
    WHERE status = 'COMMITTED';

-- 3. Strictly Append-Only Collection Batches Header Table (1:1 with payment_intents)
CREATE TABLE public.collection_batches (
    id BIGSERIAL PRIMARY KEY,
    collection_number VARCHAR(32) NOT NULL UNIQUE
        DEFAULT public.format_collection_number(nextval('public.collection_number_seq')),
    payment_intent_id UUID NOT NULL UNIQUE
        REFERENCES public.payment_intents(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    customer_id BIGINT NOT NULL
        REFERENCES public.customers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    customer_name_snapshot VARCHAR(150) NOT NULL
        CHECK (length(trim(customer_name_snapshot)) >= 2),
    customer_phone_snapshot VARCHAR(20) NOT NULL
        CHECK (length(trim(customer_phone_snapshot)) >= 7),
    allocation_mode VARCHAR(16) NOT NULL
        CHECK (allocation_mode IN ('SINGLE', 'FIFO', 'MANUAL')),
    total_applied_amount NUMERIC(12, 2) NOT NULL
        CHECK (
            total_applied_amount <> 'NaN'::numeric
            AND total_applied_amount <> 'Infinity'::numeric
            AND total_applied_amount <> '-Infinity'::numeric
            AND total_applied_amount > 0.00
            AND total_applied_amount <= 9999999999.99
        ),
    cash_tendered NUMERIC(12, 2) NULL,
    change_returned NUMERIC(12, 2) NULL,
    cashier_user_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    received_by_name_snapshot VARCHAR(100) NOT NULL
        CHECK (length(trim(received_by_name_snapshot)) >= 1),
    idempotency_key VARCHAR(64) NOT NULL UNIQUE,
    notes TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_collection_batches_cash_change CHECK (
        (cash_tendered IS NULL AND change_returned IS NULL)
        OR (
            cash_tendered IS NOT NULL
            AND change_returned IS NOT NULL
            AND cash_tendered <> 'NaN'::numeric
            AND cash_tendered <> 'Infinity'::numeric
            AND cash_tendered <> '-Infinity'::numeric
            AND change_returned <> 'NaN'::numeric
            AND change_returned <> 'Infinity'::numeric
            AND change_returned <> '-Infinity'::numeric
            AND cash_tendered >= total_applied_amount
            AND cash_tendered <= 9999999999.99
            AND change_returned >= 0.00
            AND change_returned = cash_tendered - total_applied_amount
        )
    )
);

ALTER TABLE public.payment_intents
    ADD CONSTRAINT fk_payment_intents_committed_batch
    FOREIGN KEY (committed_batch_id)
    REFERENCES public.collection_batches(id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX idx_collection_batches_customer_created
    ON public.collection_batches(customer_id, created_at DESC);

CREATE INDEX idx_collection_batches_cashier_created
    ON public.collection_batches(cashier_user_id, created_at DESC);

CREATE TRIGGER trg_collection_batches_append_only
    BEFORE UPDATE OR DELETE ON public.collection_batches
    FOR EACH ROW EXECUTE FUNCTION public.forbid_append_only_mutation();

-- 4. Forward-Only Extension of public.payments + Duplicate-Invoice Batch Guard
ALTER TABLE public.payments
    ADD COLUMN collection_batch_id BIGINT NULL
        REFERENCES public.collection_batches(id) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX idx_payments_collection_batch_id
    ON public.payments(collection_batch_id)
    WHERE collection_batch_id IS NOT NULL;

CREATE UNIQUE INDEX uq_payments_collection_batch_invoice
    ON public.payments(collection_batch_id, invoice_id)
    WHERE collection_batch_id IS NOT NULL;

-- 5. Strict JSONB Allocation Payload Validator (NULL-safe & Type-strict)
CREATE OR REPLACE FUNCTION public.validate_planned_allocations_jsonb(
    p_allocations JSONB,
    p_mode VARCHAR(16),
    p_payment_amount NUMERIC(12, 2),
    p_customer_id BIGINT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_len INTEGER;
    v_elem JSONB;
    v_key TEXT;
    v_invoice_json JSONB;
    v_amount_json JSONB;
    v_expected_json JSONB;
    v_invoice_id BIGINT;
    v_amount NUMERIC(12, 2);
    v_expected_bal NUMERIC(12, 2);
    v_sum NUMERIC(12, 2) := 0.00;
    v_seen_ids BIGINT[] := ARRAY[]::BIGINT[];
    v_inv_customer_id BIGINT;
BEGIN
    IF p_mode IS NULL OR p_payment_amount IS NULL OR p_customer_id IS NULL THEN
        RAISE EXCEPTION 'Allocation validation arguments cannot be NULL' USING ERRCODE = '23514';
    END IF;

    IF p_allocations IS NULL OR jsonb_typeof(p_allocations) <> 'array' THEN
        RAISE EXCEPTION 'planned_allocations must be a non-null JSON array' USING ERRCODE = '23514';
    END IF;

    v_len := jsonb_array_length(p_allocations);
    IF v_len IS NULL OR v_len < 1 OR v_len > 50 THEN
        RAISE EXCEPTION 'planned_allocations must contain between 1 and 50 items (found %)', v_len
            USING ERRCODE = '23514';
    END IF;

    IF p_mode = 'SINGLE' AND v_len <> 1 THEN
        RAISE EXCEPTION 'SINGLE mode requires exactly 1 planned allocation (found %)', v_len
            USING ERRCODE = '23514';
    END IF;

    FOR v_elem IN SELECT jsonb_array_elements(p_allocations)
    LOOP
        IF v_elem IS NULL OR jsonb_typeof(v_elem) <> 'object' THEN
            RAISE EXCEPTION 'Each planned allocation must be a JSON object' USING ERRCODE = '23514';
        END IF;

        IF NOT (v_elem ? 'invoiceId' AND v_elem ? 'amount' AND v_elem ? 'expectedBalanceDue') THEN
            RAISE EXCEPTION 'Planned allocation missing required keys (invoiceId, amount, expectedBalanceDue)'
                USING ERRCODE = '23514';
        END IF;

        FOR v_key IN SELECT jsonb_object_keys(v_elem)
        LOOP
            IF v_key NOT IN ('invoiceId', 'amount', 'expectedBalanceDue') THEN
                RAISE EXCEPTION 'Unexpected key % in planned allocation', v_key USING ERRCODE = '23514';
            END IF;
        END LOOP;

        v_invoice_json := v_elem->'invoiceId';
        v_amount_json := v_elem->'amount';
        v_expected_json := v_elem->'expectedBalanceDue';

        IF v_invoice_json IS NULL OR jsonb_typeof(v_invoice_json) <> 'number' THEN
            RAISE EXCEPTION 'Planned allocation invoiceId must be a JSON integer' USING ERRCODE = '23514';
        END IF;

        IF (v_elem->>'invoiceId') IS NULL OR (v_elem->>'invoiceId') !~ '^[1-9][0-9]*$' THEN
            RAISE EXCEPTION 'Invalid canonical invoiceId in planned allocation' USING ERRCODE = '23514';
        END IF;
        v_invoice_id := (v_elem->>'invoiceId')::BIGINT;

        IF v_invoice_id = ANY(v_seen_ids) THEN
            RAISE EXCEPTION 'Duplicate invoiceId % in planned_allocations', v_invoice_id USING ERRCODE = '23514';
        END IF;
        v_seen_ids := array_append(v_seen_ids, v_invoice_id);

        IF v_amount_json IS NULL OR jsonb_typeof(v_amount_json) NOT IN ('string', 'number') THEN
            RAISE EXCEPTION 'Planned allocation amount for invoice % must be a decimal string or number', v_invoice_id
                USING ERRCODE = '23514';
        END IF;

        IF (v_elem->>'amount') IS NULL OR (v_elem->>'amount') !~ '^[0-9]+(\.[0-9]{1,2})?$' THEN
            RAISE EXCEPTION 'Invalid monetary amount format for invoice %', v_invoice_id USING ERRCODE = '23514';
        END IF;
        v_amount := (v_elem->>'amount')::NUMERIC(12, 2);

        IF v_amount IS NULL OR v_amount <= 0.00 OR v_amount > 9999999999.99 THEN
            RAISE EXCEPTION 'Planned allocation amount for invoice % must be positive and finite', v_invoice_id
                USING ERRCODE = '23514';
        END IF;

        IF v_expected_json IS NULL OR jsonb_typeof(v_expected_json) NOT IN ('string', 'number') THEN
            RAISE EXCEPTION 'Planned allocation expectedBalanceDue for invoice % must be a decimal string or number', v_invoice_id
                USING ERRCODE = '23514';
        END IF;

        IF (v_elem->>'expectedBalanceDue') IS NULL OR (v_elem->>'expectedBalanceDue') !~ '^[0-9]+(\.[0-9]{1,2})?$' THEN
            RAISE EXCEPTION 'Invalid expectedBalanceDue format for invoice %', v_invoice_id USING ERRCODE = '23514';
        END IF;
        v_expected_bal := (v_elem->>'expectedBalanceDue')::NUMERIC(12, 2);

        IF v_expected_bal IS NULL OR v_expected_bal < v_amount OR v_expected_bal > 9999999999.99 THEN
            RAISE EXCEPTION 'expectedBalanceDue (%) cannot be less than amount (%) for invoice %',
                v_expected_bal, v_amount, v_invoice_id USING ERRCODE = '23514';
        END IF;

        SELECT customer_id INTO v_inv_customer_id
        FROM public.invoices
        WHERE id = v_invoice_id;

        IF v_inv_customer_id IS NULL OR v_inv_customer_id IS DISTINCT FROM p_customer_id THEN
            RAISE EXCEPTION 'Invoice % does not belong to customer %', v_invoice_id, p_customer_id
                USING ERRCODE = '23514';
        END IF;

        v_sum := v_sum + v_amount;
    END LOOP;

    IF v_sum IS DISTINCT FROM p_payment_amount THEN
        RAISE EXCEPTION 'Sum of planned_allocations (%) does not equal payment_amount (%)',
            v_sum, p_payment_amount USING ERRCODE = '23514';
    END IF;
END;
$$;

-- 6. Intent Lifecycle & Immutability Trigger (INSERT, UPDATE, DELETE)
CREATE OR REPLACE FUNCTION public.enforce_payment_intent_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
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

CREATE TRIGGER trg_payment_intents_lifecycle
    BEFORE INSERT OR UPDATE OR DELETE ON public.payment_intents
    FOR EACH ROW EXECUTE FUNCTION public.enforce_payment_intent_lifecycle();

-- 7. Collection Batch Pre-Insert Validation (Prevents Orphan Batches)
CREATE OR REPLACE FUNCTION public.enforce_collection_batch_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_intent public.payment_intents%ROWTYPE;
    v_cust_name VARCHAR(150);
    v_cust_phone VARCHAR(20);
    v_actor_name VARCHAR(100);
    v_actor_active BOOLEAN;
BEGIN
    SELECT * INTO v_intent
    FROM public.payment_intents
    WHERE id = NEW.payment_intent_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Originating payment intent % does not exist', NEW.payment_intent_id;
    END IF;

    IF v_intent.status IS DISTINCT FROM 'READY' THEN
        RAISE EXCEPTION 'Collection batch can only be created from READY intent (current status: %)',
            v_intent.status;
    END IF;

    IF NEW.customer_id IS DISTINCT FROM v_intent.customer_id
       OR NEW.allocation_mode IS DISTINCT FROM v_intent.allocation_mode
       OR NEW.total_applied_amount IS DISTINCT FROM v_intent.payment_amount
       OR NEW.cash_tendered IS DISTINCT FROM v_intent.cash_tendered THEN
        RAISE EXCEPTION 'Collection batch metadata does not match confirmed intent %', NEW.payment_intent_id;
    END IF;

    SELECT name, phone INTO v_cust_name, v_cust_phone
    FROM public.customers
    WHERE id = NEW.customer_id;

    IF v_cust_name IS NULL
       OR NEW.customer_name_snapshot IS DISTINCT FROM v_cust_name
       OR NEW.customer_phone_snapshot IS DISTINCT FROM v_cust_phone THEN
        RAISE EXCEPTION 'Collection batch customer snapshots do not match authoritative customer %', NEW.customer_id;
    END IF;

    SELECT full_name, is_active INTO v_actor_name, v_actor_active
    FROM public.users
    WHERE id = NEW.cashier_user_id;

    IF v_actor_name IS NULL OR v_actor_active IS NOT TRUE
       OR NEW.received_by_name_snapshot IS DISTINCT FROM v_actor_name THEN
        RAISE EXCEPTION 'Collection batch cashier snapshot does not match active user %', NEW.cashier_user_id;
    END IF;

    NEW.created_at := NOW();
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_collection_batches_before_insert
    BEFORE INSERT ON public.collection_batches
    FOR EACH ROW EXECUTE FUNCTION public.enforce_collection_batch_before_insert();

-- 8. Child Payment Batch Guard Trigger (Alphabetically Before 023 Invoice Lock Trigger)
CREATE OR REPLACE FUNCTION public.enforce_payment_batch_child_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_batch public.collection_batches%ROWTYPE;
    v_intent_status VARCHAR(16);
BEGIN
    IF NEW.collection_batch_id IS NOT NULL THEN
        IF NEW.cash_tendered IS NOT NULL OR NEW.change_returned IS NOT NULL THEN
            RAISE EXCEPTION 'Child payments in a collection batch must leave cash_tendered and change_returned NULL';
        END IF;

        SELECT * INTO v_batch
        FROM public.collection_batches
        WHERE id = NEW.collection_batch_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Collection batch % does not exist', NEW.collection_batch_id;
        END IF;

        -- Lock payment_intents BEFORE 023 trg_payments_insert_bounds locks invoices
        SELECT status INTO v_intent_status
        FROM public.payment_intents
        WHERE id = v_batch.payment_intent_id
        FOR UPDATE;

        IF v_intent_status IS DISTINCT FROM 'READY' THEN
            RAISE EXCEPTION 'Cannot insert child payment into batch % whose intent status is %',
                NEW.collection_batch_id, COALESCE(v_intent_status, 'MISSING');
        END IF;

        IF NEW.cashier_user_id IS DISTINCT FROM v_batch.cashier_user_id THEN
            RAISE EXCEPTION 'Child payment cashier_user_id must match collection batch %', NEW.collection_batch_id;
        END IF;

        NEW.created_at := v_batch.created_at;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_payments_01_batch_child_guard
    BEFORE INSERT ON public.payments
    FOR EACH ROW EXECUTE FUNCTION public.enforce_payment_batch_child_guard();

-- 9. Bidirectional Deferred Integrity Triggers (Batch <-> Intent <-> Child Payments)
CREATE OR REPLACE FUNCTION public.verify_collection_batch_on_commit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_intent public.payment_intents%ROWTYPE;
    v_child_count INTEGER;
    v_child_sum NUMERIC(12, 2);
    v_mismatched_rows INTEGER;
BEGIN
    SELECT * INTO v_intent
    FROM public.payment_intents
    WHERE id = NEW.payment_intent_id;

    IF NOT FOUND
       OR v_intent.status IS DISTINCT FROM 'COMMITTED'
       OR v_intent.committed_batch_id IS DISTINCT FROM NEW.id THEN
        RAISE EXCEPTION 'Orphan collection batch % rejected: originating intent % is not COMMITTED to this batch',
            NEW.id, NEW.payment_intent_id;
    END IF;

    SELECT
        COUNT(*)::INTEGER,
        COALESCE(SUM(p.amount), 0.00)::NUMERIC(12, 2)
    INTO v_child_count, v_child_sum
    FROM public.payments p
    WHERE p.collection_batch_id = NEW.id;

    IF v_child_count IS DISTINCT FROM jsonb_array_length(v_intent.planned_allocations)
       OR v_child_sum IS DISTINCT FROM NEW.total_applied_amount THEN
        RAISE EXCEPTION 'Collection batch % child count/sum mismatch against confirmed intent %',
            NEW.id, NEW.payment_intent_id;
    END IF;

    WITH planned AS (
        SELECT
            (elem->>'invoiceId')::BIGINT AS invoice_id,
            (elem->>'amount')::NUMERIC(12, 2) AS amount
        FROM jsonb_array_elements(v_intent.planned_allocations) AS elem
    ),
    actual AS (
        SELECT p.invoice_id, p.amount
        FROM public.payments p
        WHERE p.collection_batch_id = NEW.id
    )
    SELECT COUNT(*)::INTEGER INTO v_mismatched_rows
    FROM planned pl
    FULL OUTER JOIN actual ac
      ON ac.invoice_id = pl.invoice_id
     AND ac.amount = pl.amount
    WHERE pl.invoice_id IS NULL OR ac.invoice_id IS NULL;

    IF v_mismatched_rows > 0 THEN
        RAISE EXCEPTION 'Collection batch % committed allocations do not match confirmed intent % allocations',
            NEW.id, NEW.payment_intent_id;
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_verify_collection_batch_on_commit
    AFTER INSERT ON public.collection_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.verify_collection_batch_on_commit();

CREATE OR REPLACE FUNCTION public.verify_payment_intent_committed_on_commit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_batch public.collection_batches%ROWTYPE;
BEGIN
    IF NEW.status = 'COMMITTED' THEN
        SELECT * INTO v_batch
        FROM public.collection_batches
        WHERE id = NEW.committed_batch_id;

        IF NOT FOUND OR v_batch.payment_intent_id IS DISTINCT FROM NEW.id THEN
            RAISE EXCEPTION 'Committed payment intent % does not reference its own collection batch', NEW.id;
        END IF;
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_verify_payment_intent_committed_on_commit
    AFTER UPDATE ON public.payment_intents
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW.status = 'COMMITTED')
    EXECUTE FUNCTION public.verify_payment_intent_committed_on_commit();

-- 10. Row-Level Security & Least-Privilege Grants
ALTER TABLE public.payment_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_intents FORCE ROW LEVEL SECURITY;
ALTER TABLE public.collection_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_batches FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.payment_intents, public.collection_batches FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.collection_number_seq, public.collection_batches_id_seq FROM PUBLIC;
REVOKE ALL ON FUNCTION
    public.format_collection_number(BIGINT),
    public.validate_planned_allocations_jsonb(JSONB, VARCHAR, NUMERIC, BIGINT),
    public.enforce_payment_intent_lifecycle(),
    public.enforce_collection_batch_before_insert(),
    public.enforce_payment_batch_child_guard(),
    public.verify_collection_batch_on_commit(),
    public.verify_payment_intent_committed_on_commit()
FROM PUBLIC;

DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.payment_intents, public.collection_batches FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.collection_number_seq, public.collection_batches_id_seq FROM %I', v_role);
            EXECUTE format(
                'REVOKE ALL ON FUNCTION public.format_collection_number(BIGINT), public.validate_planned_allocations_jsonb(JSONB, VARCHAR, NUMERIC, BIGINT), public.enforce_payment_intent_lifecycle(), public.enforce_collection_batch_before_insert(), public.enforce_payment_batch_child_guard(), public.verify_collection_batch_on_commit(), public.verify_payment_intent_committed_on_commit() FROM %I',
                v_role
            );
        END IF;
    END LOOP;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'npr_app_user') THEN
        REVOKE ALL ON FUNCTION
            public.validate_planned_allocations_jsonb(JSONB, VARCHAR, NUMERIC, BIGINT),
            public.enforce_payment_intent_lifecycle(),
            public.enforce_collection_batch_before_insert(),
            public.enforce_payment_batch_child_guard(),
            public.verify_collection_batch_on_commit(),
            public.verify_payment_intent_committed_on_commit()
        FROM npr_app_user;

        GRANT EXECUTE ON FUNCTION public.format_collection_number(BIGINT) TO npr_app_user;
        GRANT SELECT, INSERT, UPDATE ON TABLE public.payment_intents TO npr_app_user;
        GRANT SELECT, INSERT ON TABLE public.collection_batches TO npr_app_user;
        GRANT USAGE, SELECT ON SEQUENCE public.collection_number_seq, public.collection_batches_id_seq TO npr_app_user;

        DROP POLICY IF EXISTS app_payment_intents_select ON public.payment_intents;
        DROP POLICY IF EXISTS app_payment_intents_insert ON public.payment_intents;
        DROP POLICY IF EXISTS app_payment_intents_update ON public.payment_intents;
        CREATE POLICY app_payment_intents_select ON public.payment_intents
            FOR SELECT TO npr_app_user USING (true);
        CREATE POLICY app_payment_intents_insert ON public.payment_intents
            FOR INSERT TO npr_app_user WITH CHECK (status = 'DRAFT');
        CREATE POLICY app_payment_intents_update ON public.payment_intents
            FOR UPDATE TO npr_app_user
            USING (true)
            WITH CHECK (status IN ('DRAFT', 'READY', 'COMMITTED', 'CANCELLED'));

        DROP POLICY IF EXISTS app_collection_batches_select ON public.collection_batches;
        DROP POLICY IF EXISTS app_collection_batches_insert ON public.collection_batches;
        CREATE POLICY app_collection_batches_select ON public.collection_batches
            FOR SELECT TO npr_app_user USING (true);
        CREATE POLICY app_collection_batches_insert ON public.collection_batches
            FOR INSERT TO npr_app_user WITH CHECK (true);
    END IF;
END
$$;
