-- Up Migration
-- =============================================================================
-- Migration 025: Durable Invoice Issuance and Financial Recovery
-- Project: NPR Metal Crusher - Billing & Management System
--
-- Forward-only migration.
-- Preserve migrations 001-024.
-- Preserve all historical financial records.
-- Never fabricate historical fingerprints or actor identities.
-- DEVELOPMENT INCOMPLETE - DO NOT EXECUTE YET.
-- =============================================================================


-- =============================================================================
-- SECTION 1: Immutable Payment Intent Creation Fingerprint
-- =============================================================================

ALTER TABLE public.payment_intents
    ADD COLUMN initial_request_hash VARCHAR(64) NULL;

ALTER TABLE public.payment_intents
    ADD CONSTRAINT chk_payment_intents_initial_request_hash
    CHECK (
        initial_request_hash IS NULL
        OR initial_request_hash ~ '^[0-9a-f]{64}$'
    );


-- Preserve the original creation fingerprint independently
-- of the mutable current request hash.
--
-- Responsibility separation:
--   • initial_request_hash: original normalized semantic request
--     (independent of changing authoritative DB state).
--   • request_hash: current calculated/confirmed financial payload
--     (includes revision-dependent balances or authoritative prices).
-- These two hashes are intentionally independent and MUST NOT be
-- constrained to be equal.

CREATE FUNCTION public.enforce_payment_intent_initial_hash()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN

    IF TG_OP = 'INSERT' THEN

        IF NEW.initial_request_hash IS NULL THEN
            RAISE EXCEPTION
                'New payment intents require an initial_request_hash'
                USING ERRCODE = '23514';
        END IF;

        RETURN NEW;

    END IF;


    IF TG_OP = 'UPDATE' THEN

        IF NEW.initial_request_hash
            IS DISTINCT FROM OLD.initial_request_hash THEN

            RAISE EXCEPTION
                'Payment intent initial_request_hash is immutable'
                USING ERRCODE = '23514';

        END IF;

        RETURN NEW;

    END IF;

    RETURN NEW;

END;
$$;


CREATE TRIGGER trg_payment_intents_initial_hash
    BEFORE INSERT OR UPDATE
    ON public.payment_intents
    FOR EACH ROW
    EXECUTE FUNCTION
        public.enforce_payment_intent_initial_hash();


REVOKE ALL ON FUNCTION
    public.enforce_payment_intent_initial_hash()
FROM PUBLIC;


DO $$
DECLARE
    v_role TEXT;
BEGIN

    FOREACH v_role IN ARRAY
        ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.pg_roles
            WHERE rolname = v_role
        ) THEN

            EXECUTE format(
                'REVOKE ALL ON FUNCTION
                 public.enforce_payment_intent_initial_hash()
                 FROM %I',
                v_role
            );

        END IF;

    END LOOP;

END;
$$;

-- =============================================================================
-- SECTION 2: Payment Intent Lifecycle Hardening
-- =============================================================================

CREATE FUNCTION public.enforce_payment_intent_terminal_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN

    -- Cancelling a DRAFT must not silently rewrite its
    -- original financial payload or revision history.

    IF OLD.status = 'DRAFT'
       AND NEW.status = 'CANCELLED' THEN

        IF NEW.allocation_mode
               IS DISTINCT FROM OLD.allocation_mode
           OR NEW.payment_amount
               IS DISTINCT FROM OLD.payment_amount
           OR NEW.cash_tendered
               IS DISTINCT FROM OLD.cash_tendered
           OR NEW.planned_allocations
               IS DISTINCT FROM OLD.planned_allocations
           OR NEW.request_hash
               IS DISTINCT FROM OLD.request_hash
           OR NEW.revision
               IS DISTINCT FROM OLD.revision
           OR NEW.ready_at
               IS DISTINCT FROM OLD.ready_at THEN

            RAISE EXCEPTION
                'Cancelling a DRAFT cannot modify its financial payload or revision'
                USING ERRCODE = '23514';

        END IF;

        IF NEW.cash_reconciliation_decision IS NOT NULL
           OR NEW.superseded_by_intent_id IS NOT NULL THEN

            RAISE EXCEPTION
                'DRAFT cancellation cannot include cash reconciliation or supersession'
                USING ERRCODE = '23514';

        END IF;

    END IF;


    -- READY cancellation must explicitly reconcile cash,
    -- unless the intent is superseded under existing rules.

    IF OLD.status = 'READY'
       AND NEW.status = 'CANCELLED' THEN

        IF NEW.superseded_by_intent_id IS NULL THEN

            IF NEW.cash_reconciliation_decision IS NULL
               OR NEW.cash_reconciliation_decision NOT IN (
                   'NOT_COLLECTED',
                   'RETURNED_TO_CUSTOMER'
               ) THEN

                RAISE EXCEPTION
                    'READY cancellation requires an explicit cash reconciliation decision'
                    USING ERRCODE = '23514';

            END IF;

        ELSE

            IF NEW.cash_reconciliation_decision IS NOT NULL THEN

                RAISE EXCEPTION
                    'Supersession cannot include a terminal cash reconciliation decision'
                    USING ERRCODE = '23514';

            END IF;

            IF NEW.cancellation_reason
                IS DISTINCT FROM 'STALE_PREVIEW_SUPERSEDED' THEN

                RAISE EXCEPTION
                    'READY supersession requires STALE_PREVIEW_SUPERSEDED reason'
                    USING ERRCODE = '23514';

            END IF;

        END IF;

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER trg_payment_intents_00_terminal_guard
    BEFORE UPDATE
    ON public.payment_intents
    FOR EACH ROW
    EXECUTE FUNCTION
        public.enforce_payment_intent_terminal_guard();


REVOKE ALL ON FUNCTION
    public.enforce_payment_intent_terminal_guard()
FROM PUBLIC;


DO $$
DECLARE
    v_role TEXT;
BEGIN

    FOREACH v_role IN ARRAY
        ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.pg_roles
            WHERE rolname = v_role
        ) THEN

            EXECUTE format(
                'REVOKE ALL ON FUNCTION
                 public.enforce_payment_intent_terminal_guard()
                 FROM %I',
                v_role
            );

        END IF;

    END LOOP;

END;
$$;

-- =============================================================================
-- SECTION 3: Option B Cash Receiver Attribution
-- =============================================================================

ALTER TABLE public.collection_batches
    ADD COLUMN submitted_by_user_id UUID NULL
        REFERENCES public.users(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT;

ALTER TABLE public.collection_batches
    ADD COLUMN receiver_confirmation_reason TEXT NULL;

ALTER TABLE public.collection_batches
    ADD CONSTRAINT chk_collection_receiver_confirmation_reason
    CHECK (
        receiver_confirmation_reason IS NULL
        OR length(trim(receiver_confirmation_reason))
            BETWEEN 5 AND 500
    );

CREATE INDEX idx_collection_batches_submitted_by
    ON public.collection_batches(submitted_by_user_id)
    WHERE submitted_by_user_id IS NOT NULL;


CREATE OR REPLACE FUNCTION
    public.enforce_collection_batch_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_intent public.payment_intents%ROWTYPE;

    v_cust_name VARCHAR(150);
    v_cust_phone VARCHAR(20);

    v_submitter_role VARCHAR(20);
    v_submitter_active BOOLEAN;

    v_receiver_name VARCHAR(100);
    v_receiver_role VARCHAR(20);
    v_receiver_active BOOLEAN;

BEGIN

    -- Lock the originating payment intent first.

    SELECT *
    INTO v_intent
    FROM public.payment_intents
    WHERE id = NEW.payment_intent_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Originating payment intent does not exist';
    END IF;

    IF v_intent.status IS DISTINCT FROM 'READY' THEN
        RAISE EXCEPTION
            'Collection batch requires a READY payment intent';
    END IF;


    -- Preserve all existing financial metadata checks.

    IF NEW.customer_id
           IS DISTINCT FROM v_intent.customer_id
       OR NEW.allocation_mode
           IS DISTINCT FROM v_intent.allocation_mode
       OR NEW.total_applied_amount
           IS DISTINCT FROM v_intent.payment_amount
       OR NEW.cash_tendered
           IS DISTINCT FROM v_intent.cash_tendered THEN

        RAISE EXCEPTION
            'Collection batch metadata does not match confirmed intent';

    END IF;


    -- New batches require an explicitly identified submitter.

    IF NEW.submitted_by_user_id IS NULL THEN

        RAISE EXCEPTION
            'Collection batch requires submitted_by_user_id'
            USING ERRCODE = '23514';

    END IF;


    SELECT role, is_active
    INTO v_submitter_role, v_submitter_active
    FROM public.users
    WHERE id = NEW.submitted_by_user_id;

    IF NOT FOUND
       OR v_submitter_active IS NOT TRUE
       OR v_submitter_role NOT IN ('OWNER', 'CASHIER') THEN

        RAISE EXCEPTION
            'Collection submitter must be an active authorized user';

    END IF;


    -- A CASHIER cannot submit another user's intent.

    IF NEW.submitted_by_user_id
           IS DISTINCT FROM v_intent.created_by_user_id
       AND v_submitter_role IS DISTINCT FROM 'OWNER' THEN

        RAISE EXCEPTION
            'Only an OWNER may submit another user''s payment intent';

    END IF;


    -- Resolve the actual physical cash receiver.

    SELECT full_name, role, is_active
    INTO
        v_receiver_name,
        v_receiver_role,
        v_receiver_active
    FROM public.users
    WHERE id = NEW.cashier_user_id;

    IF NOT FOUND
       OR v_receiver_name IS NULL
       OR v_receiver_role NOT IN ('OWNER', 'CASHIER') THEN

        RAISE EXCEPTION
            'Valid physical cash receiver is required';

    END IF;


    IF v_submitter_role = 'CASHIER' THEN

        -- Normal CASHIER submission: self-receiver only.

        IF NEW.cashier_user_id
               IS DISTINCT FROM NEW.submitted_by_user_id
           OR NEW.cashier_user_id
               IS DISTINCT FROM v_intent.created_by_user_id
           OR v_receiver_active IS NOT TRUE THEN

            RAISE EXCEPTION
                'Cashier must submit and receive cash for their own intent';

        END IF;

    ELSE

        -- OWNER may identify either themselves or the
        -- originating intent creator as physical receiver.

        IF NEW.cashier_user_id
               IS DISTINCT FROM NEW.submitted_by_user_id
           AND NEW.cashier_user_id
               IS DISTINCT FROM v_intent.created_by_user_id THEN

            RAISE EXCEPTION
                'Owner recovery receiver must be Owner or original intent creator';

        END IF;


        -- Cross-user recovery requires explicit confirmation.

        IF NEW.submitted_by_user_id
               IS DISTINCT FROM v_intent.created_by_user_id
           OR NEW.cashier_user_id
               IS DISTINCT FROM NEW.submitted_by_user_id THEN

            IF NEW.receiver_confirmation_reason IS NULL
               OR length(
                   trim(NEW.receiver_confirmation_reason)
               ) < 5 THEN

                RAISE EXCEPTION
                    'Owner recovery requires explicit receiver confirmation reason';

            END IF;

        END IF;

    END IF;


    -- Validate immutable receiver name snapshot.

    IF NEW.received_by_name_snapshot
           IS DISTINCT FROM v_receiver_name THEN

        RAISE EXCEPTION
            'Cash receiver snapshot does not match authoritative user name';

    END IF;


    -- Preserve existing authoritative customer validation.

    SELECT name, phone
    INTO v_cust_name, v_cust_phone
    FROM public.customers
    WHERE id = NEW.customer_id;

    IF v_cust_name IS NULL
       OR NEW.customer_name_snapshot
           IS DISTINCT FROM v_cust_name
       OR NEW.customer_phone_snapshot
           IS DISTINCT FROM v_cust_phone THEN

        RAISE EXCEPTION
            'Collection batch customer snapshots do not match authoritative customer';

    END IF;


    NEW.created_at := NOW();

    RETURN NEW;

END;
$$;


REVOKE ALL ON FUNCTION
    public.enforce_collection_batch_before_insert()
FROM PUBLIC;


DO $$
DECLARE
    v_role TEXT;
BEGIN

    FOREACH v_role IN ARRAY
        ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.pg_roles
            WHERE rolname = v_role
        ) THEN

            EXECUTE format(
                'REVOKE ALL ON FUNCTION
                 public.enforce_collection_batch_before_insert()
                 FROM %I',
                v_role
            );

        END IF;

    END LOOP;

END;
$$;

-- =============================================================================
-- SECTION 4: Durable Invoice Issuance Intent Schema
-- =============================================================================

CREATE TABLE public.invoice_issuance_intents (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    client_intent_key VARCHAR(64) NOT NULL UNIQUE,

    customer_id BIGINT NULL
        REFERENCES public.customers(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT,

    new_customer_payload JSONB NULL,

    created_by_user_id UUID NOT NULL
        REFERENCES public.users(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT,

    initial_request_hash VARCHAR(64) NOT NULL,

    request_hash VARCHAR(64) NOT NULL,

    issuance_payload JSONB NOT NULL,

    grand_total NUMERIC NOT NULL,

    initial_payment_amount NUMERIC
        NOT NULL DEFAULT 0.00,

    initial_cash_tendered NUMERIC NULL,

    initial_payment_notes TEXT NULL,

    revision INTEGER NOT NULL DEFAULT 1,

    status VARCHAR(16) NOT NULL DEFAULT 'DRAFT',

    ready_at TIMESTAMPTZ NULL,

    expires_at TIMESTAMPTZ NOT NULL
        DEFAULT (NOW() + INTERVAL '24 hours'),

    committed_invoice_id BIGINT NULL UNIQUE
        REFERENCES public.invoices(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT,

    committed_payment_id BIGINT NULL UNIQUE
        REFERENCES public.payments(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT,

    committed_by_user_id UUID NULL
        REFERENCES public.users(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT,

    cash_receiver_user_id UUID NULL
        REFERENCES public.users(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT,

    receiver_confirmation_reason TEXT NULL,

    committed_at TIMESTAMPTZ NULL,

    cancelled_by_user_id UUID NULL
        REFERENCES public.users(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT,

    cancelled_at TIMESTAMPTZ NULL,

    cancellation_reason TEXT NULL,

    cash_reconciliation_decision VARCHAR(32) NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),


    -- Client-generated durable identity.

    CONSTRAINT chk_issuance_intent_client_key
        CHECK (
            length(trim(client_intent_key))
                BETWEEN 16 AND 64
        ),


    -- Existing customer OR new customer details.

    CONSTRAINT chk_issuance_intent_customer_source
        CHECK (
            (
                customer_id IS NOT NULL
                AND new_customer_payload IS NULL
            )
            OR
            (
                customer_id IS NULL
                AND new_customer_payload IS NOT NULL
                AND jsonb_typeof(new_customer_payload)
                    = 'object'
            )
        ),


    -- Immutable creation hash and current payload hash.

    CONSTRAINT chk_issuance_intent_initial_hash
        CHECK (
            initial_request_hash ~ '^[0-9a-f]{64}$'
        ),

    CONSTRAINT chk_issuance_intent_request_hash
        CHECK (
            request_hash ~ '^[0-9a-f]{64}$'
        ),


    CONSTRAINT chk_issuance_intent_payload_type
        CHECK (
            jsonb_typeof(issuance_payload) = 'object'
        ),


    -- Financial values must be finite, exact-scale (0..2), and bounded.
    -- Unrestricted NUMERIC prevents silent typmod rounding before CHECKs.

    CONSTRAINT chk_issuance_grand_total_exact_precision
        CHECK (
            grand_total <> 'NaN'::numeric
            AND grand_total <> 'Infinity'::numeric
            AND grand_total <> '-Infinity'::numeric
            AND scale(grand_total) BETWEEN 0 AND 2
            AND grand_total >= 0.00
            AND grand_total <= 9999999999.99
        ),


    CONSTRAINT chk_issuance_initial_payment_exact_precision
        CHECK (
            initial_payment_amount <> 'NaN'::numeric
            AND initial_payment_amount <> 'Infinity'::numeric
            AND initial_payment_amount <> '-Infinity'::numeric
            AND scale(initial_payment_amount) BETWEEN 0 AND 2
            AND initial_payment_amount >= 0.00
            AND initial_payment_amount <= grand_total
        ),


    -- Cash tendered requires a positive initial payment.

    CONSTRAINT chk_issuance_cash_tendered_exact_precision
        CHECK (
            initial_cash_tendered IS NULL
            OR
            (
                initial_payment_amount > 0.00
                AND initial_cash_tendered <> 'NaN'::numeric
                AND initial_cash_tendered <> 'Infinity'::numeric
                AND initial_cash_tendered <> '-Infinity'::numeric
                AND scale(initial_cash_tendered) BETWEEN 0 AND 2
                AND initial_cash_tendered
                    >= initial_payment_amount
                AND initial_cash_tendered
                    <= 9999999999.99
            )
        ),


    CONSTRAINT chk_issuance_initial_payment_notes_length
        CHECK (
            initial_payment_notes IS NULL
            OR length(initial_payment_notes) <= 500
        ),


    CONSTRAINT chk_issuance_intent_revision
        CHECK (
            revision >= 1
        ),


    CONSTRAINT chk_issuance_intent_status
        CHECK (
            status IN (
                'DRAFT',
                'READY',
                'COMMITTED',
                'CANCELLED'
            )
        ),


    CONSTRAINT chk_issuance_intent_ready_at
        CHECK (
            (
                status = 'DRAFT'
                AND ready_at IS NULL
            )
            OR
            (
                status IN ('READY', 'COMMITTED')
                AND ready_at IS NOT NULL
            )
            OR status = 'CANCELLED'
        ),


    -- Committed records require permanent invoice linkage.
    -- Non-committed records cannot claim committed resources.

    CONSTRAINT chk_issuance_intent_commit_metadata
        CHECK (
            (
                status = 'COMMITTED'

                AND committed_invoice_id IS NOT NULL
                AND committed_by_user_id IS NOT NULL
                AND committed_at IS NOT NULL

                AND
                (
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
        ),


    CONSTRAINT chk_issuance_intent_receiver_reason
        CHECK (
            receiver_confirmation_reason IS NULL
            OR length(trim(receiver_confirmation_reason))
                BETWEEN 5 AND 500
        ),


    -- READY cancellation requires explicit cash resolution.

    CONSTRAINT chk_issuance_intent_cash_decision
        CHECK (
            cash_reconciliation_decision IS NULL
            OR cash_reconciliation_decision IN (
                'NOT_COLLECTED',
                'RETURNED_TO_CUSTOMER'
            )
        ),


    CONSTRAINT chk_issuance_intent_cancellation
        CHECK (
            (
                status = 'CANCELLED'

                AND cancelled_by_user_id IS NOT NULL
                AND cancelled_at IS NOT NULL
                AND cancellation_reason IS NOT NULL

                AND length(trim(cancellation_reason))
                    BETWEEN 5 AND 500

                AND
                (
                    (
                        (
                            ready_at IS NULL
                            OR initial_payment_amount = 0.00
                        )
                        AND cash_reconciliation_decision IS NULL
                    )
                    OR
                    (
                        ready_at IS NOT NULL
                        AND initial_payment_amount > 0.00
                        AND cash_reconciliation_decision IS NOT NULL
                        AND cash_reconciliation_decision IN (
                            'NOT_COLLECTED',
                            'RETURNED_TO_CUSTOMER'
                        )
                    )
                )
            )
            OR
            (
                status <> 'CANCELLED'

                AND cancelled_by_user_id IS NULL
                AND cancelled_at IS NULL
                AND cancellation_reason IS NULL
                AND cash_reconciliation_decision IS NULL
            )
        )

);


-- Permanent reverse relationship.
-- Existing historical invoices retain NULL linkage.

ALTER TABLE public.invoices
    ADD COLUMN invoice_issuance_intent_id UUID NULL
        REFERENCES public.invoice_issuance_intents(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT;

ALTER TABLE public.invoices
    ADD CONSTRAINT uq_invoice_issuance_intent
    UNIQUE (invoice_issuance_intent_id);


-- Recovery and discovery indexes.

CREATE INDEX idx_issuance_intents_creator_status
    ON public.invoice_issuance_intents (
        created_by_user_id,
        status,
        updated_at DESC
    );

CREATE INDEX idx_issuance_intents_customer_unresolved
    ON public.invoice_issuance_intents (
        customer_id,
        created_at DESC
    )
    WHERE status IN ('DRAFT', 'READY');

CREATE INDEX idx_issuance_intents_aged_ready
    ON public.invoice_issuance_intents (
        ready_at ASC
    )
    WHERE status = 'READY';

CREATE INDEX idx_issuance_intents_recent_committed
    ON public.invoice_issuance_intents (
        created_by_user_id,
        committed_at DESC
    )
    WHERE status = 'COMMITTED';


-- Fail-closed security configuration.
-- Runtime policies and grants will be added later.

ALTER TABLE public.invoice_issuance_intents
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.invoice_issuance_intents
    FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.invoice_issuance_intents
FROM PUBLIC;

-- Internal transaction-local commit guard for Section 8D.
-- Restore-safe: UNLOGGED + keyed by (intent_id, xact_id, tx_start, backend_pid)
-- and inaccessible to runtime roles (only SECURITY DEFINER triggers read/write it).
CREATE UNLOGGED TABLE public.tx_issuance_commit_guards (
    intent_id UUID NOT NULL,
    xact_id xid8 NOT NULL,
    tx_start TIMESTAMPTZ NOT NULL,
    backend_pid INTEGER NOT NULL,
    PRIMARY KEY (intent_id, xact_id, tx_start, backend_pid)
);

ALTER TABLE public.tx_issuance_commit_guards
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.tx_issuance_commit_guards
    FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.tx_issuance_commit_guards
FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'npr_app_user') THEN
        REVOKE ALL ON TABLE public.tx_issuance_commit_guards FROM npr_app_user;
    END IF;
END
$$;

-- Allow only the table owner (e.g. SECURITY DEFINER trigger owner, even when
-- NOSUPERUSER NOBYPASSRLS) to access internal guard rows under FORCE RLS.
CREATE POLICY tx_issuance_commit_guards_owner_only
    ON public.tx_issuance_commit_guards
    FOR ALL
    USING (
        EXISTS (
            SELECT 1
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = 'tx_issuance_commit_guards'
              AND c.relowner = (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER)
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = 'tx_issuance_commit_guards'
              AND c.relowner = (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER)
        )
    );

CREATE POLICY issuance_intents_owner_only
    ON public.invoice_issuance_intents
    FOR ALL
    USING (
        EXISTS (
            SELECT 1
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = 'invoice_issuance_intents'
              AND c.relowner = (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER)
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = 'invoice_issuance_intents'
              AND c.relowner = (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER)
        )
    );

CREATE POLICY payment_intents_owner_only
    ON public.payment_intents
    FOR ALL
    USING (
        EXISTS (
            SELECT 1
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = 'payment_intents'
              AND c.relowner = (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER)
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = 'payment_intents'
              AND c.relowner = (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER)
        )
    );

CREATE POLICY collection_batches_owner_only
    ON public.collection_batches
    FOR ALL
    USING (
        EXISTS (
            SELECT 1
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = 'collection_batches'
              AND c.relowner = (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER)
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = 'collection_batches'
              AND c.relowner = (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER)
        )
    );

-- =============================================================================
-- SECTION 5: Exact Financial Payload Validation
-- =============================================================================

-- Validate decimal precision BEFORE applying a NUMERIC typmod.
-- Prevent silent rounding of invalid financial input.

CREATE FUNCTION public.validate_issuance_decimal(
    p_value JSONB,
    p_scale INTEGER,
    p_min NUMERIC,
    p_max NUMERIC,
    p_field TEXT
)
RETURNS NUMERIC
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_text TEXT;
    v_value NUMERIC;
    v_pattern TEXT;
BEGIN

    IF p_value IS NULL
       OR jsonb_typeof(p_value) NOT IN ('string', 'number') THEN

        RAISE EXCEPTION
            '% must be a valid decimal value', p_field
            USING ERRCODE = '23514';

    END IF;


    IF p_scale IS NULL
       OR p_scale NOT BETWEEN 0 AND 3 THEN

        RAISE EXCEPTION
            'Unsupported decimal scale'
            USING ERRCODE = '23514';

    END IF;


    v_text := p_value #>> '{}';

    IF p_scale = 0 THEN
        v_pattern := '^[0-9]+$';
    ELSE
        v_pattern :=
            '^[0-9]+(\.[0-9]{1,'
            || p_scale::TEXT
            || '})?$';
    END IF;


    IF v_text IS NULL
       OR length(v_text) > 32
       OR v_text !~ v_pattern THEN

        RAISE EXCEPTION
            '% has invalid decimal format or precision',
            p_field
            USING ERRCODE = '23514';

    END IF;


    v_value := v_text::NUMERIC;


    IF v_value < p_min OR v_value > p_max THEN

        RAISE EXCEPTION
            '% is outside the permitted range',
            p_field
            USING ERRCODE = '23514';

    END IF;


    RETURN v_value;

END;
$$;


-- Validate existing/new customer payload structure.
-- No customer is created by this validation function.

CREATE FUNCTION public.validate_issuance_customer_payload(
    p_customer_id BIGINT,
    p_new_customer JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN

    IF p_customer_id IS NOT NULL THEN

        IF p_new_customer IS NOT NULL THEN

            RAISE EXCEPTION
                'Existing and new customer sources cannot coexist'
                USING ERRCODE = '23514';

        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM public.customers
            WHERE id = p_customer_id
        ) THEN

            RAISE EXCEPTION
                'Selected customer does not exist'
                USING ERRCODE = '23514';

        END IF;

        RETURN;

    END IF;


    IF p_new_customer IS NULL
       OR jsonb_typeof(p_new_customer)
            IS DISTINCT FROM 'object' THEN

        RAISE EXCEPTION
            'New customer details are required'
            USING ERRCODE = '23514';

    END IF;


    IF NOT (
        p_new_customer ?& ARRAY[
            'name',
            'phone',
            'location'
        ]
    ) THEN

        RAISE EXCEPTION
            'New customer requires name, phone and location'
            USING ERRCODE = '23514';

    END IF;


    IF EXISTS (
        SELECT 1
        FROM jsonb_object_keys(p_new_customer) AS k(key)
        WHERE k.key NOT IN (
            'name',
            'phone',
            'location',
            'notes'
        )
    ) THEN

        RAISE EXCEPTION
            'Unknown new customer payload field'
            USING ERRCODE = '23514';

    END IF;


    IF jsonb_typeof(p_new_customer -> 'name')
           IS DISTINCT FROM 'string'

       OR jsonb_typeof(p_new_customer -> 'phone')
           IS DISTINCT FROM 'string'

       OR jsonb_typeof(p_new_customer -> 'location')
           IS DISTINCT FROM 'string' THEN

        RAISE EXCEPTION
            'Customer identity fields must be strings'
            USING ERRCODE = '23514';

    END IF;


    IF length(trim(p_new_customer ->> 'name'))
            NOT BETWEEN 2 AND 150

       OR length(trim(p_new_customer ->> 'phone'))
            NOT BETWEEN 7 AND 20

       OR length(trim(p_new_customer ->> 'location'))
            NOT BETWEEN 2 AND 255 THEN

        RAISE EXCEPTION
            'Invalid new customer identity details'
            USING ERRCODE = '23514';

    END IF;


    IF p_new_customer ? 'notes'
       AND jsonb_typeof(p_new_customer -> 'notes')
            NOT IN ('string', 'null') THEN

        RAISE EXCEPTION
            'Customer notes must be a string or null'
            USING ERRCODE = '23514';

    END IF;

END;
$$;


-- Validate the complete confirmed commercial payload.
-- Does not insert invoices, customers or payments.

CREATE FUNCTION public.validate_invoice_issuance_payload_jsonb(
    p_payload JSONB,
    p_grand_total NUMERIC
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_item JSONB;

    v_material_id INTEGER;
    v_material_name TEXT;
    v_vehicle_category TEXT;
    v_pricing_unit TEXT;

    v_quantity NUMERIC;
    v_unit_price NUMERIC;
    v_line_total NUMERIC;

    v_has_transport BOOLEAN;
    v_transport_fee NUMERIC;

    v_subtotal NUMERIC := 0.00;

    v_mat RECORD;

BEGIN

    IF p_payload IS NULL
       OR jsonb_typeof(p_payload)
            IS DISTINCT FROM 'object' THEN

        RAISE EXCEPTION
            'Invoice issuance payload must be an object'
            USING ERRCODE = '23514';

    END IF;


    IF NOT (
        p_payload ?& ARRAY[
            'items',
            'hasTransport',
            'transportFee',
            'remarks'
        ]
    ) THEN

        RAISE EXCEPTION
            'Invoice issuance payload is incomplete'
            USING ERRCODE = '23514';

    END IF;


    IF EXISTS (
        SELECT 1
        FROM jsonb_object_keys(p_payload) AS k(key)
        WHERE k.key NOT IN (
            'items',
            'hasTransport',
            'transportFee',
            'remarks'
        )
    ) THEN

        RAISE EXCEPTION
            'Unknown invoice issuance payload field'
            USING ERRCODE = '23514';

    END IF;


    IF jsonb_typeof(p_payload -> 'items')
            IS DISTINCT FROM 'array' THEN

        RAISE EXCEPTION
            'Invoice items must be an array'
            USING ERRCODE = '23514';

    END IF;


    IF jsonb_array_length(p_payload -> 'items')
            NOT BETWEEN 1 AND 50 THEN

        RAISE EXCEPTION
            'Invoice must contain between 1 and 50 items'
            USING ERRCODE = '23514';

    END IF;


    IF jsonb_typeof(p_payload -> 'hasTransport')
            IS DISTINCT FROM 'boolean' THEN

        RAISE EXCEPTION
            'hasTransport must be boolean'
            USING ERRCODE = '23514';

    END IF;


    v_has_transport :=
        (p_payload ->> 'hasTransport')::BOOLEAN;


    v_transport_fee :=
        public.validate_issuance_decimal(
            p_payload -> 'transportFee',
            2,
            0.00,
            9999999999.99,
            'Transport fee'
        );


    IF NOT v_has_transport
       AND v_transport_fee <> 0.00 THEN

        RAISE EXCEPTION
            'Transport fee must be zero without transport'
            USING ERRCODE = '23514';

    END IF;


    IF jsonb_typeof(p_payload -> 'remarks')
            NOT IN ('string', 'null') THEN

        RAISE EXCEPTION
            'Invoice remarks must be a string or null'
            USING ERRCODE = '23514';

    END IF;


    FOR v_item IN
        SELECT value
        FROM jsonb_array_elements(
            p_payload -> 'items'
        )
    LOOP

        IF jsonb_typeof(v_item)
                IS DISTINCT FROM 'object' THEN

            RAISE EXCEPTION
                'Each invoice item must be an object'
                USING ERRCODE = '23514';

        END IF;


        IF NOT (
            v_item ?& ARRAY[
                'materialId',
                'materialName',
                'vehicleCategory',
                'pricingUnit',
                'quantity',
                'unitPrice',
                'lineTotal'
            ]
        ) THEN

            RAISE EXCEPTION
                'Invoice item payload is incomplete'
                USING ERRCODE = '23514';

        END IF;


        IF EXISTS (
            SELECT 1
            FROM jsonb_object_keys(v_item) AS k(key)
            WHERE k.key NOT IN (
                'materialId',
                'materialName',
                'vehicleCategory',
                'pricingUnit',
                'quantity',
                'unitPrice',
                'lineTotal'
            )
        ) THEN

            RAISE EXCEPTION
                'Unknown invoice item payload field'
                USING ERRCODE = '23514';

        END IF;


        v_material_id :=
            public.validate_issuance_decimal(
                v_item -> 'materialId',
                0,
                1,
                2147483647,
                'Material ID'
            )::INTEGER;


        IF jsonb_typeof(v_item -> 'materialName')
                IS DISTINCT FROM 'string' THEN

            RAISE EXCEPTION
                'Material name must be a string'
                USING ERRCODE = '23514';

        END IF;


        v_material_name :=
            v_item ->> 'materialName';


        IF length(trim(v_material_name))
                NOT BETWEEN 1 AND 100 THEN

            RAISE EXCEPTION
                'Invalid material name snapshot'
                USING ERRCODE = '23514';

        END IF;


        v_vehicle_category :=
            v_item ->> 'vehicleCategory';

        v_pricing_unit :=
            v_item ->> 'pricingUnit';


        IF v_vehicle_category IS NULL
           OR v_vehicle_category NOT IN (
               'TRACTOR',
               'TIPPER'
           ) THEN

            RAISE EXCEPTION
                'Invalid invoice item vehicle category'
                USING ERRCODE = '23514';

        END IF;


        IF v_pricing_unit IS NULL
           OR v_pricing_unit NOT IN (
               'FT3',
               'LOAD'
           ) THEN

            RAISE EXCEPTION
                'Invalid invoice item pricing unit'
                USING ERRCODE = '23514';

        END IF;


        SELECT
            id,
            pricing_type
        INTO v_mat
        FROM public.materials
        WHERE id = v_material_id;


        IF NOT FOUND THEN

            RAISE EXCEPTION
                'Material % does not exist',
                v_material_id
                USING ERRCODE = '23514';

        END IF;


        IF v_mat.pricing_type = 'FIXED' THEN

            IF v_pricing_unit
                    IS DISTINCT FROM 'LOAD' THEN

                RAISE EXCEPTION
                    'Fixed-price material requires LOAD pricing'
                    USING ERRCODE = '23514';

            END IF;


            v_quantity :=
                public.validate_issuance_decimal(
                    v_item -> 'quantity',
                    2,
                    0.01,
                    100.00,
                    'Load quantity'
                );

        ELSIF v_mat.pricing_type = 'VARIABLE' THEN

            IF v_pricing_unit
                    IS DISTINCT FROM 'FT3' THEN

                RAISE EXCEPTION
                    'Variable material requires FT3 pricing'
                    USING ERRCODE = '23514';

            END IF;


            v_quantity :=
                public.validate_issuance_decimal(
                    v_item -> 'quantity',
                    3,
                    0.001,
                    100000.000,
                    'Variable material quantity'
                );

        ELSE

            RAISE EXCEPTION
                'Unsupported material pricing classification'
                USING ERRCODE = '23514';

        END IF;


        v_unit_price :=
            public.validate_issuance_decimal(
                v_item -> 'unitPrice',
                2,
                0.01,
                9999999999.99,
                'Unit price'
            );


        v_line_total :=
            public.validate_issuance_decimal(
                v_item -> 'lineTotal',
                2,
                0.00,
                9999999999.99,
                'Line total'
            );


        IF v_line_total IS DISTINCT FROM
            ROUND(v_quantity * v_unit_price, 2) THEN

            RAISE EXCEPTION
                'Incorrect line total for material %',
                v_material_id
                USING ERRCODE = '23514';

        END IF;


        v_subtotal := v_subtotal + v_line_total;


        IF v_subtotal > 9999999999.99 THEN

            RAISE EXCEPTION
                'Invoice subtotal exceeds monetary limit'
                USING ERRCODE = '23514';

        END IF;

    END LOOP;


    IF p_grand_total IS NULL
       OR p_grand_total = 'NaN'::NUMERIC
       OR p_grand_total = 'Infinity'::NUMERIC
       OR p_grand_total = '-Infinity'::NUMERIC
       OR p_grand_total < 0.00
       OR p_grand_total > 9999999999.99
       OR p_grand_total <> ROUND(p_grand_total, 2)
       OR p_grand_total IS DISTINCT FROM
            (v_subtotal + v_transport_fee) THEN

        RAISE EXCEPTION
            'Invoice grand total does not match validated items and transport'
            USING ERRCODE = '23514';

    END IF;

END;
$$;


-- Prevent direct public access to internal validators.

REVOKE ALL ON FUNCTION
    public.validate_issuance_decimal(
        JSONB, INTEGER, NUMERIC, NUMERIC, TEXT
    )
FROM PUBLIC;

REVOKE ALL ON FUNCTION
    public.validate_issuance_customer_payload(
        BIGINT, JSONB
    )
FROM PUBLIC;

REVOKE ALL ON FUNCTION
    public.validate_invoice_issuance_payload_jsonb(
        JSONB, NUMERIC
    )
FROM PUBLIC;


DO $$
DECLARE
    v_role TEXT;
BEGIN

    FOREACH v_role IN ARRAY
        ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.pg_roles
            WHERE rolname = v_role
        ) THEN

            EXECUTE format(
                'REVOKE ALL ON FUNCTION
                 public.validate_issuance_decimal(
                     JSONB, INTEGER, NUMERIC, NUMERIC, TEXT
                 ) FROM %I',
                v_role
            );

            EXECUTE format(
                'REVOKE ALL ON FUNCTION
                 public.validate_issuance_customer_payload(
                     BIGINT, JSONB
                 ) FROM %I',
                v_role
            );

            EXECUTE format(
                'REVOKE ALL ON FUNCTION
                 public.validate_invoice_issuance_payload_jsonb(
                     JSONB, NUMERIC
                 ) FROM %I',
                v_role
            );

        END IF;

    END LOOP;

END;
$$;


-- =============================================================================
-- SECTION 6A: Invoice Issuance Intent Lifecycle
-- =============================================================================

CREATE FUNCTION public.enforce_invoice_issuance_intent_lifecycle()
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


                SELECT role, is_active
                INTO v_receiver_role, v_receiver_active
                FROM public.users
                WHERE id = NEW.cash_receiver_user_id;


                IF NOT FOUND
                   OR v_receiver_role NOT IN ('OWNER', 'CASHIER') THEN

                    RAISE EXCEPTION
                        'Valid physical cash receiver is required';

                END IF;


                IF v_actor_role = 'CASHIER' THEN


                    IF NEW.cash_receiver_user_id
                            IS DISTINCT FROM NEW.committed_by_user_id

                       OR NEW.cash_receiver_user_id
                            IS DISTINCT FROM OLD.created_by_user_id

                       OR v_receiver_active IS NOT TRUE THEN

                        RAISE EXCEPTION
                            'Cashier must submit and receive cash for own issuance intent';

                    END IF;


                ELSE


                    IF NEW.cash_receiver_user_id
                            IS DISTINCT FROM NEW.committed_by_user_id

                       AND NEW.cash_receiver_user_id
                            IS DISTINCT FROM OLD.created_by_user_id THEN

                        RAISE EXCEPTION
                            'OWNER recovery receiver must be OWNER or original creator';

                    END IF;


                    IF NEW.committed_by_user_id
                            IS DISTINCT FROM OLD.created_by_user_id

                       OR NEW.cash_receiver_user_id
                            IS DISTINCT FROM NEW.committed_by_user_id THEN


                        IF NEW.receiver_confirmation_reason IS NULL

                           OR length(
                               trim(NEW.receiver_confirmation_reason)
                           ) NOT BETWEEN 5 AND 500 THEN

                            RAISE EXCEPTION
                                'OWNER recovery requires explicit receiver confirmation';

                        END IF;


                    END IF;

                END IF;


                IF NEW.committed_payment_id IS NULL THEN

                    RAISE EXCEPTION
                        'Positive initial payment requires committed payment linkage';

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


CREATE TRIGGER trg_invoice_issuance_intent_lifecycle
    BEFORE INSERT OR UPDATE OR DELETE
    ON public.invoice_issuance_intents
    FOR EACH ROW
    EXECUTE FUNCTION
        public.enforce_invoice_issuance_intent_lifecycle();


REVOKE ALL ON FUNCTION
    public.enforce_invoice_issuance_intent_lifecycle()
FROM PUBLIC;


DO $$
DECLARE
    v_role TEXT;
BEGIN

    FOREACH v_role IN ARRAY
        ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.pg_roles
            WHERE rolname = v_role
        ) THEN

            EXECUTE format(
                'REVOKE ALL ON FUNCTION
                 public.enforce_invoice_issuance_intent_lifecycle()
                 FROM %I',
                v_role
            );

        END IF;

    END LOOP;

END;
$$;

-- =============================================================================
-- SECTION 6B: Exact Invoice and Initial Payment Commit Integrity
-- =============================================================================


-- 1. Protect the permanent invoice-to-intent relationship.

CREATE FUNCTION public.enforce_invoice_issuance_link()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_intent public.invoice_issuance_intents%ROWTYPE;
BEGIN

    IF TG_OP = 'UPDATE' THEN

        IF NEW.invoice_issuance_intent_id
            IS DISTINCT FROM OLD.invoice_issuance_intent_id THEN

            RAISE EXCEPTION
                'Invoice issuance intent linkage is permanently immutable'
                USING ERRCODE = '23514';

        END IF;

        RETURN NEW;

    END IF;


    -- Legacy invoice path remains temporarily compatible.
    -- Backend cutover enforcement will be implemented separately.

    IF NEW.invoice_issuance_intent_id IS NULL THEN

        RETURN NEW;

    END IF;


    SELECT *
    INTO v_intent
    FROM public.invoice_issuance_intents
    WHERE id = NEW.invoice_issuance_intent_id
    FOR UPDATE;


    IF NOT FOUND
       OR v_intent.status IS DISTINCT FROM 'READY' THEN

        RAISE EXCEPTION
            'Linked invoice requires a READY issuance intent'
            USING ERRCODE = '23514';

    END IF;


    IF NEW.status IS DISTINCT FROM 'DRAFT' THEN

        RAISE EXCEPTION
            'Linked invoice must begin as DRAFT';

    END IF;


    IF v_intent.customer_id IS NOT NULL
       AND NEW.customer_id
            IS DISTINCT FROM v_intent.customer_id THEN

        RAISE EXCEPTION
            'Invoice customer does not match issuance intent';

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER trg_invoice_issuance_link
    BEFORE INSERT OR UPDATE
    ON public.invoices
    FOR EACH ROW
    EXECUTE FUNCTION
        public.enforce_invoice_issuance_link();



-- 2. Restrict payment inserts during initial invoice issuance.
-- Ordinary later outstanding payments remain supported.

CREATE FUNCTION public.enforce_issuance_initial_payment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_intent_id UUID;
    v_intent public.invoice_issuance_intents%ROWTYPE;
    v_expected_key TEXT;
BEGIN

    SELECT invoice_issuance_intent_id
    INTO v_intent_id
    FROM public.invoices
    WHERE id = NEW.invoice_id;


    IF v_intent_id IS NULL THEN

        RETURN NEW;

    END IF;


    SELECT *
    INTO v_intent
    FROM public.invoice_issuance_intents
    WHERE id = v_intent_id;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Invoice issuance intent is missing';

    END IF;


    -- After successful issuance in a PRIOR transaction, normal collection
    -- and outstanding payment rules continue to apply.
    -- Same-transaction additional payments after SET CONSTRAINTS IMMEDIATE
    -- are strictly forbidden.

    IF v_intent.status = 'COMMITTED' THEN

        IF EXISTS (
            SELECT 1
            FROM public.tx_issuance_commit_guards g
            WHERE g.intent_id = v_intent.id
              AND g.xact_id = pg_current_xact_id()
              AND g.tx_start = NOW()
              AND g.backend_pid = pg_backend_pid()
        ) THEN
            RAISE EXCEPTION
                'Cannot insert additional payment during the same invoice issuance transaction'
                USING ERRCODE = '23514';
        END IF;

        RETURN NEW;

    END IF;


    IF v_intent.status IS DISTINCT FROM 'READY' THEN

        RAISE EXCEPTION
            'Initial payment requires a READY issuance intent';

    END IF;


    IF v_intent.initial_payment_amount <= 0.00 THEN

        RAISE EXCEPTION
            'Zero-payment issuance cannot create an initial payment';

    END IF;


    -- Permanent deterministic initial receipt identity.

    v_expected_key := encode(
        sha256(
            convert_to(
                'issuance-initpay:' || v_intent.id::TEXT,
                'UTF8'
            )
        ),
        'hex'
    );


    IF NEW.idempotency_key
            IS DISTINCT FROM v_expected_key

       OR NEW.amount
            IS DISTINCT FROM v_intent.initial_payment_amount

       OR NEW.collection_batch_id IS NOT NULL THEN

        RAISE EXCEPTION
            'Initial payment does not match confirmed issuance identity'
            USING ERRCODE = '23514';

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER trg_payments_02_issuance_initial_payment
    BEFORE INSERT
    ON public.payments
    FOR EACH ROW
    EXECUTE FUNCTION
        public.enforce_issuance_initial_payment();



-- 3. Verify exact financial records at transaction commit.

CREATE FUNCTION public.verify_invoice_issuance_commit()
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

    -- Read final persisted state, not only the queued
    -- trigger event's original row image.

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


    -- Validate existing or newly created customer.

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


    -- Derive commercial header values from confirmed items.

    SELECT
        CASE
            WHEN COUNT(
                DISTINCT item ->> 'vehicleCategory'
            ) = 1

            THEN MIN(item ->> 'vehicleCategory')

            ELSE 'MIXED'
        END,

        CASE
            WHEN COUNT(
                DISTINCT item ->> 'pricingUnit'
            ) > 1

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


    -- Exact invoice header matching.

    IF v_invoice.grand_total
            IS DISTINCT FROM v_intent.grand_total

       OR v_invoice.subtotal
            IS DISTINCT FROM v_expected_subtotal

       OR v_invoice.has_transport IS DISTINCT FROM
            (
                v_intent.issuance_payload
                    ->> 'hasTransport'
            )::BOOLEAN

       OR v_invoice.transport_fee IS DISTINCT FROM
            (
                v_intent.issuance_payload
                    ->> 'transportFee'
            )::NUMERIC

       OR v_invoice.invoice_remarks IS DISTINCT FROM
            NULLIF(
                trim(
                    v_intent.issuance_payload
                        ->> 'remarks'
                ),
                ''
            )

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


    -- Exact line-item comparison.
    -- EXCEPT ALL preserves duplicate row multiplicity.

    IF EXISTS (

        SELECT
            (item ->> 'materialId')::INTEGER,
            item ->> 'materialName',
            (item ->> 'quantity')::NUMERIC,
            (item ->> 'unitPrice')::NUMERIC,
            (item ->> 'lineTotal')::NUMERIC,

            CASE
                WHEN item ->> 'pricingUnit' = 'LOAD'
                THEN 'LOAD'
                ELSE 'ft³'
            END,

            item ->> 'vehicleCategory'

        FROM jsonb_array_elements(
            v_intent.issuance_payload -> 'items'
        ) AS x(item)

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
                WHEN item ->> 'pricingUnit' = 'LOAD'
                THEN 'LOAD'
                ELSE 'ft³'
            END,

            item ->> 'vehicleCategory'

        FROM jsonb_array_elements(
            v_intent.issuance_payload -> 'items'
        ) AS x(item)

    ) THEN

        RAISE EXCEPTION
            'Committed invoice items differ from confirmed issuance payload'
            USING ERRCODE = '23514';

    END IF;


    -- Verify initial payment identity and exact amount.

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
        sha256(
            convert_to(
                'issuance-initpay:' || v_intent.id::TEXT,
                'UTF8'
            )
        ),
        'hex'
    );


    v_expected_change :=
        CASE
            WHEN v_intent.initial_cash_tendered IS NULL
            THEN NULL

            ELSE v_intent.initial_cash_tendered
                 - v_intent.initial_payment_amount
        END;


    v_expected_notes := COALESCE(
        NULLIF(trim(v_intent.initial_payment_notes), ''),
        'Initial cash payment at invoice issue'
    );


    IF v_payment.invoice_id
            IS DISTINCT FROM v_invoice.id

       OR v_payment.idempotency_key
            IS DISTINCT FROM v_expected_key

       OR v_payment.amount
            IS DISTINCT FROM v_intent.initial_payment_amount

       OR v_payment.payment_method
            IS DISTINCT FROM 'CASH'

       OR v_payment.cashier_user_id
            IS DISTINCT FROM v_intent.cash_receiver_user_id

       OR v_payment.collection_batch_id IS NOT NULL

       OR v_payment.cash_tendered
            IS DISTINCT FROM v_intent.initial_cash_tendered

       OR v_payment.change_returned
            IS DISTINCT FROM v_expected_change

       OR v_payment.notes
            IS DISTINCT FROM v_expected_notes

       OR v_payment.previous_balance_snapshot
            IS DISTINCT FROM v_intent.grand_total

       OR v_payment.effective_invoice_liability_snapshot
            IS DISTINCT FROM v_intent.grand_total

       OR v_payment.resulting_balance_snapshot
            IS DISTINCT FROM (
                v_intent.grand_total
                - v_intent.initial_payment_amount
            )

       OR v_payment.snapshot_version
            IS DISTINCT FROM 1

       OR v_payment.received_by_name_snapshot IS NULL THEN

        RAISE EXCEPTION
            'Initial payment differs from confirmed issuance payload'
            USING ERRCODE = '23514';

    END IF;


    RETURN NULL;

END;
$$;


CREATE CONSTRAINT TRIGGER trg_verify_invoice_issuance_commit
    AFTER UPDATE
    ON public.invoice_issuance_intents
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW.status = 'COMMITTED')
    EXECUTE FUNCTION
        public.verify_invoice_issuance_commit();



-- 4. Reverse commit verification.
-- Prevent invoices from being committed without their
-- originating intent reaching COMMITTED in the same transaction.

CREATE FUNCTION public.verify_invoice_linked_issuance_intent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_invoice public.invoices%ROWTYPE;
    v_intent public.invoice_issuance_intents%ROWTYPE;
BEGIN

    SELECT *
    INTO v_invoice
    FROM public.invoices
    WHERE id = NEW.id;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Linked invoice disappeared before transaction commit';

    END IF;


    IF v_invoice.invoice_issuance_intent_id IS NULL THEN

        RETURN NULL;

    END IF;


    SELECT *
    INTO v_intent
    FROM public.invoice_issuance_intents
    WHERE id = v_invoice.invoice_issuance_intent_id;


    IF NOT FOUND

       OR v_invoice.status IS DISTINCT FROM 'ISSUED'

       OR v_intent.status IS DISTINCT FROM 'COMMITTED'

       OR v_intent.committed_invoice_id
            IS DISTINCT FROM v_invoice.id THEN

        RAISE EXCEPTION
            'Linked invoice cannot commit without matching COMMITTED issuance intent'
            USING ERRCODE = '23514';

    END IF;


    RETURN NULL;

END;
$$;


-- INSERT-only deferred verification intentionally avoids
-- re-validating the original issuance when an invoice is
-- legitimately cancelled by a later financial transaction.

CREATE CONSTRAINT TRIGGER trg_verify_invoice_linked_issuance
    AFTER INSERT
    ON public.invoices
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW.invoice_issuance_intent_id IS NOT NULL)
    EXECUTE FUNCTION
        public.verify_invoice_linked_issuance_intent();



-- 5. Restrict access to internal trigger functions.

REVOKE ALL ON FUNCTION
    public.enforce_invoice_issuance_link()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
    public.enforce_issuance_initial_payment()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
    public.verify_invoice_issuance_commit()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
    public.verify_invoice_linked_issuance_intent()
FROM PUBLIC;


DO $$
DECLARE
    v_role TEXT;
    v_function TEXT;
BEGIN

    FOREACH v_role IN ARRAY
        ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.pg_roles
            WHERE rolname = v_role
        ) THEN

            FOREACH v_function IN ARRAY ARRAY[
                'enforce_invoice_issuance_link',
                'enforce_issuance_initial_payment',
                'verify_invoice_issuance_commit',
                'verify_invoice_linked_issuance_intent'
            ]
            LOOP

                EXECUTE format(
                    'REVOKE ALL ON FUNCTION public.%I() FROM %I',
                    v_function,
                    v_role
                );

            END LOOP;

        END IF;

    END LOOP;

END;
$$;

-- =============================================================================
-- SECTION 7A: Historical Data Preflight, RLS and Runtime Permissions
-- =============================================================================


-- 1. Historical payment intent cancellation preflight.
-- Never invent missing cash reconciliation decisions.
-- Abort migration if unsafe historical records are detected.

DO $$
DECLARE
    v_invalid_count BIGINT;
BEGIN

    SELECT COUNT(*)
    INTO v_invalid_count
    FROM public.payment_intents
    WHERE status = 'CANCELLED'
      AND ready_at IS NOT NULL
      AND superseded_by_intent_id IS NULL
      AND (
          cash_reconciliation_decision IS NULL
          OR cash_reconciliation_decision NOT IN (
              'NOT_COLLECTED',
              'RETURNED_TO_CUSTOMER'
          )
      );


    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'Migration 025 preflight failed: % historical READY cancellations lack valid cash reconciliation',
            v_invalid_count
            USING ERRCODE = '23514';

    END IF;


    SELECT COUNT(*)
    INTO v_invalid_count
    FROM public.payment_intents
    WHERE status = 'CANCELLED'
      AND superseded_by_intent_id IS NOT NULL
      AND cash_reconciliation_decision IS NOT NULL;


    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'Migration 025 preflight failed: % superseded intents contain conflicting cash reconciliation metadata',
            v_invalid_count
            USING ERRCODE = '23514';

    END IF;


    SELECT COUNT(*)
    INTO v_invalid_count
    FROM public.payment_intents
    WHERE status = 'CANCELLED'
      AND ready_at IS NULL
      AND (
          cash_reconciliation_decision IS NOT NULL
          OR superseded_by_intent_id IS NOT NULL
      );


    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'Migration 025 preflight failed: % DRAFT cancellations contain invalid terminal metadata',
            v_invalid_count
            USING ERRCODE = '23514';

    END IF;

END;
$$;



-- 2. Strengthen cancellation consistency at table level.
-- Explicit NULL checks prevent SQL three-valued logic
-- from allowing unresolved READY cash cancellations.

ALTER TABLE public.payment_intents
    ADD CONSTRAINT chk_payment_intents_cash_resolution_v2
    CHECK (

        status <> 'CANCELLED'

        OR

        (
            ready_at IS NULL
            AND cash_reconciliation_decision IS NULL
            AND superseded_by_intent_id IS NULL
        )

        OR

        (
            ready_at IS NOT NULL
            AND superseded_by_intent_id IS NULL
            AND cash_reconciliation_decision IS NOT NULL
            AND cash_reconciliation_decision IN (
                'NOT_COLLECTED',
                'RETURNED_TO_CUSTOMER'
            )
        )

        OR

        (
            ready_at IS NOT NULL
            AND superseded_by_intent_id IS NOT NULL
            AND cash_reconciliation_decision IS NULL
        )

    );



-- 3. Enforce row-level security.

ALTER TABLE public.invoice_issuance_intents
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.invoice_issuance_intents
    FORCE ROW LEVEL SECURITY;



-- 4. Remove direct public table privileges.

REVOKE ALL PRIVILEGES
    ON TABLE public.invoice_issuance_intents
    FROM PUBLIC;



-- 5. Revoke access from external application roles.

DO $$
DECLARE
    v_role TEXT;
BEGIN

    FOREACH v_role IN ARRAY
        ARRAY['anon', 'authenticated']
    LOOP

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.pg_roles
            WHERE rolname = v_role
        ) THEN

            EXECUTE format(
                'REVOKE ALL PRIVILEGES
                 ON TABLE public.invoice_issuance_intents
                 FROM %I',
                v_role
            );

        END IF;

    END LOOP;

END;
$$;



-- 6. Configure least-privilege runtime role access.
--
-- This project uses a shared database runtime role.
-- Individual OWNER/CASHIER authorization must also
-- be enforced by the authenticated backend.
--
-- UPDATE policy must allow row locking and legitimate
-- lifecycle transitions. Triggers enforce immutability.

DO $$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'npr_app_user'
    ) THEN


        -- Reject unsafe runtime role configurations.

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.pg_roles
            WHERE rolname = 'npr_app_user'
              AND (
                  rolsuper
                  OR rolbypassrls
                  OR rolcreaterole
                  OR rolcreatedb
                  OR rolinherit
              )
        ) THEN

            RAISE EXCEPTION
                'Unsafe npr_app_user role configuration detected';

        END IF;


        EXECUTE
            'REVOKE ALL PRIVILEGES
             ON TABLE public.invoice_issuance_intents
             FROM npr_app_user';


        EXECUTE
            'GRANT SELECT, INSERT, UPDATE
             ON TABLE public.invoice_issuance_intents
             TO npr_app_user';


        EXECUTE
            'CREATE POLICY issuance_intents_runtime_select
             ON public.invoice_issuance_intents
             FOR SELECT
             TO npr_app_user
             USING (true)';


        EXECUTE
            'CREATE POLICY issuance_intents_runtime_insert
             ON public.invoice_issuance_intents
             FOR INSERT
             TO npr_app_user
             WITH CHECK (status = ''DRAFT'')';


        EXECUTE
            'CREATE POLICY issuance_intents_runtime_update
             ON public.invoice_issuance_intents
             FOR UPDATE
             TO npr_app_user
             USING (true)
             WITH CHECK (status IN (''DRAFT'', ''READY'', ''COMMITTED'', ''CANCELLED''))';


    ELSE

        RAISE NOTICE
            'npr_app_user is absent; issuance intent runtime access remains disabled';

    END IF;

END;
$$;



-- 7. Explicitly protect destructive operations.

DO $$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'npr_app_user'
    ) THEN

        EXECUTE
            'REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER
             ON TABLE public.invoice_issuance_intents
             FROM npr_app_user';

    END IF;

END;
$$;



-- 8. Verify RLS configuration and effective runtime grants.

DO $$
DECLARE
    v_rls_enabled BOOLEAN;
    v_rls_forced BOOLEAN;
BEGIN

    SELECT relrowsecurity, relforcerowsecurity
    INTO v_rls_enabled, v_rls_forced
    FROM pg_catalog.pg_class
    WHERE oid =
        'public.invoice_issuance_intents'::regclass;


    IF v_rls_enabled IS NOT TRUE
       OR v_rls_forced IS NOT TRUE THEN

        RAISE EXCEPTION
            'Issuance intent RLS configuration is incomplete';

    END IF;


    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'npr_app_user'
    ) THEN


        IF NOT has_table_privilege(
            'npr_app_user',
            'public.invoice_issuance_intents',
            'SELECT'
        )

        OR NOT has_table_privilege(
            'npr_app_user',
            'public.invoice_issuance_intents',
            'INSERT'
        )

        OR NOT has_table_privilege(
            'npr_app_user',
            'public.invoice_issuance_intents',
            'UPDATE'
        ) THEN

            RAISE EXCEPTION
                'Required issuance intent runtime privileges are missing';

        END IF;


        IF has_table_privilege(
            'npr_app_user',
            'public.invoice_issuance_intents',
            'DELETE'
        )

        OR has_table_privilege(
            'npr_app_user',
            'public.invoice_issuance_intents',
            'TRUNCATE'
        )

        OR has_table_privilege(
            'npr_app_user',
            'public.invoice_issuance_intents',
            'TRIGGER'
        )

        OR has_table_privilege(
            'npr_app_user',
            'public.invoice_issuance_intents',
            'REFERENCES'
        ) THEN

            RAISE EXCEPTION
                'Unexpected destructive or elevated runtime privileges detected';

        END IF;

    END IF;

END;
$$;

-- =============================================================================
-- SECTION 7B: Remaining Financial Integrity Safeguards
-- =============================================================================


-- 1. Verify the confirmed balance of each collection allocation.

CREATE FUNCTION public.enforce_collection_expected_balance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_intent public.payment_intents%ROWTYPE;
    v_intent_id UUID;

    v_allocation JSONB;
    v_expected_amount NUMERIC;
    v_expected_balance NUMERIC;

BEGIN

    -- Ordinary non-batch payments retain existing rules.

    IF NEW.collection_batch_id IS NULL THEN
        RETURN NEW;
    END IF;


    SELECT payment_intent_id
    INTO v_intent_id
    FROM public.collection_batches
    WHERE id = NEW.collection_batch_id;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Collection batch does not exist'
            USING ERRCODE = '23514';

    END IF;


    SELECT *
    INTO v_intent
    FROM public.payment_intents
    WHERE id = v_intent_id
    FOR UPDATE;


    IF NOT FOUND
       OR v_intent.status IS DISTINCT FROM 'READY' THEN

        RAISE EXCEPTION
            'Collection allocation requires a READY payment intent'
            USING ERRCODE = '23514';

    END IF;


    SELECT item
    INTO v_allocation
    FROM jsonb_array_elements(
        v_intent.planned_allocations
    ) AS x(item)
    WHERE (item ->> 'invoiceId')::BIGINT = NEW.invoice_id;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Payment invoice is absent from confirmed allocation'
            USING ERRCODE = '23514';

    END IF;


    v_expected_amount :=
        (v_allocation ->> 'amount')::NUMERIC;

    v_expected_balance :=
        (v_allocation ->> 'expectedBalanceDue')::NUMERIC;


    IF NEW.amount
            IS DISTINCT FROM v_expected_amount

       OR NEW.previous_balance_snapshot
            IS DISTINCT FROM v_expected_balance

       OR NEW.resulting_balance_snapshot
            IS DISTINCT FROM (
                v_expected_balance - v_expected_amount
            ) THEN

        RAISE EXCEPTION
            'Collection payment does not match confirmed allocation and expected balance'
            USING ERRCODE = '23514';

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER trg_payments_03_collection_expected_balance
    BEFORE INSERT
    ON public.payments
    FOR EACH ROW
    EXECUTE FUNCTION
        public.enforce_collection_expected_balance();



-- 2. Verify authoritative material pricing before
-- inserting an invoice linked to an issuance intent.

CREATE FUNCTION public.verify_issuance_authoritative_prices()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_intent public.invoice_issuance_intents%ROWTYPE;

    v_item JSONB;
    v_material RECORD;

    v_material_id INTEGER;
    v_vehicle TEXT;
    v_pricing_unit TEXT;

    v_current_rate NUMERIC;
    v_confirmed_rate NUMERIC;

BEGIN

    -- Preserve legacy invoice compatibility
    -- until the controlled backend cutover.

    IF NEW.invoice_issuance_intent_id IS NULL THEN
        RETURN NEW;
    END IF;


    SELECT *
    INTO v_intent
    FROM public.invoice_issuance_intents
    WHERE id = NEW.invoice_issuance_intent_id
    FOR UPDATE;


    IF NOT FOUND
       OR v_intent.status IS DISTINCT FROM 'READY' THEN

        RAISE EXCEPTION
            'Authoritative pricing requires a READY issuance intent'
            USING ERRCODE = '23514';

    END IF;


    -- Serialize against material catalog changes.

    PERFORM m.id
    FROM public.materials m
    WHERE m.id IN (

        SELECT DISTINCT
            (item ->> 'materialId')::INTEGER

        FROM jsonb_array_elements(
            v_intent.issuance_payload -> 'items'
        ) AS x(item)

    )
    ORDER BY m.id
    FOR SHARE;


    -- Serialize against vehicle-specific rate changes.

    PERFORM mvp.material_id
    FROM public.material_vehicle_prices mvp
    WHERE EXISTS (

        SELECT 1

        FROM jsonb_array_elements(
            v_intent.issuance_payload -> 'items'
        ) AS x(item)

        WHERE mvp.material_id =
            (item ->> 'materialId')::INTEGER

          AND mvp.vehicle_category =
            item ->> 'vehicleCategory'

    )
    ORDER BY
        mvp.material_id,
        mvp.vehicle_category

    FOR SHARE;


    -- Revalidate each frozen invoice line.

    FOR v_item IN

        SELECT value

        FROM jsonb_array_elements(
            v_intent.issuance_payload -> 'items'
        )

    LOOP

        v_material_id :=
            (v_item ->> 'materialId')::INTEGER;

        v_vehicle :=
            v_item ->> 'vehicleCategory';

        v_pricing_unit :=
            v_item ->> 'pricingUnit';

        v_confirmed_rate :=
            (v_item ->> 'unitPrice')::NUMERIC;


        SELECT
            id,
            name,
            is_active,
            pricing_type,
            fixed_price_initialized

        INTO v_material

        FROM public.materials
        WHERE id = v_material_id;


        IF NOT FOUND
           OR v_material.is_active IS NOT TRUE THEN

            RAISE EXCEPTION
                'Confirmed material % is missing or inactive',
                v_material_id
                USING ERRCODE = '23514';

        END IF;


        IF v_material.name IS DISTINCT FROM
            (v_item ->> 'materialName') THEN

            RAISE EXCEPTION
                'Confirmed material name has changed'
                USING ERRCODE = '23514';

        END IF;


        IF v_material.pricing_type = 'FIXED' THEN

            IF v_material.fixed_price_initialized IS NOT TRUE

               OR v_pricing_unit
                    IS DISTINCT FROM 'LOAD' THEN

                RAISE EXCEPTION
                    'Fixed material pricing is invalid or uninitialized'
                    USING ERRCODE = '23514';

            END IF;


            SELECT price_per_load
            INTO v_current_rate

            FROM public.material_vehicle_prices

            WHERE material_id = v_material_id
              AND vehicle_category = v_vehicle;


        ELSIF v_material.pricing_type = 'VARIABLE' THEN


            IF v_pricing_unit IS DISTINCT FROM 'FT3' THEN

                RAISE EXCEPTION
                    'Variable material requires FT3 pricing'
                    USING ERRCODE = '23514';

            END IF;


            SELECT price_per_ft3
            INTO v_current_rate

            FROM public.material_vehicle_prices

            WHERE material_id = v_material_id
              AND vehicle_category = v_vehicle;


        ELSE

            RAISE EXCEPTION
                'Unsupported material pricing classification'
                USING ERRCODE = '23514';

        END IF;


        IF v_current_rate IS NULL

           OR v_current_rate = 'NaN'::NUMERIC

           OR v_current_rate <= 0.00

           OR v_current_rate > 9999999999.99

           OR v_current_rate
                IS DISTINCT FROM v_confirmed_rate THEN

            RAISE EXCEPTION
                'Confirmed material pricing is stale for material % and vehicle %',
                v_material_id,
                v_vehicle
                USING ERRCODE = '23514';

        END IF;

    END LOOP;


    RETURN NEW;

END;
$$;


CREATE TRIGGER trg_invoice_issuance_pricing_guard
    BEFORE INSERT
    ON public.invoices
    FOR EACH ROW
    EXECUTE FUNCTION
        public.verify_issuance_authoritative_prices();



-- 3. Restrict internal trigger function privileges.

REVOKE ALL ON FUNCTION
    public.enforce_collection_expected_balance()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
    public.verify_issuance_authoritative_prices()
FROM PUBLIC;


DO $$
DECLARE
    v_role TEXT;
    v_function TEXT;
BEGIN

    FOREACH v_role IN ARRAY
        ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP

        IF EXISTS (

            SELECT 1
            FROM pg_catalog.pg_roles
            WHERE rolname = v_role

        ) THEN

            FOREACH v_function IN ARRAY ARRAY[

                'enforce_collection_expected_balance',
                'verify_issuance_authoritative_prices'

            ]
            LOOP

                EXECUTE format(

                    'REVOKE ALL ON FUNCTION public.%I() FROM %I',

                    v_function,
                    v_role

                );

            END LOOP;

        END IF;

    END LOOP;

END;
$$;

-- =============================================================================
-- SECTION 8A: READY Payment Intent Supersession Safety
-- =============================================================================

-- Historical supersession chain preflight (never auto-repair historical data).
DO $$
DECLARE
    v_bad_count BIGINT;
BEGIN
    SELECT COUNT(*) INTO v_bad_count
    FROM public.payment_intents
    WHERE superseded_by_intent_id = id;

    IF v_bad_count > 0 THEN
        RAISE EXCEPTION 'Migration 025 preflight failed: % self-superseding payment_intents detected', v_bad_count
            USING ERRCODE = '23514';
    END IF;

    SELECT COUNT(*) INTO v_bad_count
    FROM (
        SELECT superseded_by_intent_id
        FROM public.payment_intents
        WHERE superseded_by_intent_id IS NOT NULL
        GROUP BY superseded_by_intent_id
        HAVING COUNT(*) > 1
    ) dup;

    IF v_bad_count > 0 THEN
        RAISE EXCEPTION 'Migration 025 preflight failed: % duplicate supersession successor references detected', v_bad_count
            USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        WITH RECURSIVE chain AS (
            SELECT id, superseded_by_intent_id, ARRAY[id] AS path
            FROM public.payment_intents
            WHERE superseded_by_intent_id IS NOT NULL
            UNION ALL
            SELECT p.id, p.superseded_by_intent_id, c.path || p.id
            FROM chain c
            JOIN public.payment_intents p ON p.id = c.superseded_by_intent_id
            WHERE p.superseded_by_intent_id IS NOT NULL
              AND NOT (p.id = ANY(c.path))
        )
        SELECT 1
        FROM chain c
        JOIN public.payment_intents p ON p.id = c.superseded_by_intent_id
        WHERE p.id = ANY(c.path)
    ) THEN
        RAISE EXCEPTION 'Migration 025 preflight failed: cyclic payment_intents supersession chain detected'
            USING ERRCODE = '23514';
    END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_intents_unique_successor
    ON public.payment_intents(superseded_by_intent_id)
    WHERE superseded_by_intent_id IS NOT NULL;


CREATE FUNCTION public.enforce_ready_supersession_safety()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE

    v_successor public.payment_intents%ROWTYPE;

BEGIN

    -- Cancellation reasons must remain bounded.

    IF NEW.status = 'CANCELLED'
       AND (
           NEW.cancellation_reason IS NULL
           OR length(trim(NEW.cancellation_reason))
                NOT BETWEEN 5 AND 500
       ) THEN

        RAISE EXCEPTION
            'Payment intent cancellation reason must contain 5 to 500 characters'
            USING ERRCODE = '23514';

    END IF;


    -- Only inspect READY supersession transitions.

    IF OLD.status IS DISTINCT FROM 'READY'

       OR NEW.status IS DISTINCT FROM 'CANCELLED'

       OR NEW.superseded_by_intent_id IS NULL THEN

        RETURN NEW;

    END IF;


    IF NEW.superseded_by_intent_id = OLD.id THEN

        RAISE EXCEPTION
            'Payment intent cannot supersede itself'
            USING ERRCODE = '23514';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.payment_intents
        WHERE superseded_by_intent_id = NEW.superseded_by_intent_id
          AND id <> OLD.id
    ) THEN
        RAISE EXCEPTION
            'Successor payment intent is already assigned to another superseded intent'
            USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        WITH RECURSIVE walk AS (
            SELECT id, superseded_by_intent_id, ARRAY[OLD.id, id] AS visited
            FROM public.payment_intents
            WHERE id = NEW.superseded_by_intent_id
            UNION ALL
            SELECT p.id, p.superseded_by_intent_id, w.visited || p.id
            FROM walk w
            JOIN public.payment_intents p ON p.id = w.superseded_by_intent_id
            WHERE w.superseded_by_intent_id IS NOT NULL
              AND NOT (p.id = ANY(w.visited))
        )
        SELECT 1 FROM walk WHERE superseded_by_intent_id = OLD.id
    ) THEN
        RAISE EXCEPTION
            'Cyclic payment intent supersession chain is forbidden'
            USING ERRCODE = '23514';
    END IF;


    -- Lock the successor before accepting supersession.

    SELECT *
    INTO v_successor

    FROM public.payment_intents

    WHERE id = NEW.superseded_by_intent_id

    FOR UPDATE;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Successor payment intent does not exist'
            USING ERRCODE = '23514';

    END IF;


    -- Unresolved cash must never be transferred to an
    -- expirable DRAFT payment intent.

    IF v_successor.status IS DISTINCT FROM 'READY'

       OR v_successor.ready_at IS NULL

       OR v_successor.superseded_by_intent_id IS NOT NULL THEN

        RAISE EXCEPTION
            'READY supersession requires a confirmed READY successor'
            USING ERRCODE = '23514';

    END IF;


    -- Preserve the original financial obligation.

    IF v_successor.customer_id
            IS DISTINCT FROM OLD.customer_id

       OR v_successor.created_by_user_id
            IS DISTINCT FROM OLD.created_by_user_id

       OR v_successor.payment_amount
            IS DISTINCT FROM OLD.payment_amount

       OR v_successor.cash_tendered
            IS DISTINCT FROM OLD.cash_tendered THEN

        RAISE EXCEPTION
            'Successor must preserve original customer, creator and cash amounts'
            USING ERRCODE = '23514';

    END IF;


    IF v_successor.initial_request_hash IS NULL THEN

        RAISE EXCEPTION
            'Successor requires a durable creation fingerprint'
            USING ERRCODE = '23514';

    END IF;


    IF NEW.cash_reconciliation_decision IS NOT NULL

       OR NEW.cancellation_reason
            IS DISTINCT FROM 'STALE_PREVIEW_SUPERSEDED' THEN

        RAISE EXCEPTION
            'Invalid READY supersession metadata'
            USING ERRCODE = '23514';

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER trg_payment_intents_01_supersession_safety
    BEFORE UPDATE
    ON public.payment_intents
    FOR EACH ROW
    EXECUTE FUNCTION
        public.enforce_ready_supersession_safety();


REVOKE ALL ON FUNCTION
    public.enforce_ready_supersession_safety()
FROM PUBLIC;


DO $$
DECLARE
    v_role TEXT;
BEGIN

    FOREACH v_role IN ARRAY
        ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP

        IF EXISTS (

            SELECT 1
            FROM pg_catalog.pg_roles
            WHERE rolname = v_role

        ) THEN

            EXECUTE format(
                'REVOKE ALL ON FUNCTION
                 public.enforce_ready_supersession_safety()
                 FROM %I',
                v_role
            );

        END IF;

    END LOOP;

END;
$$;

-- =============================================================================
-- SECTION 8B: New Customer Creation Provenance
-- =============================================================================


-- Historical customers retain NULL provenance.

ALTER TABLE public.customers
    ADD COLUMN created_from_issuance_intent_id UUID NULL
        REFERENCES public.invoice_issuance_intents(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT;


-- One issuance intent may create at most one customer.

ALTER TABLE public.customers
    ADD CONSTRAINT uq_customer_creation_issuance_intent
    UNIQUE (created_from_issuance_intent_id);



-- 1. Validate customer creation and preserve provenance.

CREATE FUNCTION public.enforce_customer_issuance_provenance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE

    v_intent public.invoice_issuance_intents%ROWTYPE;

BEGIN

    -- Existing customer details remain editable in later transactions,
    -- but provenance is permanently immutable and same-TX issuance mutations
    -- after deferred checks are forbidden.

    IF TG_OP = 'UPDATE' THEN

        IF NEW.created_from_issuance_intent_id
            IS DISTINCT FROM OLD.created_from_issuance_intent_id THEN

            RAISE EXCEPTION
                'Customer issuance provenance is permanently immutable'
                USING ERRCODE = '23514';

        END IF;

        IF OLD.created_from_issuance_intent_id IS NOT NULL
           AND (
               NEW.name IS DISTINCT FROM OLD.name
               OR NEW.phone IS DISTINCT FROM OLD.phone
               OR NEW.location IS DISTINCT FROM OLD.location
               OR NEW.notes IS DISTINCT FROM OLD.notes
           ) THEN
            SELECT *
            INTO v_intent
            FROM public.invoice_issuance_intents
            WHERE id = OLD.created_from_issuance_intent_id;

            IF FOUND AND (
                v_intent.status = 'READY'
                OR EXISTS (
                    SELECT 1
                    FROM public.tx_issuance_commit_guards g
                    WHERE g.intent_id = v_intent.id
                      AND g.xact_id = pg_current_xact_id()
                      AND g.tx_start = NOW()
                      AND g.backend_pid = pg_backend_pid()
                )
            ) THEN
                RAISE EXCEPTION
                    'Cannot modify issuance-created customer during the issuance transaction'
                    USING ERRCODE = '23514';
            END IF;
        END IF;

        RETURN NEW;

    END IF;


    -- Preserve ordinary customer registration.

    IF NEW.created_from_issuance_intent_id IS NULL THEN

        RETURN NEW;

    END IF;


    -- Acquire originating issuance intent lock.

    SELECT *
    INTO v_intent

    FROM public.invoice_issuance_intents

    WHERE id = NEW.created_from_issuance_intent_id

    FOR UPDATE;


    IF NOT FOUND

       OR v_intent.status IS DISTINCT FROM 'READY'

       OR v_intent.customer_id IS NOT NULL

       OR v_intent.new_customer_payload IS NULL THEN

        RAISE EXCEPTION
            'Customer creation requires a READY new-customer issuance intent'
            USING ERRCODE = '23514';

    END IF;


    -- Exact confirmed customer payload matching.

    IF NEW.name IS DISTINCT FROM
        trim(v_intent.new_customer_payload ->> 'name')

       OR NEW.phone IS DISTINCT FROM
        trim(v_intent.new_customer_payload ->> 'phone')

       OR NEW.location IS DISTINCT FROM
        trim(v_intent.new_customer_payload ->> 'location')

       OR NEW.notes IS DISTINCT FROM
        NULLIF(
            trim(v_intent.new_customer_payload ->> 'notes'),
            ''
        ) THEN

        RAISE EXCEPTION
            'New customer details differ from confirmed issuance payload'
            USING ERRCODE = '23514';

    END IF;


    NEW.created_at := NOW();

    NEW.updated_at := NOW();


    RETURN NEW;

END;
$$;


CREATE TRIGGER trg_customer_issuance_provenance

    BEFORE INSERT OR UPDATE

    ON public.customers

    FOR EACH ROW

    EXECUTE FUNCTION
        public.enforce_customer_issuance_provenance();



-- 2. Validate that the linked invoice uses the correct
-- customer created by the originating intent.

CREATE FUNCTION public.enforce_invoice_customer_provenance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE

    v_intent public.invoice_issuance_intents%ROWTYPE;

    v_customer public.customers%ROWTYPE;

BEGIN

    -- Legacy invoice creation remains compatible
    -- until controlled backend cutover.

    IF NEW.invoice_issuance_intent_id IS NULL THEN

        RETURN NEW;

    END IF;


    SELECT *
    INTO v_intent

    FROM public.invoice_issuance_intents

    WHERE id = NEW.invoice_issuance_intent_id

    FOR UPDATE;


    IF NOT FOUND

       OR v_intent.status IS DISTINCT FROM 'READY' THEN

        RAISE EXCEPTION
            'Invoice customer validation requires a READY issuance intent'
            USING ERRCODE = '23514';

    END IF;


    -- Lock the customer after the issuance intent.
    -- Preserve customer snapshots during issuance.

    SELECT *
    INTO v_customer

    FROM public.customers

    WHERE id = NEW.customer_id

    FOR SHARE;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Invoice customer does not exist'
            USING ERRCODE = '23514';

    END IF;


    IF v_intent.customer_id IS NOT NULL THEN

        -- Existing customer workflow.

        IF NEW.customer_id
            IS DISTINCT FROM v_intent.customer_id THEN

            RAISE EXCEPTION
                'Existing customer does not match confirmed issuance'
                USING ERRCODE = '23514';

        END IF;

    ELSE

        -- New customer workflow.
        -- Matching customer names alone are insufficient.

        IF v_customer.created_from_issuance_intent_id
            IS DISTINCT FROM v_intent.id THEN

            RAISE EXCEPTION
                'New customer was not created by this issuance intent'
                USING ERRCODE = '23514';

        END IF;

    END IF;


    IF NEW.customer_name_snapshot
        IS DISTINCT FROM v_customer.name

       OR NEW.customer_phone_snapshot
        IS DISTINCT FROM v_customer.phone

       OR NEW.customer_location_snapshot
        IS DISTINCT FROM v_customer.location THEN

        RAISE EXCEPTION
            'Invoice customer snapshots do not match authoritative customer'
            USING ERRCODE = '23514';

    END IF;


    RETURN NEW;

END;
$$;


-- Alphabetical trigger ordering places this guard before
-- the issuance pricing guard added in Section 7B.

CREATE TRIGGER trg_invoice_00_customer_provenance

    BEFORE INSERT

    ON public.invoices

    FOR EACH ROW

    EXECUTE FUNCTION
        public.enforce_invoice_customer_provenance();



-- 3. Prevent orphaned customers from failed or incomplete
-- durable invoice issuance transactions.

CREATE FUNCTION public.verify_customer_issuance_commit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE

    v_customer public.customers%ROWTYPE;

    v_intent public.invoice_issuance_intents%ROWTYPE;

    v_invoice public.invoices%ROWTYPE;

BEGIN

    -- Re-read final persisted records.

    SELECT *
    INTO v_customer

    FROM public.customers

    WHERE id = NEW.id;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Issuance customer disappeared before commit';

    END IF;


    IF v_customer.created_from_issuance_intent_id
        IS DISTINCT FROM NEW.created_from_issuance_intent_id THEN

        RAISE EXCEPTION
            'Customer issuance provenance changed before commit';

    END IF;


    SELECT *
    INTO v_intent

    FROM public.invoice_issuance_intents

    WHERE id = v_customer.created_from_issuance_intent_id;


    IF NOT FOUND

       OR v_intent.status IS DISTINCT FROM 'COMMITTED'

       OR v_intent.customer_id IS NOT NULL

       OR v_intent.new_customer_payload IS NULL

       OR v_intent.committed_invoice_id IS NULL THEN

        RAISE EXCEPTION
            'New issuance customer requires matching COMMITTED intent'
            USING ERRCODE = '23514';

    END IF;


    SELECT *
    INTO v_invoice

    FROM public.invoices

    WHERE id = v_intent.committed_invoice_id;


    IF NOT FOUND

       OR v_invoice.status IS DISTINCT FROM 'ISSUED'

       OR v_invoice.customer_id
            IS DISTINCT FROM v_customer.id

       OR v_invoice.invoice_issuance_intent_id
            IS DISTINCT FROM v_intent.id THEN

        RAISE EXCEPTION
            'New issuance customer lacks matching committed invoice'
            USING ERRCODE = '23514';

    END IF;


    RETURN NULL;

END;
$$;


CREATE CONSTRAINT TRIGGER trg_verify_customer_issuance_commit

    AFTER INSERT

    ON public.customers

    DEFERRABLE INITIALLY DEFERRED

    FOR EACH ROW

    WHEN (
        NEW.created_from_issuance_intent_id IS NOT NULL
    )

    EXECUTE FUNCTION
        public.verify_customer_issuance_commit();



-- 4. Restrict internal trigger function execution.

REVOKE ALL ON FUNCTION
    public.enforce_customer_issuance_provenance()
FROM PUBLIC;


REVOKE ALL ON FUNCTION
    public.enforce_invoice_customer_provenance()
FROM PUBLIC;


REVOKE ALL ON FUNCTION
    public.verify_customer_issuance_commit()
FROM PUBLIC;


DO $$
DECLARE

    v_role TEXT;

    v_function TEXT;

BEGIN

    FOREACH v_role IN ARRAY
        ARRAY['anon', 'authenticated', 'npr_app_user']

    LOOP

        IF EXISTS (

            SELECT 1

            FROM pg_catalog.pg_roles

            WHERE rolname = v_role

        ) THEN

            FOREACH v_function IN ARRAY ARRAY[

                'enforce_customer_issuance_provenance',
                'enforce_invoice_customer_provenance',
                'verify_customer_issuance_commit'

            ]

            LOOP

                EXECUTE format(

                    'REVOKE ALL ON FUNCTION public.%I() FROM %I',

                    v_function,

                    v_role

                );

            END LOOP;

        END IF;

    END LOOP;

END;
$$;

-- =============================================================================
-- SECTION 8D: Same-Transaction Deferred Integrity Hardening
-- =============================================================================
-- Note: Section 8C unrestricted NUMERIC precision constraints were consolidated
-- directly into Section 4's CREATE TABLE public.invoice_issuance_intents.
--
-- Prevents credit_notes and payment_adjustments from being inserted inside the
-- same in-flight invoice issuance transaction after SET CONSTRAINTS IMMEDIATE,
-- while leaving all subsequent financial correction transactions unaffected.

CREATE FUNCTION public.enforce_issuance_same_tx_correction_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_invoice_id BIGINT;
    v_intent_id UUID;
BEGIN
    IF TG_TABLE_NAME = 'credit_notes' THEN
        v_invoice_id := NEW.invoice_id;
    ELSIF TG_TABLE_NAME = 'payment_adjustments' THEN
        SELECT py.invoice_id
        INTO v_invoice_id
        FROM public.payments py
        WHERE py.id = NEW.payment_id;
    ELSE
        RETURN NEW;
    END IF;

    IF v_invoice_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT i.invoice_issuance_intent_id
    INTO v_intent_id
    FROM public.invoices i
    WHERE i.id = v_invoice_id;

    IF v_intent_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.tx_issuance_commit_guards g
        WHERE g.intent_id = v_intent_id
          AND g.xact_id = pg_current_xact_id()
          AND g.tx_start = NOW()
          AND g.backend_pid = pg_backend_pid()
    ) THEN
        RAISE EXCEPTION
            'Cannot insert % during the same invoice issuance transaction',
            TG_TABLE_NAME
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_credit_notes_issuance_same_tx_guard
    BEFORE INSERT ON public.credit_notes
    FOR EACH ROW EXECUTE FUNCTION public.enforce_issuance_same_tx_correction_guard();

CREATE TRIGGER trg_payment_adjustments_issuance_same_tx_guard
    BEFORE INSERT ON public.payment_adjustments
    FOR EACH ROW EXECUTE FUNCTION public.enforce_issuance_same_tx_correction_guard();

REVOKE ALL ON FUNCTION public.enforce_issuance_same_tx_correction_guard() FROM PUBLIC;

DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            EXECUTE format(
                'REVOKE ALL ON FUNCTION public.enforce_issuance_same_tx_correction_guard() FROM %I',
                v_role
            );
        END IF;
    END LOOP;
END;
$$;