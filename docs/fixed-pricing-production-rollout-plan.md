# Proposed Production Rollout Plan — Fixed Material Pricing (`6×9` & `Metal Grey`)

> **Status:** PROPOSAL FOR REVIEW ONLY — DO NOT EXECUTE WITHOUT EXPLICIT OWNER APPROVAL
>
> **Target Feature Branch (Code):** `feature/fixed-material-pricing`
>
> **Deployed Production Baseline (`main`):** `1dc29d13e13c17da4fc3942fdac48d20154909e5` (Migrations `001`–`017`)
>
> **Previous Feature Ancestor:** `feature/add-new-material` (`8eac762c72542f5dd67ee3e7013617ddcb22cb0a`)
>
> **Pending Database Migrations Covered:** `018_allow_material_creation.sql` -> `019_fixed_material_pricing.sql` -> `020_fixed_pricing_rls_lifecycle.sql`
>
> **Runtime Policy Script:** `database/scripts/apply_runtime_role_policies.sql`

---

## Mandatory Safety Principles
- **Zero False Guarantees:** Never guarantee zero downtime or zero data-loss risk. This release requires a scheduled maintenance window during which workshop billing is paused.
- **No Stale Backup Overwrites:** **NEVER** restore an older pre-deployment database backup over production after go-live; doing so would permanently destroy newer invoices, cash payments, customer balances, and payroll records.
- **Dry-Run Limitation (`node-pg-migrate` v9):** `npm --prefix backend run migrate:dry-run` now configures bounded `lock_timeout` and `statement_timeout` on its dedicated privileged client, **but `node-pg-migrate` dry-run is NOT strictly read-only**. When `dryRun: true`, migration body SQL and `INSERT INTO pgmigrations` are skipped, yet the runner still acquires/releases advisory lock `PG_MIGRATE_LOCK_ID`, runs `SET search_path`, opens/commits a transaction (`singleTransaction: true`), and runs `ensureMigrationsTable()` (which executes `CREATE TABLE` / `ALTER TABLE ADD PRIMARY KEY` if `public.pgmigrations` is missing or lacks a PK). Therefore, **never run `migrate:dry-run` against live production during active operations**; execute dry-runs against an isolated local/restored copy only.
- **Strict Feature Scope:** Fixed pricing applies exclusively to existing `6×9` (`6X9`) and new `Metal Grey` (`METAL_GREY`). All other materials retain the exact existing `VARIABLE` workflow.

---

## Ordered Production Release Procedure (12 Required Steps)

### Step 1 — Read-Only Production Preflight Verification
On a trusted operator workstation (never run `migrate:dry-run` on live production):
1. Verify read-only migration state:
   ```powershell
   npm --prefix backend run migrate:check
   npm --prefix backend run migrate:status
   ```
   Expected on deployed `main`: `001`–`017` `[APPLIED]`; `018`, `019`, and `020` `[PENDING]`.
2. Execute read-only SQL catalog & session readiness checks:
   ```sql
   -- 1) Canonical 6X9 must be unique (1 row)
   SELECT id, code, name, is_active, version FROM public.materials WHERE UPPER(TRIM(code)) = '6X9';

   -- 2) METAL_GREY must have 0 conflicting records
   SELECT id, code, name, is_active FROM public.materials
   WHERE UPPER(TRIM(code)) = 'METAL_GREY' OR LOWER(TRIM(name)) = 'metal grey';

   -- 3) No stuck invoice drafts
   SELECT COUNT(*) FROM public.invoices WHERE status = 'DRAFT';

   -- 4) Active application sessions snapshot
   SELECT pid, usename, state, wait_event_type, wait_event, xact_start, LEFT(query, 80) AS query_snippet
   FROM pg_stat_activity
   WHERE datname = current_database() AND usename LIKE 'npr_app_user%';
   ```
   - **Hard Stop:** If `6X9` count != `1` or a `METAL_GREY` collision exists, stop and resolve catalog identity manually before proceeding.

### Step 2 — Confirm Deployed Commit & Render Deployment Settings
1. Confirm live `/api/health` returns `200 OK` and **Render Dashboard -> Web Service -> Events / Deploys** matches `main` (`1dc29d13e13c17da4fc3942fdac48d20154909e5`).
2. Confirm **Render -> Settings -> Build & Deploy -> Branch** builds strictly from **`main`** (not a feature branch) and set **Auto-Deploy** to **Off** so code deployment cannot race ahead of migrations `018`–`020`.
3. Confirm Render environment variables: `NODE_ENV=production`, `DATABASE_URL` uses restricted `npr_app_user.<PROJECT_REF>`, and `MIGRATION_DATABASE_URL` is **unset** on the web server.

### Step 3 — Obtain Explicit Owner Approval for Scheduled Maintenance
- Present preflight findings (Step 1 & Step 2), expected workshop billing downtime window, backup/rollback limitations, and pending migrations (`018`, `019`, `020`).
- **Approval Gate 1:** Proceed only after explicit Owner approval to begin maintenance.

### Step 4 — Prevent All Business Writes
- Inform workshop staff that billing and payment collection are paused.
- **Suspend the Render Web Service** (`Render Dashboard -> Suspend Web Service`) so external HTTP API requests (`POST /api/invoices`, `POST /api/payments`, `PUT /api/materials/:id/price`, `POST /api/payroll/*`) fail at the infrastructure tier before taking the backup.
- *Limitation note:* The Express backend has no application-level read-only toggle; Render suspension is therefore mandatory to block all writes prior to backup and migration.

### Step 5 — Confirm All In-Flight Transactions Have Completed
- Re-run read-only `pg_stat_activity` check from Step 1 until **zero** `npr_app_user%` sessions have `state <> 'idle'`.
- Wait calmly for natural completion. **Never automatically terminate production database sessions (`pg_terminate_backend`).**

### Step 6 — Take the Final Authoritative Production Backup
> **Critical:** Supabase Free Tier does not include automated PITR backups. Because Step 4–5 halted all writes first, this backup captures the exact pre-migration state without missed post-backup transactions.
- From the trusted operator terminal (`MIGRATION_DATABASE_URL` / privileged `postgres` outside repo):
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/database/backup-supabase.ps1 `
    -BackupDir "D:\NPR_Backups" `
    -RetentionDays 30
  ```

### Step 7 — Verify Backup Integrity & Isolated Restore Readiness
1. Verify dump readability:
   ```powershell
   pg_restore --list "D:\NPR_Backups\<archive>.dump"
   ```
2. Restore the dump into a disposable isolated local PostgreSQL 17 instance (`127.0.0.1:55432` via `scripts/database/restore-rehearsal.ps1`), run local `migrate:dry-run` + `migrate:up` (`018`, `019`, `020`) + `apply_runtime_role_policies.sql`, and verify `6X9`, invoices, payments, balances, and payroll totals are preserved identically.

### Step 8 — Apply Only Approved Pending Migrations (`018` -> `019` -> `020`)
While Render remains suspended:
```powershell
npm --prefix backend run migrate:up
```
- `backend/src/scripts/run-migrations.ts` configures session-only timeouts via parameterized `set_config` on the dedicated privileged connection (`MIGRATION_LOCK_TIMEOUT_MS` default `5000ms`, range `100`–`60000ms`; `MIGRATION_STATEMENT_TIMEOUT_MS` default `30000ms`, range `500`–`300000ms`, `>= lockTimeoutMs`) without touching runtime `pool.ts` and inside `singleTransaction: true`.
- **No duration guarantees:** Elapsed runtime depends on pooler and storage latency.
- **On timeout or failure:** `run-migrations.ts` rolls back atomically across the pending batch (`SQLSTATE 55P03` / `57014`), exits with code `1`, and **never retries automatically**. Keep Render suspended, inspect logs and `pg_stat_activity`, resolve manually, verify `migrate:status`, and obtain Owner re-approval before retrying.

### Step 9 — Verify Schema & Financial Data Preservation
1. Run `npm --prefix backend run migrate:status` and confirm `001` through `020` are `[APPLIED]` with `0` pending.
2. Verify catalog & financial preservation in read-only SQL:
   - `6X9`: `pricing_type = 'FIXED'`, `fixed_price_initialized = false`, existing `TRACTOR`/`TIPPER` `price_per_ft3`, `version`, and `is_active` unchanged.
   - `METAL_GREY`: `pricing_type = 'FIXED'`, `is_active = false`, `fixed_price_initialized = false`, `TRACTOR`/`TIPPER` `price_per_ft3 IS NULL`.
   - All other materials: `pricing_type = 'VARIABLE'`.
   - Confirm pre/post invoice counts, `SUM(grand_total)`, `SUM(paid_amount)`, `SUM(balance_amount)`, and payroll totals match the Step 1 snapshot identically.

### Step 10 — Engage Transition Cashier-Write Hold, Then Merge & Deploy Approved Commit
Because resuming Render in Step 10–11 exposes HTTP endpoints before workshop reopening in Step 12, **block Cashier accounts/sessions before resuming Render**:
1. Record currently active `CASHIER` user IDs in SQL (keep this list for Step 12):
   ```sql
   SELECT id, username, full_name FROM public.users WHERE role = 'CASHIER' AND is_active = true ORDER BY username;
   ```
2. Revoke active Cashier sessions and temporarily set `CASHIER` accounts inactive (`auth.service.ts` checks `u.is_active` on both `/api/auth/login` and every authenticated `verifySession` request):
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
3. Merge the explicitly reviewed and approved PR (`feature/fixed-material-pricing` -> `main`), then resume/manually deploy Render from `main` and wait for a clean build (`npm --prefix frontend run build` + `npm --prefix backend run build`).

### Step 11 — Keep Cashier Access Blocked During Authorized Owner Smoke Testing
With Cashiers still blocked (`is_active = false`, zero sessions):
1. Confirm `/api/health` returns `200 OK`.
2. Log in as **Owner** (confirm **Cashier** login is rejected with HTTP `401` / account inactive).
3. Verify existing `VARIABLE` materials render and behave unchanged.
4. Inspect `6×9 (Aggregate)` (`Pending Owner Confirmation`) and `Metal Grey` (`Awaiting Owner Configuration`) in **Material Price Management**:
   - Confirm/initialize approved rates (`Confirm Fixed Prices` for `6×9`, leaving `Activate` unchecked unless activation is explicitly desired; `Initialize Fixed Prices` for `Metal Grey` with approved Tractor & Tipper `Rs./ft³` rates and reason).
   - Verify `INITIALIZE_FIXED_MATERIAL_PRICE` audit entries in Owner-only **Material Activity & Audit Log**.

### Step 12 — Obtain Final Approval Before Reopening Business Operations
- **Approval Gate 2:** Present smoke-test evidence to the Owner and obtain explicit sign-off to reopen Cashier billing.
- Restore **only** the previously active `CASHIER` account IDs recorded in Step 10:
  ```sql
  BEGIN;
  UPDATE public.users
  SET is_active = true
  WHERE role = 'CASHIER'
    AND id IN ('<recorded-uuid-1>', '<recorded-uuid-2>');
  COMMIT;
  ```
- Re-enable Render Auto-Deploy on `main` per repository policy and monitor application logs and initial workshop invoices.

---

## Emergency Rollback Procedure & Verified Containment Limitations

### Application Rollback Reality (`1dc29d1` Serving Against `020` Schema)
Rolling Render back to previous `main` (`1dc29d1`) preserves historical invoices, customer balances, payments, and payroll visibility, **but `1dc29d1` is NOT authorization-safe for the fixed-pricing requirements**:
1. `1dc29d1` lacks `/api/materials/:id/initialize-fixed-price`, `POST /api/materials`, `PATCH /api/materials/:id/status`, and `/api/materials/activity` (`404`).
2. `1dc29d1` allows Cashiers to call `PUT /api/materials/:id/price` on pending `6X9`.
3. `enforce_fixed_material_security()` blocks activating uninitialized `FIXED` records, so calling `PUT /api/materials/:id/price` with `isActive: true` on `METAL_GREY` (or reactivating a deactivated pending `6X9`) fails at the DB trigger with `500` (`P0001`).

### Verified Limitation of `REVOKE UPDATE ON material_vehicle_prices` Alone
Tested against an isolated live `1dc29d1` server on the `020` schema:
- Revoking `UPDATE` on `public.material_vehicle_prices` alone blocks all `vehicleCategory` (`TRACTOR`/`TIPPER`) price updates and rolls back combined `vehicleCategory` + `isActive` requests atomically.
- **HOWEVER**, on `1dc29d1`, calling the legacy `PUT /api/materials/:id/price` endpoint **without** `vehicleCategory` still executes `UPDATE public.materials` (`current_unit_price`, `is_active` for Owner, `version`) and inserts rows into `material_price_history` and `audit_logs` (HTTP `200`). Although invoices bill strictly from `material_vehicle_prices.price_per_ft3`, revoking only `material_vehicle_prices` **fails to freeze `materials.is_active` and `materials.current_unit_price`**, and could allow deactivating pending `6X9` without a way to reactivate it under `1dc29d1`.

### Mandatory Post-Rollback Containment Paths
Choose one of the following containment paths immediately upon any rollback to `1dc29d1`:

1. **Mandatory Fail-Safe (Recommended):** **Suspend Render (Full Maintenance Mode)** until the forward-fixed commit is reviewed, tested, and deployed.
2. **Tested Emergency Read-Only-Price Fallback (Only If Workshop Invoicing Must Stay Online While `1dc29d1` Runs, With Owner Approval):**
   Execute via the privileged `postgres` connection (`MIGRATION_DATABASE_URL`):
   ```sql
   BEGIN;
   REVOKE UPDATE ON public.material_vehicle_prices FROM npr_app_user;
   REVOKE UPDATE ON public.materials FROM npr_app_user;
   COMMIT;
   ```
   - **Empirically verified against `1dc29d1` on isolated PostgreSQL 17 (`020` schema):**
     - Blocks Cashier & Owner `vehicleCategory` price edits (`6X9` and all other materials).
     - Blocks Cashier & Owner legacy `PUT /api/materials/:id/price` (without `vehicleCategory`) and combined `isActive` + price requests atomically with HTTP `500` (`42501`), leaving zero status changes, zero `material_vehicle_price_history`, zero `material_price_history`, and zero `audit_logs` records, and leaving zero `UPDATE` privileges for `npr_app_user` or `PUBLIC` on both tables.
     - New invoices (`201`) continue billing from existing `material_vehicle_prices.price_per_ft3`, initial cash payments and separate subsequent `POST /api/payments` requests (`201`) keep balances accurate, and historical invoices remain unchanged.
   - **Trade-off / Limitation:** While this freeze is active, **no** material status (`is_active`) or name updates can be executed by Owner or Cashier either.
   - **Safe Privilege Restoration:** Only **after** deploying the fixed forward release, restore exact column-level `UPDATE` privileges on `materials` (preserving `pricing_type` omitted/revoked) and `UPDATE` privileges on `material_vehicle_prices` by running the reviewed runtime policy script as privileged `postgres`:
     ```powershell
     psql "$env:MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/apply_runtime_role_policies.sql
     ```
3. Any follow-up schema or policy fix must ship strictly as a **forward-only `021_*.sql` migration**, never by destructive `DROP` scripts or restoring outdated backups.
