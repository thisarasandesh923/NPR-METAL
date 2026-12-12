-- Up Migration
-- =============================================================================
-- Migration 018: Allow Runtime Material Creation by Owner via npr_app_user
-- Project: NPR Metal Crusher — Billing & Management System
-- Notes:
--   • Grants least-privilege INSERT permission on public.materials and USAGE/SELECT
--     on public.materials_id_seq to runtime role npr_app_user so OWNER accounts
--     can register new aggregates through the application API.
--   • Adds RLS INSERT policy app_materials_insert on public.materials while
--     preserving RLS enforcement, existing constraints (unit = 'm³', unique code),
--     and append-only price history / audit protections.
--   • Does NOT alter existing materials, vehicle prices, or historical invoices.
-- =============================================================================

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'npr_app_user') THEN
        GRANT USAGE, SELECT ON SEQUENCE public.materials_id_seq TO npr_app_user;
        GRANT INSERT ON public.materials TO npr_app_user;

        DROP POLICY IF EXISTS app_materials_insert ON public.materials;
        CREATE POLICY app_materials_insert ON public.materials
            FOR INSERT TO npr_app_user
            WITH CHECK (true);
    END IF;
END
$$;
