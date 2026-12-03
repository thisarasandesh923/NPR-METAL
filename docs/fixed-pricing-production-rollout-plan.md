# Proposed Production Rollout Plan — Fixed Material Pricing (`6×9` & `Metal Grey`)

> **Status:** PROPOSAL FOR REVIEW ONLY — DO NOT EXECUTE WITHOUT EXPLICIT OWNER APPROVAL  
> **Target Feature Branch (Code):** `feature/fixed-material-pricing` (branched from `feature/add-new-material` @ `8eac762c72542f5dd67ee3e7013617ddcb22cb0a`)  
> **Database Migrations Covered:** `018_allow_material_creation.sql` and `019_fixed_material_pricing.sql`  
> **Runtime Policy Script:** `database/scripts/apply_runtime_role_policies.sql`

---

## 1. Verify Production Migration Status (Read-Only)
1. Confirm `backend/.env` points to the production Supabase `ap-south-1` Session Pooler (port `5432`, `sslmode=verify-full`) with `MIGRATION_DATABASE_URL` set separately from runtime `DATABASE_URL` (`npr_app_user`).
2. Run a read-only check before making any changes:
   ```bash
   npm --prefix backend run migrate:check
   npm --prefix backend run migrate:status
   ```
3. Record exact currently applied migrations in `public.pgmigrations` (expected: check whether `018_allow_material_creation` is already applied or pending alongside `019_fixed_material_pricing`).
   - **Approval Checkpoint 1:** Confirm exact pending migration list (`018` and/or `019`) with the Owner before proceeding.

---

## 2. Compatibility Review for Pending Migrations `018` and `019`
- **Order Dependency:** `018_allow_material_creation.sql` MUST precede `019_fixed_material_pricing.sql`:
  - `018` grants `INSERT` on `public.materials` and `USAGE, SELECT` on `public.materials_id_seq` to `npr_app_user` and creates `app_materials_insert`.
  - `019` alters `public.materials` (`pricing_type`, `fixed_price_initialized*`), updates `6X9`, inserts `METAL_GREY`, adds trigger `enforce_fixed_material_security()`, grants `UPDATE` on the initialization columns (never `pricing_type`), and tightens `app_materials_insert` + `app_materials_update`.
- **Policy Script Sync:** `database/scripts/apply_runtime_role_policies.sql` has been updated conditionally so re-applying it preserves `018` + `019` policies and column restrictions without dropping grants.

---

## 3. Verify Render Production Deployment Branch
1. Before merging any feature branch, inspect the live **Render Web Service Dashboard -> Settings -> Build & Deploy -> Branch**.
2. Confirm Render is configured to deploy strictly from **`main`** (and review whether Auto-Deploy is enabled so merges to `main` are controlled).
3. Confirm environment variables on Render (`NODE_ENV=production`, `DATABASE_URL` using `npr_app_user`, `MIGRATION_DATABASE_URL` unset on web runtime).
   - **Approval Checkpoint 2:** Verify Render targets `main` and no unreviewed branch auto-deploys are enabled.

---

## 4. Verified Production Database Backup
1. Confirm Supabase dashboard backup state, AND take a fresh manual logical backup using the privileged `postgres` connection URL over Session Pooler port `5432` to secure offline storage outside the Git repository:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/database/backup-supabase.ps1 `
     -BackupDir "D:\NPR_Backups" `
     -RetentionDays 30
   ```
2. Verify archive integrity with `pg_restore --list`.

---

## 5. Isolated Restore Rehearsal & Dry-Run
1. Rehearse restoring the production dump into an isolated local PostgreSQL 17 container (`scripts/database/restore-rehearsal.ps1` / `127.0.0.1:55432`).
2. Run `migrate:dry-run` / `migrate:up` on that restored copy, inspect before/after `materials`, `material_vehicle_prices`, `invoices`, `payments`, and run `database/scripts/apply_runtime_role_policies.sql`.
3. Verify existing `6X9` and historical invoice data are 100% preserved.

---

## 6. Pre-Deployment Production Data Integrity Checks (Read-Only)
Execute read-only verification queries against production (as privileged read-only operator session) prior to applying migrations:
1. Verify existing `6X9` identity is unique:
   ```sql
   SELECT id, code, name, is_active, version FROM public.materials WHERE UPPER(TRIM(code)) = '6X9';
   -- Must return exactly 1 row.
   ```
2. Verify no ambiguous existing `Metal Grey` / `METAL_GREY` collision exists:
   ```sql
   SELECT id, code, name, is_active FROM public.materials
   WHERE UPPER(TRIM(code)) = 'METAL_GREY' OR LOWER(TRIM(name)) = 'metal grey';
   -- Must return 0 rows (or exact matching record).
   ```
3. Verify existing financial invariants (0 negative open balances/corrupt drafts):
   ```sql
   SELECT COUNT(*) FROM public.invoices WHERE status = 'DRAFT'; -- Must be 0
   ```
   - **Approval Checkpoint 3:** If `6X9` count != 1 or a `METAL_GREY` conflict is found, **STOP** and resolve catalog identity manually with the Owner before running `019`.

---

## 7. Expected Migration Lock Duration & Operational Risks
- **PostgreSQL 17 DDL Behavior:** `ALTER TABLE public.materials ADD COLUMN ... DEFAULT 'VARIABLE'` and `DEFAULT false` are instant metadata operations in PostgreSQL 11+ (zero full-table rewrite).
- **Lock Scope:** Acquires a brief `ACCESS EXCLUSIVE` lock on `public.materials` (`11–12` rows) while validating `CHECK` constraints, updating the single `6X9` row, inserting `METAL_GREY`, creating trigger `trg_materials_fixed_pricing_security`, and refreshing RLS policies. Under normal low load this executes in `< 100ms`, **except** long-running active transactions holding `ACCESS SHARE` on `materials` could queue behind or block DDL briefly.
- **Recommended Window:** Execute during off-peak workshop hours (or a 2–5 minute announced maintenance pause after the last cashier closes the current invoice) so zero concurrent transactions stall on `materials`.

---

## 8. Backward-Compatible Deployment Sequence
Because the migrations are purely additive (`pricing_type` defaults to `'VARIABLE'`, `6X9` stays `is_active = true` with untouched Tractor/Tipper rates, and `METAL_GREY` starts `is_active = false`), the **safest deployment order** is:
1. **Pause / Quiet Window:** Confirm no invoice or payment is mid-submission; confirm backup is complete.
2. **Apply Database Migrations First:**
   ```bash
   # Run from operator machine using privileged MIGRATION_DATABASE_URL (port 5432, verify-full)
   npm --prefix backend run migrate:up
   ```
   Re-apply/verify runtime policies if required:
   ```bash
   psql "$env:MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/apply_runtime_role_policies.sql
   ```
   - While database runs `018`+`019` cleanly before app code deploys, existing running app code still bills `3/4`, `Dust`, `ABC`, and active `6X9` using `material_vehicle_prices` cleanly and ignores inactive `METAL_GREY`.
3. **Merge Reviewed Code & Deploy Application:**
   - Perform external code review on GitHub PR (`feature/fixed-material-pricing` -> `main` after `feature/add-new-material` review).
   - Merge into `main` only upon explicit approval and trigger/verify Render build + deploy (`npm --prefix frontend run build` + `npm --prefix backend run build`).
   - **Approval Checkpoint 4:** Final Owner go-live sign-off before merging to `main` / triggering Render deploy.

---

## 9. Post-Deployment Data & Security Verification (Read-Only)
1. Confirm `migrate:status` shows `001` through `019` `[APPLIED]` with `0` pending.
2. Confirm `materials`:
   - `6X9` has `pricing_type = 'FIXED'`, `fixed_price_initialized = false`, `is_active = true`, unchanged `tractor`/`tipper` prices and ID.
   - `METAL_GREY` has `pricing_type = 'FIXED'`, `fixed_price_initialized = false`, `is_active = false`, `NULL` ft³ prices.
   - All other materials remain `pricing_type = 'VARIABLE'`.
3. Confirm `npr_app_user` column grants on `materials` still exclude `UPDATE (pricing_type)`, and RLS policies are intact.
4. Smoke-test `/api/health` and Owner login -> Material Price Management page load.

---

## 10. Owner Initialization & Confirmation Workflow
1. Owner logs into the production web application and opens **Material Price Management**.
2. For **`6×9 (Aggregate)`** (`Pending Owner Confirmation`):
   - Click **Confirm Fixed Prices**, verify Tractor and Tipper Rs./ft³ values, enter confirmation reason (e.g., `"Owner confirmation of standing 6x9 fixed prices"`), and submit.
3. For **`Metal Grey`** (`Awaiting Owner Configuration`):
   - Click **Initialize Fixed Prices**, enter actual approved Tractor and Tipper Rs./ft³ values and reason, and click **Initialize & Activate**.
4. Verify in **Material Activity & Audit Log** (Owner-only) that two `INITIALIZE_FIXED_MATERIAL_PRICE` records appear and `Metal Grey` is now selectable on **New Invoice**.

---

## 11. Safe Application Rollback Strategy (Zero Data Loss)
- **CRITICAL RULE:** **NEVER** restore an older pre-deployment database backup over production after go-live — that would permanently destroy newly issued invoices, cash payments, customer balances, and payroll records created after deployment.
- **If an Application Defect Occurs After Deploy:**
  1. Immediately roll back the **Render application deployment** to the previous verified commit/release in Render Dashboard (`Rollback to previous deploy`).
  2. Migrations `018` and `019` are backward-compatible with the prior release (`pricing_type` has default `'VARIABLE'`, `6X9` retains valid prices and `is_active = true`, `METAL_GREY` can be deactivated via `is_active = false` if needed).
  3. Any schema or trigger correction, if ever needed, must be shipped strictly as a **forward-only `020_*.sql` migration**, never by running destructive `DROP` scripts or restoring stale backups.

---

## 12. Explicit Approval Checkpoints Summary
1. **Checkpoint 1:** Production `migrate:status` verified and pending migrations reviewed.
2. **Checkpoint 2:** Render branch configuration (`main`) and backup verification confirmed.
3. **Checkpoint 3:** Pre-migration DB catalog checks (`6X9` uniqueness, `METAL_GREY` non-conflict) passed.
4. **Checkpoint 4:** External code review approved before merging to `main` and deploying.
