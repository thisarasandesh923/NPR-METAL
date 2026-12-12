# Proposed Production Rollout Plan — Fixed Material Pricing (`6×9` & `Metal Grey`)

> **Status:** PROPOSAL FOR REVIEW ONLY — DO NOT EXECUTE WITHOUT EXPLICIT OWNER APPROVAL
>
> **Target Feature Branch (Code):** `feature/fixed-material-pricing`
>
> **Expected GitHub `main` Commit:** `1dc29d13e13c17da4fc3942fdac48d20154909e5` *(Live Render deployed commit remains UNVERIFIED until manual dashboard inspection)*
>
> **Previously Observed Production DB Baseline (Subject to Fresh Verification):** Migrations `001`–`016` `[APPLIED]` (`016_cash_change` applied `2026-11-25T12:43:28.058Z`)
>
> **Pending Production Migrations (`6` sequential):** `017_invoice_remarks.sql` -> `018_allow_material_creation.sql` -> `019_fixed_material_pricing.sql` -> `020_fixed_pricing_rls_lifecycle.sql` -> `021_fixed_per_load_pricing.sql` -> `022_per_item_vehicle_category.sql`
>
> **Runtime Policy Script:** `database/scripts/apply_runtime_role_policies.sql`

---

## Mandatory Safety Principles
- **Zero False Guarantees:** Never guarantee zero downtime or zero data-loss risk. This release requires a scheduled maintenance window during which workshop billing is paused.
- **Fresh Authoritative Snapshot Rule:** Observational preflight counts are **stale** while the workshop operates. Always capture a fresh `REPEATABLE READ READ ONLY` financial & catalog snapshot **after** Render suspension stops business writes and all in-flight transactions complete (Step 5), immediately before taking the production backup.
- **No Stale Backup Overwrites:** **NEVER** restore an older pre-deployment database backup over production after go-live; doing so would permanently destroy newer invoices, cash payments, customer balances, and payroll records.
- **Storage & Backup Protection Rules:**
  - `pg_dump -Fc` custom compression is zlib compression only, **NOT encryption**.
  - Store production backups strictly **outside** the Git repository (`-OutputDir "D:\NPR_Backups"`, never inside or via junction/symlink paths) on OS-encrypted (e.g., BitLocker), owner-ACL-restricted storage (`backup-supabase.ps1` hardens directory/archive/manifest ACLs via `icacls.exe`, verifies `icacls` exit codes, and rejects unsafe inherited `libpq` environment variables).
  - Never expose database passwords or complete connection strings in command-line arguments, manifests, logs, or reports.
- **Strict Rehearsal vs. Test Isolation:**
  - Production restore rehearsal targets **strictly** an empty local database named `npr_restore_rehearsal_db` on `127.0.0.1:55432` (`-RehearsalScope ProductionRehearsal`).
  - Automated synthetic tests use completely separate isolated synthetic names (`npr_test_db`, `npr_lock_test_db`, `npr_upgrade016_test_db`, `npr_synth_rehearsal_*`) and permanently forbid touching `npr_restore_rehearsal_db`.
  - **Never** execute destructive automated test suites against restored production data, and **never** drop an existing `npr_restore_rehearsal_db` without first verifying its identity, contents, and Owner approval.
- **Dry-Run Limitation (`node-pg-migrate` v9):** `npm --prefix backend run migrate:dry-run` configures bounded session `lock_timeout` and `statement_timeout`, **but `node-pg-migrate` dry-run is NOT strictly read-only** (it acquires/releases advisory lock `PG_MIGRATE_LOCK_ID`, runs `SET search_path`, opens/commits a transaction when `singleTransaction: true`, and executes `ensureMigrationsTable()` if `pgmigrations` is missing/incomplete). Never run `migrate:dry-run` against live production during active operations.
- **Strict Feature Scope:** Fixed **per-load** pricing (`Rs./Load` with independent Full Tractor Load Price and Full Tipper Load Price) applies exclusively to existing `6×9` (`6X9`) and `Metal Grey` (`METAL_GREY`). Migration `021` resets both fixed materials fail-closed to `is_active = false`, `fixed_price_initialized = false`, `price_per_load = NULL` (never auto-converting legacy `price_per_ft3`), blocking all Cashier invoicing on them until the Owner sets approved full-load rates. All other materials retain the existing `VARIABLE` per-`ft³` workflow and any existing `NULL` per-vehicle rates untouched. Mixed invoices combining per-`ft³` and per-`LOAD` items (`invoices.unit_snapshot = 'MIXED'`) as well as mixed per-item `TRACTOR` and `TIPPER` vehicle categories within one invoice (`invoices.vehicle_category = 'MIXED'`, with item `vehicle_category_snapshot` restricted to `'TRACTOR'` or `'TIPPER'`) are supported (`022`).

---

## Owner Render Manual Verification Checklist (`UNVERIFIED` Until Completed)
Before approving maintenance, the Owner/operator must inspect Render Dashboard directly and verify:
- [ ] **Actual Deployed Commit SHA:** Record the currently running commit under **Render Web Service -> Events / Deploys** (do not assume GitHub `main` is deployed; production DB was previously observed at `016` while `main` @ `1dc29d1` includes `017_invoice_remarks`).
- [ ] **Deployment Branch:** Confirm **Settings -> Build & Deploy -> Branch** is set strictly to **`main`** (never a feature branch).
- [ ] **Auto-Deploy Setting:** Confirm **Auto-Deploy** is set to **Off** before entering maintenance so merges cannot race ahead of migrations `017`–`022`.
- [ ] **Health Endpoint:** Confirm `GET <production-origin>/api/health` returns HTTP `200 OK`.
- [ ] **Restricted Runtime Role:** Confirm Render env `DATABASE_URL` uses `npr_app_user.<PROJECT_REF>` with `sslmode=verify-full` and `NODE_ENV=production`.
- [ ] **Absence of Privileged Credentials:** Confirm `MIGRATION_DATABASE_URL` and direct `postgres.*` credentials are **unset** on the Render Web Service.
- [ ] **Other Writers:** Confirm no other Render background workers, cron jobs, or external clients perform business writes to the production database.

---

## Ordered Production Release Procedure (12 Required Steps)

### Step 1 — Fresh Read-Only Production Preflight Verification
On a trusted operator workstation (`REPEATABLE READ READ ONLY`; never pass connection URLs on CLI or run `migrate:dry-run` on live production):
1. Verify read-only migration state (subject to fresh verification at release time):
   ```powershell
   npm --prefix backend run migrate:check
   npm --prefix backend run migrate:status
   ```
   Confirm `001`–`016` `[APPLIED]` and `017`, `018`, `019`, `020`, `021`, `022` `[PENDING]` (no unexpected applied migrations).
2. Execute read-only SQL catalog & session readiness checks via `$env:MIGRATION_DATABASE_URL` (`psql -X`):
   ```sql
   SELECT m.id, m.code, m.name, m.is_active, m.version, mvp.vehicle_category, mvp.price_per_ft3::text
   FROM public.materials m
   LEFT JOIN public.material_vehicle_prices mvp ON mvp.material_id = m.id
   WHERE UPPER(TRIM(m.code)) = '6X9'
   ORDER BY mvp.vehicle_category;

   SELECT id, code, name, is_active FROM public.materials
   WHERE UPPER(TRIM(code)) = 'METAL_GREY' OR LOWER(TRIM(name)) = 'metal grey';

   SELECT COUNT(*) AS draft_count FROM public.invoices WHERE status = 'DRAFT';

   SELECT pid, usename, state, wait_event_type, wait_event, xact_start
   FROM pg_stat_activity
   WHERE datname = current_database() AND usename LIKE 'npr_app_user%';
   ```
   - **Hard Stop:** If `6X9` material count != `1` or a `METAL_GREY` collision exists, stop and resolve catalog identity manually before proceeding.

### Step 2 — Confirm Deployed Commit & Render Deployment Settings
Complete every item in the **Owner Render Manual Verification Checklist** above (`Branch = main`, `Auto-Deploy = Off`, deployed commit recorded, `/api/health` = `200`, `MIGRATION_DATABASE_URL` absent).

### Step 3 — Obtain Explicit Owner Approval for Scheduled Maintenance
- Present fresh preflight findings (Step 1), completed Render dashboard checklist (Step 2), expected workshop billing downtime window, backup/rollback limitations, and exact pending migrations (`017`, `018`, `019`, `020`, `021`, `022`). Note that `6X9` will automatically become inactive until Owner sets Full Tractor and Full Tipper Load Prices (`Rs./Load`) in Step 11.
- **Approval Gate 1:** Proceed only after explicit Owner approval to begin maintenance.

### Step 4 — Prevent All Business Writes
- Inform workshop staff that billing and payment collection are paused.
- **Suspend the Render Web Service** (`Render Dashboard -> Suspend Web Service`) so HTTP API traffic fails at the infrastructure tier.
- *Limitation note:* The Express backend has no application-level read-only toggle; Render suspension is therefore mandatory to block all writes prior to backup and migration.

### Step 5 — Confirm All In-Flight Transactions Complete & Capture Final Pre-Backup Financial Snapshot
1. Query `pg_stat_activity` until **zero** `npr_app_user%` sessions have `state <> 'idle'` (wait calmly for natural completion; **never run `pg_terminate_backend`**):
   ```sql
   SELECT pid, usename, state, wait_event_type, wait_event, xact_start
   FROM pg_stat_activity
   WHERE datname = current_database()
     AND usename LIKE 'npr_app_user%'
     AND state <> 'idle';
   ```
2. **Capture the Final Authoritative Pre-Backup Snapshot** into an external owner-restricted JSON file (`D:\NPR_Backups\step5_snapshot.json`, capturing only the JSON line via `psql -X -t -A -v ON_ERROR_STOP=1` — valid against migrations `016` and `020` without any missing-table defaults — required by `restore-rehearsal.ps1 -RehearsalScope ProductionRehearsal`):
   ```sql
   BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
   SELECT json_build_object(
     'publicTables', (SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public'),
     'appliedMigrations', (SELECT COUNT(*) FROM public.pgmigrations),
     'latestMigration', (SELECT name FROM public.pgmigrations ORDER BY id DESC LIMIT 1),
     'issuedInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'ISSUED'),
     'draftInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'DRAFT'),
     'cancelledInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'CANCELLED'),
     'issuedGrandTotalSum', (SELECT COALESCE(SUM(grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoices WHERE status = 'ISSUED'),
     'cancelledGrandTotalSum', (SELECT COALESCE(SUM(grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoices WHERE status = 'CANCELLED'),
     'ledgerIssuedCount', (SELECT COUNT(*) FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
     'effectiveGrandTotal', (SELECT COALESCE(SUM(effective_grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
     'totalCredited', (SELECT COALESCE(SUM(total_credited), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
     'effectivePaid', (SELECT COALESCE(SUM(effective_paid), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
     'balanceDue', (SELECT COALESCE(SUM(balance_due), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
     'refundDueToCustomer', (SELECT COALESCE(SUM(refund_due_to_customer), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
     'paymentsCount', (SELECT COUNT(*) FROM public.payments),
     'paymentsSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.payments),
     'paymentAdjustmentsCount', (SELECT COUNT(*) FROM public.payment_adjustments),
     'paymentAdjustmentsSum', (SELECT COALESCE(SUM(adjustment_amount), 0.00)::NUMERIC(12,2)::text FROM public.payment_adjustments),
     'creditNotesCount', (SELECT COUNT(*) FROM public.credit_notes),
     'creditNotesSum', (SELECT COALESCE(SUM(credit_amount), 0.00)::NUMERIC(12,2)::text FROM public.credit_notes),
     'customersCount', (SELECT COUNT(*) FROM public.customers),
     'payrollPeriodsCount', (SELECT COUNT(*) FROM public.payroll_periods),
     'payrollEntriesCount', (SELECT COUNT(*) FROM public.payroll_entries),
     'payrollGrossPaySum', (SELECT COALESCE(SUM(gross_pay), 0.00)::NUMERIC(12,2)::text FROM public.payroll_entries),
     'payrollNetPayableSum', (SELECT COALESCE(SUM(net_payable), 0.00)::NUMERIC(12,2)::text FROM public.payroll_entries),
     'salaryPaymentsCount', (SELECT COUNT(*) FROM public.salary_payments),
     'salaryPaymentsSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.salary_payments),
     'salaryAdjustmentsCount', (SELECT COUNT(*) FROM public.salary_payment_adjustments),
     'salaryAdjustmentsDeltaSum', (SELECT COALESCE(SUM(adjustment_delta), 0.00)::NUMERIC(12,2)::text FROM public.salary_payment_adjustments),
     'workerAdvancesCount', (SELECT COUNT(*) FROM public.worker_advances),
     'workerAdvancesSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.worker_advances),
     'operationalExpensesCount', (SELECT COUNT(*) FROM public.operational_expenses),
     'operationalExpensesSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.operational_expenses),
     'materialsCount', (SELECT COUNT(*) FROM public.materials),
     'activeMaterialsCount', (SELECT COUNT(*) FROM public.materials WHERE is_active = true),
     'inactiveMaterialsCount', (SELECT COUNT(*) FROM public.materials WHERE is_active = false),
     'canonical6x9', (
       SELECT json_agg(json_build_object(
         'id', m.id, 'code', m.code, 'isActive', m.is_active, 'version', m.version,
         'currentUnitPrice', m.current_unit_price::NUMERIC(12,2)::text,
         'vehicleCategory', mvp.vehicle_category, 'pricePerFt3', mvp.price_per_ft3::NUMERIC(12,2)::text
       ) ORDER BY mvp.vehicle_category)
       FROM public.materials m
       LEFT JOIN public.material_vehicle_prices mvp ON mvp.material_id = m.id
       WHERE UPPER(TRIM(m.code)) = '6X9'
     ),
     'materialPriceHistoryCount', (SELECT COUNT(*) FROM public.material_price_history),
     'materialVehiclePriceHistoryCount', (SELECT COUNT(*) FROM public.material_vehicle_price_history),
     'auditLogsCount', (SELECT COUNT(*) FROM public.audit_logs)
   )::text;
   ROLLBACK;
   ```

### Step 6 — Take the Final Authoritative Production Backup
> **Critical:** Supabase Free Tier does not include automated PITR backups. Run `backup-supabase.ps1` **in-process** within the interactive operator PowerShell session (`& .\scripts\database\backup-supabase.ps1 ...`) rather than passing connection URLs or secrets via child-process CLI arguments; it reads `$env:MIGRATION_DATABASE_URL`, verifies there are no inherited `libpq` redirection variables, protects directory/archive/manifest ACLs with `icacls.exe`, verifies `pg_restore --list`, and writes a SHA-256 manifest.
```powershell
& .\scripts\database\backup-supabase.ps1 `
  -OutputDir "D:\NPR_Backups"
```
Confirm exit code `0`, verify `.dump` + `.dump.sha256.json` exist on encrypted storage outside the repository, and verify no credentials appear in terminal output.

### Step 7 — Verify Backup Integrity & Pre-Migration Restore Reconciliation (Hard Gate)
1. Inspect local isolated PostgreSQL (`127.0.0.1:55432`) for any pre-existing `npr_restore_rehearsal_db`:
   - Check `SELECT datname, pg_catalog.pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = 'npr_restore_rehearsal_db';` (using `psql -X`).
   - **Never drop an existing `npr_restore_rehearsal_db` blindly** without first verifying its identity/ownership and confirming no needed recovery archive resides there.
   - Provision a clean **empty** `npr_restore_rehearsal_db` (completely separate from synthetic test DBs `npr_test_db`, `npr_lock_test_db`, `npr_upgrade016_test_db`, `npr_synth_rehearsal_*`).
2. Invoke `restore-rehearsal.ps1` **directly in the same PowerShell session** (never spawning a child `powershell.exe` with an expanded connection string on its command line) using `$env:LOCAL_REHEARSAL_DB_URL` (`postgresql://postgres:<LOCAL_PWD>@127.0.0.1:55432/npr_restore_rehearsal_db`):
   ```powershell
   & .\scripts\database\restore-rehearsal.ps1 `
     -DumpFilePath "D:\NPR_Backups\<archive>.dump" `
     -TargetDatabaseUrl $env:LOCAL_REHEARSAL_DB_URL `
     -RehearsalScope ProductionRehearsal `
     -ExpectedSnapshotPath "D:\NPR_Backups\step5_snapshot.json"
   ```
   *(Pass `-AllowContainerPortMapping` ONLY if using an explicitly verified isolated Docker `55432->5432` container mapping.)*
3. Confirm output reports **`"archiveRestored": true`** and **`"financialReconciliation": "VERIFIED_EXACT_MATCH"`** (**Pre-Migration Reconciliation:** `016` backup matches Step 5 `step5_snapshot.json` identically across all 40 metrics):
   - **Pre-connection checks** fail before opening any PostgreSQL connection if companion `.sha256.json` is invalid/missing `tocEntryCount`, `pg_restore --list` fails, or `-ExpectedSnapshotPath` is missing, empty, malformed, incomplete, or wrongly typed.
   - **Post-restore checks** detect and reject a schema-valid but financially or count-mismatched snapshot **after** `pg_restore --single-transaction` completes against the isolated rehearsal database (`FINANCIAL RECONCILIATION MISMATCH`), never prior to restoration.
4. Rehearse running migrations `017` -> `018` -> `019` -> `020` -> `021` -> `022` cleanly on `npr_restore_rehearsal_db` and confirm expected Step 9 post-migration differences with zero unintended drift. Afterward (only with Owner confirmation once migration succeeds or recovery finishes), remove the temporary local copy safely — and never execute synthetic automated tests against `npr_restore_rehearsal_db`.

### Step 8 — Apply Only Approved Pending Migrations (`017` -> `018` -> `019` -> `020` -> `021` -> `022`)
While Render remains suspended:
```powershell
npm --prefix backend run migrate:up
```
- `backend/src/scripts/run-migrations.ts` configures session-only timeouts via parameterized `set_config` (`MIGRATION_LOCK_TIMEOUT_MS` default `5000ms`, range `100`–`60000ms`; `MIGRATION_STATEMENT_TIMEOUT_MS` default `30000ms`, range `500`–`300000ms`, `>= lockTimeoutMs`) without touching runtime `pool.ts` and inside `singleTransaction: true`.
- **On timeout or failure:** `run-migrations.ts` rolls back atomically across the entire `017`–`022` batch, exits `1`, and **never retries automatically**. Keep Render suspended, inspect logs and `pg_stat_activity`, resolve manually, verify `migrate:status`, and obtain Owner re-approval before retrying.

### Step 9 — Post-Migration Reconciliation (Schema Changes, Catalog Additions & Financial Invariance)
*(Unlike Step 7's exact pre-migration `016` backup match, Step 9 reconciles the live upgraded `022` database against `D:\NPR_Backups\step5_snapshot.json`, explicitly accounting ONLY for the verified additive changes from migrations `017`–`022`.)*
1. Run `npm --prefix backend run migrate:status` and confirm migrations `001` through `022` are `[APPLIED]` with `0` pending.
2. Re-run the exact read-only snapshot query from **Step 5** (`REPEATABLE READ READ ONLY`) and reconcile every field against `D:\NPR_Backups\step5_snapshot.json`:
   - **Expected Migration Metadata Delta:** `appliedMigrations` increases from `16` to **`22`**, and `latestMigration` advances from `'016_cash_change'` to **`'022_per_item_vehicle_category'`** (`publicTables` count remains unchanged).
   - **Verified Intentional Schema Changes (`017`–`022`):** `017` adds nullable `invoices.invoice_remarks` (historical rows remain `NULL`), updates `enforce_invoice_before_update()`, and exposes `invoice_remarks` in `invoice_ledger_view`; `018` grants `INSERT` + `app_materials_insert` policy on `materials`; `019` adds `pricing_type`, `fixed_price_initialized`, `fixed_price_initialized_by_user_id`, `fixed_price_initialized_at`, consistency constraints/index, and `trg_materials_fixed_pricing_security`; `020` updates `app_materials_update` RLS policy; `021` adds `material_vehicle_prices.price_per_load`, adds `pricing_unit` / `old_price_per_load` / `new_price_per_load` (and makes `new_price_per_ft3` nullable with `chk_mat_veh_price_history_basis`) on `material_vehicle_price_history`, extends `invoices.unit_snapshot` (`m³`, `ft³`, `LOAD`, `MIXED`) & `invoice_items.unit_snapshot` (`m³`, `ft³`, `LOAD`), updates `enforce_fixed_material_security()` to validate `price_per_load > 0.00`, and installs `trg_mat_veh_prices_basis_guard` + `trg_invoice_items_pricing_integrity`; `022` extends `chk_invoices_vehicle_category` to permit `'MIXED'` (while keeping `chk_invoice_items_vehicle_category` restricted to `'TRACTOR'` / `'TIPPER'` / legacy `'m³'` `NULL`), updates `enforce_invoice_item_pricing_integrity()` to permit mixed-vehicle invoices while enforcing authoritative `price_per_load` & `price_per_ft3`, and updates `enforce_invoice_before_update()` and `verify_invoice_finalized_on_commit()` to enforce header vs item vehicle consistency (preserving historical `'m³'` `NULL`-vehicle compatibility).
   - **Expected Catalog Additions & Classifications (`019` + `021`):**
     - `METAL_GREY` (`'Metal Grey'`): added cleanly (`materialsCount` `+1`), with `pricing_type = 'FIXED'`, `is_active = false`, `fixed_price_initialized = false`, `price_per_load = NULL`, and `+2` `material_vehicle_prices` rows (`TRACTOR`/`TIPPER` both `NULL`).
     - `6X9`: classified `pricing_type = 'FIXED'`, reset fail-closed by `021` to `is_active = false`, `fixed_price_initialized = false`, initialization metadata `NULL`, and `price_per_load = NULL` (so `activeMaterialsCount` `-1` and `inactiveMaterialsCount` `+2` relative to a pre-existing active `6X9` without `METAL_GREY`). Its `id`, `current_unit_price`, and historical `price_per_ft3` remain preserved untouched.
     - All other pre-existing materials remain `pricing_type = 'VARIABLE'` with **100% unchanged** active states, versions, and `price_per_ft3` rates (including any existing `NULL` per-vehicle rates).
   - **Mandatory Invariance (Zero Financial or Audit Drift):** All invoice counts & sums (`issuedInvoicesCount`, `draftInvoicesCount`, `cancelledInvoicesCount`, `issuedGrandTotalSum`, `cancelledGrandTotalSum`), ledger metrics (`ledgerIssuedCount`, `effectiveGrandTotal`, `totalCredited`, `effectivePaid`, `balanceDue`, `refundDueToCustomer`), `payments` (`paymentsCount`, `paymentsSum`), `payment_adjustments`, `credit_notes`, `customersCount`, `payroll_periods`, `payroll_entries` (`gross_pay`, `net_payable`), `salary_payments`, `salary_payment_adjustments`, `worker_advances`, `operational_expenses`, `material_price_history`, `material_vehicle_price_history`, and `audit_logs` counts remain **100% identical** to Step 5.

### Step 10 — Engage Transition Cashier-Write Hold, Then Merge & Deploy Approved Commit
Because resuming Render in Step 10–11 exposes HTTP endpoints before workshop reopening in Step 12, **block Cashier accounts/sessions before resuming Render**:
1. Record currently active `CASHIER` user UUIDs and save this exact list securely for Step 12 / recovery:
   ```sql
   SELECT id, username, full_name FROM public.users WHERE role = 'CASHIER' AND is_active = true ORDER BY username;
   ```
2. Revoke active Cashier sessions and temporarily set only previously active `CASHIER` accounts inactive (`auth.service.ts` rejects `!u.is_active` on both `/api/auth/login` and every authenticated `verifySession` call; already-inactive accounts remain untouched):
   ```sql
   BEGIN;
   DELETE FROM public.user_sessions s
   USING public.users u
   WHERE s.user_id = u.id AND u.role = 'CASHIER';

   UPDATE public.users
   SET is_active = false
   WHERE role = 'CASHIER' AND is_active = true;
   COMMIT;
   ```
3. Merge the explicitly reviewed and approved PR (`feature/fixed-material-pricing` -> `main`), resume/manually deploy Render from `main`, and wait for a green build (`npm --prefix frontend run build` + `npm --prefix backend run build`).

### Step 11 — Keep Cashier Access Blocked During Authorized Owner Smoke Testing
With Cashiers still blocked (`is_active = false`, zero sessions):
1. Confirm `/api/health` returns `200 OK`.
2. Log in as **Owner** (confirm **Cashier** login rejects with `401`).
3. Verify existing `VARIABLE` materials render and behave unchanged.
4. Inspect `6×9 (Aggregate)` (`Awaiting Owner Configuration`, Inactive, `price_per_load = NULL`) and `Metal Grey` (`Awaiting Owner Configuration`, Inactive, `price_per_load = NULL`) in **Material Price Management**:
   - Initialize and activate both via **`Initialize Fixed Load Prices`** by entering approved **Full Tractor Load Price (`Rs./Load`)** and **Full Tipper Load Price (`Rs./Load`)** with a mandatory audit reason (`021` never auto-activates using historical `Rs./ft³` values).
   - Verify `INITIALIZE_FIXED_MATERIAL_PRICE` (`pricingUnit: "LOAD"`) audit records in Owner-only **Material Activity & Audit Log** and verify `Material Price History` shows `/Load` rates.
5. **If Smoke Test Fails:** Execute the Emergency Rollback & Containment Procedure below before restoring any Cashier access.

### Step 12 — Obtain Final Approval & Exact Reconciliation Before Reopening Business Operations
1. Run one final read-only reconciliation query (`Step 5` SQL) confirming exact match with Step 9 (accounting only for deliberate documented Owner smoke-test initialization/test entries).
2. **Approval Gate 2:** Obtain explicit Owner sign-off to reopen Cashier billing.
3. Restore **only** the previously active `CASHIER` account UUIDs recorded in Step 10:
   ```sql
   BEGIN;
   UPDATE public.users
   SET is_active = true
   WHERE role = 'CASHIER'
     AND id IN ('<recorded-uuid-1>', '<recorded-uuid-2>');
   COMMIT;
   ```
4. Confirm Cashier sign-in succeeds, re-enable Render `Auto-Deploy` per team policy, and monitor logs and initial workshop invoices.

---

## Emergency Rollback Procedure & Verified Containment Limitations

### Application Rollback Reality (Older `main` Commit `1dc29d1` Serving Against `022` Schema)
Rolling Render back to previously tested `main` commit `1dc29d1` (`1dc29d13e13c17da4fc3942fdac48d20154909e5`) preserves historical invoices, payments, balances, and payroll visibility, **but `1dc29d1` is NOT authorization-safe, load-pricing-safe, or mixed-vehicle-billing-aware against `022`** *(actual deployed Render commit remains UNVERIFIED until manual dashboard inspection in Step 2)*:
1. It lacks `/api/materials/:id/initialize-fixed-price`, `POST /api/materials`, `PATCH /api/materials/:id/status`, `/api/materials/activity`, per-load invoice/pricing support (`price_per_load`), and per-item vehicle selection (single invoice-level `TRACTOR` or `TIPPER` only).
2. `021`–`022` keep `6X9` and `METAL_GREY` inactive/uninitialized, and `trg_invoice_items_pricing_integrity` + `enforce_fixed_material_security()` reject activating them or issuing `ft³` invoice items for `FIXED` materials with `500` (`P0001`).
3. Once workshop invoicing resumes and any `LOAD`/`MIXED`-unit or `MIXED`-vehicle invoices are issued, never restore pre-deployment backups (`Step 6`) over production. Any follow-up schema or policy fix must ship strictly as a **forward-only `023_*.sql` migration**, never by destructive `DROP` scripts or restoring stale backups.

### Verified Containment Paths Upon Any Rollback to Older `main`
1. **Mandatory Fail-Safe (Recommended):** **Suspend Render (Full Maintenance Mode)** until the forward-fixed commit is reviewed, tested, and deployed. *(Keep Cashiers inactive / sessions revoked until ready to reopen.)*
2. **Tested Emergency Read-Only-Price Fallback (Only If Workshop Invoicing Must Stay Online While Previous App Runs, With Owner Approval):**
   - Revoking `UPDATE` on `material_vehicle_prices` alone does **not** block legacy `PUT /api/materials/:id/price` without `vehicleCategory` from mutating `materials.current_unit_price` / `materials.is_active` (`200`).
   - Therefore, execute BOTH revocations together via privileged `MIGRATION_DATABASE_URL` (`psql -X`, never passing credentials on CLI):
     ```sql
     BEGIN;
     REVOKE UPDATE ON public.material_vehicle_prices FROM npr_app_user;
     REVOKE UPDATE ON public.materials FROM npr_app_user;
     COMMIT;
     ```
   - **Verified against `1dc29d1` on PG 17:** Blocks Cashier & Owner vehicle and legacy `PUT /api/materials/:id/price` edits + combined `isActive` toggles (`500` / `42501`), leaves zero partial status/history/audit records and zero effective `UPDATE` privileges for `npr_app_user`/`PUBLIC`, while new `VARIABLE` (`ft³`) invoices (`material_vehicle_prices.price_per_ft3`), initial cash payments, separate subsequent cash payments, balances, and historical invoices continue working cleanly.
   - **Trade-off:** Blocks all material status/name edits for both roles while active.
   - **Safe Privilege Restoration:** Only **after** deploying the fixed forward release, restore exact column-level `UPDATE` privileges (`pricing_type` omitted) by passing `$env:MIGRATION_DATABASE_URL` via environment (not CLI arguments) and running `database/scripts/apply_runtime_role_policies.sql`.
3. Any follow-up schema or policy fix must ship strictly as a **forward-only `023_*.sql` migration**, never by destructive `DROP` scripts or restoring stale backups.
