-- =============================================================================
-- Manual DBA Script: Apply Least-Privilege Grants & RLS Policies to npr_app_user
-- Project: NPR Metal Crusher — Billing & Management System
-- Execution Order: Run ONLY after migrations 001-006 are applied.
-- Recommended Staged Prerequisites (create NOLOGIN first, verify policies,
-- set SCRAM-SHA-256 password out-of-band without shell/SQL logs, then LOGIN):
--   CREATE ROLE npr_app_user WITH
--     NOLOGIN
--     NOSUPERUSER
--     NOCREATEDB
--     NOCREATEROLE
--     NOREPLICATION
--     NOINHERIT
--     NOBYPASSRLS;
-- Supavisor Session Pooler username format (port 5432):
--   npr_app_user.<PROJECT_REF>
-- =============================================================================

BEGIN;

-- 0. Fail-Closed Preflight Verification (Role Attributes, Membership, Ownership & Migration 006 State)
DO $$
DECLARE
    v_role RECORD;
    v_member_count INT;
    v_owned_rel_count INT;
    v_owned_proc_count INT;
    v_tbl TEXT;
    v_view TEXT;
    v_has_rls BOOLEAN;
    v_view_opts TEXT[];
    v_secdef BOOLEAN;
    v_proconfig TEXT[];
BEGIN
    SELECT oid, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
    INTO v_role
    FROM pg_roles
    WHERE rolname = 'npr_app_user';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Role "npr_app_user" does not exist. Create it with NOSUPERUSER NOBYPASSRLS NOINHERIT first.';
    END IF;

    IF NOT v_role.rolcanlogin THEN
        RAISE NOTICE 'Role "npr_app_user" is in staged NOLOGIN mode; set SCRAM-SHA-256 password and enable LOGIN only after verifying grants and RLS.';
    END IF;

    IF v_role.rolsuper OR v_role.rolcreatedb OR v_role.rolcreaterole OR v_role.rolreplication OR v_role.rolbypassrls THEN
        RAISE EXCEPTION 'Role "npr_app_user" has unsafe elevated attributes (expected NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS).';
    END IF;

    SELECT COUNT(*) INTO v_member_count
    FROM pg_auth_members
    WHERE member = v_role.oid;

    IF v_member_count > 0 THEN
        RAISE EXCEPTION 'Role "npr_app_user" must not belong to any parent roles (found % role memberships).', v_member_count;
    END IF;

    SELECT COUNT(*) INTO v_owned_rel_count
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relowner = v_role.oid;

    SELECT COUNT(*) INTO v_owned_proc_count
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proowner = v_role.oid;

    IF v_owned_rel_count > 0 OR v_owned_proc_count > 0 THEN
        RAISE EXCEPTION 'Role "npr_app_user" must not own schema objects in public (relations=%, functions=%).',
            v_owned_rel_count, v_owned_proc_count;
    END IF;

    FOREACH v_tbl IN ARRAY ARRAY[
        'users', 'user_sessions', 'customers', 'materials', 'material_price_history',
        'invoices', 'invoice_items', 'payments', 'payment_adjustments',
        'credit_notes', 'idempotency_records', 'audit_logs'
    ]
    LOOP
        SELECT c.relrowsecurity INTO v_has_rls
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = v_tbl AND c.relkind = 'r';

        IF v_has_rls IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'Unexpected schema state: table public.% is missing or lacks RLS (apply migrations 001-006 first).', v_tbl;
        END IF;
    END LOOP;

    FOREACH v_view IN ARRAY ARRAY[
        'invoice_ledger_view',
        'daily_cash_reconciliation_view',
        'cashier_shift_reconciliation_view',
        'customer_balances_view'
    ]
    LOOP
        SELECT c.reloptions INTO v_view_opts
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = v_view AND c.relkind = 'v';

        IF v_view_opts IS NULL OR NOT ('security_invoker=true' = ANY(v_view_opts)) THEN
            RAISE EXCEPTION 'Unexpected schema state: view public.% is missing security_invoker=true (apply migration 006 first).', v_view;
        END IF;
    END LOOP;

    SELECT p.prosecdef, p.proconfig INTO v_secdef, v_proconfig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'enforce_payment_adjustment_bounds';

    IF v_secdef IS DISTINCT FROM true
       OR v_proconfig IS NULL
       OR NOT ('search_path=pg_catalog, pg_temp' = ANY(v_proconfig)) THEN
        RAISE EXCEPTION 'Unexpected schema state: public.enforce_payment_adjustment_bounds() lacks migration 006 SECURITY DEFINER hardening.';
    END IF;
END
$$;

-- 1. Clean Baseline Reset & Schema Hardening
REVOKE CREATE ON SCHEMA public FROM npr_app_user;
GRANT USAGE ON SCHEMA public TO npr_app_user;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM npr_app_user;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM npr_app_user;

DO $$
BEGIN
    IF to_regclass('public.pgmigrations') IS NOT NULL THEN
        REVOKE ALL ON TABLE public.pgmigrations FROM npr_app_user;
    END IF;
END
$$;

REVOKE ALL ON FUNCTION
    set_updated_at(), forbid_append_only_mutation(), enforce_price_history_owner(),
    enforce_invoice_before_insert(), enforce_invoice_before_update(), forbid_invoice_delete(),
    verify_invoice_finalized_on_commit(), enforce_invoice_item_immutability(),
    enforce_payment_insert_bounds(), enforce_payment_adjustment_bounds(),
    enforce_credit_note_bounds(), verify_credit_note_resolution_on_commit()
FROM npr_app_user;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM npr_app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM npr_app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM npr_app_user;

-- 2. Minimal Sequence Access (Strictly tables with INSERT privilege; excludes pgmigrations_id_seq)
GRANT USAGE, SELECT ON SEQUENCE
    invoice_number_seq,
    receipt_number_seq,
    adjustment_number_seq,
    credit_note_number_seq,
    customers_id_seq,
    materials_id_seq,
    material_price_history_id_seq,
    invoices_id_seq,
    invoice_items_id_seq,
    payments_id_seq,
    payment_adjustments_id_seq,
    credit_notes_id_seq,
    audit_logs_id_seq
TO npr_app_user;

-- 3. Column-Restricted & Append-Only Table Grants (NO DELETE on financial/identity tables)
GRANT SELECT ON users TO npr_app_user;
GRANT UPDATE (password_hash, full_name, is_active, updated_at) ON users TO npr_app_user;

GRANT SELECT, INSERT, DELETE ON user_sessions TO npr_app_user;
GRANT UPDATE (ip_address, user_agent, expires_at) ON user_sessions TO npr_app_user;

GRANT SELECT, INSERT ON customers TO npr_app_user;
GRANT UPDATE (name, phone, location, notes, updated_at) ON customers TO npr_app_user;

GRANT SELECT, INSERT ON materials TO npr_app_user;
GRANT UPDATE (name, current_unit_price, is_active, updated_at) ON materials TO npr_app_user;
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'materials' AND column_name = 'version'
    ) THEN
        GRANT UPDATE (version) ON materials TO npr_app_user;
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'materials' AND column_name = 'fixed_price_initialized'
    ) THEN
        GRANT UPDATE (
            fixed_price_initialized,
            fixed_price_initialized_by_user_id,
            fixed_price_initialized_at
        ) ON materials TO npr_app_user;
    END IF;
END
$$;
GRANT SELECT, INSERT ON material_price_history TO npr_app_user;

GRANT SELECT, INSERT ON invoices TO npr_app_user;
GRANT UPDATE (subtotal, grand_total, status, issued_at) ON invoices TO npr_app_user;
GRANT SELECT, INSERT ON invoice_items TO npr_app_user;
GRANT SELECT, INSERT ON payments TO npr_app_user;
GRANT SELECT, INSERT ON payment_adjustments TO npr_app_user;
GRANT SELECT, INSERT ON credit_notes TO npr_app_user;
GRANT SELECT, INSERT ON audit_logs TO npr_app_user;
GRANT SELECT, INSERT, DELETE ON idempotency_records TO npr_app_user;

-- 4. Reporting Views (Read-Only, security_invoker = true)
GRANT SELECT ON
    invoice_ledger_view,
    daily_cash_reconciliation_view,
    cashier_shift_reconciliation_view,
    customer_balances_view
TO npr_app_user;

-- 5. Operation-Scoped Row-Level Security Policies (Compatible with NOBYPASSRLS)
DROP POLICY IF EXISTS app_users_select ON users;
DROP POLICY IF EXISTS app_users_insert_cashier ON users;
DROP POLICY IF EXISTS app_users_update ON users;
CREATE POLICY app_users_select ON users FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_users_update ON users FOR UPDATE TO npr_app_user USING (true) WITH CHECK (true);

DO $$
BEGIN
    IF to_regprocedure('public.create_cashier_account(uuid, character varying, character varying, character varying, boolean)') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION public.create_cashier_account(UUID, VARCHAR, VARCHAR, VARCHAR, BOOLEAN) FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION public.create_cashier_account(UUID, VARCHAR, VARCHAR, VARCHAR, BOOLEAN) TO npr_app_user;
    END IF;
END
$$;

DROP POLICY IF EXISTS app_sessions_select ON user_sessions;
DROP POLICY IF EXISTS app_sessions_insert ON user_sessions;
DROP POLICY IF EXISTS app_sessions_update ON user_sessions;
DROP POLICY IF EXISTS app_sessions_delete ON user_sessions;
CREATE POLICY app_sessions_select ON user_sessions FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_sessions_insert ON user_sessions FOR INSERT TO npr_app_user WITH CHECK (true);
CREATE POLICY app_sessions_update ON user_sessions FOR UPDATE TO npr_app_user USING (true) WITH CHECK (true);
CREATE POLICY app_sessions_delete ON user_sessions FOR DELETE TO npr_app_user USING (true);

DROP POLICY IF EXISTS app_customers_select ON customers;
DROP POLICY IF EXISTS app_customers_insert ON customers;
DROP POLICY IF EXISTS app_customers_update ON customers;
CREATE POLICY app_customers_select ON customers FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_customers_insert ON customers FOR INSERT TO npr_app_user WITH CHECK (true);
CREATE POLICY app_customers_update ON customers FOR UPDATE TO npr_app_user USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS app_materials_select ON materials;
DROP POLICY IF EXISTS app_materials_insert ON materials;
DROP POLICY IF EXISTS app_materials_update ON materials;
CREATE POLICY app_materials_select ON materials FOR SELECT TO npr_app_user USING (true);
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'materials' AND column_name = 'pricing_type'
    ) THEN
        IF to_regprocedure('enforce_fixed_material_security()') IS NOT NULL THEN
            REVOKE ALL ON FUNCTION enforce_fixed_material_security() FROM npr_app_user;
        END IF;

        CREATE POLICY app_materials_insert ON materials
            FOR INSERT TO npr_app_user
            WITH CHECK (
                pricing_type = 'VARIABLE'
                AND fixed_price_initialized = false
            );

        CREATE POLICY app_materials_update ON materials
            FOR UPDATE TO npr_app_user
            USING (true)
            WITH CHECK (
                fixed_price_initialized = false
                OR EXISTS (
                    SELECT 1 FROM users u
                    WHERE u.id = fixed_price_initialized_by_user_id
                )
            );
    ELSE
        CREATE POLICY app_materials_insert ON materials FOR INSERT TO npr_app_user WITH CHECK (true);
        CREATE POLICY app_materials_update ON materials FOR UPDATE TO npr_app_user USING (true) WITH CHECK (true);
    END IF;
END
$$;

DROP POLICY IF EXISTS app_price_history_select ON material_price_history;
DROP POLICY IF EXISTS app_price_history_insert ON material_price_history;
CREATE POLICY app_price_history_select ON material_price_history FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_price_history_insert ON material_price_history FOR INSERT TO npr_app_user
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM users u
            WHERE u.id = changed_by_user_id AND u.role IN ('OWNER', 'CASHIER') AND u.is_active = true
        )
    );

DROP POLICY IF EXISTS app_invoices_select ON invoices;
DROP POLICY IF EXISTS app_invoices_insert ON invoices;
DROP POLICY IF EXISTS app_invoices_update ON invoices;
CREATE POLICY app_invoices_select ON invoices FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_invoices_insert ON invoices FOR INSERT TO npr_app_user WITH CHECK (status = 'DRAFT');
CREATE POLICY app_invoices_update ON invoices FOR UPDATE TO npr_app_user
    USING (status IN ('DRAFT', 'ISSUED'))
    WITH CHECK (status IN ('ISSUED', 'CANCELLED'));

DROP POLICY IF EXISTS app_invoice_items_select ON invoice_items;
DROP POLICY IF EXISTS app_invoice_items_insert ON invoice_items;
CREATE POLICY app_invoice_items_select ON invoice_items FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_invoice_items_insert ON invoice_items FOR INSERT TO npr_app_user
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM invoices i WHERE i.id = invoice_id AND i.status = 'DRAFT'
        )
    );

DROP POLICY IF EXISTS app_payments_select ON payments;
DROP POLICY IF EXISTS app_payments_insert ON payments;
CREATE POLICY app_payments_select ON payments FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_payments_insert ON payments FOR INSERT TO npr_app_user
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM invoices i WHERE i.id = invoice_id AND i.status = 'ISSUED'
        )
    );

DROP POLICY IF EXISTS app_payment_adjustments_select ON payment_adjustments;
DROP POLICY IF EXISTS app_payment_adjustments_insert ON payment_adjustments;
CREATE POLICY app_payment_adjustments_select ON payment_adjustments FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_payment_adjustments_insert ON payment_adjustments FOR INSERT TO npr_app_user
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM users u
            WHERE u.id = authorized_by_owner_id AND u.role = 'OWNER' AND u.is_active = true
        )
    );

DROP POLICY IF EXISTS app_credit_notes_select ON credit_notes;
DROP POLICY IF EXISTS app_credit_notes_insert ON credit_notes;
CREATE POLICY app_credit_notes_select ON credit_notes FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_credit_notes_insert ON credit_notes FOR INSERT TO npr_app_user
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM users u
            WHERE u.id = authorized_by_owner_id AND u.role = 'OWNER' AND u.is_active = true
        )
    );

DROP POLICY IF EXISTS app_idempotency_select ON idempotency_records;
DROP POLICY IF EXISTS app_idempotency_insert ON idempotency_records;
DROP POLICY IF EXISTS app_idempotency_delete ON idempotency_records;
CREATE POLICY app_idempotency_select ON idempotency_records FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_idempotency_insert ON idempotency_records FOR INSERT TO npr_app_user WITH CHECK (true);
CREATE POLICY app_idempotency_delete ON idempotency_records FOR DELETE TO npr_app_user
    USING (expires_at < NOW());

DROP POLICY IF EXISTS app_audit_logs_select ON audit_logs;
DROP POLICY IF EXISTS app_audit_logs_insert ON audit_logs;
CREATE POLICY app_audit_logs_select ON audit_logs FOR SELECT TO npr_app_user USING (true);
CREATE POLICY app_audit_logs_insert ON audit_logs FOR INSERT TO npr_app_user WITH CHECK (true);

-- 6. Conditional Grants & RLS Policies for Migration 008 Objects (Operations & Payroll)
DO $$
BEGIN
    IF to_regclass('public.workers') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION
            enforce_operational_approval_transition(),
            enforce_owner_actor_for_finance(),
            enforce_salary_payment_bounds()
        FROM npr_app_user;

        IF to_regprocedure('enforce_payroll_period_immutability()') IS NOT NULL THEN
            REVOKE ALL ON FUNCTION enforce_payroll_period_immutability() FROM npr_app_user;
        END IF;

        GRANT USAGE, SELECT ON SEQUENCE
            advance_number_seq,
            salary_receipt_number_seq,
            expense_number_seq,
            workers_id_seq,
            worker_compensation_profiles_id_seq,
            worker_attendance_id_seq,
            machines_id_seq,
            machine_work_logs_id_seq,
            production_logs_id_seq,
            operational_approval_history_id_seq,
            payroll_periods_id_seq,
            payroll_entries_id_seq,
            worker_advances_id_seq,
            salary_payments_id_seq,
            operational_expenses_id_seq
        TO npr_app_user;

        GRANT SELECT, INSERT, UPDATE ON
            workers,
            worker_compensation_profiles,
            worker_attendance,
            machines,
            machine_work_logs,
            production_logs,
            payroll_periods,
            payroll_entries
        TO npr_app_user;

        GRANT SELECT, INSERT ON
            operational_approval_history,
            worker_advances,
            salary_payments,
            operational_expenses
        TO npr_app_user;

        DROP POLICY IF EXISTS app_workers_all ON workers;
        CREATE POLICY app_workers_all ON workers FOR ALL TO npr_app_user USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS app_worker_comp_all ON worker_compensation_profiles;
        CREATE POLICY app_worker_comp_all ON worker_compensation_profiles FOR ALL TO npr_app_user
            USING (true)
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM users u
                    WHERE u.id = updated_by_owner_id AND u.role IN ('OWNER', 'CASHIER') AND u.is_active = true
                )
            );

        DROP POLICY IF EXISTS app_worker_attendance_all ON worker_attendance;
        CREATE POLICY app_worker_attendance_all ON worker_attendance FOR ALL TO npr_app_user USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS app_machines_all ON machines;
        CREATE POLICY app_machines_all ON machines FOR ALL TO npr_app_user USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS app_machine_logs_all ON machine_work_logs;
        CREATE POLICY app_machine_logs_all ON machine_work_logs FOR ALL TO npr_app_user USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS app_production_logs_all ON production_logs;
        CREATE POLICY app_production_logs_all ON production_logs FOR ALL TO npr_app_user USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS app_op_history_select ON operational_approval_history;
        DROP POLICY IF EXISTS app_op_history_insert ON operational_approval_history;
        CREATE POLICY app_op_history_select ON operational_approval_history FOR SELECT TO npr_app_user USING (true);
        CREATE POLICY app_op_history_insert ON operational_approval_history FOR INSERT TO npr_app_user WITH CHECK (true);

        DROP POLICY IF EXISTS app_payroll_periods_all ON payroll_periods;
        DROP POLICY IF EXISTS app_payroll_periods_select ON payroll_periods;
        DROP POLICY IF EXISTS app_payroll_periods_insert ON payroll_periods;
        DROP POLICY IF EXISTS app_payroll_periods_update ON payroll_periods;
        CREATE POLICY app_payroll_periods_select ON payroll_periods FOR SELECT TO npr_app_user USING (true);
        CREATE POLICY app_payroll_periods_insert ON payroll_periods FOR INSERT TO npr_app_user
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM users u
                    WHERE u.id = created_by_owner_id AND u.role IN ('OWNER', 'CASHIER') AND u.is_active = true
                )
            );
        CREATE POLICY app_payroll_periods_update ON payroll_periods FOR UPDATE TO npr_app_user
            USING (true)
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM users u
                    WHERE u.id = created_by_owner_id AND u.role IN ('OWNER', 'CASHIER') AND u.is_active = true
                )
                AND (
                    approved_by_owner_id IS NULL
                    OR EXISTS (
                        SELECT 1 FROM users u
                        WHERE u.id = approved_by_owner_id AND u.role = 'OWNER' AND u.is_active = true
                    )
                )
            );

        DROP POLICY IF EXISTS app_payroll_entries_all ON payroll_entries;
        CREATE POLICY app_payroll_entries_all ON payroll_entries FOR ALL TO npr_app_user USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS app_worker_advances_select ON worker_advances;
        DROP POLICY IF EXISTS app_worker_advances_insert ON worker_advances;
        CREATE POLICY app_worker_advances_select ON worker_advances FOR SELECT TO npr_app_user USING (true);
        CREATE POLICY app_worker_advances_insert ON worker_advances FOR INSERT TO npr_app_user
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM users u
                    WHERE u.id = authorized_by_owner_id AND u.role IN ('OWNER', 'CASHIER') AND u.is_active = true
                )
            );

        DROP POLICY IF EXISTS app_salary_payments_select ON salary_payments;
        DROP POLICY IF EXISTS app_salary_payments_insert ON salary_payments;
        CREATE POLICY app_salary_payments_select ON salary_payments FOR SELECT TO npr_app_user USING (true);
        CREATE POLICY app_salary_payments_insert ON salary_payments FOR INSERT TO npr_app_user
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM users u
                    WHERE u.id = paid_by_owner_id AND u.role IN ('OWNER', 'CASHIER') AND u.is_active = true
                )
            );

        DROP POLICY IF EXISTS app_expenses_select ON operational_expenses;
        DROP POLICY IF EXISTS app_expenses_insert ON operational_expenses;
        CREATE POLICY app_expenses_select ON operational_expenses FOR SELECT TO npr_app_user USING (true);
        CREATE POLICY app_expenses_insert ON operational_expenses FOR INSERT TO npr_app_user
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM users u
                    WHERE u.id = recorded_by_owner_id AND u.role IN ('OWNER', 'CASHIER') AND u.is_active = true
                )
            );

        IF to_regclass('public.salary_payment_adjustments') IS NOT NULL THEN
            REVOKE ALL ON FUNCTION enforce_salary_payment_adjustment_bounds() FROM npr_app_user;

            GRANT USAGE, SELECT ON SEQUENCE salary_adjustment_number_seq TO npr_app_user;
            GRANT USAGE, SELECT ON SEQUENCE salary_payment_adjustments_id_seq TO npr_app_user;
            GRANT SELECT, INSERT ON salary_payment_adjustments TO npr_app_user;

            DROP POLICY IF EXISTS app_salary_payment_adjustments_select ON salary_payment_adjustments;
            CREATE POLICY app_salary_payment_adjustments_select ON salary_payment_adjustments
                FOR SELECT TO npr_app_user USING (true);

            DROP POLICY IF EXISTS app_salary_payment_adjustments_insert ON salary_payment_adjustments;
            CREATE POLICY app_salary_payment_adjustments_insert ON salary_payment_adjustments
                FOR INSERT TO npr_app_user
                WITH CHECK (
                    EXISTS (
                        SELECT 1 FROM users u
                        WHERE u.id = authorized_by_owner_id AND u.role = 'OWNER' AND u.is_active = true
                    )
                );
        END IF;
    END IF;
END
$$;

-- 7. Conditional Grants & RLS Policies for Migration 015 / 021 / 022 Objects (Vehicle Pricing, Per-Load Governance & Per-Item Vehicles)
DO $$
BEGIN
    IF to_regprocedure('enforce_material_vehicle_price_basis()') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION enforce_material_vehicle_price_basis() FROM npr_app_user;
    END IF;
    IF to_regprocedure('enforce_invoice_item_pricing_integrity()') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION enforce_invoice_item_pricing_integrity() FROM npr_app_user;
    END IF;

    IF to_regclass('public.material_vehicle_prices') IS NOT NULL THEN
        GRANT USAGE, SELECT ON SEQUENCE
            material_vehicle_prices_id_seq,
            material_vehicle_price_history_id_seq
        TO npr_app_user;

        GRANT SELECT, INSERT, UPDATE ON material_vehicle_prices TO npr_app_user;
        GRANT SELECT, INSERT ON material_vehicle_price_history TO npr_app_user;

        DROP POLICY IF EXISTS app_mat_veh_prices_select ON material_vehicle_prices;
        DROP POLICY IF EXISTS app_mat_veh_prices_insert ON material_vehicle_prices;
        DROP POLICY IF EXISTS app_mat_veh_prices_update ON material_vehicle_prices;

        CREATE POLICY app_mat_veh_prices_select ON material_vehicle_prices
            FOR SELECT TO npr_app_user USING (true);
        CREATE POLICY app_mat_veh_prices_insert ON material_vehicle_prices
            FOR INSERT TO npr_app_user WITH CHECK (true);
        CREATE POLICY app_mat_veh_prices_update ON material_vehicle_prices
            FOR UPDATE TO npr_app_user USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS app_mat_veh_price_history_select ON material_vehicle_price_history;
        DROP POLICY IF EXISTS app_mat_veh_price_history_insert ON material_vehicle_price_history;

        CREATE POLICY app_mat_veh_price_history_select ON material_vehicle_price_history
            FOR SELECT TO npr_app_user USING (true);
        CREATE POLICY app_mat_veh_price_history_insert ON material_vehicle_price_history
            FOR INSERT TO npr_app_user
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM users u
                    WHERE u.id = changed_by_user_id AND u.role IN ('OWNER', 'CASHIER') AND u.is_active = true
                )
            );
    END IF;
END
$$;

-- 8. Conditional Grants & RLS Policies for Migration 024 Objects (Payment Intents & Collection Batches)
DO $$
BEGIN
    IF to_regprocedure('public.validate_planned_allocations_jsonb(JSONB, VARCHAR, NUMERIC, BIGINT)') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION public.validate_planned_allocations_jsonb(JSONB, VARCHAR, NUMERIC, BIGINT) FROM npr_app_user;
    END IF;
    IF to_regprocedure('public.enforce_payment_intent_lifecycle()') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION public.enforce_payment_intent_lifecycle() FROM npr_app_user;
    END IF;
    IF to_regprocedure('public.enforce_collection_batch_before_insert()') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION public.enforce_collection_batch_before_insert() FROM npr_app_user;
    END IF;
    IF to_regprocedure('public.enforce_payment_batch_child_guard()') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION public.enforce_payment_batch_child_guard() FROM npr_app_user;
    END IF;
    IF to_regprocedure('public.verify_collection_batch_on_commit()') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION public.verify_collection_batch_on_commit() FROM npr_app_user;
    END IF;
    IF to_regprocedure('public.verify_payment_intent_committed_on_commit()') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION public.verify_payment_intent_committed_on_commit() FROM npr_app_user;
    END IF;

    IF to_regclass('public.payment_intents') IS NOT NULL AND to_regclass('public.collection_batches') IS NOT NULL THEN
        IF to_regprocedure('public.format_collection_number(BIGINT)') IS NOT NULL THEN
            GRANT EXECUTE ON FUNCTION public.format_collection_number(BIGINT) TO npr_app_user;
        END IF;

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

-- 9. Conditional Grants & RLS Policies for Migration 025 Objects (Invoice Issuance Intents & Guards)
DO $$
DECLARE
    v_fn TEXT;
BEGIN
    FOREACH v_fn IN ARRAY ARRAY[
        'public.enforce_payment_intent_initial_hash()',
        'public.enforce_payment_intent_terminal_guard()',
        'public.validate_issuance_decimal(JSONB, INTEGER, NUMERIC, NUMERIC, TEXT)',
        'public.validate_issuance_customer_payload(BIGINT, JSONB)',
        'public.validate_invoice_issuance_payload_jsonb(JSONB, NUMERIC)',
        'public.enforce_invoice_issuance_intent_lifecycle()',
        'public.enforce_invoice_issuance_link()',
        'public.enforce_issuance_initial_payment()',
        'public.verify_invoice_issuance_commit()',
        'public.verify_invoice_linked_issuance_intent()',
        'public.enforce_collection_expected_balance()',
        'public.verify_issuance_authoritative_prices()',
        'public.enforce_ready_supersession_safety()',
        'public.enforce_customer_issuance_provenance()',
        'public.enforce_invoice_customer_provenance()',
        'public.verify_customer_issuance_commit()',
        'public.enforce_issuance_same_tx_correction_guard()'
    ]
    LOOP
        IF to_regprocedure(v_fn) IS NOT NULL THEN
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM npr_app_user', v_fn);
        END IF;
    END LOOP;

    IF to_regclass('public.tx_issuance_commit_guards') IS NOT NULL THEN
        REVOKE ALL ON TABLE public.tx_issuance_commit_guards FROM PUBLIC, anon, authenticated, npr_app_user;
    END IF;

    IF to_regclass('public.invoice_issuance_intents') IS NOT NULL THEN
        REVOKE ALL ON TABLE public.invoice_issuance_intents FROM npr_app_user;
        GRANT SELECT, INSERT, UPDATE ON TABLE public.invoice_issuance_intents TO npr_app_user;
        REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.invoice_issuance_intents FROM npr_app_user;

        DROP POLICY IF EXISTS issuance_intents_runtime_select ON public.invoice_issuance_intents;
        DROP POLICY IF EXISTS issuance_intents_runtime_insert ON public.invoice_issuance_intents;
        DROP POLICY IF EXISTS issuance_intents_runtime_update ON public.invoice_issuance_intents;

        CREATE POLICY issuance_intents_runtime_select ON public.invoice_issuance_intents
            FOR SELECT TO npr_app_user USING (true);
        CREATE POLICY issuance_intents_runtime_insert ON public.invoice_issuance_intents
            FOR INSERT TO npr_app_user WITH CHECK (status = 'DRAFT');
        CREATE POLICY issuance_intents_runtime_update ON public.invoice_issuance_intents
            FOR UPDATE TO npr_app_user
            USING (true)
            WITH CHECK (status IN ('DRAFT', 'READY', 'COMMITTED', 'CANCELLED'));
    END IF;
END
$$;

-- 10. Conditional Grants & RLS Policies for Migration 026 Objects (Stage 09 Financial Corrections)
DO $$
DECLARE
    v_fn TEXT;
BEGIN
    FOREACH v_fn IN ARRAY ARRAY[
        'public.enforce_invoice_replacement_link()',
        'public.enforce_intent_replacement_link()',
        'public.enforce_expense_adjustment_bounds()',
        'public.enforce_worker_advance_adjustment_bounds()'
    ]
    LOOP
        IF to_regprocedure(v_fn) IS NOT NULL THEN
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM npr_app_user', v_fn);
        END IF;
    END LOOP;

    IF to_regclass('public.operational_expense_adjustments') IS NOT NULL
       AND to_regclass('public.worker_advance_adjustments') IS NOT NULL THEN
        GRANT USAGE, SELECT ON SEQUENCE
            public.expense_adjustment_number_seq,
            public.operational_expense_adjustments_id_seq,
            public.advance_adjustment_number_seq,
            public.worker_advance_adjustments_id_seq
        TO npr_app_user;

        GRANT SELECT, INSERT ON TABLE
            public.operational_expense_adjustments,
            public.worker_advance_adjustments
        TO npr_app_user;

        DROP POLICY IF EXISTS app_expense_adjustments_select ON public.operational_expense_adjustments;
        DROP POLICY IF EXISTS app_expense_adjustments_insert ON public.operational_expense_adjustments;
        CREATE POLICY app_expense_adjustments_select
            ON public.operational_expense_adjustments
            FOR SELECT TO npr_app_user
            USING (true);
        CREATE POLICY app_expense_adjustments_insert
            ON public.operational_expense_adjustments
            FOR INSERT TO npr_app_user
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = authorized_by_owner_id
                      AND u.role = 'OWNER'
                      AND u.is_active = true
                )
            );

        DROP POLICY IF EXISTS app_worker_advance_adjustments_select ON public.worker_advance_adjustments;
        DROP POLICY IF EXISTS app_worker_advance_adjustments_insert ON public.worker_advance_adjustments;
        CREATE POLICY app_worker_advance_adjustments_select
            ON public.worker_advance_adjustments
            FOR SELECT TO npr_app_user
            USING (true);
        CREATE POLICY app_worker_advance_adjustments_insert
            ON public.worker_advance_adjustments
            FOR INSERT TO npr_app_user
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = authorized_by_owner_id
                      AND u.role = 'OWNER'
                      AND u.is_active = true
                )
            );
    END IF;
END
$$;

-- =============================================================================
-- 11. Conditional Grants & RLS Policies for Migration 027 Objects
-- =============================================================================
DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            IF to_regclass('public.operational_record_corrections') IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON TABLE public.operational_record_corrections FROM %I', v_role);
                EXECUTE format('REVOKE ALL ON SEQUENCE public.operational_record_correction_seq FROM %I', v_role);
                EXECUTE format('REVOKE ALL ON SEQUENCE public.operational_record_corrections_id_seq FROM %I', v_role);
            END IF;
            IF to_regprocedure('public.enforce_operational_record_correction()') IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_operational_record_correction() FROM %I', v_role);
            END IF;
        END IF;
    END LOOP;

    IF to_regclass('public.operational_record_corrections') IS NOT NULL THEN
        GRANT USAGE, SELECT ON SEQUENCE
            public.operational_record_correction_seq,
            public.operational_record_corrections_id_seq
        TO npr_app_user;

        GRANT SELECT, INSERT ON TABLE public.operational_record_corrections TO npr_app_user;

        DROP POLICY IF EXISTS app_operational_record_corrections_select ON public.operational_record_corrections;
        DROP POLICY IF EXISTS app_operational_record_corrections_insert ON public.operational_record_corrections;
        CREATE POLICY app_operational_record_corrections_select
            ON public.operational_record_corrections
            FOR SELECT TO npr_app_user
            USING (true);
        CREATE POLICY app_operational_record_corrections_insert
            ON public.operational_record_corrections
            FOR INSERT TO npr_app_user
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = authorized_by_owner_id
                      AND u.role = 'OWNER'
                      AND u.is_active = true
                )
            );
    END IF;
END
$$;

-- =============================================================================
-- 12. Conditional Grants & RLS Policies for Migration 030 Objects (Stage 17B.1)
-- =============================================================================
DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            IF to_regclass('public.financial_attribution_batches') IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON TABLE public.financial_attribution_batches FROM %I', v_role);
                EXECUTE format('REVOKE ALL ON TABLE public.financial_event_attributions FROM %I', v_role);
                EXECUTE format('REVOKE ALL ON SEQUENCE public.financial_attribution_batch_seq FROM %I', v_role);
                EXECUTE format('REVOKE ALL ON SEQUENCE public.financial_attribution_batches_id_seq FROM %I', v_role);
                EXECUTE format('REVOKE ALL ON SEQUENCE public.financial_event_attributions_id_seq FROM %I', v_role);
            END IF;
        END IF;
    END LOOP;

    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            IF to_regprocedure('public.enforce_financial_attribution_batch_insert()') IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_financial_attribution_batch_insert() FROM %I', v_role);
            END IF;
            IF to_regprocedure('public.enforce_financial_event_attribution_insert()') IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_financial_event_attribution_insert() FROM %I', v_role);
            END IF;
        END IF;
    END LOOP;

    IF to_regclass('public.financial_attribution_batches') IS NOT NULL
       AND to_regclass('public.financial_event_attributions') IS NOT NULL THEN
        GRANT USAGE, SELECT ON SEQUENCE
            public.financial_attribution_batch_seq,
            public.financial_attribution_batches_id_seq,
            public.financial_event_attributions_id_seq
        TO npr_app_user;

        GRANT SELECT, INSERT ON TABLE
            public.financial_attribution_batches,
            public.financial_event_attributions
        TO npr_app_user;

        DROP POLICY IF EXISTS app_fin_attr_batches_select ON public.financial_attribution_batches;
        DROP POLICY IF EXISTS app_fin_attr_batches_insert ON public.financial_attribution_batches;
        CREATE POLICY app_fin_attr_batches_select
            ON public.financial_attribution_batches
            FOR SELECT TO npr_app_user
            USING (true);
        CREATE POLICY app_fin_attr_batches_insert
            ON public.financial_attribution_batches
            FOR INSERT TO npr_app_user
            WITH CHECK (
                NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
                AND current_setting('app.current_user_role', true) = 'OWNER'
                AND authorized_by_owner_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
                AND EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = authorized_by_owner_id
                      AND u.role = 'OWNER'
                      AND u.is_active = true
                )
            );

        DROP POLICY IF EXISTS app_fin_event_attr_select ON public.financial_event_attributions;
        DROP POLICY IF EXISTS app_fin_event_attr_insert ON public.financial_event_attributions;
        CREATE POLICY app_fin_event_attr_select
            ON public.financial_event_attributions
            FOR SELECT TO npr_app_user
            USING (true);
        CREATE POLICY app_fin_event_attr_insert
            ON public.financial_event_attributions
            FOR INSERT TO npr_app_user
            WITH CHECK (
                NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
                AND current_setting('app.current_user_role', true) = 'OWNER'
                AND authorized_by_owner_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
                AND EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = authorized_by_owner_id
                      AND u.role = 'OWNER'
                      AND u.is_active = true
                )
            );
    END IF;
END
$$;

-- =============================================================================
-- 13. Conditional Grants & RLS Policies for Migration 031 Objects (Stage 17E)
-- =============================================================================
DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            IF to_regclass('public.cash_custody_movements') IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON TABLE public.cash_custody_movements FROM %I', v_role);
                EXECUTE format('REVOKE ALL ON TABLE public.cash_reconciliation_records FROM %I', v_role);
                EXECUTE format('REVOKE ALL ON SEQUENCE public.cash_custody_movement_seq FROM %I', v_role);
                EXECUTE format('REVOKE ALL ON SEQUENCE public.cash_custody_movements_id_seq FROM %I', v_role);
                EXECUTE format('REVOKE ALL ON SEQUENCE public.cash_reconciliation_records_id_seq FROM %I', v_role);
            END IF;
        END IF;
    END LOOP;

    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'npr_app_user']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
            IF to_regprocedure('public.enforce_cash_custody_movement_insert()') IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_cash_custody_movement_insert() FROM %I', v_role);
            END IF;
            IF to_regprocedure('public.enforce_cash_reconciliation_insert()') IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON FUNCTION public.enforce_cash_reconciliation_insert() FROM %I', v_role);
            END IF;
            IF to_regprocedure('public.prevent_cash_accountability_mutation()') IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON FUNCTION public.prevent_cash_accountability_mutation() FROM %I', v_role);
            END IF;
        END IF;
    END LOOP;

    IF to_regclass('public.cash_custody_movements') IS NOT NULL
       AND to_regclass('public.cash_reconciliation_records') IS NOT NULL THEN
        IF to_regprocedure('public.format_cash_custody_movement_number(BIGINT)') IS NOT NULL THEN
            GRANT EXECUTE ON FUNCTION public.format_cash_custody_movement_number(BIGINT) TO npr_app_user;
        END IF;

        GRANT USAGE, SELECT ON SEQUENCE
            public.cash_custody_movement_seq,
            public.cash_custody_movements_id_seq,
            public.cash_reconciliation_records_id_seq
        TO npr_app_user;

        GRANT SELECT, INSERT ON TABLE
            public.cash_custody_movements,
            public.cash_reconciliation_records
        TO npr_app_user;

        DROP POLICY IF EXISTS app_cash_custody_movements_select ON public.cash_custody_movements;
        DROP POLICY IF EXISTS app_cash_custody_movements_insert ON public.cash_custody_movements;
        CREATE POLICY app_cash_custody_movements_select
            ON public.cash_custody_movements
            FOR SELECT TO npr_app_user
            USING (true);
        CREATE POLICY app_cash_custody_movements_insert
            ON public.cash_custody_movements
            FOR INSERT TO npr_app_user
            WITH CHECK (
                NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
                AND current_setting('app.current_user_role', true) = 'OWNER'
                AND recorded_by_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
                AND EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = recorded_by_user_id
                      AND u.role = 'OWNER'
                      AND u.is_active = true
                )
            );

        DROP POLICY IF EXISTS app_cash_reconciliation_select ON public.cash_reconciliation_records;
        DROP POLICY IF EXISTS app_cash_reconciliation_insert ON public.cash_reconciliation_records;
        CREATE POLICY app_cash_reconciliation_select
            ON public.cash_reconciliation_records
            FOR SELECT TO npr_app_user
            USING (true);
        CREATE POLICY app_cash_reconciliation_insert
            ON public.cash_reconciliation_records
            FOR INSERT TO npr_app_user
            WITH CHECK (
                NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
                AND current_setting('app.current_user_role', true) = 'OWNER'
                AND recorded_by_owner_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
                AND EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE u.id = recorded_by_owner_id
                      AND u.role = 'OWNER'
                      AND u.is_active = true
                )
            );
    END IF;
END
$$;

COMMIT;