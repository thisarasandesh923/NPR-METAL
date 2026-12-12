# Stage 07B.1 Architecture & Design Verification — Persistent Payment Intents & Multi-Invoice Collection Batches (Targeted Corrections)

> **Status:** Stage 07B.1 Phase A — **Targeted SQL & Design Corrections (DESIGN ONLY)**.  
> **Scope Guardrail:** This document incorporates all engineering-review corrections for proposed Migration `024`, lifecycle enforcement, actor authorization, physical cash reconciliation, receipt numbering, durable recovery, concurrency, and test verification. **Do NOT create executable `database/migrations/024_*.sql`, modify migrations `001–023`, modify application source files, or access `npr_local_demo` / production without explicit developer approval.**

---

## 1. Finding-by-Finding Correction Matrix

| # | Review Finding | Root Cause in Prior Draft | Targeted Correction Applied |
| :--- | :--- | :--- | :--- |
| **1** | Non-unique 1:1 intent ↔ batch linkage & dual `committed_payment_id` | `payment_intents` had non-unique `committed_batch_id` + `committed_payment_id`; `collection_batches` lacked `payment_intent_id` | Unified batch-based representation for all intent-driven modes (`SINGLE`, `FIFO`, `MANUAL`). Removed `committed_payment_id`. Added `payment_intent_id UUID NOT NULL UNIQUE` on `collection_batches` and `committed_batch_id BIGINT NULL UNIQUE` on `payment_intents` with non-circular FK ordering. |
| **2** | Orphan collection batches possible | Deferred trigger checked only child count, customer, and sum | Added `enforce_collection_batch_before_insert()` (requires `payment_intent_id` in `READY` status and matching metadata) + deferred `verify_collection_batch_on_commit()` (requires intent `COMMITTED` with `committed_batch_id = NEW.id`). |
| **3** | Post-commit child payment insertion & reverse lock risk | Child guard relied on intent already being `COMMITTED` | Trigger `trg_payments_01_batch_child_guard` runs **before** `023` invoice-lock trigger (`payment_intents -> invoices -> collection_batches -> payments` lock order), requires `collection_batches` existence and intent status `'READY'`, and rejects `COMMITTED`/`CANCELLED` batches. |
| **4** | Total-sum-only check allows wrong per-invoice allocations | `verify_collection_batch_integrity()` checked only `SUM(amount)` | Added `uq_payments_collection_batch_invoice` partial unique index `(collection_batch_id, invoice_id) WHERE collection_batch_id IS NOT NULL`, strict `validate_planned_allocations_jsonb()`, and deferred 1-to-1 set-equality comparison against `planned_allocations`. |
| **5** | Missing `INSERT` lifecycle rules & `DRAFT -> COMMITTED` gap | Trigger only fired `BEFORE UPDATE OR DELETE` and omitted `DRAFT -> COMMITTED` block | `enforce_payment_intent_lifecycle()` fires `BEFORE INSERT OR UPDATE OR DELETE`: `INSERT` must be `DRAFT` (`revision = 1`, server-authoritative `created_at`/`expires_at`), `DRAFT -> COMMITTED` is forbidden, `clock_timestamp() >= expires_at` enforced on `DRAFT` edits/confirmations. |
| **6** | Actor impersonation & overstated RLS claims | `READY -> CANCELLED` trusted supplied `cancelled_by_user_id`; `USING (true)` is role-only | Documented exact trust boundary: `npr_app_user` RLS isolates DB roles (`anon`/`authenticated` have zero access), while authenticated Express sessions enforce actor/role RBAC. DB enforces active `OWNER` on `READY` cancel and terminal immutability. |
| **7** | `HELD_IN_DRAWER` terminal cancellation risk | Allowed terminal `CANCELLED` while cash stayed in drawer | Removed `HELD_IN_DRAWER` from terminal cancellation. `READY -> CANCELLED` requires active `OWNER` + `NOT_COLLECTED` or `RETURNED_TO_CUSTOMER` (or atomic `superseded_by_intent_id` on `STALE_PREVIEW`). |
| **8** | `LPAD(..., 6, '0')` truncates `>= 1,000,000` | `LPAD` truncates strings longer than 6 chars | Added `public.format_collection_number(BIGINT)` using `CASE WHEN p_seq < 1000000 THEN LPAD(...) ELSE p_seq::text END`. |
| **9** | Incomplete recovery scope & missing recent `COMMITTED` discovery | Legacy standalone paths bypassed intents; lost client key stranded Cashier | Explicitly separated Stage 07B.1 vs Stage 07B.2 cutover; added `GET /api/payment-intents/recent-committed`, `409 CLIENT_INTENT_KEY_CONFLICT`, and cross-Cashier coordination. |
| **10** | FIFO eligibility race & `STALE_PREVIEW` recovery gap | Locking only planned `invoiceIds` missed newly-issued invoices | Added `customers FOR UPDATE` lock between `payment_intents` and `invoices (id ASC)` for FIFO/collection; added atomic `POST /api/payment-intents/:id/supersede` for safe `STALE_PREVIEW` recovery. |
| **11** | Test environment & Stage 06B.3 gap tracking | Mentioned `npr_local_demo` for automated rehearsal | Restricted all Phase B automated tests/backups/restores to disposable synthetic PG 17.11 resources; preserved all Stage 06B.3 verification gaps explicitly. |

---

## 2. Actual Source Findings Supporting Schema & Cash Compatibility

- **Financial Write Paths:**
  - `backend/src/modules/invoices/invoices.repository.ts`: `acquireIdempotencyLock`, `findIdempotencyRecord`, `insertIdempotencyRecord`, `insertInvoiceDraft`, `insertInvoiceItem`.
  - `backend/src/modules/invoices/invoices.service.ts`: `issueInvoice` (creates invoice + optional initial `insertCashPayment` with `initpay:${idempotencyKey}`).
  - `backend/src/modules/payments/payments.repository.ts`: `insertCashPayment` (L100), `insertPaymentAdjustment` (L201), `findPaymentReceiptById` (L308–340).
  - `backend/src/modules/payments/payments.service.ts`: `recordCashPayment` (L142), `adjustPaymentEntryReversal` (`ENTRY_REVERSAL`).
- **`cash_tendered` & `change_returned` Source Verification:**
  - `database/migrations/016_cash_change.sql` (`chk_payments_cash_change`) explicitly permits `(cash_tendered IS NULL AND change_returned IS NULL)`.
  - `backend/src/modules/payments/payments.repository.ts` (L314–315, L489) returns `cash_tendered::numeric(12, 2)::text` and `change_returned::numeric(12, 2)::text` as `string | null` without substituting `payments.amount`.
  - `frontend/src/features/invoices/components/InvoiceDetailPage.tsx` (L395–401), `InvoicePrintA5.tsx` (L40–41), and `InvoicePrintThermal80.tsx` (L83–84) all guard on `!= null` before displaying tendered/change.
  - `database/migrations/004_audit_and_reporting.sql` and `backend/src/modules/reports/` aggregate `public.payments.amount` exclusively and never sum `cash_tendered` or `change_returned`.
  - **Stage 07B.2 Receipt Note:** `getPaymentReceiptById` should surface optional batch metadata (`collectionNumber`, `batchCashTendered`, `batchChangeReturned`) when `collection_batch_id IS NOT NULL` without altering `payments.amount`.
- **Canonical Database Locking & Runtime Role (`005`, `006`, `020`, `023`):**
  - Express connects via `pg.Pool` as `npr_app_user` (`NOBYPASSRLS`, `NOSUPERUSER`), using `user_sessions` for auth (`backend/src/db/config.ts`).
  - `enforce_payment_insert_bounds()` (`023`) locks `public.invoices FOR UPDATE` first and enforces complete immutable balance snapshots.
  - `enforce_payment_adjustment_bounds()` (`006`, `SECURITY DEFINER`, `SET search_path = public, pg_catalog`) locks `public.invoices FOR UPDATE` → `public.payments FOR UPDATE`.

---

## 3. Exact Revised Intent Lifecycle

| Transition | Allowed Actor | Required Preconditions & Server/DB Enforcement |
| :--- | :--- | :--- |
| `(new) -> DRAFT` | `OWNER`, `CASHIER` | `INSERT` allowed **only** in `DRAFT` (`revision = 1`). Server sets `created_at = NOW()`, `updated_at = NOW()`, `expires_at = created_at + 24h`. Validates `planned_allocations` structure, `1..50` distinct invoices (`= 1` for `SINGLE`), sum `= payment_amount`, same customer. |
| `DRAFT -> DRAFT` | Creator or `OWNER` | `clock_timestamp() < OLD.expires_at`. Optimistic concurrency: `NEW.revision = OLD.revision + 1`. Re-validates `planned_allocations` and `request_hash`. `ready_at` stays `NULL`. |
| `DRAFT -> READY` | Creator or `OWNER` | `clock_timestamp() < OLD.expires_at`. `NEW.revision = OLD.revision + 1`. Server sets `ready_at = NOW()`. Commercial payload (`allocation_mode`, `payment_amount`, `cash_tendered`, `planned_allocations`, `request_hash`) becomes immutable. |
| `DRAFT -> CANCELLED` | Creator or `OWNER` | Allowed even if expired. Requires `cancellation_reason` (≥ 5 chars). `cash_reconciliation_decision` must be `NULL`. |
| `READY -> COMMITTED` | Creator or `OWNER` | Atomic transaction: `payment_intents FOR UPDATE` → `collection_batches` insert → child `payments` inserts → `payment_intents` update (`committed_batch_id = batch.id`, `committed_at = NOW()`). Deferred trigger verifies 1:1 batch/payment completeness. |
| `READY -> CANCELLED` *(Owner)* | **`OWNER` ONLY** | Requires active `OWNER` (`users.role = 'OWNER' AND is_active = true`), `cash_reconciliation_decision IN ('NOT_COLLECTED', 'RETURNED_TO_CUSTOMER')`, and `cancellation_reason` (≥ 5 chars). **`HELD_IN_DRAWER` is prohibited.** |
| `READY -> CANCELLED` *(Supersede)* | Creator or `OWNER` | Allowed **only** during atomic `POST /api/payment-intents/:id/supersede` on `STALE_PREVIEW`: `superseded_by_intent_id` references a new `DRAFT`/`READY` intent for the same `customer_id` and `created_by_user_id`, with `cancellation_reason = 'STALE_PREVIEW_SUPERSEDED'`. |
| `COMMITTED / CANCELLED -> *` | **NONE** | Terminal states. Any `UPDATE` or `DELETE` is unconditionally rejected by trigger. |

- **PostgreSQL Timestamp Semantics Under Lock Contention:** `NOW()` (`transaction_timestamp()`) freezes at transaction start, so a request waiting on a row lock across the 24-hour boundary would still see an old `NOW()`. Expiry checks therefore use `clock_timestamp() >= OLD.expires_at`, while record timestamps (`created_at`, `updated_at`, `ready_at`, `committed_at`, `cancelled_at`) use `NOW()` so all child `payments` and `collection_batches` rows in the same physical collection share the exact same authoritative timestamp.

---

## 4. Complete Revised Migration 024 SQL (Design Review Only)

> **NOTE:** Contiguous SQL block for Phase B implementation review. **Not yet created as an executable migration file.**

```sql
-- Up Migration
-- =============================================================================
-- Migration 024: Persistent Payment Intents & Multi-Invoice Collection Batches
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Forward-only additive migration preserving 001–023 invariants.
--   • Unified batch-based representation for SINGLE, FIFO, and MANUAL intents.
--   • Strict 1:1 mutual FK linkage: payment_intents <-> collection_batches.
--   • Non-truncating receipt numbering beyond 999,999 (NPR-COL-xxxxxx+).
--   • Exact 1-to-1 confirmed vs committed allocation verification (JSONB + set diff).
--   • Child payments in a batch leave cash_tendered & change_returned NULL.
--   • DRAFT expires after 24h (clock_timestamp()); READY never auto-expires and
--     requires active OWNER + NOT_COLLECTED/RETURNED_TO_CUSTOMER (or atomic
--     STALE_PREVIEW supersede) to cancel.
-- =============================================================================

-- 1. Non-Truncating Collection Batch Number Sequence & Formatter
CREATE SEQUENCE IF NOT EXISTS public.collection_number_seq START 1;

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

-- 2. Persistent Payment Intents Table (Created First; committed_batch_id FK Added After Batches)
CREATE TABLE IF NOT EXISTS public.payment_intents (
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

CREATE INDEX IF NOT EXISTS idx_payment_intents_unresolved_customer
    ON public.payment_intents(customer_id, created_at DESC)
    WHERE status IN ('DRAFT', 'READY');

CREATE INDEX IF NOT EXISTS idx_payment_intents_creator_status
    ON public.payment_intents(created_by_user_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_intents_aged_ready
    ON public.payment_intents(ready_at ASC)
    WHERE status = 'READY';

CREATE INDEX IF NOT EXISTS idx_payment_intents_recent_committed
    ON public.payment_intents(created_by_user_id, committed_at DESC)
    WHERE status = 'COMMITTED';

-- 3. Strictly Append-Only Collection Batches Header Table (1:1 with payment_intents)
CREATE TABLE IF NOT EXISTS public.collection_batches (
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

-- Complete 1:1 FK from payment_intents -> collection_batches without circular CREATE TABLE
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'fk_payment_intents_committed_batch'
          AND conrelid = 'public.payment_intents'::regclass
    ) THEN
        ALTER TABLE public.payment_intents
            ADD CONSTRAINT fk_payment_intents_committed_batch
            FOREIGN KEY (committed_batch_id)
            REFERENCES public.collection_batches(id)
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_collection_batches_customer_created
    ON public.collection_batches(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_collection_batches_cashier_created
    ON public.collection_batches(cashier_user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_collection_batches_append_only ON public.collection_batches;
CREATE TRIGGER trg_collection_batches_append_only
    BEFORE UPDATE OR DELETE ON public.collection_batches
    FOR EACH ROW EXECUTE FUNCTION public.forbid_append_only_mutation();

-- 4. Forward-Only Extension of public.payments + Duplicate-Invoice Batch Guard
ALTER TABLE public.payments
    ADD COLUMN IF NOT EXISTS collection_batch_id BIGINT NULL
        REFERENCES public.collection_batches(id) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS idx_payments_collection_batch_id
    ON public.payments(collection_batch_id)
    WHERE collection_batch_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_collection_batch_invoice
    ON public.payments(collection_batch_id, invoice_id)
    WHERE collection_batch_id IS NOT NULL;

-- 5. Strict JSONB Allocation Payload Validator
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
    v_invoice_id BIGINT;
    v_amount NUMERIC(12, 2);
    v_expected_bal NUMERIC(12, 2);
    v_sum NUMERIC(12, 2) := 0.00;
    v_seen_ids BIGINT[] := ARRAY[]::BIGINT[];
    v_inv_customer_id BIGINT;
BEGIN
    IF p_allocations IS NULL OR jsonb_typeof(p_allocations) <> 'array' THEN
        RAISE EXCEPTION 'planned_allocations must be a JSON array' USING ERRCODE = '23514';
    END IF;

    v_len := jsonb_array_length(p_allocations);
    IF v_len < 1 OR v_len > 50 THEN
        RAISE EXCEPTION 'planned_allocations must contain between 1 and 50 items (found %)', v_len
            USING ERRCODE = '23514';
    END IF;

    IF p_mode = 'SINGLE' AND v_len <> 1 THEN
        RAISE EXCEPTION 'SINGLE mode requires exactly 1 planned allocation (found %)', v_len
            USING ERRCODE = '23514';
    END IF;

    FOR v_elem IN SELECT jsonb_array_elements(p_allocations)
    LOOP
        IF jsonb_typeof(v_elem) <> 'object' THEN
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

        IF (v_elem->>'invoiceId') !~ '^[1-9][0-9]*$' THEN
            RAISE EXCEPTION 'Invalid canonical invoiceId in planned allocation' USING ERRCODE = '23514';
        END IF;
        v_invoice_id := (v_elem->>'invoiceId')::BIGINT;

        IF v_invoice_id = ANY(v_seen_ids) THEN
            RAISE EXCEPTION 'Duplicate invoiceId % in planned_allocations', v_invoice_id USING ERRCODE = '23514';
        END IF;
        v_seen_ids := array_append(v_seen_ids, v_invoice_id);

        IF (v_elem->>'amount') !~ '^[0-9]+(\.[0-9]{1,2})?$' THEN
            RAISE EXCEPTION 'Invalid monetary amount format for invoice %', v_invoice_id USING ERRCODE = '23514';
        END IF;
        v_amount := (v_elem->>'amount')::NUMERIC(12, 2);

        IF v_amount <= 0.00 OR v_amount > 9999999999.99 THEN
            RAISE EXCEPTION 'Planned allocation amount for invoice % must be positive and finite', v_invoice_id
                USING ERRCODE = '23514';
        END IF;

        IF (v_elem->>'expectedBalanceDue') !~ '^[0-9]+(\.[0-9]{1,2})?$' THEN
            RAISE EXCEPTION 'Invalid expectedBalanceDue format for invoice %', v_invoice_id USING ERRCODE = '23514';
        END IF;
        v_expected_bal := (v_elem->>'expectedBalanceDue')::NUMERIC(12, 2);

        IF v_expected_bal < v_amount OR v_expected_bal > 9999999999.99 THEN
            RAISE EXCEPTION 'expectedBalanceDue (%) cannot be less than amount (%) for invoice %',
                v_expected_bal, v_amount, v_invoice_id USING ERRCODE = '23514';
        END IF;

        SELECT customer_id INTO v_inv_customer_id
        FROM public.invoices
        WHERE id = v_invoice_id;

        IF v_inv_customer_id IS NULL OR v_inv_customer_id <> p_customer_id THEN
            RAISE EXCEPTION 'Invoice % does not belong to customer %', v_invoice_id, p_customer_id
                USING ERRCODE = '23514';
        END IF;

        v_sum := v_sum + v_amount;
    END LOOP;

    IF v_sum <> p_payment_amount THEN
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
    v_successor_customer_id BIGINT;
    v_successor_creator_id UUID;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Deleting payment_intents records is forbidden; use CANCELLED status';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'DRAFT' THEN
            RAISE EXCEPTION 'Payment intents must be inserted in DRAFT status (attempted %)', NEW.status
                USING ERRCODE = '23514';
        END IF;
        IF NEW.revision <> 1 THEN
            RAISE EXCEPTION 'Initial payment intent revision must be 1' USING ERRCODE = '23514';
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

    IF NEW.id <> OLD.id
       OR NEW.client_intent_key <> OLD.client_intent_key
       OR NEW.customer_id <> OLD.customer_id
       OR NEW.created_by_user_id <> OLD.created_by_user_id
       OR NEW.created_at <> OLD.created_at
       OR NEW.expires_at <> OLD.expires_at THEN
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
            IF NEW.revision <> OLD.revision + 1 THEN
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
        END IF;

    ELSIF OLD.status = 'READY' THEN
        IF NEW.status IN ('DRAFT', 'READY') THEN
            RAISE EXCEPTION 'READY payment intent % cannot revert to DRAFT or be edited', OLD.id;
        END IF;

        IF NEW.allocation_mode <> OLD.allocation_mode
           OR NEW.payment_amount <> OLD.payment_amount
           OR NEW.cash_tendered IS DISTINCT FROM OLD.cash_tendered
           OR NEW.planned_allocations IS DISTINCT FROM OLD.planned_allocations
           OR NEW.request_hash <> OLD.request_hash
           OR NEW.ready_at IS DISTINCT FROM OLD.ready_at
           OR NEW.revision <> OLD.revision THEN
            RAISE EXCEPTION 'Locked READY payment intent % payload cannot be modified', OLD.id;
        END IF;

        IF NEW.status = 'COMMITTED' THEN
            NEW.committed_at := NOW();
        ELSIF NEW.status = 'CANCELLED' THEN
            NEW.cancelled_at := NOW();
            IF NEW.superseded_by_intent_id IS NOT NULL THEN
                SELECT customer_id, created_by_user_id
                INTO v_successor_customer_id, v_successor_creator_id
                FROM public.payment_intents
                WHERE id = NEW.superseded_by_intent_id;

                IF v_successor_customer_id IS DISTINCT FROM OLD.customer_id
                   OR v_successor_creator_id IS DISTINCT FROM OLD.created_by_user_id THEN
                    RAISE EXCEPTION 'Superseding intent % must belong to same customer and creator',
                        NEW.superseded_by_intent_id;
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

DROP TRIGGER IF EXISTS trg_payment_intents_lifecycle ON public.payment_intents;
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
    -- Lock originating intent first (canonical lock order: payment_intents -> collection_batches)
    SELECT * INTO v_intent
    FROM public.payment_intents
    WHERE id = NEW.payment_intent_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Originating payment intent % does not exist', NEW.payment_intent_id;
    END IF;

    IF v_intent.status <> 'READY' THEN
        RAISE EXCEPTION 'Collection batch can only be created from READY intent (current status: %)',
            v_intent.status;
    END IF;

    IF NEW.customer_id <> v_intent.customer_id
       OR NEW.allocation_mode <> v_intent.allocation_mode
       OR NEW.total_applied_amount <> v_intent.payment_amount
       OR NEW.cash_tendered IS DISTINCT FROM v_intent.cash_tendered THEN
        RAISE EXCEPTION 'Collection batch metadata does not match confirmed intent %', NEW.payment_intent_id;
    END IF;

    SELECT full_name, phone INTO v_cust_name, v_cust_phone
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

DROP TRIGGER IF EXISTS trg_collection_batches_before_insert ON public.collection_batches;
CREATE TRIGGER trg_collection_batches_before_insert
    BEFORE INSERT ON public.collection_batches
    FOR EACH ROW EXECUTE FUNCTION public.enforce_collection_batch_before_insert();

-- 8. Child Payment Batch Guard Trigger (Alphabetically Before 023 Invoice Lock Trigger!)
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

        -- Lock payment_intents BEFORE trg_payments_insert_bounds locks invoices (prevents reverse lock order)
        SELECT status INTO v_intent_status
        FROM public.payment_intents
        WHERE id = v_batch.payment_intent_id
        FOR UPDATE;

        IF v_intent_status <> 'READY' THEN
            RAISE EXCEPTION 'Cannot insert child payment into batch % whose intent status is %',
                NEW.collection_batch_id, COALESCE(v_intent_status, 'MISSING');
        END IF;

        IF NEW.cashier_user_id <> v_batch.cashier_user_id THEN
            RAISE EXCEPTION 'Child payment cashier_user_id must match collection batch %', NEW.collection_batch_id;
        END IF;

        NEW.created_at := v_batch.created_at;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payments_01_batch_child_guard ON public.payments;
CREATE TRIGGER trg_payments_01_batch_child_guard
    BEFORE INSERT ON public.payments
    FOR EACH ROW EXECUTE FUNCTION public.enforce_payment_batch_child_guard();

-- 9. Deferred 1-to-1 Commit Integrity Triggers (Batch <-> Intent <-> Child Payments)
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

    IF NOT FOUND OR v_intent.status <> 'COMMITTED' OR v_intent.committed_batch_id IS DISTINCT FROM NEW.id THEN
        RAISE EXCEPTION 'Orphan collection batch % rejected: originating intent % is not COMMITTED to this batch',
            NEW.id, NEW.payment_intent_id;
    END IF;

    SELECT
        COUNT(*)::INTEGER,
        COALESCE(SUM(p.amount), 0.00)::NUMERIC(12, 2)
    INTO v_child_count, v_child_sum
    FROM public.payments p
    WHERE p.collection_batch_id = NEW.id;

    IF v_child_count <> jsonb_array_length(v_intent.planned_allocations)
       OR v_child_sum <> NEW.total_applied_amount THEN
        RAISE EXCEPTION 'Collection batch % child count/sum mismatch against confirmed intent %',
            NEW.id, NEW.payment_intent_id;
    END IF;

    -- Exact 1-to-1 set comparison of (invoice_id, amount) between planned_allocations and committed payments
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

DROP TRIGGER IF EXISTS trg_verify_collection_batch_on_commit ON public.collection_batches;
CREATE CONSTRAINT TRIGGER trg_verify_collection_batch_on_commit
    AFTER INSERT ON public.collection_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.verify_collection_batch_on_commit();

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
    public.verify_collection_batch_on_commit()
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
                'REVOKE ALL ON FUNCTION public.format_collection_number(BIGINT), public.validate_planned_allocations_jsonb(JSONB, VARCHAR, NUMERIC, BIGINT), public.enforce_payment_intent_lifecycle(), public.enforce_collection_batch_before_insert(), public.enforce_payment_batch_child_guard(), public.verify_collection_batch_on_commit() FROM %I',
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
            public.verify_collection_batch_on_commit()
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
            USING (status IN ('DRAFT', 'READY'))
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
```

---

## 5. Exact Database Constraint & Locking Design

- **Canonical Global Lock Order (Zero Deadlocks):**
  `payment_intents (FOR UPDATE)` → `customers (FOR UPDATE)` → `invoices (FOR UPDATE ORDER BY id ASC)` → `collection_batches (INSERT)` → `payments (INSERT, locks invoices FOR UPDATE)` → `payment_intents (UPDATE to COMMITTED)`.
- **Why `trg_payments_01_batch_child_guard` Avoids Reverse Lock Order:**
  Because `trg_payments_01_batch_child_guard` sorts alphabetically before `trg_payments_insert_bounds` (`023`), it locks `payment_intents` **before** `023` locks `invoices`, preserving `payment_intents -> invoices` even on direct SQL `INSERT INTO public.payments`.
- **Why `customers FOR UPDATE` Solves Concurrent FIFO Eligibility:**
  Locking `customers` for `customer_id` after `payment_intents` and before `invoices (id ASC)` prevents concurrent collections for the same customer from altering the eligible `invoice_ledger_view` set mid-FIFO computation, while remaining compatible with `issueInvoice` and `recordCashPayment`.
- **JSONB vs Normalized Table Tradeoff:**
  Retaining `planned_allocations JSONB` with `validate_planned_allocations_jsonb()` + deferred full-outer-join set verification + `uq_payments_collection_batch_invoice` achieves exact 1-to-1 allocation integrity without adding a 3rd mutable/append-only table.

---

## 6. Revised API & Durable Recovery Contracts

| Endpoint | Roles | Contract & Recovery Semantics |
| :--- | :--- | :--- |
| `POST /api/payment-intents/preview` | `OWNER`, `CASHIER` | Computes FIFO (`issued_at ASC, invoice_id ASC`) or validates Manual (`1..50` invoices) preview using `BigInt` scaled cents. |
| `POST /api/payment-intents` | `OWNER`, `CASHIER` | Creates a `DRAFT` intent (`revision = 1`) or idempotently returns existing intent for `clientIntentKey`. Returns `409 CLIENT_INTENT_KEY_CONFLICT` if `clientIntentKey` belongs to another user/customer. |
| `PATCH /api/payment-intents/:id` | `OWNER`, `CASHIER` (own `DRAFT`) | Edits `DRAFT` (`DRAFT -> DRAFT`) or confirms `DRAFT -> READY`. Requires `expectedRevision`. Rejects expired `DRAFT` (`409 INTENT_EXPIRED`). Checks concurrent `READY` intents on same customer. |
| `POST /api/payment-intents/:id/submit` | `OWNER`, `CASHIER` (own) | Accepts **only `READY`** intents (`DRAFT` returns `409 INTENT_NOT_READY`). Commits `collection_batches` + child `payments` + `COMMITTED`. Re-submit of `COMMITTED` returns `{ replayed: true }`. Stale preview returns `409 STALE_PREVIEW`. |
| `POST /api/payment-intents/:id/supersede` | Creator or `OWNER` | Atomically cancels a `READY` intent that hit `STALE_PREVIEW` (`superseded_by_intent_id`) and creates a fresh `DRAFT`/`READY` intent from updated balances so a delayed original submit can never double-collect. |
| `POST /api/payment-intents/:id/cancel` | `DRAFT`: Creator/`OWNER`; `READY`: **`OWNER` ONLY** | `DRAFT` requires reason (≥ 5 chars). `READY` requires `OWNER` + `cashReconciliationDecision IN ('NOT_COLLECTED', 'RETURNED_TO_CUSTOMER')` + reason (≥ 5 chars). |
| `GET /api/payment-intents/unresolved?customerId=` | `OWNER`, `CASHIER` | `OWNER` sees all unresolved intents + `isAgedReady` / `needsOwnerReview` flags; `CASHIER` sees own intents + minimal non-sensitive warning (`hasOtherCashierReadyIntent`, count, `oldestReadyAt`) for other Cashiers' `READY` intents. |
| `GET /api/payment-intents/recent-committed?customerId=` | `OWNER`, `CASHIER` (own) | Discovery endpoint for recent `COMMITTED` intents (last 24h) so a Cashier who lost both `clientIntentKey` and browser session can recover and reprint `NPR-COL-xxxxxx`. |
| `GET /api/collections/:id/receipt` | `OWNER`, `CASHIER` | Combined collection receipt (`NPR-COL-xxxxxx`, customer snapshot, batch cash tendered/change, child `NPR-REC-xxxxxx` allocations). |

- **Legacy Compatibility vs Stage 07B.2 Cutover:**
  - `POST /api/payments` and `issueInvoice` initial payment remain temporarily compatible during Stage 07B.1 development, **not** providing durable cross-device intent recovery. Full migration of `RecordPaymentModal` and `issueInvoice` initial payment onto `payment_intents` is required in **Stage 07B.2** before production release.

---

## 7. Security Guarantees & Trust Boundaries

- **Express Auth vs PostgreSQL Role Isolation:**
  - Authenticated `req.user` (`id`, `role`) is established by Express from `user_sessions` (never from client-supplied `userId`).
  - `npr_app_user` RLS policies isolate database roles (`anon` and `authenticated` have zero privileges), **not** individual Cashiers inside PostgreSQL. A freely writable `SET LOCAL` custom GUC is not treated as a cryptographic boundary against compromised `npr_app_user` credentials.
  - **Enforced by PostgreSQL:** Role/table privilege boundaries, append-only `collection_batches`/`payments`, terminal `payment_intents` immutability, active `OWNER` verification on `READY -> CANCELLED`, exact 1-to-1 allocation matching, and `FORCE ROW LEVEL SECURITY`.
  - **Enforced by Authenticated Backend:** Session validation, cross-Cashier `SELECT`/submit/supersede isolation, and `OWNER` vs `CASHIER` route authorization.
- **`SECURITY DEFINER` Audit:** All 5 trigger/validator functions (`validate_planned_allocations_jsonb`, `enforce_payment_intent_lifecycle`, `enforce_collection_batch_before_insert`, `enforce_payment_batch_child_guard`, `verify_collection_batch_on_commit`) use `SECURITY DEFINER`, `SET search_path = public, pg_catalog`, fully qualified `public.*` objects, and `REVOKE ALL ... FROM PUBLIC, anon, authenticated, npr_app_user`. Owned by the privileged migration role so `FORCE ROW LEVEL SECURITY` does not block internal validation reads.

---

## 8. Updated Phase B Deterministic Test Matrix (Synthetic PG 17.11 Only)

> **Environment Rule:** All automated migration, backup, restore, and concurrency tests MUST run against **disposable synthetic PostgreSQL 17.11 databases**, NEVER `npr_local_demo` or production.

1. **Orphan Batch Rejection:** Direct `INSERT INTO collection_batches` without `COMMITTED` intent fails at `COMMIT` (`verify_collection_batch_on_commit`).
2. **Committed Intent Without Batch Rejection:** `UPDATE payment_intents SET status = 'COMMITTED'` without `committed_batch_id` rejected by `chk_payment_intents_committed` and FK.
3. **1:1 Uniqueness:** Multiple batches for one intent or multiple intents for one batch rejected by `UNIQUE` constraints.
4. **Allocation Mismatch & Duplicate Invoice Rejection:** Wrong per-invoice amounts summing to correct total (`25k+15k` vs `10k+30k`), wrong invoice IDs, or duplicate invoice IDs in a batch rejected by `verify_collection_batch_on_commit` and `uq_payments_collection_batch_invoice`.
5. **Post-Commit Child Insertion Rejection:** Inserting into `payments` for a `COMMITTED` batch rejected by `enforce_payment_batch_child_guard`.
6. **Lifecycle Violations:** Direct `INSERT` as `READY`/`COMMITTED`/`CANCELLED`, `DRAFT -> COMMITTED`, `READY -> DRAFT`, `expires_at` tampering, and `REVISION` mismatch all rejected.
7. **Actor & RBAC Negative Tests (Restricted `npr_app_user`):** `CASHIER` blocked from `READY` cancel (`403` + DB `OWNER` check); `HELD_IN_DRAWER` rejected; cross-Cashier intent access/submit blocked; `npr_app_user` blocked from `UPDATE`/`DELETE` on `collection_batches` and `DELETE` on `payment_intents`.
8. **Deterministic Concurrency (Two-Connection Lock Coordination):** Explicit transaction-gate tests (not arbitrary sleeps) for concurrent `DRAFT` revisions, `READY` submit vs submit (`replayed: true`), `READY` submit vs `OWNER` cancel, FIFO concurrent invoice issuance, and `STALE_PREVIEW -> supersede` blocking delayed submit.
9. **Receipt Sequence Overflow Boundary:** Verify `format_collection_number(999999)` = `'NPR-COL-999999'` and `format_collection_number(1000000)` = `'NPR-COL-1000000'`.
10. **Deferred Rollback & Backup/Restore Digest:** Rollback after deferred constraint failure leaves zero partial rows; synthetic backup/restore preserves batch and intent digests.

---

## 9. Remaining Implementation, Release Blockers & Stage 06B.3 Verification Gaps

- **Stage 07B.2 Release Blockers:** Migrate standalone `RecordPaymentModal` (`POST /api/payments`) and `issueInvoice` initial payment onto durable `payment_intents`.
- **Carry-Forward Stage 06B.3 Verification Gaps:**
  - Payment vs adjustment, refund, and credit-note concurrency verification.
  - Authenticated HTTP receipt retrieval after synthetic restore.
  - Restored financial dashboard and customer statement reconciliation.
  - Manual browser verification and physical A5 / 80mm printer testing.

---

## 10. Stage 07B.1 Phase B Implementation & Verification Evidence (Executed)

- **Executable Migration Created:** `database/migrations/024_payment_intents_and_collection_batches.sql`
- **Key Implementation Refinements Applied During Verification:**
  - Verified `public.customers` uses `name` (not `full_name`) in `001_core_schema.sql`; updated `enforce_collection_batch_before_insert()` and `payment-intents.repository.ts` accordingly.
  - Updated `app_payment_intents_update` RLS policy to `USING (true)` with `WITH CHECK (status IN ('DRAFT', 'READY', 'COMMITTED', 'CANCELLED'))` so `SELECT ... FOR UPDATE` sees terminal rows (`COMMITTED`/`CANCELLED`) for idempotent replay and conflict reporting while `enforce_payment_intent_lifecycle()` blocks terminal mutations.
  - Added `chk_payment_intents_no_self_supersede` and active-user/same-cash supersede validation.
  - Added `verify_payment_intent_committed_on_commit()` deferred trigger for bidirectional 1:1 batch ↔ intent enforcement.
- **Backend Modules Added / Updated:**
  - `backend/src/modules/payment-intents/payment-intents.types.ts`
  - `backend/src/modules/payment-intents/payment-intents.repository.ts`
  - `backend/src/modules/payment-intents/payment-intents.service.ts`
  - `backend/src/modules/payment-intents/payment-intents.controller.ts`
  - `backend/src/modules/payment-intents/payment-intents.routes.ts`
  - `backend/src/modules/payments/payments.repository.ts` (additive `collectionBatchId` + receipt `collectionBatch` metadata)
  - `backend/src/app.ts` (mounted `/api/payment-intents` and `/api/collections`)
  - `backend/src/tests/payment-intents-stage07b1.test.ts`
- **Executed Verification Results (Disposable PG 17.11 — Final Acceptance):**
  - Fresh `001 -> 024` migration + `payment-intents-stage07b1.test.ts`: **7/7 passed, 0 failed**.
  - Synthetic backup & restore canonical SHA-256 digest: `PRE_RESTORE_SHA256=2be396a3ef083cda466e554d266a9d6cee4046a76aab8cb02ba8ba12c1f9cf1e` == `POST_RESTORE_SHA256=2be396a3ef083cda466e554d266a9d6cee4046a76aab8cb02ba8ba12c1f9cf1e` (`10|3|7|72000.00`).
  - Restored authenticated HTTP endpoints (`/api/collections/:id/receipt`, `/api/payments/:id/receipt`, `/api/customers/:id/statement`, `/api/reports/financial?preset=all_time`, `/api/invoices/outstanding`): **all 5 returned HTTP 200**.
  - Populated upgrade rehearsals `016 -> 024` and `023 -> 024` (with Migration `023` snapshots): **both passed** (`PRE_SHA=95cba922ae638d56cf44dbc27877d515c1030ca8b6f82dbb5da9544d2ee80154` == `POST_SHA`).
  - Backend `typecheck`, `build`, `test:unit` (with `TEST_DATABASE_URL`): **135 passed, 0 failed, 0 skipped** (without `TEST_DATABASE_URL`: 133 passed, 1 skipped in `password-reset-hardened.test.ts:254`).
  - Backend PG17 regression suites: `reports-stage03-integration` (8/8), `reports-stage04-drilldown` (3/3), `billing` (3/3), `db-integrity` (15/15), `db-security-rls` (5/5), `collections-stage05` (3/3), `receipts-statements-stage06a` (9/9), `payment-intents-stage07b1` (7/7), `operations-payroll` (3/3), `add-material-integration` (4/4), `vehicle-pricing-integration` (12/12), `auth` (4/4).
  - `database/scripts/apply_runtime_role_policies.sql` updated with conditional Migration `024` grants/policies so `db-security-rls.test.ts` preserves `npr_app_user` runtime access.
  - Frontend `tsc --noEmit`, `vite build`, `npm test`: **98 passed, 0 failed**.

---

## 11. Stage 07B.2 Frontend Integration & Verification Evidence

- **Frontend Files Created:**
  - `frontend/src/utils/money.ts` (`BigInt` scaled-cents exact arithmetic helpers)
  - `frontend/src/features/collections/CollectCustomerPaymentModal.tsx` (default `MANUAL` + `FIFO` multi-invoice collection, `max 50` invoices, `DRAFT -> READY -> COMMITTED` workflow, persistent recovery, cross-Cashier warning, `OWNER`-only `READY` cancellation with `NOT_COLLECTED`/`RETURNED_TO_CUSTOMER`, and `STALE_PREVIEW -> supersede`)
  - `frontend/src/features/payments/CombinedCollectionReceiptModal.tsx` (A5 & 80mm thermal print layouts for `NPR-COL-xxxxxx` batches up to 50 allocations)
  - `frontend/src/tests/stage07b2-collections.frontend.test.tsx` (3 new Stage 07B.2 test suites)
- **Frontend Files Modified:**
  - `frontend/src/types/billing.ts`, `frontend/src/api/billing.ts`, `frontend/src/i18n/translations.ts` (EN + SI)
  - `frontend/src/features/collections/OutstandingCollectionsPage.tsx` (`Collect Customer Payment` button + modals)
  - `frontend/src/features/invoices/components/RecordPaymentModal.tsx` (migrated to durable `SINGLE` payment-intent workflow + server-side unresolved discovery; no fallback to standalone `POST /api/payments`)
  - `frontend/src/features/payments/PaymentReceiptModal.tsx` (batch child allocation notice + `View Combined Receipt` action)
  - `frontend/src/tests/billing.frontend.test.ts`, `frontend/src/tests/stage05-collections.frontend.test.tsx`, `frontend/src/tests/stage06a-receipts-statements.frontend.test.tsx` (updated mock `fetch` handlers to match `SINGLE` intent endpoints while keeping all original assertions)
- **Known Architectural & Release Blockers (Deferred to Stage 07B.3 / 08):**
  - `createOrRecoverIntent` detects conflicting `clientIntentKey` on unrevised `DRAFT` (`revision === 1`), while an immutable `initial_request_hash` column (requiring a future schema migration) is needed to reject conflicting `clientIntentKey` reuse after draft revisions (`revision > 1`).
  - `issueInvoice` initial payment remains atomic inside invoice creation and is not yet backed by a pre-issuance durable intent schema.
- **Stage 07B.2 Verification Results:**
  - Frontend `tsc --noEmit`: **0 errors**; `vite build`: **0 errors**; `npm test`: **101 passed, 0 failed, 0 skipped** (19 suites).
  - Backend `tsc --noEmit`: **0 errors**; `npm run build`: **0 errors**; `test:unit` (with `TEST_DATABASE_URL`): **135/135 passed**; 13 backend PG17 integration suites passed (`76/76` tests including `customers.test.ts` 5/5 and `payment-intents-stage07b1.test.ts` 7/7); `fixed-pricing-integration.test.ts`: **9 passed, 2 failed** (Tests 7 & 8 assert `pgmigrations.length === 23`, actual `24`).

---

## 12. Stage 07B.3A — Regression Resolution & Proposed Migration 025 Design (DESIGN ONLY)

> **Status:** Proposed Migration `025` is **DESIGN ONLY** — not created as an executable `.sql` file and not executed. Requires separate developer approval before Stage 07B.3B.

### 12.1 Executed Stage 07B.3A Regression Results
- **`fixed-pricing-integration.test.ts`:** Fixed stale hardcoded `pgmigrations.length === 23` assertions at lines `1323` and `1797` to derive expected migration names directly from `database/migrations/*.sql`. Result: **11 passed, 0 failed, 0 skipped**.
- **Complete Backend Regression (Disposable PG 17.11):** `test:unit` (**135/135**), `reports-stage03-integration` (**8/8**), `reports-stage04-drilldown` (**3/3**), `billing` (**3/3**), `customers` (**5/5**), `db-integrity` (**15/15**), `db-security-rls` (**5/5**), `collections-stage05` (**3/3**), `receipts-statements-stage06a` (**9/9**), `payment-intents-stage07b1` (**9/9**, including overlapping batch contention, credit-note lock contention, and Section 9 `25k+30k+15k -> 40k/50k/10k -> 30k` reconciliation), `operations-payroll` (**3/3**), `add-material-integration` (**4/4**), `vehicle-pricing-integration` (**12/12**), `auth` (**4/4**).
- **Frontend Regression:** `tsc --noEmit` (0 errors), `vite build` (0 errors), `npm test` (**102 passed, 0 failed, 0 skipped** across 19 suites).

### 12.2 Legacy Financial Write Path Cutover Strategy
- **`POST /api/payments`:** Zero active frontend callers remain (`RecordPaymentModal` migrated to `SINGLE` intents in Stage 07B.2). Retained temporarily for backend integration test compatibility (`billing`, `collections-stage05`, `receipts-statements-stage06a`, `vehicle-pricing-integration`). Disable/remove in production cutover once those tests migrate to `SINGLE` intents.
- **`POST /api/invoices` (`issueInvoice` + `initpay:${idempotencyKey}`):** Active production-capable atomic path relying on `idempotency_records` (temporary response cache). Production cutover requires `invoice_issuance_intents` (Proposed Migration `025`) so lost issuance responses remain recoverable after cache expiry or browser closure without splitting invoice creation and initial payment.

### 12.3 Static Review Finding-by-Finding Correction Matrix

| Review Gap | Concrete Defect in Initial 025 Draft | Hardened Migration 025 Resolution |
|---|---|---|
| 1. `initial_request_hash` enforcement | Column existed on `payment_intents`, but no trigger forced `INSERT` population or prevented post-create mutation | Replace `enforce_payment_intent_lifecycle()` (from Migration 024) to require `NEW.initial_request_hash IS NOT NULL AND NEW.initial_request_hash = NEW.request_hash` on `INSERT`, and forbid `NEW.initial_request_hash IS DISTINCT FROM OLD.initial_request_hash` on `UPDATE` (preserving historical `NULL` rows without fabrication) |
| 2. Option B actor attribution on `collection_batches` | `submitted_by_user_id` column existed without active-user validation or Option B owner-recovery rule | Replace `enforce_collection_batch_before_insert()` (from Migration 024) to require `NEW.submitted_by_user_id IS NOT NULL`, validate active `users` row, and enforce `NEW.cashier_user_id = NEW.submitted_by_user_id` OR (`v_sub_role = 'OWNER' AND NEW.cashier_user_id = v_intent.created_by_user_id`) |
| 3. `invoice_issuance_intents` state completeness | Status timestamps/FKs could be partially `NULL` or populated in wrong states | Add table `CHECK` constraints (`chk_iii_ready_at`, `chk_iii_committed`, `chk_iii_cancelled`, `chk_iii_cash_tendered_zero_pay`, `chk_iii_cash_receiver`) |
| 4. `invoice_issuance_intents` payload validation | `payload_snapshot JSONB` had no structural or arithmetic validation | Add `validate_invoice_issuance_payload_jsonb(JSONB, NUMERIC)` (`SECURITY DEFINER`) enforcing exact allowed keys, `1..50` items, valid enums (`TRACTOR`/`TIPPER`, `FT3`/`LOAD`), finite positive quantities/totals, transport consistency, and `SUM(lineTotal) + transportFee = grand_total` |
| 5. `invoice_issuance_intents` lifecycle trigger | No trigger blocked `DRAFT -> COMMITTED`, `READY` edits, `DELETE`, terminal mutations, or Cashier `CANCELLED` | Add `enforce_invoice_issuance_intent_lifecycle()` (`BEFORE INSERT OR UPDATE OR DELETE`, `SECURITY DEFINER`) enforcing `DRAFT -> READY -> COMMITTED/CANCELLED`, expiry checks via `clock_timestamp()`, and active `OWNER` + `cash_reconciliation_decision` for `READY -> CANCELLED` |
| 6. Bidirectional `COMMITTED` integrity | `committed_invoice_id` / `committed_payment_id` were not verified against `invoices`, `invoice_items`, and `payments`, and `invoices` lacked reverse FK | Add `invoices.invoice_issuance_intent_id UUID NULL UNIQUE` + immutability trigger + `DEFERRABLE INITIALLY DEFERRED` `verify_invoice_issuance_commit()` and `verify_invoice_linked_issuance_intent()` |
| 7. RLS policies & function privilege hardening | RLS enabled with zero policies (blocking `npr_app_user` completely), and missing `REVOKE ALL` / `GRANT` statements | Add `app_iii_select`, `app_iii_insert`, `app_iii_update` (`USING (true)` for `FOR UPDATE` replay parity with 024), `GRANT SELECT, INSERT, UPDATE` to `npr_app_user`, and `REVOKE ALL` on all new/replaced functions |

---

### 12.4 Option B Financial Actor Attribution Design

1. **Normal Cashier / Self-Service Owner Collection (`collection_batches` & `invoice_issuance_intents`):**
   - `submitted_by_user_id` = authenticated `req.auth.userId`.
   - `cashier_user_id` = `submitted_by_user_id` (actor confirms physical cash receipt).
   - `received_by_name_snapshot` = `users.full_name` for `cashier_user_id` (enforced by Migration 023 & 024).
2. **Owner Recovery of Another Cashier's `READY` Intent:**
   - UI requires Owner to explicitly select:
     - **"Original Cashier received the physical cash"** -> `cashier_user_id = intent.created_by_user_id`, `submitted_by_user_id = ownerUserId`.
     - **"Owner directly received the physical cash"** -> `cashier_user_id = ownerUserId`, `submitted_by_user_id = ownerUserId`.
     - **"Unknown / Unverified"** -> UI blocks commit; intent remains `READY` until verified or formally `CANCELLED` by Owner with `cash_reconciliation_decision`.
   - Backend records an `audit_logs` entry (`PAYMENT_INTENT_OWNER_RECOVERY` / `INVOICE_INTENT_OWNER_RECOVERY`) capturing `submitted_by_user_id`, `cashier_user_id`, `created_by_user_id`, and explicit Owner attribution decision.
   - `cashier_shift_reconciliation_view` (Migration 004) continues attributing cash drawer totals to `payments.cashier_user_id` without alteration.
3. **`invoice_issuance_intents` Initial Payment Attribution:**
   - Same Option B rule enforced at `COMMITTED` via `committed_by_user_id` (authenticated submitting actor) and `cash_receiver_user_id` (physical cash receiver when `initial_payment_amount > 0.00`, matching `payments.cashier_user_id`).

---

### 12.5 Proposed Migration 025 SQL (Design Review Only — Complete Contiguous Draft)

> **Important:** The SQL below is for **design review only**. Do NOT create `database/migrations/025_*.sql` or execute until approved. Functions marked `REPLACES Migration 024 function` intentionally supersede their 024 definitions via `CREATE OR REPLACE FUNCTION`.

```sql
-- Up Migration (PROPOSED DESIGN ONLY — DO NOT EXECUTE WITHOUT APPROVAL)
-- =============================================================================
-- Migration 025: Immutable Creation Fingerprints, Option B Actor Attribution,
--                and Durable Invoice Issuance Intents
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Immutable Initial Creation Fingerprint on payment_intents
-- Historical pre-025 rows retain initial_request_hash = NULL (no fabrication).
-- -----------------------------------------------------------------------------
ALTER TABLE public.payment_intents
    ADD COLUMN initial_request_hash VARCHAR(64) NULL
        CHECK (initial_request_hash IS NULL OR initial_request_hash ~ '^[0-9a-f]{64}$');

-- REPLACES Migration 024 function: enforce_payment_intent_lifecycle()
-- Adds initial_request_hash enforcement while preserving all 024 lifecycle rules.
CREATE OR REPLACE FUNCTION public.enforce_payment_intent_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;
    v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'payment_intents rows cannot be deleted (audit-protected)';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'DRAFT' THEN
            RAISE EXCEPTION 'New payment_intents must enter with DRAFT status (got: %)', NEW.status;
        END IF;
        IF NEW.revision <> 1 THEN
            RAISE EXCEPTION 'New payment_intents must start at revision 1';
        END IF;
        IF NEW.initial_request_hash IS NULL OR NEW.initial_request_hash IS DISTINCT FROM NEW.request_hash THEN
            RAISE EXCEPTION 'New payment_intents must set initial_request_hash equal to request_hash';
        END IF;
        IF NEW.ready_at IS NOT NULL OR NEW.committed_batch_id IS NOT NULL OR NEW.committed_at IS NOT NULL
           OR NEW.cancelled_by_user_id IS NOT NULL OR NEW.cancelled_at IS NOT NULL
           OR NEW.cancellation_reason IS NOT NULL OR NEW.cash_reconciliation_decision IS NOT NULL THEN
            RAISE EXCEPTION 'New DRAFT payment_intents cannot populate terminal or READY fields';
        END IF;
        IF NOT public.validate_allocation_payload_jsonb(NEW.allocation_payload, NEW.total_applied_amount) THEN
            RAISE EXCEPTION 'Invalid allocation_payload for payment_intent';
        END IF;
        NEW.created_at := NOW();
        NEW.updated_at := NEW.created_at;
        NEW.expires_at := NEW.created_at + INTERVAL '24 hours';
        RETURN NEW;
    END IF;

    -- TG_OP = 'UPDATE'
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.client_intent_key IS DISTINCT FROM OLD.client_intent_key
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
       OR NEW.initial_request_hash IS DISTINCT FROM OLD.initial_request_hash
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
        RAISE EXCEPTION 'Immutable payment_intent identity/creation/expiry fields cannot be altered';
    END IF;

    IF OLD.status IN ('COMMITTED', 'CANCELLED') THEN
        RAISE EXCEPTION 'Terminal payment_intent (%) cannot be modified', OLD.status;
    END IF;

    IF OLD.status = 'DRAFT' THEN
        IF NEW.status = 'COMMITTED' THEN
            RAISE EXCEPTION 'DRAFT payment_intent cannot transition directly to COMMITTED; transition to READY first';
        END IF;

        IF NEW.status IN ('DRAFT', 'READY') THEN
            IF v_now >= OLD.expires_at THEN
                RAISE EXCEPTION 'Cannot advance expired DRAFT payment_intent';
            END IF;
            IF NEW.revision <> OLD.revision + 1 THEN
                RAISE EXCEPTION 'DRAFT payment_intent update must increment revision by 1';
            END IF;
            IF NOT public.validate_allocation_payload_jsonb(NEW.allocation_payload, NEW.total_applied_amount) THEN
                RAISE EXCEPTION 'Invalid allocation_payload for payment_intent update';
            END IF;
            IF NEW.status = 'READY' THEN
                NEW.ready_at := COALESCE(NEW.ready_at, NOW());
            ELSE
                NEW.ready_at := NULL;
            END IF;
            NEW.updated_at := NOW();
            RETURN NEW;
        END IF;

        IF NEW.status = 'CANCELLED' THEN
            IF NEW.cancelled_by_user_id IS NULL OR NEW.cancelled_at IS NULL
               OR NEW.cancellation_reason IS NULL OR length(trim(NEW.cancellation_reason)) < 5 THEN
                RAISE EXCEPTION 'DRAFT cancellation requires cancelled_by_user_id, cancelled_at, and reason (>= 5 chars)';
            END IF;
            IF NEW.cancelled_by_user_id <> OLD.created_by_user_id THEN
                SELECT role, is_active INTO v_actor_role, v_actor_active
                FROM public.users WHERE id = NEW.cancelled_by_user_id;
                IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
                    RAISE EXCEPTION 'Only creator or active OWNER may cancel a DRAFT payment_intent';
                END IF;
            END IF;
            NEW.updated_at := NOW();
            RETURN NEW;
        END IF;
    END IF;

    IF OLD.status = 'READY' THEN
        IF NEW.status = 'DRAFT' THEN
            RAISE EXCEPTION 'READY payment_intent cannot revert to DRAFT';
        END IF;
        IF NEW.request_hash IS DISTINCT FROM OLD.request_hash
           OR NEW.allocation_mode IS DISTINCT FROM OLD.allocation_mode
           OR NEW.total_applied_amount IS DISTINCT FROM OLD.total_applied_amount
           OR NEW.cash_tendered IS DISTINCT FROM OLD.cash_tendered
           OR NEW.allocation_payload IS DISTINCT FROM OLD.allocation_payload
           OR NEW.ready_at IS DISTINCT FROM OLD.ready_at THEN
            RAISE EXCEPTION 'READY payment_intent financial terms are frozen';
        END IF;

        IF NEW.status = 'COMMITTED' THEN
            IF NEW.committed_batch_id IS NULL OR NEW.committed_at IS NULL THEN
                RAISE EXCEPTION 'COMMITTED transition requires committed_batch_id and committed_at';
            END IF;
            NEW.updated_at := NOW();
            RETURN NEW;
        END IF;

        IF NEW.status = 'CANCELLED' THEN
            IF NEW.cancelled_by_user_id IS NULL OR NEW.cancelled_at IS NULL
               OR NEW.cancellation_reason IS NULL OR length(trim(NEW.cancellation_reason)) < 5
               OR NEW.cash_reconciliation_decision IS NULL THEN
                RAISE EXCEPTION 'READY cancellation requires active OWNER, reason (>= 5 chars), and cash_reconciliation_decision';
            END IF;
            SELECT role, is_active INTO v_actor_role, v_actor_active
            FROM public.users WHERE id = NEW.cancelled_by_user_id;
            IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
                RAISE EXCEPTION 'Only an active OWNER may cancel a READY payment_intent';
            END IF;
            NEW.updated_at := NOW();
            RETURN NEW;
        END IF;
    END IF;

    RAISE EXCEPTION 'Unsupported payment_intent transition (% -> %)', OLD.status, NEW.status;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Option B Financial Actor Attribution on collection_batches
-- Preserves collection_batches.cashier_user_id as physical cash receiver for
-- cashier_shift_reconciliation_view while enforcing submitted_by_user_id.
-- -----------------------------------------------------------------------------
ALTER TABLE public.collection_batches
    ADD COLUMN submitted_by_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- REPLACES Migration 024 function: enforce_collection_batch_before_insert()
CREATE OR REPLACE FUNCTION public.enforce_collection_batch_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_intent RECORD;
    v_cust RECORD;
    v_cashier RECORD;
    v_sub RECORD;
BEGIN
    IF NEW.submitted_by_user_id IS NULL THEN
        RAISE EXCEPTION 'collection_batches requires non-NULL submitted_by_user_id';
    END IF;

    SELECT id, role, is_active INTO v_sub
    FROM public.users
    WHERE id = NEW.submitted_by_user_id;

    IF NOT FOUND OR v_sub.is_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Submitting user % is missing or inactive', NEW.submitted_by_user_id;
    END IF;

    SELECT * INTO v_intent
    FROM public.payment_intents
    WHERE id = NEW.payment_intent_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'payment_intent % not found for collection_batch', NEW.payment_intent_id;
    END IF;
    IF v_intent.status <> 'READY' THEN
        RAISE EXCEPTION 'collection_batch requires READY payment_intent (got: %)', v_intent.status;
    END IF;

    -- Option B physical cash attribution guard:
    -- Normal self-collection: cashier_user_id = submitted_by_user_id.
    -- Owner recovery of another Cashier's READY intent: active OWNER may attribute
    -- physical cash receipt to original intent creator OR to Owner self.
    IF NEW.cashier_user_id IS DISTINCT FROM NEW.submitted_by_user_id THEN
        IF v_sub.role IS DISTINCT FROM 'OWNER' OR NEW.cashier_user_id IS DISTINCT FROM v_intent.created_by_user_id THEN
            RAISE EXCEPTION 'Invalid cash receiver attribution: cashier_user_id (%) must match submitted_by_user_id (%) unless active OWNER attributes to intent creator (%)',
                NEW.cashier_user_id, NEW.submitted_by_user_id, v_intent.created_by_user_id;
        END IF;
    END IF;

    IF NEW.customer_id IS DISTINCT FROM v_intent.customer_id
       OR NEW.allocation_mode IS DISTINCT FROM v_intent.allocation_mode
       OR NEW.total_applied_amount IS DISTINCT FROM v_intent.total_applied_amount
       OR NEW.cash_tendered IS DISTINCT FROM v_intent.cash_tendered THEN
        RAISE EXCEPTION 'collection_batch commercial totals must match locked READY payment_intent';
    END IF;

    SELECT name, phone, location INTO v_cust
    FROM public.customers
    WHERE id = NEW.customer_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer % not found', NEW.customer_id;
    END IF;
    IF NEW.customer_name_snapshot IS DISTINCT FROM v_cust.name
       OR NEW.customer_phone_snapshot IS DISTINCT FROM v_cust.phone
       OR NEW.customer_location_snapshot IS DISTINCT FROM v_cust.location THEN
        RAISE EXCEPTION 'collection_batch customer snapshots must match authoritative customer row';
    END IF;

    SELECT full_name, is_active INTO v_cashier
    FROM public.users
    WHERE id = NEW.cashier_user_id;
    IF NOT FOUND OR v_cashier.is_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Attributed cashier user % is missing or inactive', NEW.cashier_user_id;
    END IF;
    IF NEW.received_by_name_snapshot IS DISTINCT FROM v_cashier.full_name THEN
        RAISE EXCEPTION 'received_by_name_snapshot must match attributed cashier full_name';
    END IF;

    RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Durable Invoice Issuance Intents (Atomic Issuance + Optional Initial Payment)
-- -----------------------------------------------------------------------------
CREATE TABLE public.invoice_issuance_intents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_intent_key VARCHAR(64) NOT NULL UNIQUE,
    customer_id BIGINT NOT NULL
        REFERENCES public.customers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    created_by_user_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    initial_request_hash VARCHAR(64) NOT NULL
        CHECK (initial_request_hash ~ '^[0-9a-f]{64}$'),
    request_hash VARCHAR(64) NOT NULL
        CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    payload_snapshot JSONB NOT NULL,
    grand_total NUMERIC(12, 2) NOT NULL
        CHECK (grand_total <> 'NaN'::numeric AND grand_total > 0.00 AND grand_total <= 9999999999.99),
    initial_payment_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00
        CHECK (initial_payment_amount <> 'NaN'::numeric AND initial_payment_amount >= 0.00 AND initial_payment_amount <= grand_total),
    initial_cash_tendered NUMERIC(12, 2) NULL,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    status VARCHAR(16) NOT NULL CHECK (status IN ('DRAFT', 'READY', 'COMMITTED', 'CANCELLED')),
    ready_at TIMESTAMPTZ NULL,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
    committed_invoice_id BIGINT NULL UNIQUE
        REFERENCES public.invoices(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    committed_payment_id BIGINT NULL UNIQUE
        REFERENCES public.payments(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    committed_by_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    cash_receiver_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    committed_at TIMESTAMPTZ NULL,
    cancelled_by_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    cancelled_at TIMESTAMPTZ NULL,
    cancellation_reason TEXT NULL,
    cash_reconciliation_decision VARCHAR(32) NULL
        CHECK (cash_reconciliation_decision IS NULL OR cash_reconciliation_decision IN ('NOT_COLLECTED', 'RETURNED_TO_CUSTOMER')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_iii_cash_tendered_zero_pay CHECK (
        (initial_payment_amount = 0.00 AND initial_cash_tendered IS NULL)
        OR (
            initial_payment_amount > 0.00
            AND (
                initial_cash_tendered IS NULL
                OR (initial_cash_tendered <> 'NaN'::numeric AND initial_cash_tendered >= initial_payment_amount)
            )
        )
    ),
    CONSTRAINT chk_iii_ready_at CHECK (
        (status = 'DRAFT' AND ready_at IS NULL)
        OR (status IN ('READY', 'COMMITTED') AND ready_at IS NOT NULL)
        OR (status = 'CANCELLED')
    ),
    CONSTRAINT chk_iii_committed CHECK (
        (status = 'COMMITTED' AND committed_invoice_id IS NOT NULL AND committed_by_user_id IS NOT NULL AND committed_at IS NOT NULL)
        OR (status <> 'COMMITTED' AND committed_invoice_id IS NULL AND committed_payment_id IS NULL AND committed_by_user_id IS NULL AND cash_receiver_user_id IS NULL AND committed_at IS NULL)
    ),
    CONSTRAINT chk_iii_cash_receiver CHECK (
        (status <> 'COMMITTED')
        OR (initial_payment_amount = 0.00 AND committed_payment_id IS NULL AND cash_receiver_user_id IS NULL)
        OR (initial_payment_amount > 0.00 AND committed_payment_id IS NOT NULL AND cash_receiver_user_id IS NOT NULL)
    ),
    CONSTRAINT chk_iii_cancelled CHECK (
        (status = 'CANCELLED' AND cancelled_by_user_id IS NOT NULL AND cancelled_at IS NOT NULL
         AND cancellation_reason IS NOT NULL AND length(trim(cancellation_reason)) >= 5)
        OR (status <> 'CANCELLED' AND cancelled_by_user_id IS NULL AND cancelled_at IS NULL
            AND cancellation_reason IS NULL AND cash_reconciliation_decision IS NULL)
    )
);

CREATE INDEX idx_invoice_issuance_intents_unresolved
    ON public.invoice_issuance_intents(created_by_user_id, status, updated_at DESC)
    WHERE status IN ('DRAFT', 'READY');

-- Bidirectional 1:1 link on public.invoices (nullable for legacy/direct invoices)
ALTER TABLE public.invoices
    ADD COLUMN invoice_issuance_intent_id UUID NULL UNIQUE
        REFERENCES public.invoice_issuance_intents(id) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION public.enforce_invoice_issuance_intent_link_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
    IF NEW.invoice_issuance_intent_id IS DISTINCT FROM OLD.invoice_issuance_intent_id THEN
        RAISE EXCEPTION 'invoices.invoice_issuance_intent_id is immutable once inserted';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_invoices_issuance_intent_link_immutable
    BEFORE UPDATE ON public.invoices
    FOR EACH ROW EXECUTE FUNCTION public.enforce_invoice_issuance_intent_link_immutability();

-- Payload structural and arithmetic validator
CREATE OR REPLACE FUNCTION public.validate_invoice_issuance_payload_jsonb(
    p_payload JSONB,
    p_grand_total NUMERIC
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_key TEXT;
    v_items JSONB;
    v_item JSONB;
    v_item_key TEXT;
    v_has_transport BOOLEAN;
    v_transport_fee NUMERIC(12, 2);
    v_qty NUMERIC(10, 3);
    v_unit_price NUMERIC(12, 2);
    v_line_total NUMERIC(12, 2);
    v_sum NUMERIC(12, 2) := 0.00;
    v_count INT;
BEGIN
    IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
        RETURN false;
    END IF;

    FOR v_key IN SELECT jsonb_object_keys(p_payload) LOOP
        IF v_key NOT IN ('items', 'hasTransport', 'transportFee', 'remarks') THEN
            RETURN false;
        END IF;
    END LOOP;

    IF NOT (p_payload ? 'items' AND p_payload ? 'hasTransport' AND p_payload ? 'transportFee') THEN
        RETURN false;
    END IF;

    IF jsonb_typeof(p_payload->'hasTransport') <> 'boolean' THEN
        RETURN false;
    END IF;
    v_has_transport := (p_payload->>'hasTransport')::boolean;

    IF jsonb_typeof(p_payload->'transportFee') NOT IN ('number', 'string') THEN
        RETURN false;
    END IF;
    v_transport_fee := (p_payload->>'transportFee')::NUMERIC(12, 2);
    IF v_transport_fee = 'NaN'::numeric OR v_transport_fee < 0.00 THEN
        RETURN false;
    END IF;
    IF NOT v_has_transport AND v_transport_fee <> 0.00 THEN
        RETURN false;
    END IF;

    IF p_payload ? 'remarks' AND jsonb_typeof(p_payload->'remarks') NOT IN ('string', 'null') THEN
        RETURN false;
    END IF;

    v_items := p_payload->'items';
    IF jsonb_typeof(v_items) <> 'array' THEN
        RETURN false;
    END IF;
    v_count := jsonb_array_length(v_items);
    IF v_count < 1 OR v_count > 50 THEN
        RETURN false;
    END IF;

    FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
        IF jsonb_typeof(v_item) <> 'object' THEN
            RETURN false;
        END IF;
        FOR v_item_key IN SELECT jsonb_object_keys(v_item) LOOP
            IF v_item_key NOT IN ('materialId', 'vehicleCategory', 'pricingUnit', 'quantity', 'unitPrice', 'lineTotal') THEN
                RETURN false;
            END IF;
        END LOOP;
        IF NOT (v_item ? 'materialId' AND v_item ? 'vehicleCategory' AND v_item ? 'pricingUnit'
                AND v_item ? 'quantity' AND v_item ? 'unitPrice' AND v_item ? 'lineTotal') THEN
            RETURN false;
        END IF;
        IF jsonb_typeof(v_item->'materialId') <> 'number' OR (v_item->>'materialId')::BIGINT <= 0 THEN
            RETURN false;
        END IF;
        IF jsonb_typeof(v_item->'vehicleCategory') <> 'string'
           OR (v_item->>'vehicleCategory') NOT IN ('TRACTOR', 'TIPPER') THEN
            RETURN false;
        END IF;
        IF jsonb_typeof(v_item->'pricingUnit') <> 'string'
           OR (v_item->>'pricingUnit') NOT IN ('FT3', 'LOAD') THEN
            RETURN false;
        END IF;
        IF jsonb_typeof(v_item->'quantity') NOT IN ('number', 'string')
           OR jsonb_typeof(v_item->'unitPrice') NOT IN ('number', 'string')
           OR jsonb_typeof(v_item->'lineTotal') NOT IN ('number', 'string') THEN
            RETURN false;
        END IF;

        v_qty := (v_item->>'quantity')::NUMERIC(10, 3);
        v_unit_price := (v_item->>'unitPrice')::NUMERIC(12, 2);
        v_line_total := (v_item->>'lineTotal')::NUMERIC(12, 2);

        IF v_qty = 'NaN'::numeric OR v_qty <= 0.000
           OR v_unit_price = 'NaN'::numeric OR v_unit_price < 0.00
           OR v_line_total = 'NaN'::numeric OR v_line_total < 0.00 THEN
            RETURN false;
        END IF;

        v_sum := v_sum + v_line_total;
    END LOOP;

    RETURN ROUND(v_sum + v_transport_fee, 2) = p_grand_total;
EXCEPTION
    WHEN OTHERS THEN
        RETURN false;
END;
$$;

-- Lifecycle trigger on invoice_issuance_intents
CREATE OR REPLACE FUNCTION public.enforce_invoice_issuance_intent_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;
    v_sub_role VARCHAR(20);
    v_sub_active BOOLEAN;
    v_recv_active BOOLEAN;
    v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'invoice_issuance_intents rows cannot be deleted (audit-protected)';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'DRAFT' THEN
            RAISE EXCEPTION 'New invoice_issuance_intents must enter with DRAFT status (got: %)', NEW.status;
        END IF;
        IF NEW.revision <> 1 THEN
            RAISE EXCEPTION 'New invoice_issuance_intents must start at revision 1';
        END IF;
        IF NEW.initial_request_hash IS DISTINCT FROM NEW.request_hash THEN
            RAISE EXCEPTION 'New invoice_issuance_intents must set initial_request_hash equal to request_hash';
        END IF;
        IF NOT public.validate_invoice_issuance_payload_jsonb(NEW.payload_snapshot, NEW.grand_total) THEN
            RAISE EXCEPTION 'Invalid payload_snapshot for invoice_issuance_intent';
        END IF;
        NEW.created_at := NOW();
        NEW.updated_at := NEW.created_at;
        NEW.expires_at := NEW.created_at + INTERVAL '24 hours';
        RETURN NEW;
    END IF;

    -- TG_OP = 'UPDATE'
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.client_intent_key IS DISTINCT FROM OLD.client_intent_key
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
       OR NEW.initial_request_hash IS DISTINCT FROM OLD.initial_request_hash
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
        RAISE EXCEPTION 'Immutable invoice_issuance_intent identity/creation/expiry fields cannot be altered';
    END IF;

    IF OLD.status IN ('COMMITTED', 'CANCELLED') THEN
        RAISE EXCEPTION 'Terminal invoice_issuance_intent (%) cannot be modified', OLD.status;
    END IF;

    IF OLD.status = 'DRAFT' THEN
        IF NEW.status = 'COMMITTED' THEN
            RAISE EXCEPTION 'DRAFT invoice_issuance_intent cannot transition directly to COMMITTED; transition to READY first';
        END IF;

        IF NEW.status IN ('DRAFT', 'READY') THEN
            IF v_now >= OLD.expires_at THEN
                RAISE EXCEPTION 'Cannot advance expired DRAFT invoice_issuance_intent';
            END IF;
            IF NEW.revision <> OLD.revision + 1 THEN
                RAISE EXCEPTION 'DRAFT invoice_issuance_intent update must increment revision by 1';
            END IF;
            IF NOT public.validate_invoice_issuance_payload_jsonb(NEW.payload_snapshot, NEW.grand_total) THEN
                RAISE EXCEPTION 'Invalid payload_snapshot for invoice_issuance_intent update';
            END IF;
            IF NEW.status = 'READY' THEN
                NEW.ready_at := COALESCE(NEW.ready_at, NOW());
            ELSE
                NEW.ready_at := NULL;
            END IF;
            NEW.updated_at := NOW();
            RETURN NEW;
        END IF;

        IF NEW.status = 'CANCELLED' THEN
            IF NEW.cancelled_by_user_id <> OLD.created_by_user_id THEN
                SELECT role, is_active INTO v_actor_role, v_actor_active
                FROM public.users WHERE id = NEW.cancelled_by_user_id;
                IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
                    RAISE EXCEPTION 'Only creator or active OWNER may cancel a DRAFT invoice_issuance_intent';
                END IF;
            END IF;
            NEW.updated_at := NOW();
            RETURN NEW;
        END IF;
    END IF;

    IF OLD.status = 'READY' THEN
        IF NEW.status = 'DRAFT' THEN
            RAISE EXCEPTION 'READY invoice_issuance_intent cannot revert to DRAFT';
        END IF;
        IF NEW.request_hash IS DISTINCT FROM OLD.request_hash
           OR NEW.payload_snapshot IS DISTINCT FROM OLD.payload_snapshot
           OR NEW.grand_total IS DISTINCT FROM OLD.grand_total
           OR NEW.initial_payment_amount IS DISTINCT FROM OLD.initial_payment_amount
           OR NEW.initial_cash_tendered IS DISTINCT FROM OLD.initial_cash_tendered
           OR NEW.ready_at IS DISTINCT FROM OLD.ready_at THEN
            RAISE EXCEPTION 'READY invoice_issuance_intent commercial terms are frozen';
        END IF;

        IF NEW.status = 'COMMITTED' THEN
            SELECT role, is_active INTO v_sub_role, v_sub_active
            FROM public.users WHERE id = NEW.committed_by_user_id;
            IF NOT FOUND OR v_sub_active IS DISTINCT FROM true THEN
                RAISE EXCEPTION 'Submitting actor % is missing or inactive', NEW.committed_by_user_id;
            END IF;

            IF NEW.initial_payment_amount > 0.00 THEN
                SELECT is_active INTO v_recv_active
                FROM public.users WHERE id = NEW.cash_receiver_user_id;
                IF NOT FOUND OR v_recv_active IS DISTINCT FROM true THEN
                    RAISE EXCEPTION 'Cash receiver % is missing or inactive', NEW.cash_receiver_user_id;
                END IF;
                IF NEW.cash_receiver_user_id IS DISTINCT FROM NEW.committed_by_user_id THEN
                    IF v_sub_role IS DISTINCT FROM 'OWNER' OR NEW.cash_receiver_user_id IS DISTINCT FROM OLD.created_by_user_id THEN
                        RAISE EXCEPTION 'Invalid initial payment cash receiver attribution';
                    END IF;
                END IF;
            END IF;

            NEW.updated_at := NOW();
            RETURN NEW;
        END IF;

        IF NEW.status = 'CANCELLED' THEN
            IF NEW.cash_reconciliation_decision IS NULL THEN
                RAISE EXCEPTION 'READY invoice_issuance_intent cancellation requires cash_reconciliation_decision';
            END IF;
            SELECT role, is_active INTO v_actor_role, v_actor_active
            FROM public.users WHERE id = NEW.cancelled_by_user_id;
            IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
                RAISE EXCEPTION 'Only an active OWNER may cancel a READY invoice_issuance_intent';
            END IF;
            NEW.updated_at := NOW();
            RETURN NEW;
        END IF;
    END IF;

    RAISE EXCEPTION 'Unsupported invoice_issuance_intent transition (% -> %)', OLD.status, NEW.status;
END;
$$;

CREATE TRIGGER trg_invoice_issuance_intents_lifecycle
    BEFORE INSERT OR UPDATE OR DELETE ON public.invoice_issuance_intents
    FOR EACH ROW EXECUTE FUNCTION public.enforce_invoice_issuance_intent_lifecycle();

-- Deferred commit integrity: intent -> invoice & optional initial payment
CREATE OR REPLACE FUNCTION public.verify_invoice_issuance_commit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_inv RECORD;
    v_item_count INT;
    v_pay RECORD;
BEGIN
    SELECT id, status, customer_id, grand_total, invoice_issuance_intent_id
    INTO v_inv
    FROM public.invoices
    WHERE id = NEW.committed_invoice_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Committed invoice % not found for intent %', NEW.committed_invoice_id, NEW.id;
    END IF;
    IF v_inv.status <> 'ISSUED' THEN
        RAISE EXCEPTION 'Committed invoice % must be ISSUED (got: %)', v_inv.id, v_inv.status;
    END IF;
    IF v_inv.invoice_issuance_intent_id IS DISTINCT FROM NEW.id THEN
        RAISE EXCEPTION 'Bidirectional link mismatch: invoice % points to % instead of %',
            v_inv.id, v_inv.invoice_issuance_intent_id, NEW.id;
    END IF;
    IF v_inv.customer_id IS DISTINCT FROM NEW.customer_id
       OR v_inv.grand_total IS DISTINCT FROM NEW.grand_total THEN
        RAISE EXCEPTION 'Committed invoice % customer/grand_total mismatch with intent %', v_inv.id, NEW.id;
    END IF;

    SELECT COUNT(*) INTO v_item_count
    FROM public.invoice_items
    WHERE invoice_id = v_inv.id;
    IF v_item_count <> jsonb_array_length(NEW.payload_snapshot->'items') THEN
        RAISE EXCEPTION 'Committed invoice % line count (%) does not match intent % (%)',
            v_inv.id, v_item_count, NEW.id, jsonb_array_length(NEW.payload_snapshot->'items');
    END IF;

    IF NEW.initial_payment_amount > 0.00 THEN
        SELECT id, invoice_id, amount, cashier_user_id
        INTO v_pay
        FROM public.payments
        WHERE id = NEW.committed_payment_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Committed initial payment % not found for intent %', NEW.committed_payment_id, NEW.id;
        END IF;
        IF v_pay.invoice_id IS DISTINCT FROM v_inv.id
           OR v_pay.amount IS DISTINCT FROM NEW.initial_payment_amount
           OR v_pay.cashier_user_id IS DISTINCT FROM NEW.cash_receiver_user_id THEN
            RAISE EXCEPTION 'Committed initial payment % does not match intent %', v_pay.id, NEW.id;
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_invoice_issuance_intents_verify_commit
    AFTER UPDATE ON public.invoice_issuance_intents
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW.status = 'COMMITTED')
    EXECUTE FUNCTION public.verify_invoice_issuance_commit();

-- Reverse deferred check: any ISSUED invoice linked to an intent must match COMMITTED intent
CREATE OR REPLACE FUNCTION public.verify_invoice_linked_issuance_intent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_intent RECORD;
BEGIN
    SELECT id, status, committed_invoice_id
    INTO v_intent
    FROM public.invoice_issuance_intents
    WHERE id = NEW.invoice_issuance_intent_id;

    IF NOT FOUND OR v_intent.status <> 'COMMITTED' OR v_intent.committed_invoice_id IS DISTINCT FROM NEW.id THEN
        RAISE EXCEPTION 'Invoice % linked to invoice_issuance_intent % must commit together',
            NEW.id, NEW.invoice_issuance_intent_id;
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_invoices_verify_issuance_intent
    AFTER INSERT OR UPDATE ON public.invoices
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW.invoice_issuance_intent_id IS NOT NULL AND NEW.status = 'ISSUED')
    EXECUTE FUNCTION public.verify_invoice_linked_issuance_intent();

-- -----------------------------------------------------------------------------
-- 4. RLS Policies & Least-Privilege Grants for invoice_issuance_intents
-- -----------------------------------------------------------------------------
ALTER TABLE public.invoice_issuance_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_issuance_intents FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.invoice_issuance_intents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.invoice_issuance_intents TO npr_app_user;

-- Policy parity with Migration 024 payment_intents:
-- USING (true) on UPDATE avoids hiding COMMITTED/CANCELLED rows from SELECT ... FOR UPDATE
-- so terminal idempotency replay and 409 conflict checks execute deterministically.
CREATE POLICY app_iii_select ON public.invoice_issuance_intents
    FOR SELECT TO npr_app_user
    USING (true);

CREATE POLICY app_iii_insert ON public.invoice_issuance_intents
    FOR INSERT TO npr_app_user
    WITH CHECK (status = 'DRAFT');

CREATE POLICY app_iii_update ON public.invoice_issuance_intents
    FOR UPDATE TO npr_app_user
    USING (true)
    WITH CHECK (status IN ('DRAFT', 'READY', 'COMMITTED', 'CANCELLED'));

REVOKE ALL ON FUNCTION public.enforce_payment_intent_lifecycle() FROM PUBLIC, anon, authenticated, npr_app_user;
REVOKE ALL ON FUNCTION public.enforce_collection_batch_before_insert() FROM PUBLIC, anon, authenticated, npr_app_user;
REVOKE ALL ON FUNCTION public.enforce_invoice_issuance_intent_link_immutability() FROM PUBLIC, anon, authenticated, npr_app_user;
REVOKE ALL ON FUNCTION public.validate_invoice_issuance_payload_jsonb(JSONB, NUMERIC) FROM PUBLIC, anon, authenticated, npr_app_user;
REVOKE ALL ON FUNCTION public.enforce_invoice_issuance_intent_lifecycle() FROM PUBLIC, anon, authenticated, npr_app_user;
REVOKE ALL ON FUNCTION public.verify_invoice_issuance_commit() FROM PUBLIC, anon, authenticated, npr_app_user;
REVOKE ALL ON FUNCTION public.verify_invoice_linked_issuance_intent() FROM PUBLIC, anon, authenticated, npr_app_user;
```

---

### 12.6 Invoice Issuance State Machine, Locking, Pricing Compatibility, Recovery APIs & Cutover

1. **Exact State Machine (`invoice_issuance_intents`):**
   - `INSERT -> DRAFT` (`revision = 1`, `initial_request_hash = request_hash`, `expires_at = created_at + 24h`)
   - `DRAFT -> DRAFT` (idempotent/retry payload refresh if same `request_hash` or updated draft before `expires_at`, `revision + 1`)
   - `DRAFT -> READY` (`clock_timestamp() < expires_at`, `ready_at = NOW()`, `revision + 1`, freezes `payload_snapshot`, `grand_total`, `initial_payment_amount`, `initial_cash_tendered`)
   - `READY -> COMMITTED` (requires `committed_invoice_id`, `committed_by_user_id`, `committed_at`, and if `initial_payment_amount > 0` requires `committed_payment_id` + Option B `cash_receiver_user_id`)
   - `DRAFT -> CANCELLED` (creator or active `OWNER`, `cancellation_reason >= 5 chars`)
   - `READY -> CANCELLED` (active `OWNER` only + `cash_reconciliation_decision IN ('NOT_COLLECTED', 'RETURNED_TO_CUSTOMER')` + `cancellation_reason >= 5 chars`)
2. **Pricing Compatibility (`VARIABLE` vs `FIXED`):**
   - Authoritative material active state and unit prices (`price_per_ft3` for `FT3`, `price_per_load` for `LOAD`) are re-read from `public.materials` inside the issuance transaction (just as `issueInvoice` does today) before computing `invoice_items`.
   - If a material price changed or became inactive between `DRAFT` and `COMMITTED`, `COMMITTED` rejects with `409 Conflict` (`PRICE_CHANGED_OR_MATERIAL_INACTIVE`) while leaving the `READY` intent frozen or requiring Owner cancellation + new intent creation.
3. **Canonical Lock Ordering:**
   - `invoice_issuance_intents` (`FOR UPDATE`) -> `customers` (`FOR UPDATE`) -> `invoices` (`FOR UPDATE`) -> `payments` (`FOR UPDATE`).
4. **Recovery & Attribution API Contracts (Stage 07B.3B Scope):**
   - `POST /api/payments/collections/commit`: accepts optional `cashReceiverUserId` when an `OWNER` commits another Cashier's `READY` intent; rejects with `400` if omitted/ambiguous on cross-actor Owner recovery.
   - `POST /api/invoices` / `POST /api/invoices/intents/commit`: accepts `clientIntentKey` and optional `cashReceiverUserId` (for Owner recovery of `READY` invoice intent with `initialPaymentAmount > 0`).
   - `GET /api/payments/intents/unresolved` and `GET /api/invoices/intents/unresolved`: returns Cashier's own `DRAFT`/`READY` intents (`OWNER` sees all unresolved intents for recovery).
   - `POST /api/invoices/intents/:id/cancel`: Cashier can cancel own `DRAFT`; only `OWNER` can cancel `READY` (requires `reason` + `cashReconciliationDecision`).
5. **Legacy Cutover & Runtime Role Policies:**
   - Pre-025 `payment_intents` retain `initial_request_hash = NULL` and pre-025 `collection_batches` retain `submitted_by_user_id = NULL`.
   - `database/apply_runtime_role_policies.sql` will be updated in Stage 07B.3B alongside Migration 025 so fresh role re-application includes `invoice_issuance_intents` RLS policies and grants.
6. **Stage 07B.3B Verification Matrix:**
   - Fresh temp PostgreSQL apply (`001..025` + `apply_runtime_role_policies.sql`) under `npr_app_user`.
   - Trigger & RLS unit tests: `initial_request_hash` immutability, Option B attribution (`OWNER` -> creator OK, `OWNER` -> 3rd user rejected, `CASHIER` -> other user rejected), `DRAFT -> COMMITTED` rejection, `READY` mutation rejection, `CANCELLED` without `OWNER`/`cash_reconciliation_decision` rejection, `verify_invoice_issuance_commit()` mismatch rollback.
   - Concurrency double-submit test, crash/recovery (`READY` -> retry), and `pg_dump` / `pg_restore` round-trip check.





