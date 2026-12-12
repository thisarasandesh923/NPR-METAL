-- Up Migration
-- =============================================================================
-- Migration 022: Per-Item Vehicle Category Support (TRACTOR / TIPPER / MIXED)
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Forward-only transactional schema migration following 021.
--   • Extends `invoices.vehicle_category` to allow 'MIXED' alongside
--     'TRACTOR', 'TIPPER', and legacy pre-015 NULL ('m³') headers.
--   • Keeps `invoice_items.vehicle_category_snapshot` strictly restricted to
--     'TRACTOR' or 'TIPPER' (or NULL only on legacy 'm³' rows); 'MIXED' is
--     never permitted at line-item level.
--   • Preserves existing invoices, line items, payments, balances, credit notes,
--     and historical records with zero retroactive recalculation.
--   • Enforces server- and DB-level consistency between invoice header
--     `vehicle_category`, item `vehicle_category_snapshot`, unit snapshots, and
--     authoritative per-vehicle rates (`price_per_load` & `price_per_ft3`).
-- =============================================================================

-- 1. Extend Invoice Header `vehicle_category` Constraint to Include 'MIXED'
ALTER TABLE public.invoices
    DROP CONSTRAINT IF EXISTS chk_invoices_vehicle_category;

ALTER TABLE public.invoices
    ADD CONSTRAINT chk_invoices_vehicle_category
    CHECK (vehicle_category IS NULL OR vehicle_category IN ('TRACTOR', 'TIPPER', 'MIXED'));

-- Keep `invoice_items.vehicle_category_snapshot` restricted strictly to line-level categories
ALTER TABLE public.invoice_items
    DROP CONSTRAINT IF EXISTS chk_invoice_items_vehicle_category;

ALTER TABLE public.invoice_items
    ADD CONSTRAINT chk_invoice_items_vehicle_category
    CHECK (vehicle_category_snapshot IS NULL OR vehicle_category_snapshot IN ('TRACTOR', 'TIPPER'));

-- 2. Update Line-Item Trigger to Support MIXED Headers & Authoritative Per-Vehicle Rates
CREATE OR REPLACE FUNCTION public.enforce_invoice_item_pricing_integrity()
RETURNS TRIGGER AS $$
DECLARE
    v_mat RECORD;
    v_inv RECORD;
    v_eff_vehicle VARCHAR(20);
    v_load_price NUMERIC(12, 2);
    v_ft3_price NUMERIC(12, 2);
    v_is_legacy_m3 BOOLEAN;
BEGIN
    SELECT id, is_active, pricing_type, fixed_price_initialized
    INTO v_mat
    FROM public.materials
    WHERE id = NEW.material_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced material % does not exist', NEW.material_id;
    END IF;

    SELECT id, status, vehicle_category, unit_snapshot
    INTO v_inv
    FROM public.invoices
    WHERE id = NEW.invoice_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invoice % does not exist', NEW.invoice_id;
    END IF;

    -- Line items can never carry header aggregate value 'MIXED'
    IF NEW.vehicle_category_snapshot = 'MIXED' THEN
        RAISE EXCEPTION 'Invoice item vehicle category (%) cannot be MIXED; specify TRACTOR or TIPPER',
            NEW.vehicle_category_snapshot;
    END IF;

    -- Legacy pre-015 'm³' invoices only: variable material, NULL header vehicle_category, NULL/m³ units
    v_is_legacy_m3 := (
        v_inv.vehicle_category IS NULL
        AND COALESCE(v_inv.unit_snapshot, 'm³') = 'm³'
        AND NEW.vehicle_category_snapshot IS NULL
        AND COALESCE(NEW.unit_snapshot, 'm³') = 'm³'
        AND v_mat.pricing_type = 'VARIABLE'
    );

    IF NOT v_is_legacy_m3 THEN
        IF NEW.vehicle_category_snapshot IS NULL
           OR NEW.vehicle_category_snapshot NOT IN ('TRACTOR', 'TIPPER') THEN
            RAISE EXCEPTION 'Invoice item requires an explicit vehicle_category_snapshot (TRACTOR or TIPPER)';
        END IF;

        IF v_inv.vehicle_category IS NULL THEN
            RAISE EXCEPTION 'Invoices with ft³ or LOAD items cannot have NULL vehicle_category';
        END IF;

        IF v_inv.vehicle_category IN ('TRACTOR', 'TIPPER')
           AND NEW.vehicle_category_snapshot IS DISTINCT FROM v_inv.vehicle_category THEN
            RAISE EXCEPTION 'Invoice item vehicle category (%) does not match invoice category (%)',
                NEW.vehicle_category_snapshot, v_inv.vehicle_category;
        END IF;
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

        v_eff_vehicle := NEW.vehicle_category_snapshot;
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

        IF NOT v_is_legacy_m3 THEN
            IF NEW.unit_snapshot IS DISTINCT FROM 'ft³' THEN
                RAISE EXCEPTION 'Variable material % requires unit_snapshot = ft³ on vehicle-priced invoices',
                    NEW.material_id;
            END IF;

            v_eff_vehicle := NEW.vehicle_category_snapshot;
            SELECT price_per_ft3 INTO v_ft3_price
            FROM public.material_vehicle_prices
            WHERE material_id = NEW.material_id
              AND vehicle_category = v_eff_vehicle;

            IF v_ft3_price IS NULL OR v_ft3_price <= 0.00 THEN
                RAISE EXCEPTION 'Authoritative ft³ price is not configured for material % and category %',
                    NEW.material_id, v_eff_vehicle;
            END IF;

            IF NEW.unit_price IS DISTINCT FROM v_ft3_price THEN
                RAISE EXCEPTION 'Invoice item unit_price (%) does not match authoritative ft³ price (%)',
                    NEW.unit_price, v_ft3_price;
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 3. Update Invoice Finalization Trigger to Enforce Derived Header vs Item Vehicles
CREATE OR REPLACE FUNCTION public.enforce_invoice_before_update()
RETURNS TRIGGER AS $$
DECLARE
    v_item_count BIGINT;
    v_items_subtotal NUMERIC(12, 2);
    v_tractor_count BIGINT;
    v_tipper_count BIGINT;
    v_null_vehicle_count BIGINT;
    v_invalid_vehicle_count BIGINT;
    v_modern_unit_count BIGINT;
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

        SELECT
            COUNT(*),
            COALESCE(SUM(line_total), 0.00)::NUMERIC(12, 2),
            COUNT(*) FILTER (WHERE vehicle_category_snapshot = 'TRACTOR'),
            COUNT(*) FILTER (WHERE vehicle_category_snapshot = 'TIPPER'),
            COUNT(*) FILTER (WHERE vehicle_category_snapshot IS NULL),
            COUNT(*) FILTER (
                WHERE vehicle_category_snapshot IS NOT NULL
                  AND vehicle_category_snapshot NOT IN ('TRACTOR', 'TIPPER')
            ),
            COUNT(*) FILTER (WHERE unit_snapshot IN ('ft³', 'LOAD'))
        INTO
            v_item_count,
            v_items_subtotal,
            v_tractor_count,
            v_tipper_count,
            v_null_vehicle_count,
            v_invalid_vehicle_count,
            v_modern_unit_count
        FROM public.invoice_items
        WHERE invoice_id = NEW.id;

        IF v_item_count = 0 THEN
            RAISE EXCEPTION 'Cannot finalize invoice % with zero line items', OLD.invoice_number;
        END IF;

        IF NEW.subtotal <> v_items_subtotal THEN
            RAISE EXCEPTION 'Invoice subtotal (%) does not match sum of line items (%)',
                NEW.subtotal, v_items_subtotal;
        END IF;

        IF v_invalid_vehicle_count > 0 THEN
            RAISE EXCEPTION 'Invoice % contains invalid line-item vehicle categories', OLD.invoice_number;
        END IF;

        IF NEW.vehicle_category = 'TRACTOR' THEN
            IF v_tractor_count = 0 OR v_tipper_count > 0 OR v_null_vehicle_count > 0 THEN
                RAISE EXCEPTION 'Invoice % with vehicle_category TRACTOR requires exclusively TRACTOR line items',
                    OLD.invoice_number;
            END IF;
        ELSIF NEW.vehicle_category = 'TIPPER' THEN
            IF v_tipper_count = 0 OR v_tractor_count > 0 OR v_null_vehicle_count > 0 THEN
                RAISE EXCEPTION 'Invoice % with vehicle_category TIPPER requires exclusively TIPPER line items',
                    OLD.invoice_number;
            END IF;
        ELSIF NEW.vehicle_category = 'MIXED' THEN
            IF v_tractor_count = 0 OR v_tipper_count = 0 OR v_null_vehicle_count > 0 THEN
                RAISE EXCEPTION 'Invoice % with vehicle_category MIXED requires both TRACTOR and TIPPER line items',
                    OLD.invoice_number;
            END IF;
        ELSIF NEW.vehicle_category IS NULL THEN
            IF COALESCE(NEW.unit_snapshot, 'm³') <> 'm³'
               OR v_modern_unit_count > 0
               OR v_null_vehicle_count <> v_item_count THEN
                RAISE EXCEPTION 'Invoice % with ft³ or LOAD items cannot finalize with NULL vehicle_category',
                    OLD.invoice_number;
            END IF;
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
        FROM public.credit_notes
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

-- 4. Reinforce Deferred Commit Guard on Finalized Header vs Line-Item Vehicles
CREATE OR REPLACE FUNCTION public.verify_invoice_finalized_on_commit()
RETURNS TRIGGER AS $$
DECLARE
    v_inv RECORD;
    v_item_count BIGINT;
    v_tractor_count BIGINT;
    v_tipper_count BIGINT;
    v_null_vehicle_count BIGINT;
    v_modern_unit_count BIGINT;
BEGIN
    SELECT id, invoice_number, status, vehicle_category, unit_snapshot
    INTO v_inv
    FROM public.invoices
    WHERE id = NEW.id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    IF v_inv.status = 'DRAFT' THEN
        RAISE EXCEPTION 'Transaction cannot commit with unfinalized DRAFT invoice (id: %)', NEW.id;
    END IF;

    IF v_inv.status = 'ISSUED' THEN
        SELECT
            COUNT(*),
            COUNT(*) FILTER (WHERE vehicle_category_snapshot = 'TRACTOR'),
            COUNT(*) FILTER (WHERE vehicle_category_snapshot = 'TIPPER'),
            COUNT(*) FILTER (WHERE vehicle_category_snapshot IS NULL),
            COUNT(*) FILTER (WHERE unit_snapshot IN ('ft³', 'LOAD'))
        INTO
            v_item_count,
            v_tractor_count,
            v_tipper_count,
            v_null_vehicle_count,
            v_modern_unit_count
        FROM public.invoice_items
        WHERE invoice_id = NEW.id;

        IF v_inv.vehicle_category = 'TRACTOR' AND (v_tractor_count = 0 OR v_tipper_count > 0 OR v_null_vehicle_count > 0) THEN
            RAISE EXCEPTION 'Invoice % header vehicle_category TRACTOR does not match committed items',
                v_inv.invoice_number;
        ELSIF v_inv.vehicle_category = 'TIPPER' AND (v_tipper_count = 0 OR v_tractor_count > 0 OR v_null_vehicle_count > 0) THEN
            RAISE EXCEPTION 'Invoice % header vehicle_category TIPPER does not match committed items',
                v_inv.invoice_number;
        ELSIF v_inv.vehicle_category = 'MIXED' AND (v_tractor_count = 0 OR v_tipper_count = 0 OR v_null_vehicle_count > 0) THEN
            RAISE EXCEPTION 'Invoice % header vehicle_category MIXED does not match committed items',
                v_inv.invoice_number;
        ELSIF v_inv.vehicle_category IS NULL AND (
            COALESCE(v_inv.unit_snapshot, 'm³') <> 'm³'
            OR v_modern_unit_count > 0
            OR v_null_vehicle_count <> v_item_count
        ) THEN
            RAISE EXCEPTION 'Invoice % header NULL vehicle_category invalid for committed items',
                v_inv.invoice_number;
        END IF;
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- 5. Harden Function Privileges (Zero EXECUTE for PUBLIC, anon, authenticated, npr_app_user)
REVOKE ALL ON FUNCTION public.enforce_invoice_item_pricing_integrity() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_invoice_before_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.verify_invoice_finalized_on_commit() FROM PUBLIC;

DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_invoice_item_pricing_integrity() FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_invoice_before_update() FROM %I', v_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.verify_invoice_finalized_on_commit() FROM %I', v_role);
        END IF;
    END LOOP;
END
$$;
