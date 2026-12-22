-- Up Migration
-- =============================================================================
-- Migration 031: Stage 17E Cash Accountability & Custody Reconciliation
-- Forward-only additive migration. Preserves migrations 001-030 byte-for-byte.
-- =============================================================================

BEGIN;

CREATE SEQUENCE IF NOT EXISTS public.cash_custody_movement_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE OR REPLACE FUNCTION public.format_cash_custody_movement_number(p_seq BIGINT)
RETURNS VARCHAR(32)
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT ('CM-' || LPAD(p_seq::TEXT, 6, '0'))::VARCHAR(32);
$$;

CREATE TABLE public.cash_custody_movements (
    id BIGSERIAL PRIMARY KEY,
    movement_number VARCHAR(32) NOT NULL UNIQUE
        DEFAULT public.format_cash_custody_movement_number(nextval('public.cash_custody_movement_seq')),
    business_date DATE NOT NULL,
    movement_type VARCHAR(36) NOT NULL
        CHECK (movement_type IN (
            'OPENING_FLOAT_VERIFICATION',
            'OWNER_TO_CASHIER_HANDOVER',
            'CASHIER_TO_OWNER_HANDOVER',
            'CASH_BANK_DEPOSIT',
            'MOVEMENT_REVERSAL'
        )),
    from_custody_type VARCHAR(24) NOT NULL
        CHECK (from_custody_type IN (
            'CASHIER_DRAWER',
            'OWNER_SAFE',
            'EXTERNAL_OPENING',
            'OWN_BANK_ACCOUNT'
        )),
    from_user_id UUID REFERENCES public.users(id),
    to_custody_type VARCHAR(24) NOT NULL
        CHECK (to_custody_type IN (
            'CASHIER_DRAWER',
            'OWNER_SAFE',
            'OWN_BANK_ACCOUNT',
            'EXTERNAL_OPENING'
        )),
    to_user_id UUID REFERENCES public.users(id),
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    bank_reference VARCHAR(120),
    notes TEXT NOT NULL CHECK (length(btrim(notes)) >= 5),
    reverses_movement_id BIGINT UNIQUE REFERENCES public.cash_custody_movements(id),
    recorded_by_user_id UUID NOT NULL REFERENCES public.users(id),
    idempotency_key VARCHAR(128) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_ccm_opening_float CHECK (
        movement_type <> 'OPENING_FLOAT_VERIFICATION'
        OR (
            from_custody_type = 'EXTERNAL_OPENING'
            AND from_user_id IS NULL
            AND to_custody_type IN ('CASHIER_DRAWER', 'OWNER_SAFE')
            AND (to_custody_type <> 'CASHIER_DRAWER' OR to_user_id IS NOT NULL)
            AND reverses_movement_id IS NULL
        )
    ),
    CONSTRAINT chk_ccm_owner_to_cashier CHECK (
        movement_type <> 'OWNER_TO_CASHIER_HANDOVER'
        OR (
            from_custody_type = 'OWNER_SAFE'
            AND to_custody_type = 'CASHIER_DRAWER'
            AND to_user_id IS NOT NULL
            AND reverses_movement_id IS NULL
        )
    ),
    CONSTRAINT chk_ccm_cashier_to_owner CHECK (
        movement_type <> 'CASHIER_TO_OWNER_HANDOVER'
        OR (
            from_custody_type = 'CASHIER_DRAWER'
            AND from_user_id IS NOT NULL
            AND to_custody_type = 'OWNER_SAFE'
            AND reverses_movement_id IS NULL
        )
    ),
    CONSTRAINT chk_ccm_bank_deposit CHECK (
        movement_type <> 'CASH_BANK_DEPOSIT'
        OR (
            from_custody_type IN ('OWNER_SAFE', 'CASHIER_DRAWER')
            AND (from_custody_type <> 'CASHIER_DRAWER' OR from_user_id IS NOT NULL)
            AND to_custody_type = 'OWN_BANK_ACCOUNT'
            AND to_user_id IS NULL
            AND bank_reference IS NOT NULL
            AND length(btrim(bank_reference)) >= 2
            AND reverses_movement_id IS NULL
        )
    ),
    CONSTRAINT chk_ccm_reversal CHECK (
        movement_type <> 'MOVEMENT_REVERSAL'
        OR reverses_movement_id IS NOT NULL
    )
);

CREATE INDEX idx_cash_custody_movements_date_users
    ON public.cash_custody_movements (business_date, from_user_id, to_user_id);

CREATE INDEX idx_cash_custody_movements_type
    ON public.cash_custody_movements (movement_type, business_date);

CREATE TABLE public.cash_reconciliation_records (
    id BIGSERIAL PRIMARY KEY,
    business_date DATE NOT NULL,
    custody_type VARCHAR(24) NOT NULL
        CHECK (custody_type IN ('CASHIER_DRAWER', 'OWNER_SAFE')),
    custody_user_id UUID REFERENCES public.users(id),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    expected_opening_cash NUMERIC(12, 2),
    computed_net_cash_movement NUMERIC(12, 2) NOT NULL,
    expected_closing_cash NUMERIC(12, 2),
    actual_counted_cash NUMERIC(12, 2)
        CHECK (actual_counted_cash IS NULL OR actual_counted_cash >= 0),
    variance_amount NUMERIC(12, 2),
    variance_classification VARCHAR(32) NOT NULL
        CHECK (variance_classification IN (
            'MATCHED',
            'SHORTAGE',
            'EXCESS',
            'OPENING_UNVERIFIED',
            'COUNT_MISSING'
        )),
    cashier_explanation TEXT,
    owner_resolution_status VARCHAR(32) NOT NULL
        CHECK (owner_resolution_status IN (
            'OPEN',
            'UNDER_REVIEW',
            'RESOLVED_EXPLAINED',
            'UNRESOLVED_HISTORICAL'
        )),
    owner_resolution_note TEXT,
    recorded_by_owner_id UUID NOT NULL REFERENCES public.users(id),
    idempotency_key VARCHAR(128) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_crr_cashier_user_required CHECK (
        custody_type <> 'CASHIER_DRAWER' OR custody_user_id IS NOT NULL
    ),
    CONSTRAINT chk_crr_expected_closing_math CHECK (
        (expected_opening_cash IS NULL AND expected_closing_cash IS NULL)
        OR (
            expected_opening_cash IS NOT NULL
            AND expected_closing_cash = expected_opening_cash + computed_net_cash_movement
        )
    ),
    CONSTRAINT chk_crr_variance_math CHECK (
        (
            expected_closing_cash IS NOT NULL
            AND actual_counted_cash IS NOT NULL
            AND variance_amount = actual_counted_cash - expected_closing_cash
        )
        OR (
            (expected_closing_cash IS NULL OR actual_counted_cash IS NULL)
            AND variance_amount IS NULL
        )
    ),
    CONSTRAINT chk_crr_resolved_note CHECK (
        owner_resolution_status <> 'RESOLVED_EXPLAINED'
        OR (owner_resolution_note IS NOT NULL AND length(btrim(owner_resolution_note)) >= 5)
    )
);

CREATE UNIQUE INDEX uq_cash_reconciliation_revision
    ON public.cash_reconciliation_records (
        business_date,
        custody_type,
        COALESCE(custody_user_id, '00000000-0000-0000-0000-000000000000'::uuid),
        revision
    );

CREATE INDEX idx_cash_reconciliation_date_custody
    ON public.cash_reconciliation_records (business_date, custody_type, custody_user_id, revision DESC);

CREATE OR REPLACE FUNCTION public.enforce_cash_custody_movement_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_role VARCHAR(20);
    v_active BOOLEAN;
    v_orig RECORD;
BEGIN
    SELECT role, is_active
    INTO v_role, v_active
    FROM public.users
    WHERE id = NEW.recorded_by_user_id;

    IF v_role IS DISTINCT FROM 'OWNER' OR v_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Only active OWNER accounts can record cash custody movements'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.movement_type = 'MOVEMENT_REVERSAL' THEN
        SELECT id, business_date, movement_type, from_custody_type, from_user_id,
               to_custody_type, to_user_id, amount
        INTO v_orig
        FROM public.cash_custody_movements
        WHERE id = NEW.reverses_movement_id;

        IF v_orig.id IS NULL THEN
            RAISE EXCEPTION 'Referenced movement % does not exist', NEW.reverses_movement_id
                USING ERRCODE = '23503';
        END IF;

        IF v_orig.movement_type = 'MOVEMENT_REVERSAL' THEN
            RAISE EXCEPTION 'Cannot reverse a reversal movement'
                USING ERRCODE = '23514';
        END IF;

        IF NEW.from_custody_type IS DISTINCT FROM v_orig.to_custody_type
           OR NEW.from_user_id IS DISTINCT FROM v_orig.to_user_id
           OR NEW.to_custody_type IS DISTINCT FROM v_orig.from_custody_type
           OR NEW.to_user_id IS DISTINCT FROM v_orig.from_user_id
           OR NEW.amount IS DISTINCT FROM v_orig.amount THEN
            RAISE EXCEPTION 'Reversal movement must exactly invert original movement %', NEW.reverses_movement_id
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_cash_custody_movements_insert_guard
    BEFORE INSERT ON public.cash_custody_movements
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_cash_custody_movement_insert();

CREATE OR REPLACE FUNCTION public.enforce_cash_reconciliation_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_role VARCHAR(20);
    v_active BOOLEAN;
    v_max_rev INTEGER;
BEGIN
    SELECT role, is_active
    INTO v_role, v_active
    FROM public.users
    WHERE id = NEW.recorded_by_owner_id;

    IF v_role IS DISTINCT FROM 'OWNER' OR v_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Only active OWNER accounts can record cash reconciliation records'
            USING ERRCODE = '42501';
    END IF;

    PERFORM pg_advisory_xact_lock(
        ('x' || substr(
            md5(
                'cash_rec:' || NEW.business_date::text || ':' || NEW.custody_type || ':' ||
                COALESCE(NEW.custody_user_id::text, 'NONE')
            ),
            1,
            16
        ))::bit(64)::bigint
    );

    SELECT COALESCE(MAX(revision), 0)
    INTO v_max_rev
    FROM public.cash_reconciliation_records
    WHERE business_date = NEW.business_date
      AND custody_type = NEW.custody_type
      AND custody_user_id IS NOT DISTINCT FROM NEW.custody_user_id;

    IF NEW.revision <> v_max_rev + 1 THEN
        RAISE EXCEPTION 'Stale or non-sequential reconciliation revision: expected %, got %',
            v_max_rev + 1, NEW.revision
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_cash_reconciliation_records_insert_guard
    BEFORE INSERT ON public.cash_reconciliation_records
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_cash_reconciliation_insert();

CREATE OR REPLACE FUNCTION public.prevent_cash_accountability_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    RAISE EXCEPTION 'Cash accountability records are append-only and immutable'
        USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER trg_cash_custody_movements_immutable
    BEFORE UPDATE OR DELETE ON public.cash_custody_movements
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_cash_accountability_mutation();

CREATE TRIGGER trg_cash_reconciliation_records_immutable
    BEFORE UPDATE OR DELETE ON public.cash_reconciliation_records
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_cash_accountability_mutation();

ALTER TABLE public.cash_custody_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_custody_movements FORCE ROW LEVEL SECURITY;

ALTER TABLE public.cash_reconciliation_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_reconciliation_records FORCE ROW LEVEL SECURITY;

COMMIT;
