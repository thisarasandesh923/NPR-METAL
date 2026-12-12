-- Up Migration
-- =============================================================================
-- Migration 021: Fixed Per-Load Material Pricing (6X9 & Metal Grey)
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Forward-only transactional schema migration following 019 & 020.
--   • Stores fixed per-load vehicle rates separately in `price_per_load` on
--     `public.material_vehicle_prices`, never reusing or copying legacy
--     `price_per_ft3` amounts into per-load pricing.
--   • Fail-closed transition: sets both FIXED materials (`6X9` and
--     `METAL_GREY`) inactive and uninitialized with NULL `price_per_load` until
--     an Owner explicitly initializes valid Full Tractor & Tipper Load Prices.
--   • Preserves all existing historical invoices (`m³` and `ft³`), line items,
--     payments, balances, credit notes, adjustments, and `price_per_ft3` audit
--     records without recalculation.
--   • Extends `unit_snapshot` constraints for `LOAD` items and `LOAD` / `MIXED`
--     invoice headers, adds pricing-unit-aware history (`FT3` | `LOAD`), and
--     enforces DB-level load quantity (0.01..100.00, max 2 decimals) and rate
--     integrity on new `invoice_items`.
-- =============================================================================

-- 1. Add Separate `price_per_load` Storage on `public.material_vehicle_prices`
ALTER TABLE public.material_vehicle_prices
    ADD COLUMN IF NOT EXISTS price_per_load NUMERIC(12, 2) NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_material_vehicle_prices_load_non_negative'
    ) THEN
        ALTER TABLE public.material_vehicle_prices
            ADD CONSTRAINT chk_material_vehicle_prices_load_non_negative
            CHECK (price_per_load IS NULL OR price_per_load >= 0.00);
    END IF;
END
$$;

-- 2. Extend `public.material_vehicle_price_history` with Explicit `pricing_unit` & Load Prices
ALTER TABLE public.material_vehicle_price_history
    ALTER COLUMN new_price_per_ft3 DROP NOT NULL;

ALTER TABLE public.material_vehicle_price_history
    ADD COLUMN IF NOT EXISTS pricing_unit VARCHAR(10) NOT NULL DEFAULT 'FT3',
    ADD COLUMN IF NOT EXISTS old_price_per_load NUMERIC(12, 2) NULL,
    ADD COLUMN IF NOT EXISTS new_price_per_load NUMERIC(12, 2) NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_mat_veh_price_history_unit'
    ) THEN
        ALTER TABLE public.material_vehicle_price_history
            ADD CONSTRAINT chk_mat_veh_price_history_unit
            CHECK (pricing_unit IN ('FT3', 'LOAD'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_mat_veh_price_history_old_load'
    ) THEN
        ALTER TABLE public.material_vehicle_price_history
            ADD CONSTRAINT chk_mat_veh_price_history_old_load
            CHECK (old_price_per_load IS NULL OR old_price_per_load >= 0.00);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_mat_veh_price_history_new_load'
    ) THEN
        ALTER TABLE public.material_vehicle_price_history
            ADD CONSTRAINT chk_mat_veh_price_history_new_load
            CHECK (new_price_per_load IS NULL OR new_price_per_load >= 0.00);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_mat_veh_price_history_basis'
    ) THEN
        ALTER TABLE public.material_vehicle_price_history
            ADD CONSTRAINT chk_mat_veh_price_history_basis
            CHECK (
                (
                    pricing_unit = 'FT3'
                    AND new_price_per_ft3 IS NOT NULL
                    AND old_price_per_load IS NULL
                    AND new_price_per_load IS NULL
                )
                OR
                (
                    pricing_unit = 'LOAD'
                    AND new_price_per_load IS NOT NULL
                    AND old_price_per_ft3 IS NULL
                    AND new_price_per_ft3 IS NULL
                )
            );
    END IF;
END
$$;

-- 3. Extend Invoice & Invoice Item `unit_snapshot` Constraints for Per-Load & Mixed Invoices
ALTER TABLE public.invoices
    DROP CONSTRAINT IF EXISTS chk_invoices_unit_snapshot;

ALTER TABLE public.invoices
    ADD CONSTRAINT chk_invoices_unit_snapshot
    CHECK (unit_snapshot IS NULL OR unit_snapshot IN ('m³', 'ft³', 'LOAD', 'MIXED'));

ALTER TABLE public.invoice_items
    DROP CONSTRAINT IF EXISTS chk_invoice_items_unit_snapshot;

ALTER TABLE public.invoice_items
    ADD CONSTRAINT chk_invoice_items_unit_snapshot
    CHECK (unit_snapshot IS NULL OR unit_snapshot IN ('m³', 'ft³', 'LOAD'));

-- 4. One-Time Scoped Fail-Closed Reset of `6X9` & `METAL_GREY` Before Replacing Trigger
-- Temporarily suspends only the material-security trigger inside this privileged migration TX
-- so dev/staging databases that previously initialized 6X9/METAL_GREY under ft³ rules reset
-- cleanly to uninitialized/inactive without copying legacy `price_per_ft3` values.
ALTER TABLE public.materials DISABLE TRIGGER trg_materials_fixed_pricing_security;

UPDATE public.materials m
SET is_active = false,
    fixed_price_initialized = false,
    fixed_price_initialized_by_user_id = NULL,
    fixed_price_initialized_at = NULL
WHERE m.pricing_type = 'FIXED'
  AND UPPER(TRIM(m.code)) IN ('6X9', 'METAL_GREY')
  AND NOT EXISTS (
      SELECT 1 FROM public.material_vehicle_prices mvp
      WHERE mvp.material_id = m.id
        AND mvp.price_per_load IS NOT NULL
  );

ALTER TABLE public.materials ENABLE TRIGGER trg_materials_fixed_pricing_security;

-- 5. Enforce Full-Load (`price_per_load`) Governance on Fixed Material Initialization & Activation
CREATE OR REPLACE FUNCTION public.enforce_fixed_material_security()
RETURNS TRIGGER AS $$
DECLARE
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;
    v_configured_count INT;
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.pricing_type IS DISTINCT FROM NEW.pricing_type THEN
        RAISE EXCEPTION 'Material pricing classification cannot be changed at runtime';
    END IF;

    IF NEW.pricing_type = 'FIXED' THEN
        -- Once initialized by an Owner, fixed initialization status and metadata are permanently immutable
        IF TG_OP = 'UPDATE' AND OLD.fixed_price_initialized = true THEN
            IF NEW.fixed_price_initialized IS DISTINCT FROM true THEN
                RAISE EXCEPTION 'Initialized fixed pricing status cannot be reverted';
            END IF;
            IF NEW.fixed_price_initialized_by_user_id IS DISTINCT FROM OLD.fixed_price_initialized_by_user_id
               OR NEW.fixed_price_initialized_at IS DISTINCT FROM OLD.fixed_price_initialized_at THEN
                RAISE EXCEPTION 'Fixed pricing initialization metadata cannot be modified after initialization';
            END IF;
        END IF;

        -- Transition to fixed_price_initialized = true requires an active OWNER and both positive load prices
        IF (TG_OP = 'INSERT' AND NEW.fixed_price_initialized = true)
           OR (TG_OP = 'UPDATE' AND NEW.fixed_price_initialized = true AND OLD.fixed_price_initialized IS DISTINCT FROM true) THEN
            SELECT role, is_active INTO v_actor_role, v_actor_active
            FROM public.users
            WHERE id = NEW.fixed_price_initialized_by_user_id;

            IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
                RAISE EXCEPTION 'Only active OWNER accounts are permitted to initialize fixed material prices';
            END IF;

            SELECT COUNT(*) INTO v_configured_count
            FROM public.material_vehicle_prices mvp
            WHERE mvp.material_id = NEW.id
              AND mvp.vehicle_category IN ('TRACTOR', 'TIPPER')
              AND mvp.price_per_load IS NOT NULL
              AND mvp.price_per_load > 0.00;

            IF v_configured_count < 2 THEN
                RAISE EXCEPTION 'Fixed material prices require valid positive TRACTOR and TIPPER load prices before initialization';
            END IF;
        END IF;

        -- Prevent activating an incompletely configured or uninitialized FIXED material
        IF (TG_OP = 'INSERT' AND NEW.is_active = true)
           OR (TG_OP = 'UPDATE' AND NEW.is_active = true AND OLD.is_active IS DISTINCT FROM true) THEN
            IF NEW.fixed_price_initialized IS DISTINCT FROM true THEN
                RAISE EXCEPTION 'Cannot activate a fixed-price material until the Owner initializes its load prices';
            END IF;

            SELECT COUNT(*) INTO v_configured_count
            FROM public.material_vehicle_prices mvp
            WHERE mvp.material_id = NEW.id
              AND mvp.vehicle_category IN ('TRACTOR', 'TIPPER')
              AND mvp.price_per_load IS NOT NULL
              AND mvp.price_per_load > 0.00;

            IF v_configured_count < 2 THEN
                RAISE EXCEPTION 'Cannot activate a fixed-price material without positive TRACTOR and TIPPER load prices';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 6. Guard `public.material_vehicle_prices` Basis Separation (`price_per_ft3` vs `price_per_load`)
CREATE OR REPLACE FUNCTION public.enforce_material_vehicle_price_basis()
RETURNS TRIGGER AS $$
DECLARE
    v_pricing_type VARCHAR(10);
BEGIN
    SELECT pricing_type INTO v_pricing_type
    FROM public.materials
    WHERE id = NEW.material_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced material % does not exist', NEW.material_id;
    END IF;

    IF v_pricing_type = 'VARIABLE' THEN
        IF NEW.price_per_load IS NOT NULL THEN
            RAISE EXCEPTION 'Variable materials cannot store per-load prices';
        END IF;
    ELSIF v_pricing_type = 'FIXED' THEN
        IF TG_OP = 'UPDATE' AND OLD.price_per_ft3 IS DISTINCT FROM NEW.price_per_ft3 THEN
            RAISE EXCEPTION 'Legacy price_per_ft3 cannot be modified on fixed per-load materials';
        END IF;
        IF NEW.price_per_load IS NOT NULL AND NEW.price_per_load <= 0.00 THEN
            RAISE EXCEPTION 'Fixed per-load selling price must be greater than 0.00';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_mat_veh_prices_basis_guard ON public.material_vehicle_prices;
CREATE TRIGGER trg_mat_veh_prices_basis_guard
    BEFORE INSERT OR UPDATE ON public.material_vehicle_prices
    FOR EACH ROW EXECUTE FUNCTION public.enforce_material_vehicle_price_basis();

-- 7. Defense-in-Depth Trigger on `public.invoice_items` for Load Quantities, Initialization & Rate Integrity
CREATE OR REPLACE FUNCTION public.enforce_invoice_item_pricing_integrity()
RETURNS TRIGGER AS $$
DECLARE
    v_mat RECORD;
    v_inv_vehicle VARCHAR(20);
    v_eff_vehicle VARCHAR(20);
    v_load_price NUMERIC(12, 2);
BEGIN
    SELECT id, is_active, pricing_type, fixed_price_initialized
    INTO v_mat
    FROM public.materials
    WHERE id = NEW.material_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced material % does not exist', NEW.material_id;
    END IF;

    SELECT vehicle_category INTO v_inv_vehicle
    FROM public.invoices
    WHERE id = NEW.invoice_id;

    IF v_inv_vehicle IS NOT NULL AND NEW.vehicle_category_snapshot IS DISTINCT FROM v_inv_vehicle THEN
        RAISE EXCEPTION 'Invoice item vehicle category (%) does not match invoice category (%)',
            NEW.vehicle_category_snapshot, v_inv_vehicle;
    END IF;

    IF v_mat.pricing_type = 'FIXED' THEN
        IF v_mat.is_active IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'Fixed-price material % is inactive and cannot be billed', NEW.material_id;
        END IF;

        IF v_mat.fixed_price_initialized IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'Fixed-price material % must be initialized by Owner before billing', NEW.material_id;
        END IF;

        IF NEW.unit_snapshot IS DISTINCT FROM 'LOAD' THEN
            RAISE EXCEPTION 'Fixed per-load material % requires unit_snapshot = LOAD', NEW.material_id;
        END IF;

        IF NEW.quantity < 0.010 OR NEW.quantity > 100.000 THEN
            RAISE EXCEPTION 'Load quantity (%) must be between 0.01 and 100.00', NEW.quantity;
        END IF;

        IF NEW.quantity <> ROUND(NEW.quantity, 2) THEN
            RAISE EXCEPTION 'Load quantity (%) cannot have more than 2 decimal places', NEW.quantity;
        END IF;

        v_eff_vehicle := COALESCE(NEW.vehicle_category_snapshot, v_inv_vehicle);
        IF v_eff_vehicle NOT IN ('TRACTOR', 'TIPPER') THEN
            RAISE EXCEPTION 'Valid vehicle category (TRACTOR or TIPPER) is required for fixed per-load billing';
        END IF;

        SELECT price_per_load INTO v_load_price
        FROM public.material_vehicle_prices
        WHERE material_id = NEW.material_id
          AND vehicle_category = v_eff_vehicle;

        IF v_load_price IS NULL OR v_load_price <= 0.00 THEN
            RAISE EXCEPTION 'Authoritative full-load price is not configured for material % and category %',
                NEW.material_id, v_eff_vehicle;
        END IF;

        IF NEW.unit_price IS DISTINCT FROM v_load_price THEN
            RAISE EXCEPTION 'Invoice item unit_price (%) does not match authoritative load price (%)',
                NEW.unit_price, v_load_price;
        END IF;
    ELSE
        IF NEW.unit_snapshot IS NOT NULL AND NEW.unit_snapshot NOT IN ('m³', 'ft³') THEN
            RAISE EXCEPTION 'Variable material % cannot use unit_snapshot %', NEW.material_id, NEW.unit_snapshot;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_invoice_items_pricing_integrity ON public.invoice_items;
CREATE TRIGGER trg_invoice_items_pricing_integrity
    BEFORE INSERT ON public.invoice_items
    FOR EACH ROW EXECUTE FUNCTION public.enforce_invoice_item_pricing_integrity();

-- 8. Harden Function Privileges (Zero EXECUTE for PUBLIC, anon, authenticated, npr_app_user)
REVOKE ALL ON FUNCTION public.enforce_material_vehicle_price_basis() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_invoice_item_pricing_integrity() FROM PUBLIC;

DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_material_vehicle_price_basis() FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_invoice_item_pricing_integrity() FROM %I', v_role);
        END IF;
    END LOOP;
END
$$;
