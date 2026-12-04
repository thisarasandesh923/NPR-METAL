-- Up Migration
-- =============================================================================
-- Migration 020: Fixed Pricing RLS Lifecycle Independence
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Forward-only RLS policy refinement on public.materials (`app_materials_update`).
--   • Decouples subsequent legitimate material updates (e.g., status toggles,
--     optimistic version bumps) from the historical initializer's *current*
--     `public.users.role` if a privileged DBA later changes that account's role.
--   • Preserves active-'OWNER' enforcement at initialization transition inside
--     trigger `trg_materials_fixed_pricing_security` (`enforce_fixed_material_security()`),
--     initialization metadata immutability (`fixed_price_initialized*`),
--     `pricing_type` immutability, foreign key integrity, and zero additional grants.
-- =============================================================================

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'npr_app_user') THEN
        DROP POLICY IF EXISTS app_materials_update ON public.materials;
        CREATE POLICY app_materials_update ON public.materials
            FOR UPDATE TO npr_app_user
            USING (true)
            WITH CHECK (
                fixed_price_initialized = false
                OR EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = fixed_price_initialized_by_user_id
                )
            );
    END IF;
END
$$;
