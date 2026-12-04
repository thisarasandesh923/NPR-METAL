# Proposed Production Rollout Plan — Fixed Material Pricing (`6×9` & `Metal Grey`)

> **Status:** PROPOSAL FOR REVIEW ONLY — DO NOT EXECUTE WITHOUT EXPLICIT OWNER APPROVAL  
> **Target Feature Branch (Code):** `feature/fixed-material-pricing`  
> **Deployed Production Baseline (`main`):** `1dc29d13e13c17da4fc3942fdac48d20154909e5` (Migrations `001`–`017`)  
> **Previous Feature Ancestor:** `feature/add-new-material` (`8eac762c72542f5dd67ee3e7013617ddcb22cb0a`)  
> **Pending Database Migrations Covered:** `018_allow_material_creation.sql` -> `019_fixed_material_pricing.sql` -> `020_fixed_pricing_rls_lifecycle.sql`  
> **Runtime Policy Script:** `database/scripts/apply_runtime_role_policies.sql`

---

## 1. Verify Actual Deployed Production Commit & Migration Status (Read-Only)
1. Confirm the live **deployed production commit** on Render (`Render Dashboard -> Service -> Events / Deploys`) matches `main` (`1dc29d13e13c17da4fc3942fdac48d20154909e5`) and verify `/api/health` returns `200 OK`.
2. Confirm `backend/.env` on the trusted operator workstation targets Supabase `ap-south-1` Session Pooler (port `5432`, `sslmode=verify-full`) with `MIGRATION_DATABASE_URL` separated from `DATABASE_URL` (`npr_app_user`).
3. Execute read-only migration checks:
   ```bash
   npm --prefix backend run migrate:check
   npm --prefix backend run migrate:status
   ```
4. Record exact applied rows in `public.pgmigrations` (expected on `main`: `001`–`017` `[APPLIED]`; `018`, `019`, and `020` `[PENDING]`).
   - **Approval Checkpoint 1:** Confirm deployed production commit and exact pending migration list (`018`, `019`, `020`) with the Owner before proceeding.

---

## 2. Sequential Compatibility Review for `018` -> `019` -> `020`
Migrations **MUST** apply strictly in order:
1. **`018_allow_material_creation.sql`:** Grants `INSERT` on `public.materials` and `USAGE, SELECT` on `public.materials_id_seq` to `npr_app_user`, and creates `app_materials_insert`.
2. **`019_fixed_material_pricing.sql`:**
   - Adds `pricing_type`, `fixed_price_initialized`, `fixed_price_initialized_by_user_id`, `fixed_price_initialized_at` cleanly (`VARIABLE` default).
   - Verifies `6X9` uniqueness and non-conflict for `METAL_GREY` / `'metal grey'`.
   - Classifies `6X9` as `FIXED` (`fixed_price_initialized = false`, preserving active status, ID, Tractor/Tipper rates, versions, and audit history).
   - Registers `METAL_GREY` (`'Metal Grey'`) as `FIXED`, `is_active = false`, `fixed_price_initialized = false`, with `NULL` `TRACTOR`/`TIPPER` ft³ rates.
   - Installs trigger `trg_materials_fixed_pricing_security` (`enforce_fixed_material_security()`) and omits `UPDATE (pricing_type)` from `npr_app_user`.
3. **`020_fixed_pricing_rls_lifecycle.sql`:**
   - Refines `app_materials_update` RLS so subsequent legitimate material updates remain unblocked even if an initializing Owner account's role is later altered in SQL, while `enforce_fixed_material_security()` keeps enforcing active-`OWNER` authorization at initialization transition and metadata immutability.
4. **`database/scripts/apply_runtime_role_policies.sql`:** Synchronized so re-applying runtime grants/policies preserves `018`, `019`, and `020` rules without restoring stale policies.

---

## 3. Verify Render Branch, Auto-Deploy & Web Environment Isolation
1. Inspect **Render Web Service Dashboard -> Settings -> Build & Deploy -> Branch** and confirm Render builds strictly from **`main`**.
2. Review **Auto-Deploy**: temporarily set Auto-Deploy to **Off** (or hold PR merges) during the maintenance window so code deployment cannot race ahead of migrations `018`–`020`.
3. Verify Render runtime environment variables: `NODE_ENV=production`, `DATABASE_URL` using restricted `npr_app_user.<PROJECT_REF>`, and `MIGRATION_DATABASE_URL` **unset** on the web server.
   - **Approval Checkpoint 2:** Verify Render targets `main` and Auto-Deploy/deploy order is controlled.

---

## 4. Verified Production Database Backup & Isolated Restore Rehearsal (Hard Gate)
> **Critical:** Supabase Free Tier does not provide automated PITR backups. Do not touch production without a verified offline logical dump and successful local restore test.
1. Take a fresh manual backup from a trusted operator terminal using the privileged `postgres` connection URL (outside the repository):
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/database/backup-supabase.ps1 `
     -BackupDir "D:\NPR_Backups" `
     -RetentionDays 30
   ```
2. Verify archive readability:
   ```powershell
   pg_restore --list "D:\NPR_Backups\<archive>.dump"
   ```
3. Rehearse restoring the archive into an isolated disposable local PostgreSQL 17 instance (`127.0.0.1:55432`, `scripts/database/restore-rehearsal.ps1`), run `migrate:dry-run` and `migrate:up` (`018`, `019`, `020`) + `apply_runtime_role_policies.sql` on the restored copy, and confirm `6X9`, invoices, payments, balances, and payroll totals are preserved identically.

---

## 5. Pre-Migration Read-Only Production Catalog & Activity Checks
While still read-only:
1. Verify existing `6X9` identity is unambiguous:
   ```sql
   SELECT id, code, name, is_active, version FROM public.materials WHERE UPPER(TRIM(code)) = '6X9';
   -- Must return exactly 1 row.
   ```
2. Verify zero conflicting `Metal Grey` / `METAL_GREY` records:
   ```sql
   SELECT id, code, name, is_active FROM public.materials
   WHERE UPPER(TRIM(code)) = 'METAL_GREY' OR LOWER(TRIM(name)) = 'metal grey';
   -- Must return 0 rows (or exact matching record).
   ```
3. Verify zero stuck invoice drafts:
   ```sql
   SELECT COUNT(*) FROM public.invoices WHERE status = 'DRAFT'; -- Must be 0
   ```
   - **Approval Checkpoint 3:** If `6X9` count != 1 or a `METAL_GREY` collision exists, **STOP** and resolve catalog identity manually before migrating.

---

## 6. Mandatory Maintenance Window & Enforceable Write Prevention
Because `019_fixed_material_pricing.sql` acquires an `ACCESS EXCLUSIVE` lock on `public.materials` inside a single transaction (`node-pg-migrate` `singleTransaction: true`) — and because running older `main` (`1dc29d1`) live after `019` does **not** enforce Cashier pre-confirmation edit restrictions on `6X9` — execute the release inside one **scheduled workshop maintenance window** covering backup, migration, code deploy, and smoke tests:

1. **Enforce Maintenance Mode / Block Business Writes (Infrastructure Tier):**
   - Inform workshop staff that billing is paused.
   - **Suspend the Render Web Service** (`Render Dashboard -> Suspend Web Service`) so zero HTTP API requests (`POST /api/invoices`, `POST /api/payments`, `PUT /api/materials/:id/price`, `POST /api/payroll/*`) can reach PostgreSQL during backup and migration.
2. **Confirm Zero In-Flight Application Transactions (Read-Only):**
   ```sql
   SELECT pid, usename, state, wait_event_type, wait_event, xact_start, LEFT(query, 80) AS query_snippet
   FROM pg_stat_activity
   WHERE datname = current_database()
     AND usename LIKE 'npr_app_user%'
     AND state <> 'idle';
   ```
   Wait calmly for any active transaction to complete naturally. **Never terminate production database sessions automatically (`pg_terminate_backend`).**

---

## 7. Bounded Migration Execution, Timeout & Failure Handling
- **Migration Session Timeouts (`backend/src/scripts/run-migrations.ts`):**
  - `MIGRATION_LOCK_TIMEOUT_MS` (default `5000`, valid integer range `100`–`60000`)
  - `MIGRATION_STATEMENT_TIMEOUT_MS` (default `30000`, valid integer range `500`–`300000`, must be `>= lockTimeoutMs`)
  - Applied strictly via `set_config` on the dedicated privileged migration connection (`never` modifying runtime `pool.ts`).
- **No Duration Guarantees:** Migration duration depends on active concurrency and storage/pooler latency and is never guaranteed.
- **Migration Execution (While Render Is Suspended):**
  ```bash
  npm --prefix backend run migrate:up
  ```
- **Failure / Timeout Behavior:**
  - If a lock conflict exceeds `lock_timeout` (`SQLSTATE 55P03`) or a statement exceeds `statement_timeout` (`SQLSTATE 57014`), PostgreSQL rolls back the entire `singleTransaction: true` batch atomically — leaving **zero partially applied migrations**.
  - `run-migrations.ts` exits with code `1` and **never retries automatically**.
  - **On Failure:** Keep Render suspended, inspect logs and `pg_stat_activity`, resolve the cause manually, verify `migrate:status`, and re-approve before retrying.

---

## 8. Deploy Reviewed Application & Smoke Test
1. Only after `npm --prefix backend run migrate:status` confirms `001` through `020` `[APPLIED]` with `0` pending:
   - Verify `materials` state: `6X9` (`FIXED`, `fixed_price_initialized = false`, unchanged active state & prices), `METAL_GREY` (`FIXED`, `is_active = false`, `fixed_price_initialized = false`, `NULL` rates), all others `VARIABLE`.
   - Re-verify runtime policy invariants (optional check / `apply_runtime_role_policies.sql` if re-applied).
2. Merge the reviewed PR (`feature/fixed-material-pricing` -> `main` after `feature/add-new-material` / review sign-off).
   - **Approval Checkpoint 4:** Owner sign-off before merging to `main` and resuming/deploying Render.
3. Resume/Deploy Render Web Service from `main`, wait for green deploy (`npm --prefix frontend run build` + `npm --prefix backend run build`), verify `/api/health`, and run smoke tests (Owner login, catalog view, variable material intact, `6×9` & `Metal Grey` displayed cleanly).
4. Re-open workshop billing to Cashiers.

---

## 9. Owner Post-Deploy Initialization & Confirmation Steps
1. Owner logs into **Material Price Management**:
   - **`6×9 (Aggregate)` (`Pending Owner Confirmation`):** Click **Confirm Fixed Prices**, verify Tractor & Tipper Rs./ft³ rates (leave **Activate** unchecked if confirming a previously inactive record unless activation is explicitly desired), enter reason, and submit.
   - **`Metal Grey` (`Awaiting Owner Configuration`):** Click **Initialize Fixed Prices**, enter approved Tractor & Tipper Rs./ft³ rates and reason, confirm activation state, and submit.
2. Verify in Owner-only **Material Activity & Audit Log** that `INITIALIZE_FIXED_MATERIAL_PRICE` records appear cleanly and active `Metal Grey` bills correctly on **New Invoice**.

---

## 10. Realistic Rollback Procedure & Limitations (CRITICAL)
- **ABSOLUTE DATA PROTECTION RULE:** **NEVER restore an outdated pre-deployment database backup over production after go-live.** Restoring a pre-migration dump would permanently destroy invoices, cash payments, customer balances, and payroll transactions recorded after deployment.
- **Application Rollback Reality (`1dc29d1` on `020` Schema):**
  - Rolling Render back to `main` (`1dc29d1`) preserves historical and new invoice/payment readability and payment collection, **but `1dc29d1` is NOT fully authorization-safe for fixed pricing**:
    1. `1dc29d1` lacks `/api/materials/:id/initialize-fixed-price`, `POST /api/materials`, `PATCH /api/materials/:id/status`, and `/api/materials/activity` (`404`).
    2. **`1dc29d1` does NOT enforce Cashier pre-confirmation price-edit blocks on `6X9`** (a Cashier using `1dc29d1` could update `6X9` rates in `material_vehicle_prices`).
    3. Trigger `enforce_fixed_material_security()` still blocks billing/activating uninitialized `METAL_GREY`, causing `PUT /price` with `isActive: true` on `1dc29d1` to fail with HTTP `500` (`P0001`).
- **Mandatory Post-Rollback Authorization Containment Procedure:**
  Because selective per-material (`6X9`-only, Cashier-only) price-edit enforcement cannot be guaranteed while serving unmodified `1dc29d1`, choose one of these two **tested** containment paths immediately upon rolling back to `1dc29d1`:
  1. **Preferred Fail-Safe:** **Keep Render in Maintenance / Suspended mode** until the forward code fix is reviewed, tested, and deployed.
  2. **Tested Temporary Read-Only-Price Fallback (If Workshop Invoicing Must Stay Online While `1dc29d1` Runs):**
     Using the privileged `postgres` connection (`psql "$env:MIGRATION_DATABASE_URL"`), revoke runtime `UPDATE` on `public.material_vehicle_prices` so **no** runtime session can alter selling prices on the older app while invoices and cash payments continue operating normally:
     ```sql
     BEGIN;
     REVOKE UPDATE ON public.material_vehicle_prices FROM npr_app_user;
     COMMIT;
     ```
     - Verified locally: invoicing and cash payment collection continue normally (`201`), while any runtime attempt to mutate vehicle prices via `PUT /api/materials/:id/price` fails closed (`permission denied for table material_vehicle_prices`).
     - Restore normal editing only **after** deploying the fixed forward application release by re-applying `database/scripts/apply_runtime_role_policies.sql`.
  3. Any schema/policy adjustment needed afterward must ship strictly as a **forward-only `021_*.sql` migration**, never by destructive `DROP` scripts or restoring stale backups.

---

## 11. Approval Checkpoints Summary
1. **Checkpoint 1:** Deployed `main` commit (`1dc29d1`) and `migrate:status` verified.
2. **Checkpoint 2:** Render branch (`main`) and Auto-Deploy control confirmed.
3. **Checkpoint 3:** Verified backup archive, local restore rehearsal, and read-only `6X9`/`METAL_GREY` catalog checks passed.
4. **Checkpoint 4:** External PR code review approved, maintenance mode enabled, migrations `018`–`020` applied cleanly before resuming/deploying `main`.
