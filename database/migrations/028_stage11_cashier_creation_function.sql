-- Up Migration
-- =============================================================================
-- Migration 028: Stage 11 Owner-Controlled Cashier Creation Guard
-- Project: NPR Metal Crusher - Billing & Management System
--
-- Forward-only migration.
-- Preserve migrations 001-027.
-- DEVELOPMENT ONLY - DO NOT APPLY TO PRODUCTION WITHOUT AUTHORIZATION.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.create_cashier_account(
    p_actor_user_id UUID,
    p_username VARCHAR(50),
    p_password_hash VARCHAR(255),
    p_full_name VARCHAR(100),
    p_is_active BOOLEAN DEFAULT true
)
RETURNS TABLE (
    id UUID,
    username VARCHAR(50),
    full_name VARCHAR(100),
    role VARCHAR(20),
    is_active BOOLEAN,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_actor_role VARCHAR(20);
    v_actor_active BOOLEAN;
BEGIN
    SELECT u.role, u.is_active
    INTO v_actor_role, v_actor_active
    FROM public.users u
    WHERE u.id = p_actor_user_id;

    IF v_actor_role IS DISTINCT FROM 'OWNER' OR v_actor_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Only an active OWNER can create cashier accounts.'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    INSERT INTO public.users (username, password_hash, full_name, role, is_active)
    VALUES (p_username, p_password_hash, p_full_name, 'CASHIER', COALESCE(p_is_active, true))
    RETURNING
        public.users.id,
        public.users.username,
        public.users.full_name,
        public.users.role,
        public.users.is_active,
        public.users.created_at,
        public.users.updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.create_cashier_account(UUID, VARCHAR, VARCHAR, VARCHAR, BOOLEAN) FROM PUBLIC;

DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            EXECUTE format(
                'REVOKE ALL ON FUNCTION public.create_cashier_account(UUID, VARCHAR, VARCHAR, VARCHAR, BOOLEAN) FROM %I',
                v_role
            );
        END IF;
    END LOOP;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'npr_app_user') THEN
        GRANT EXECUTE ON FUNCTION public.create_cashier_account(UUID, VARCHAR, VARCHAR, VARCHAR, BOOLEAN) TO npr_app_user;
    END IF;
END
$$;
