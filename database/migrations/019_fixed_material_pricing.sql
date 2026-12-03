-- Up Migration
-- =============================================================================
-- Migration 019: Fixed Material Pricing Classification & Metal Grey Support
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Forward-only, additive, non-destructive schema migration.
--   • Introduces pricing_type ('VARIABLE' | 'FIXED') and explicit Owner
--     initialization state on public.materials without altering existing IDs,
--     codes, vehicle prices, versions, or historical invoice/audit records.
--   • Classifies existing canonical '6X9' material as FIXED with
--     fixed_price_initialized = false (preserving current selling prices and
--     active billing continuity until Owner confirmation).
--   • Registers new material 'METAL_GREY' ('Metal Grey') cleanly as FIXED,
--     inactive (is_active = false), and pending Owner price initialization
--     with NULL TRACTOR/TIPPER ft³ rates (never inventing Rs. 0.00 or Rs. 1.00).
--   • Enforces DB-level trigger & RLS protections so only active OWNER accounts
--     can initialize fixed prices and runtime role npr_app_user cannot mutate
--     pricing_type or insert non-VARIABLE materials.
-- =============================================================================

-- 1. Additive Classification & Initialization Metadata Columns on public.materials
ALTER TABLE public.materials
    ADD COLUMN IF NOT EXISTS pricing_type VARCHAR(10) NOT NULL DEFAULT 'VARIABLE',
    ADD COLUMN IF NOT EXISTS fixed_price_initialized BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS fixed_price_initialized_by_user_id UUID NULL
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    ADD COLUMN IF NOT EXISTS fixed_price_initialized_at TIMESTAMPTZ NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_materials_pricing_type'
    ) THEN
        ALTER TABLE public.materials
            ADD CONSTRAINT chk_materials_pricing_type
            CHECK (pricing_type IN ('VARIABLE', 'FIXED'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_materials_fixed_init_consistency'
    ) THEN
        ALTER TABLE public.materials
            ADD CONSTRAINT chk_materials_fixed_init_consistency
            CHECK (
                (
                    pricing_type = 'VARIABLE'
                    AND fixed_price_initialized = false
                    AND fixed_price_initialized_by_user_id IS NULL
                    AND fixed_price_initialized_at IS NULL
                )
                OR
                (
                    pricing_type = 'FIXED'
                    AND (
                        (
                            fixed_price_initialized = false
                            AND fixed_price_initialized_by_user_id IS NULL
                            AND fixed_price_initialized_at IS NULL
                        )
                        OR
                        (
                            fixed_price_initialized = true
                            AND fixed_price_initialized_by_user_id IS NOT NULL
                            AND fixed_price_initialized_at IS NOT NULL
                        )
                    )
                )
            );
    END IF;
END
$$;

CREATE INDEX idx_materials_pricing_type
    ON public.materials (pricing_type, is_active);

-- 2. Deterministic Classification of Existing '6X9' & Safe Registration of 'METAL_GREY'
DO $$
DECLARE
    v_6x9_count INT;
    v_name_conflict INT;
    v_code_conflict INT;
    v_metal_grey_id INT;
    v_metal_grey_pricing_type VARCHAR(10);
BEGIN
    -- Verify canonical 6X9 identity without guessing display names
    SELECT COUNT(*) INTO v_6x9_count
    FROM public.materials
    WHERE UPPER(TRIM(code)) = '6X9';

    IF v_6x9_count <> 1 THEN
        RAISE EXCEPTION 'Migration 019 abort: Expected exactly 1 existing material with code 6X9, found %', v_6x9_count;
    END IF;

    -- Classify 6X9 as FIXED while preserving ID, code, name, is_active, vehicle prices, versions, and audit history
    UPDATE public.materials
    SET pricing_type = 'FIXED'
    WHERE UPPER(TRIM(code)) = '6X9';

    -- Guard against ambiguous Metal Grey identity or code collision
    SELECT COUNT(*) INTO v_name_conflict
    FROM public.materials
    WHERE LOWER(TRIM(name)) = 'metal grey'
      AND UPPER(TRIM(code)) <> 'METAL_GREY';

    IF v_name_conflict > 0 THEN
        RAISE EXCEPTION 'Migration 019 abort: Existing material named "Metal Grey" uses an unexpected code';
    END IF;

    SELECT COUNT(*) INTO v_code_conflict
    FROM public.materials
    WHERE UPPER(TRIM(code)) = 'METAL_GREY'
      AND LOWER(TRIM(name)) <> 'metal grey';

    IF v_code_conflict > 0 THEN
        RAISE EXCEPTION 'Migration 019 abort: Material code METAL_GREY is already assigned to another product';
    END IF;

    SELECT id, pricing_type INTO v_metal_grey_id, v_metal_grey_pricing_type
    FROM public.materials
    WHERE UPPER(TRIM(code)) = 'METAL_GREY'
    LIMIT 1;

    IF v_metal_grey_id IS NULL THEN
        INSERT INTO public.materials (
            code,
            name,
            unit,
            current_unit_price,
            is_active,
            version,
            pricing_type,
            fixed_price_initialized
        )
        VALUES (
            'METAL_GREY',
            'Metal Grey',
            'm³',
            0.00,
            false,
            1,
            'FIXED',
            false
        )
        RETURNING id INTO v_metal_grey_id;
    ELSIF v_metal_grey_pricing_type IS DISTINCT FROM 'FIXED' THEN
        -- Preserve any pre-existing prices/active status while classifying cleanly as FIXED
        UPDATE public.materials
        SET pricing_type = 'FIXED'
        WHERE id = v_metal_grey_id;
    END IF;

    -- Ensure pending NULL ft³ vehicle pricing rows exist for METAL_GREY without overwriting existing rows
    INSERT INTO public.material_vehicle_prices (material_id, vehicle_category, price_per_ft3, version)
    VALUES
        (v_metal_grey_id, 'TRACTOR', NULL, 1),
        (v_metal_grey_id, 'TIPPER', NULL, 1)
    ON CONFLICT (material_id, vehicle_category) DO NOTHING;
END
$$;

-- 3. Database Security Trigger for Fixed Pricing Initialization & Activation
CREATE OR REPLACE FUNCTION enforce_fixed_material_security()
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

        -- Transition to fixed_price_initialized = true requires an active OWNER and both positive vehicle prices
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
              AND mvp.price_per_ft3 IS NOT NULL
              AND mvp.price_per_ft3 > 0.00;

            IF v_configured_count < 2 THEN
                RAISE EXCEPTION 'Fixed material prices require valid positive TRACTOR and TIPPER rates before initialization';
            END IF;
        END IF;

        -- Prevent activating an incompletely configured or uninitialized FIXED material
        IF (TG_OP = 'INSERT' AND NEW.is_active = true)
           OR (TG_OP = 'UPDATE' AND NEW.is_active = true AND OLD.is_active IS DISTINCT FROM true) THEN
            IF NEW.fixed_price_initialized IS DISTINCT FROM true THEN
                RAISE EXCEPTION 'Cannot activate a fixed-price material until the Owner initializes its prices';
            END IF;

            SELECT COUNT(*) INTO v_configured_count
            FROM public.material_vehicle_prices mvp
            WHERE mvp.material_id = NEW.id
              AND mvp.vehicle_category IN ('TRACTOR', 'TIPPER')
              AND mvp.price_per_ft3 IS NOT NULL
              AND mvp.price_per_ft3 > 0.00;

            IF v_configured_count < 2 THEN
                RAISE EXCEPTION 'Cannot activate a fixed-price material without positive TRACTOR and TIPPER prices';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_materials_fixed_pricing_security
    BEFORE INSERT OR UPDATE ON public.materials
    FOR EACH ROW EXECUTE FUNCTION enforce_fixed_material_security();

REVOKE ALL ON FUNCTION public.enforce_fixed_material_security() FROM PUBLIC;

DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
            EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_fixed_material_security() FROM %I', v_role);
        END IF;
    END LOOP;
END
$$;

-- 4. Minimal Least-Privilege Runtime Grants & Tightened RLS for npr_app_user
-- Deliberately omits UPDATE(pricing_type) so runtime cannot reclassify materials.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'npr_app_user') THEN
        GRANT UPDATE (
            fixed_price_initialized,
            fixed_price_initialized_by_user_id,
            fixed_price_initialized_at
        ) ON public.materials TO npr_app_user;

        DROP POLICY IF EXISTS app_materials_insert ON public.materials;
        CREATE POLICY app_materials_insert ON public.materials
            FOR INSERT TO npr_app_user
            WITH CHECK (
                pricing_type = 'VARIABLE'
                AND fixed_price_initialized = false
            );

        DROP POLICY IF EXISTS app_materials_update ON public.materials;
        CREATE POLICY app_materials_update ON public.materials
            FOR UPDATE TO npr_app_user
            USING (true)
            WITH CHECK (
                fixed_price_initialized = false
                OR EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = fixed_price_initialized_by_user_id
                      AND u.role = 'OWNER'
                )
            );
    END IF;
END
$$;
