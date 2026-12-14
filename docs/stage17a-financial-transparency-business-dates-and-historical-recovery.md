# Stage 17A — Financial Transparency, Business Date Management, Cash Accountability & Historical Data Compatibility

> **Document Status:** Stage 17A.1 — Refined Source-Code Audit & Architecture Design Specification (**Investigation & Design Only**)  
> **Execution Restriction:** No executable SQL migrations (`030+`), no production database connections/writes, and no backend/frontend runtime code changes are performed in Stage 17A / 17A.1. Implementation awaits explicit Owner/Operator authorization for Stage 17B+.

---

## 1. Repository and Branch Status

Verified directly against the local repository (`E:\npr project\NPR-Metal-Crusher-System`) on `2026-12-14` (`Asia/Colombo`):

| Attribute | Verified Value |
| :--- | :--- |
| **Workspace Path** | `E:\npr project\NPR-Metal-Crusher-System` |
| **Active Git Branch** | `feature/financial-transparency-and-business-dates` |
| **Current `HEAD` Commit** | `0054c2b93b171a239b0b039420d7bcca68e97e4e` (`Merge pull request #1 from thisarasandesh923/feature/fixed-material-pricing`, parent release commit `ecab19c`) |
| **Pre-Audit Working Tree** | Clean (`0` modified files, `0` untracked files) |
| **Recorded SQL Migrations** | `001_core_schema.sql` through `029_worker_advance_approved_payroll_guard.sql` (`29` forward-only migrations) |
| **Next Available Migration** | `030` (reserved for Stage 17B; **not created in Stage 17A**) |
| **Automated Regression Baseline** | Backend unit + disposable PostgreSQL 17.11 integration suites (`37` project test suites) + Frontend Vitest suites (`26` test suites) |

---

## 2. Existing Architecture Inventory

Every file path, database object, and symbol below was verified directly in the repository. Status values strictly distinguish **Implemented**, **Partially Implemented**, and **Missing**.

### 2.1 Database Schema, Triggers, Views & Migration Tooling

| Subsystem | Exact File Paths & Key Symbols | Stage 17 Readiness Status |
| :--- | :--- | :--- |
| **Migration Runner & Static Validator** | `backend/src/scripts/run-migrations.ts`, `backend/src/scripts/migration-status.ts`, `backend/src/scripts/migrate-test-db.ts`, `backend/src/scripts/check-migrations.ts` | **Implemented** — Forward-only transactional migrations tracked in `public.schema_migrations`; offline static validator enforces RLS/privilege rules on `CREATE TABLE public.*`. |
| **Runtime Least-Privilege Role & RLS** | `database/scripts/apply_runtime_role_policies.sql` (`npr_app_user`, `NOBYPASSRLS`, column-scoped `GRANT UPDATE`, operation-scoped `CREATE POLICY`, `FORCE ROW LEVEL SECURITY`) | **Implemented** — `npr_app_user` has zero `DELETE` or `UPDATE` grants on append-only financial ledgers (`payments`, `payment_adjustments`, `credit_notes`, `operational_expenses`, `worker_advances`, `audit_logs`). |
| **Backup & Isolated Restore Rehearsal** | `scripts/database/backup-supabase.ps1`, `scripts/database/restore-rehearsal.ps1` | **Implemented** — MVCC-consistent snapshot export + isolated PostgreSQL 17.11 restore reconciliation. Must be extended in Stage 17 to reconcile new attribution/custody tables. |
| **Invoices & Line Items** | `database/migrations/002_invoices_and_items.sql` (`public.invoices`, `public.invoice_items`), `005_integrity_triggers.sql` (`enforce_invoice_before_update`), `017_invoice_remarks.sql` (`invoice_remarks`), `022_fixed_material_pricing.sql`, `025_durable_invoice_issuance_and_financial_recovery.sql`, `026_stage09_financial_corrections.sql` (`replaced_from_invoice_id`) | **Partially Implemented** — Immutable commercial snapshots and `issued_at TIMESTAMPTZ` exist; **missing** explicit `actual_sale_date DATE`, late-entry reason metadata, and date verification status. |
| **Payments, Adjustments & Credit Notes** | `database/migrations/003_payments_and_adjustments.sql` (`public.payments`, `public.payment_adjustments`, `public.credit_notes`), `016_cash_change.sql` (`cash_tendered`, `change_returned`), `018_payment_adjustment_actor.sql` (`performed_by_user_id`), `023_immutable_payment_receipt_snapshots.sql` (`previous_balance_snapshot`, `resulting_balance_snapshot`, `effective_invoice_liability_snapshot`, `received_by_name_snapshot`) | **Partially Implemented** — Append-only triggers (`forbid_append_only_mutation()`) and balance snapshots exist; **missing** `actual_payment_date DATE`, `actual_refund_date DATE`, late-entry reason metadata, and non-cash payment methods (`payments.payment_method` is locked to `CHECK (payment_method = 'CASH')`). |
| **Durable Payment Intents & Multi-Invoice Collection Batches** | `database/migrations/024_payment_intents_and_collection_batches.sql` (`public.payment_intents`, `public.collection_batches`, `cash_reconciliation_decision`, `cash_receiver_user_id`, `superseded_by_intent_id`) | **Partially Implemented** — Full `DRAFT -> READY -> COMMITTED \| CANCELLED` recovery, FIFO/manual multi-invoice allocation, and cross-user receiver confirmation exist; **missing** business-date, payment-method, and late-entry reason columns on `payment_intents` and `collection_batches`. |
| **Durable Invoice Issuance Intents** | `database/migrations/025_durable_invoice_issuance_and_financial_recovery.sql` (`public.invoice_issuance_intents`, `validate_invoice_issuance_payload_jsonb`) | **Partially Implemented** — Full durable issuance and cross-device recovery exist; `validate_invoice_issuance_payload_jsonb` strictly whitelists `issuance_payload` JSONB keys to `items`, `hasTransport`, `transportFee`, and `remarks`. **Missing** business-date, initial-payment-date, payment-method, and late-entry columns. |
| **Operational Expenses, Worker Advances & Payroll** | `database/migrations/008_operations_and_payroll.sql` (`operational_expenses`, `worker_advances`, `payroll_periods`, `payroll_entries`, `salary_payments`), `014_enforce_cash_only_salary_payments.sql`, `021_payroll_salary_enhancements.sql` (`salary_payment_adjustments`, `payroll_salary_audit_logs`), `026_stage09_financial_corrections.sql` (`operational_expense_adjustments`, `worker_advance_adjustments`), `029_worker_advance_approved_payroll_guard.sql` (`trg_guard_worker_advance_approved_payroll`) | **Partially Implemented** — `operational_expenses` has `expense_date DATE` (paid expenses only; no unpaid liability ledger) and `worker_advances` has `advance_date DATE` with Migration `029` approved-payroll lock protection; **missing** separate `expense_occurrence_date` vs `actual_paid_date`, explicit `actual_paid_date DATE` on `salary_payments`, payer/custody attribution, and late-entry reason metadata. |
| **Reporting & Cash Reconciliation Views** | `database/migrations/004_audit_and_reporting.sql` (`invoice_ledger_view`, `daily_cash_reconciliation_view`, `cashier_shift_reconciliation_view`, `customer_balances_view`, `audit_logs`), updated in `016` and `018` | **Partially Implemented** — `invoice_ledger_view` and `customer_balances_view` compute authoritative invoice/customer balances; cash reconciliation views only sum `payments - CASH_REFUND` by `created_at` and **miss** cash expenses, advances, salaries, opening float, handovers, bank deposits, counted cash, and variance tracking. |
| **Historical Correction Overlay & Cash Custody Ledgers** | None in `001`–`029` | **Missing** — No post-commit business-date/payment-method attribution overlay table and no cash custody/handover/bank-deposit/physical-count tables exist yet. |

### 2.2 Backend Modules (`backend/src/modules/`)

| Module | Exact File Paths & Key Symbols | Stage 17 Readiness Status |
| :--- | :--- | :--- |
| **Authentication, Sessions & RBAC** | `auth/auth.service.ts`, `middleware/auth.middleware.ts` (`requireAuth`, `requireRole`), `middleware/csrf.middleware.ts` | **Implemented** — Server-side SHA-256 session store (`user_sessions`), `HttpOnly` + `SameSite=Lax` cookies, CSRF header guard, `OWNER` vs `CASHIER` role enforcement. |
| **Durable Invoice Issuance & Invoices** | `invoices/invoice-intents.service.ts` (`InvoiceIntentsService`, `computeSemanticInvoiceRequestHash`, `computeConfirmedInvoiceRequestHash`, `submitReadyIntent`), `invoices/invoices.service.ts` (`cancelInvoiceWithCreditNote`), `invoices/invoices.repository.ts` | **Partially Implemented** — Enforces durable intent cutover in production (`DURABLE_INTENTS_ENFORCE_CUTOVER`), authoritative server-side pricing, and cross-user cash receiver confirmation; **missing** `actualSaleDate`, `actualInitialPaymentDate`, `paymentMethod`, and `lateEntryReason` handling. |
| **Durable Payment Intents & Payments** | `payment-intents/payment-intents.service.ts` (`PaymentIntentsService`, `computeSemanticCreationHash`, `computeCanonicalRequestHash`, `submitReadyIntent`), `payments/payments.service.ts` (`PaymentsService.adjustPayment`), `payments/payments.repository.ts` | **Partially Implemented** — Multi-invoice lock ordering (`ORDER BY id ASC FOR UPDATE`), permanent idempotency, and `ENTRY_REVERSAL` / `CASH_REFUND` adjustments exist; **missing** `actualPaymentDate`, non-cash `paymentMethod`, `actualRefundDate`, and late-entry reason validation. |
| **Expenses, Worker Advances & Payroll** | `payroll/payroll.routes.ts` (`createPayrollRouters`), `payroll/payroll.service.ts` (`recordExpense`, `correctOperationalExpense`, `recordAdvance`, `adjustWorkerAdvance`, `approveEntry`, `recordSalaryPayment`, `adjustSalaryPayment`), `payroll/payroll.repository.ts` | **Partially Implemented** — Exact `BigInt` arithmetic, `worker_payroll_adv_lock:{workerId}` serialization (`029`), and Owner adjustment workflows exist; **missing** dual expense dates (`occurrenceDate` vs `paidDate`), `salary_payments.actual_paid_date`, payer custody attribution, and standardized late-entry reason enforcement. |
| **Authoritative Financial Reporting, Drill-Downs & Exports** | `reports/reporting-period.ts` (`resolveReportingPeriod`, `getColomboTodayDateString`), `reports/financial-report.repository.ts` (`fetchStage03FinancialReport`, `fetchStage04FinancialTrends`), `reports/financial-drilldown.repository.ts` (`fetchSalesDrillDown`, `fetchReceiptsDrillDown`, `fetchOutstandingDrillDown`, `fetchExpensesDrillDown`, `fetchCashFlowDrillDown`), `reports/reports.exports.ts` (`buildGeneralExportPayload`), `reports/money.ts` | **Partially Implemented** — `Asia/Colombo` period bounds, 5 drill-down endpoints, daily/monthly trends, and CSV/XLSX/PDF exports exist; **missing** `this_year` preset, effective business-date attribution, physical-cash vs bank collection split, Historical Entry Monitoring query, Cash Accountability queries, and dedicated Lifetime Business Summary block. |

### 2.3 Frontend Modules (`frontend/src/`)

| Component / Workflow | Exact File Paths & Key Symbols | Stage 17 Readiness Status |
| :--- | :--- | :--- |
| **Role Navigation & Cashier Workspace** | `App.tsx` (`AuthenticatedAppShell`), `features/dashboard/components/CashierDashboard.tsx` | **Implemented** — Clean operational launcher for Cashiers (`New Sales Invoice`, `Outstanding & Collections`, `Material Prices`, `Daily Operations`, recent invoices) with zero Owner analytics. Must remain unchanged in scope. |
| **Cashier Invoice Issuance Form** | `features/invoices/components/NewInvoicePage.tsx`, `PaymentDetailsSection.tsx`, `features/invoices/hooks/useInvoiceForm.ts` | **Partially Implemented** — Supports durable recovery, vehicle pricing, transport, initial payment, change calculation, and A5 print; **missing** minimal `Today / Previous Date` controls, conditional `Actual Sale Date` / `Actual Payment Date`, payment method selector, and standardized `Late Entry Reason` dropdown. |
| **Customer Payment Collection Modal** | `features/collections/OutstandingCollectionsPage.tsx`, `CollectCustomerPaymentModal.tsx` | **Partially Implemented** — Supports FIFO/Manual multi-invoice allocation, durable recovery, and 80mm/combined receipt printing; **missing** `Today / Previous Date`, `Actual Payment Date`, `Payment Method`, and conditional `Late Entry Reason`. |
| **Expense, Worker Advance & Salary Forms** | `features/payroll/PayrollPage.tsx` (`tab === "expenses"`, `tab === "advances"`, `tab === "periods"`, `tab === "payments"`) | **Partially Implemented** — Expense and Advance forms already expose `<input type="date">`, while Salary Payment uses server `NOW()`; **missing** `Today / Previous Date` fast-path UX, `Occurrence Date` vs `Paid Date` on expenses, `Actual Paid Date` on salary payments, and conditional `Late Entry Reason` dropdown. |
| **Owner Financial Dashboard, Filters, Cards, Charts & Drill-Downs** | `features/owner/components/OwnerDashboard.tsx`, `DateRangeFilterBar.tsx`, `FinancialSummaryCard.tsx`, `FinancialCharts.tsx`, `DailyFinancialSummaryTable.tsx`, `TransactionDrillDown.tsx` | **Partially Implemented** — 5 clickable cards, inline `TransactionDrillDown`, 7 date presets, 3 charts, and CSV/XLSX/PDF exports exist; **missing** full Sections A–H hierarchy, `this_year` preset, non-cash vs physical cash breakdown, Historical Entry Monitoring (Section E), Cash Accountability (Section F), 4th Paid-vs-Outstanding chart, and filter-independent bottom Overall Business Summary (Section H). |
| **Owner Historical Data Recovery Centre** | None in `frontend/src/` | **Missing** — Must be designed and added exclusively for `OWNER`. |

---

## 3. Current Financial Date-Handling Analysis

### 3.1 How Dates and Timestamps Currently Work Across All Financial Tables

| Financial Event | Table | Current Date / Timestamp Column(s) | Current Reporting Attribution (`financial-report.repository.ts`) | Current Gap |
| :--- | :--- | :--- | :--- | :--- |
| **Invoice Sale** | `public.invoices` | `issued_at TIMESTAMPTZ` (set to `NOW()` on `DRAFT -> ISSUED`), `created_at TIMESTAMPTZ` | Filtered by `issued_at >= startTs AND issued_at < endTs`; `invoice_ledger_view` derives `DATE(issued_at AT TIME ZONE 'Asia/Colombo')` | No separate `actual_sale_date DATE`; late-entered previous-day sales are attributed to the data-entry day. |
| **Invoice Cancellation / Credit Note** | `public.credit_notes` | `created_at TIMESTAMPTZ` | Filtered by `created_at >= startTs AND created_at < endTs` | No `effective_credit_date DATE` when cancelling a mis-dated or prior-day invoice. |
| **Customer Payment (Initial & Subsequent)** | `public.payments`, `public.collection_batches` | `created_at TIMESTAMPTZ` (`NOW()` at intent commit) | Filtered by `p.created_at >= startTs AND p.created_at < endTs`; `samePeriodCollections` checks `i.issued_at` in period | No `actual_payment_date DATE`; late-entered collections inflate the entry day's cash receipts. |
| **Payment Reversal / Refund** | `public.payment_adjustments` | `created_at TIMESTAMPTZ` | Filtered by `pa.created_at >= startTs AND pa.created_at < endTs` | `CASH_REFUND` lacks `actual_refund_date DATE` if entered after physical refund occurred. |
| **Operational Expense** | `public.operational_expenses` | `expense_date DATE` (client-supplied) + `created_at TIMESTAMPTZ` | Base amount filtered by `oe.expense_date >= dateFrom AND oe.expense_date <= dateTo` | Conflates `expense_occurrence_date` with `actual_paid_date`; lacks late-entry reason when `expense_date < DATE(created_at AT TIME ZONE 'Asia/Colombo')`. |
| **Expense Adjustment / Void** | `public.operational_expense_adjustments` | `created_at TIMESTAMPTZ` | Delta (`effective_amount - oe.amount`) filtered by `adj.created_at` (`financial-report.repository.ts:413-427`) | **Date mismatch defect:** Base expense filters on `oe.expense_date` (`DATE`), while adjustment delta filters on `adj.created_at` (`TIMESTAMPTZ`). |
| **Worker Salary Advance** | `public.worker_advances` | `advance_date DATE` (client-supplied) + `created_at TIMESTAMPTZ` | Base amount filtered by `wa.advance_date >= dateFrom AND wa.advance_date <= dateTo` | Has `advance_date` (protected by Migration `029`), but lacks standardized late-entry reason when `advance_date < recorded_date`, and its adjustment delta filters on `adj.created_at` (`financial-report.repository.ts:432-445`). |
| **Salary Payment** | `public.salary_payments` | `paid_at TIMESTAMPTZ DEFAULT NOW()`, `created_at TIMESTAMPTZ` | Filtered by `sp.paid_at >= startTs AND sp.paid_at < endTs` (net of latest `salary_payment_adjustments`) | `paid_at` is always `NOW()` at entry time; cannot record yesterday's physical wage payout without attributing it to today. |

---

## 4. Identified Gaps and Root Causes (Including Dec 12–14, 2026 Production Incident)

### 4.1 Forensic Breakdown of the Dec 12–14, 2026 Production Observations

Read-only production observations from `2026-12-14 ~19:48 Asia/Colombo` confirm:

1. **December 12, 2026:** `33` issued invoices totalling `LKR 554,574.10`.
2. **December 13, 2026:** `0` recorded invoices (`LKR 0.00`).
3. **December 14, 2026:** `78` issued invoices totalling `LKR 1,012,545.00`, all committed through `invoice_issuance_intents` with `issued_at = created_at`:
   - **35 invoices marked `YESTERDAY` in `invoice_remarks`:**
     - Billed sales: `LKR 429,975.00`
     - Associated payments recorded on Dec 14: `LKR 359,100.00`
     - Remaining balance on those 35 invoices: `LKR 70,875.00` (`429,975.00 - 359,100.00`)
   - **43 invoices without `YESTERDAY` remark:**
     - Billed sales: `LKR 582,570.00` (`429,975.00 + 582,570.00 = 1,012,545.00`)
     - Associated payments recorded on Dec 14: `LKR 325,490.00`
     - Remaining balance on those 43 invoices: `LKR 257,080.00` (`582,570.00 - 325,490.00`)
   - **7 separate payment records against older invoices:** `LKR 91,698.65`.
   - **Total payments recorded on Dec 14:** `359,100.00 + 325,490.00 + 91,698.65 = LKR 776,288.65`.
   - **Non-cash payment forced into `CASH`:** Invoice `NPR-INV-000378` carried `BANK DEPOSIT` in `invoice_remarks`, while its `LKR 42,000.00` payment row was stored as `payment_method = 'CASH'`.

### 4.2 Architectural Root Causes

1. **Conflation of Business-Event Date with System Commit Timestamp (`issued_at` / `created_at`):**
   - `finalizeDraftInvoice` and `enforce_invoice_before_update` stamp `issued_at = NOW()`, and `payments` stamps `created_at = NOW()`. When workshop billing was entered a day late (e.g., power/internet outage, cashier absence, or delayed manual chits), the cashier had **no business-date input** and resorted to typing `"YESTERDAY"` in `invoice_remarks`.
2. **Coupled Sale & Initial-Payment Timestamps in `submitReadyIntent`:**
   - In `backend/src/modules/invoices/invoice-intents.service.ts:911-936`, an initial payment committed alongside an invoice receives `created_at = NOW()`. Even if a sale occurred on Dec 13, its payment might have been received on Dec 13 **or** collected on Dec 14 when the chit was settled — the system currently cannot represent independent sale vs payment dates.
3. **Cash-Only `CHECK` Constraints (`003` & `014`):**
   - `payments_payment_method_check` (`CHECK (payment_method = 'CASH')`) forced `NPR-INV-000378`'s `LKR 42,000.00` bank deposit into the `CASH` ledger, overstating physical cash drawer collections by `LKR 42,000.00`.
4. **Absence of a Cash Custody & Treasury Movement Model:**
   - `daily_cash_reconciliation_view` (`004:117-150`) treats gross cash receipts minus cash refunds as the entire reconciliation picture, omitting cash expenses, worker advances, cash salaries, opening floats, Owner↔Cashier handovers, bank deposits of physical cash, and counted closing cash.
5. **Expense & Advance Adjustment Date Skew (`financial-report.repository.ts:406-445`):**
   - Base `operational_expenses` and `worker_advances` filter by `expense_date` / `advance_date`, while Stage 09 adjustments filter by `adj.created_at`. Voiding a prior day's expense on a later day distorts both days' period reports instead of reflecting the corrected effective expense on its actual payment date (with full audit visibility of when the correction occurred).
6. **Strict Immutability Triggers Blocking Direct Post-Commit Date Edits:**
   - `enforce_invoice_before_update()` and `forbid_append_only_mutation()` rightly forbid mutating `invoices` and `payments`. Without an **append-only Owner attribution overlay ledger**, historical date/method errors cannot be corrected safely without violating financial immutability.

---

## 5. Current versus Proposed Cashier Workflows

### 5.1 Non-Negotiable Cashier Simplicity Principles
- **NO** new Cashier financial dashboard, **NO** financial graphs/charts, and **NO** lifetime or Owner business analytics in the Cashier UI.
- **NO** mandatory `"Start My Day"` or `"Close My Day"` workflow blocking daily Cashier billing.
- Existing Cashier navigation (`CashierDashboard.tsx` -> `New Sales Invoice`, `Outstanding & Collections`, `Material Prices`, `Daily Operations`, `Payroll & Expenses`) remains intact.
- **Zero friction for normal same-day work:** Every form defaults to **`Today`** (`Asia/Colombo` server-authoritative business date). When `Today` is selected, **no date pickers and no late-entry reason fields are shown** — same-day billing takes zero extra clicks.

### 5.2 Standardized Late Entry Reason Taxonomy

Whenever any Cashier or Owner transaction records an actual business date earlier than the current Sri Lankan business date (`actual_date < colombo_today`), a standardized **Late Entry Reason** is required:

| `reason_code` | English UI Label | Extra Note Requirement |
| :--- | :--- | :--- |
| `CASHIER_ON_LEAVE` | Cashier on Leave | Optional note (max 300 chars) |
| `SYSTEM_UPDATE` | System Update | Optional note (max 300 chars) |
| `POWER_CUT` | Power Cut | Optional note (max 300 chars) |
| `TECHNICAL_ERROR` | Technical Error | Optional note (max 300 chars) |
| `INTERNET_CONNECTION_ISSUE` | Internet Connection Issue | Optional note (max 300 chars) |
| `DELAYED_MANUAL_RECORDS` | Delayed Manual Records | Optional note (max 300 chars) |
| `EMERGENCY_CLOSURE` | Emergency Closure | Optional note (max 300 chars) |
| `OTHER` | Other | **Mandatory explanation (`>= 5` chars, max 300 chars)** |

### 5.3 Form-by-Form Comparison (Current vs Proposed)

#### A. Invoice Entry (`NewInvoicePage.tsx` + `PaymentDetailsSection.tsx` + `useInvoiceForm.ts`)
- **Current:** Customer -> Material Items -> Transport -> Initial Cash Received (`CASH` only, always stamped `NOW()`) -> Remarks -> Durable Intent Save & Print.
- **Proposed Minimal Enhancement:**
  1. Compact segmented pill at top of invoice summary/header: **`Sale Date: [ Today (Default) | Previous Date ]`**.
  2. Only when **`Previous Date`** is chosen:
     - Show **`Actual Sale Date`** (`YYYY-MM-DD`, must be `<= colomboToday`, cannot be future).
     - Show **`Sale Late Entry Reason`** dropdown (8 standardized options; explanation text required only if `Other`).
  3. Inside **`PaymentDetailsSection`** (only active when `Initial Payment > 0`):
     - Compact **`Payment Method`**: `Cash (Default)` | `Bank Deposit` | `Bank Transfer` (when non-cash is selected, show `Bank / Slip Reference` input and lock `Change Returned` to `Rs. 0.00`).
     - When `Sale Date = Previous Date`, show **`Payment Received On: [ Same Date as Sale | Today | Another Date ]`** (`actual_sale_date <= actual_payment_date <= colomboToday`).
     - If `actual_payment_date < colomboToday` and differs in circumstance from the sale date, allow an independent `Payment Late Entry Reason` (defaulting to `"Same reason as late sale entry"` for 1-click speed).
     - **Actual Receiver & Pending Custody:** Defaults to the logged-in user for Cashiers (`Self (Cashier Drawer)`). If a Cashier is entering a historical (`Previous Date`) cash receipt that was **physically collected by the Owner** or where custody is uncertain, the Cashier selects **`Received by Owner / Unconfirmed (Pending Owner Verification)`** (`actual_receiver_status = 'PENDING_OWNER_CUSTODY_VERIFICATION'`, `actual_receiver_user_id = NULL`). **Historical cash received by the Owner is never automatically attributed to the recording Cashier's drawer.** Only `OWNER` may confirm `OWNER_SELF`, `DESIGNATED_USER` (specific Cashier), or `UNKNOWN_HISTORICAL` (`UNATTRIBUTED_HISTORICAL_CASH`).

#### B. Customer Payment Entry (`CollectCustomerPaymentModal.tsx`)
- **Current:** Select FIFO or Manual invoice allocations -> Enter Payment Amount & Cash Tendered -> Preview (`READY`) -> Confirm & Print Receipt.
- **Proposed Minimal Enhancement:**
  1. Compact pill: **`Payment Received: [ Today (Default) | Previous Date ]`**.
     - *Crucial rule:* Collecting money **today** for an invoice issued last week/month uses **`Today (Default)`** — it is a normal current-day debt collection and **never** asks for a Late Entry Reason.
  2. **`Payment Method`**: `Cash (Default)` | `Bank Deposit` | `Bank Transfer` (with `Reference / Slip No.` required for bank methods).
     - **Pending Bank Verification Lifecycle (Point 1):** When a Cashier submits a non-cash payment that requires Owner bank verification (Decision D1), the intent transitions from `READY` to **`PENDING_BANK_VERIFICATION`** (not `COMMITTED`). **Pending bank payments MUST NOT insert into `public.payments`, MUST NOT generate a confirmed payment receipt, and MUST NOT reduce `invoice_ledger_view.balance_due` or `customer_balances_view` until verified by the Owner.**
  3. Only when **`Previous Date`** is selected:
     - Show **`Actual Payment Received Date`** (`<= colomboToday`, and **must be `>= effective_sale_date` of EVERY allocated invoice** — i.e., `actual_payment_date >= MAX(allocated_invoice.effective_sale_date)`, never merely the minimum sale date).
     - Show **`Late Entry Reason`** dropdown (+ mandatory explanation if `Other`).
     - **Actual Receiver:** Cashier selects `Self` or `Received by Owner / Unconfirmed (Pending Owner Verification)`; `OWNER` may select `Self`, specific `Cashier`, or `Unknown Historical`.

#### C. Operational Expense Entry (`PayrollPage.tsx` — `tab === "expenses"`)
- **Verified Investigation Finding (Paid vs Unpaid Expenses):** `public.operational_expenses` (`008:270-281`) stores **paid expenses only**. There is **no** unpaid bills / accounts-payable table in the system. Introducing a separate unpaid-bill settlement ledger would create duplicate settlement workflows unless explicitly requested by the Owner.
- **Proposed Minimal Enhancement (Supports Scenarios 8, 9 & 10 cleanly without duplicate ledgers):**
  1. Compact pill: **`Expense Paid: [ Today (Default) | Previous Date ]`**.
  2. Optional toggle/link **`Occurred on an earlier date?`** (defaults to same date as `Actual Paid Date`):
     - Allows recording **Scenario 10** (*expense incurred on Dec 10, actually paid in cash today Dec 14*): `Expense Occurrence Date = 2026-12-10`, `Actual Paid Date = Today (2026-12-14)` — no Late Entry Reason required because the cash actually left today!
  3. When **`Expense Paid = Previous Date`** (**Scenario 9** — *paid on Dec 13, entered on Dec 14*):
     - Show **`Actual Paid Date`** (`<= colomboToday`, `>= Expense Occurrence Date`).
     - Show **`Late Entry Reason`** dropdown (+ mandatory explanation if `Other`).
  4. **`Paid From / Method`**: `Cash Drawer (Default)` | `Owner Cash` (Owner-only) | `Bank Transfer` (Owner-only, or Cashier if authorized — see Section 17 Decision D2).

#### D. Worker Advances, Salary Payments & Customer Refunds
- **Worker Advances (`PayrollPage.tsx` — `tab === "advances"`):**
  - Replace bare date input with **`Advance Paid: [ Today (Default) | Previous Date ]`**. When `Previous Date` is chosen, require `Actual Advance Paid Date` + `Late Entry Reason`.
  - **Preserves Migration `029` fail-closed guard:** If `Actual Advance Paid Date` falls inside an already `APPROVED` payroll period for that worker, database trigger `trg_guard_worker_advance_approved_payroll` rejects the insert with a clear message instructing the Owner to use formal payroll correction.
- **Salary Payments (`PayrollPage.tsx` — Salary Payment Modal):**
  - Add **`Salary Paid: [ Today (Default) | Previous Date ]`** (+ conditional `Actual Salary Paid Date` and `Late Entry Reason`). Preserve `CASH` default (and optional `BANK_TRANSFER` for Owner if approved in Decision D2).
- **Customer Refunds (`InvoiceDetailPage.tsx` — Owner-only `CASH_REFUND` modal):**
  - Remains strictly **Owner-only**. Add **`Refund Paid: [ Today (Default) | Previous Date ]`**, `Refund Method` (`CASH` | `BANK_TRANSFER`), `Actual Disburser` (`performedByUserId`), and conditional `Late Entry Reason`.

---

## 6. Proposed Owner Financial Dashboard Hierarchy

`OwnerDashboard.tsx` is organized into **eight logically ordered sections (Sections A–H)**. Sections **A–G** respond to the top `DateRangeFilterBar` (upgraded to include **`This Year`** alongside `Today`, `Yesterday`, `This Week`, `This Month`, `Specific Date`, `Custom Date Range`, and `All Time`), while **Section H** at the bottom is permanently **filter-independent (Lifetime System Totals)**.

```mermaid
flowchart TD
    Filter["Top Date Filter Bar: Today | Yesterday | This Week | This Month | This Year | Specific Date | Custom Range | All Time (Asia/Colombo)"]
    Filter --> SecA["Section A — Sales Performance (Effective Sale Date)"]
    Filter --> SecB["Section B — Money Received (Effective Payment Date & Method Split)"]
    Filter --> SecC["Section C — Expenses & External Outflows (Effective Paid Date)"]
    Filter --> SecD["Section D — Net Cash Flow (Verified External Inflows − External Outflows)"]
    SecA & SecB & SecC & SecD --> Drill["Inline Expandable Transaction Drill-Down Panel (Exact Summary Reconciliation)"]
    Filter --> SecE["Section E — Historical & Late Entry Monitoring (Recorded in Period vs Occurred Earlier)"]
    Filter --> SecF["Section F — Cash Accountability & Custody Reconciliation (Owner-Only)"]
    Filter --> SecG["Section G — Financial Analytics (4 Charts + Daily / Weekly / Monthly Summaries & Exports)"]
    SecG --> SecH["Section H — Overall Business Summary (Filter-Independent Lifetime Totals & Coverage Disclosure)"]
```

### Section A — Sales Performance (Attributed by `effective_sale_date`)
- **Gross Period Sales** & **Issued Invoice Count** (invoices whose `effective_sale_date` is within `[dateFrom, dateTo]`).
- **Sales Corrections / Credit Notes** (`credit_notes` attributed by `effective_credit_date` within `[dateFrom, dateTo]`) and **Net Effective Sales**.
- **Collected in Period for Period Sales** (verified payments received within `[dateFrom, dateTo]` against invoices whose `effective_sale_date` is also within `[dateFrom, dateTo]`).
- **Period-Invoice Current Outstanding vs Historical As-Of Outstanding (Explicitly Separated):**
  - **`periodInvoicesCurrentOutstanding`:** Current unpaid balance remaining *today* on invoices whose `effective_sale_date` falls in `[dateFrom, dateTo]`.
  - **`historicalAsOfOutstanding`:** Point-in-time unpaid balance reconstructed *as of `dateTo`* (`effective_sale_date <= dateTo` minus `effective_payment_date <= dateTo` verified receipts/credits/adjustments), marked `available: false` if any cancelled invoice lacks a credit note.
  - Both are kept strictly distinct from **`overallCurrentOutstanding`** (all open customer balances today, shown in Section H and the secondary AR strip).

### Section B — Money Received (Attributed by `effective_payment_date`)
- **Collections from Period Sales** vs **Collections from Earlier Sales** (`effective_sale_date < dateFrom`, `effective_payment_date` in `[dateFrom, dateTo]`).
- **Entry Reversals** (`ENTRY_REVERSAL` adjustments — bookkeeping corrections subtracted before net collections).
- **Total Verified Money Received** (strictly non-overlapping sum of):
  1. **Confirmed Physical Cash Collections** (`effective_payment_method = 'CASH'` where `date_entry_mode <> 'LEGACY_INFERRED'` or `attribution_status IN ('OWNER_VERIFIED', 'OWNER_CORRECTED')`).
  2. **Verified Bank Collections** (`effective_payment_method IN ('BANK_DEPOSIT', 'BANK_TRANSFER')`, `settlement_status = 'VERIFIED'`).
  3. **Unverified Legacy Cash-Marked Receipts** (`date_entry_mode = 'LEGACY_INFERRED'` without Owner attribution — preserved in total recorded business receipts so legacy totals match 100%, **but never falsely presented as confirmed physical cash**).
- **Pending / Uncleared Bank Intents (Shown Separately — Excluded from Verified Cash Flow & Customer Balance Reduction until Cleared):** `payment_intents` / initial bank submissions in `PENDING_BANK_VERIFICATION`.

### Section C — Expenses and External Outflows (Attributed by `effective_paid_date`)
Displayed as distinct, non-overlapping cards/rows:
1. **Same-Period Business Expenses Paid** (`operational_expenses` net of adjustments where `effective_occurrence_date >= dateFrom` and `effective_paid_date` in period).
2. **Previous Expenses Settled in Period** (`operational_expenses` net of adjustments where `effective_occurrence_date < dateFrom` and `effective_paid_date` in period).
3. **Worker Advances Paid** (`worker_advances` net of adjustments by `effective_advance_date` in period).
4. **Actual Salary Payments** (`salary_payments` net of adjustments by `effective_paid_date` in period — disburses only `net_payable = gross_pay - advance_deduction`, **never** re-counting advances!).
5. **Customer Refunds Paid** (`payment_adjustments` with `adjustment_type = 'CASH_REFUND'` by `effective_refund_date` in period).
6. **Non-Cash Disclosures (Excluded from External Cash Outflows):** Approved unpaid payroll liability (`payroll_entries.net_payable - paid`) and bookkeeping-only `ENTRY_REVERSAL` / void records.

### Section D — Net Cash Flow
- Formula banner: **`Net Cash Flow = Total Verified External Money Received − Total Actual External Business Outflows`**.
- Explicit subtitle safeguard: *"External business cash & verified bank flow only — NOT accounting profit and NOT physical cash drawer balance. Internal cash handovers and deposits into NPR's own bank accounts do not reduce Net Cash Flow."*

### Section E — Historical Entry Monitoring (Data-Entry Transparency)
- Tracks transactions where **`effective_business_date < recorded_colombo_date`** (either **entered during** the selected period for an earlier business date, or **attributed into** the selected period from a later recording date — toggleable filter):
  - Late-entered Sales, Payments, Expenses, Worker Advances, Salary Payments, and Refunds.
  - Columns: `Entity & Ref #`, `Actual Business Date`, `System Recorded Timestamp`, `Days Delayed`, `Late Entry Reason`, `Entered By`, `Actual Receiver / Payer`, and `Verification Status` (`LATE_ENTRY_DECLARED`, `LEGACY_INFERRED`, `OWNER_VERIFIED`, `OWNER_CORRECTED`), with a 1-click link to open the **Historical Data Recovery Centre**.

### Section F — Cash Accountability (Owner-Only Physical Cash Custody)
- Per-day / per-period and per-custody-holder (`Cashier 1`, `Cashier 2`, `Owner Safe`, `Pending Owner Custody Verification`, `Legacy Unverified Custody / Method`, `Unattributed Historical`) physical cash ledger:
  - `Verified Opening Cash` (or explicit `UNKNOWN / NOT RECORDED` badge — never fabricated)
  - `+ Confirmed Physical Cash Collections` (excludes bank deposits/transfers, excludes `PENDING_BANK_VERIFICATION`, and isolates `LEGACY_INFERRED` / `PENDING_OWNER_CUSTODY_VERIFICATION` into separate disclosure lines!)
  - `− Cash Expenses Paid`
  - `− Cash Worker Advances Paid`
  - `− Cash Salary Payments`
  - `− Cash Refunds Paid`
  - `± Internal Cash Handovers` (`Owner -> Cashier` float top-up / `Cashier -> Owner` handover)
  - `− Cash Deposited to Own Bank Account`
  - `= Expected Closing Cash` (computed numerically when opening cash is verified; shown as `Net Period Physical Cash Movement` + `Opening Unverified` notice when opening cash is unrecorded)
  - `Actual Counted Cash`, `Cash Shortage / Excess`, `Cashier Explanation`, and `Owner Investigation & Resolution Status`.
- **Fairness Safeguard:** Unexplained variances are labeled `"Unresolved Cash Variance — Pending Owner Review"`, never `"Cashier Shortage/Fault"`.

### Section G — Financial Analytics & Exports
- **8 Date Presets:** `Today`, `Yesterday`, `Specific Date`, `Custom Date Range`, `This Week`, `This Month`, **`This Year`** (`YYYY-01-01` through `colomboToday`), and `All Time`.
- **4 Accessible Visual Charts** (driven by the exact same backend repository totals as Sections A–D):
  1. *Sales vs Verified Money Received vs External Outflows*
  2. *Net Cash Flow Trend* (symmetric zero baseline supporting negative days/months)
  3. *External Outflow & Expense Category Breakdown*
  4. *Period Sales: Collected vs Remaining Outstanding*
- **Readable Period Summaries:** Daily, Weekly, and Monthly summary tabs + CSV / XLSX / PDF exports using identical canonical definitions.

### Section H — Overall Business Summary (Bottom, Filter-Independent)
- Fetched independently (`preset=all_time` canonical lifetime snapshot) and visually anchored at the bottom of `OwnerDashboard.tsx` with a clear badge: **`Lifetime System Totals — Independent of Selected Date Filter`**.
- Displays: Lifetime Net Sales, Lifetime Verified Money Received (split cleanly into **Confirmed Physical Cash**, **Verified Bank Collections**, and **Unverified Legacy Cash-Marked Receipts**), Current Total Customer Outstanding Balances (& Customer Refund Liabilities), Lifetime Business Expenses Paid, Lifetime Worker Advances Paid, Lifetime Actual Salaries Paid, Lifetime Refunds Paid, Total Lifetime External Outflows, Lifetime Net Cash Flow, Invoice Counts by Status (`PAID`, `PARTIALLY_PAID`, `UNPAID`, `CANCELLED`), and an explicit **Historical Coverage & Verification Disclosure** (*e.g., "`N` legacy transactions use inferred system timestamps/methods; `M` transactions Owner-verified/corrected; `P` bank intents pending verification"*).

---

## 7. Clickable Financial Cards & Financial Calculation Specification

### 7.1 Clickable Summary Cards & Inline Reconciling Drill-Down (`TransactionDrillDown.tsx`)

Every primary card across Sections A–F expands the inline `TransactionDrillDown` panel directly beneath the active section without navigating away from `OwnerDashboard.tsx`:

| Clickable Card | `DrillDownTopic` | Exact Reconciling Sum Invariant |
| :--- | :--- | :--- |
| **Period Net Sales** | `sales` | `SUM(invoice.grand_total) - SUM(credit_note.credit_amount) === sales.netSales` |
| **Period Sales Collections** | `receipts` (`scope=SAME_PERIOD`) | `SUM(net_verified_receipt where invoice.effective_sale_date in period) === receipts.samePeriodVerifiedCollections` |
| **Earlier Sales Collections** | `receipts` (`scope=PREVIOUS_INVOICE`) | `SUM(net_verified_receipt where invoice.effective_sale_date < dateFrom) === receipts.previousSalesVerifiedCollections` |
| **Total Verified Money Received** | `receipts` (`scope=ALL`, filterable by `CASH` / `BANK` / `PENDING`) | `SUM(verified_payments) - SUM(entry_reversals) === receipts.totalVerifiedMoneyReceived` |
| **Business Expenses Paid** | `expenses` (`subType=OPERATIONAL`, filterable by same-period vs prior-settled) | `SUM(effective_operational_expense_amount) === outflows.operationalExpensesPaid` |
| **Worker Advances Paid** | `worker_advances` *(new topic)* | `SUM(effective_worker_advance_amount) === outflows.workerAdvancesPaid` |
| **Actual Salary Payments** | `salary_payments` *(new topic)* | `SUM(effective_salary_payment_amount) === outflows.salaryPaymentsPaid` |
| **Customer Refunds Paid** | `refunds` *(new topic)* | `SUM(cash_refund_adjustment_amount) === outflows.customerRefundsPaid` |
| **Outstanding Debt** | `outstanding` (`period_invoices` or `overall_current`) | `SUM(invoice.balance_due) === outstanding.periodInvoicesOutstanding` (or `overallCurrentOutstanding`) |
| **Net Cash Flow** | `cash_flow` | `SUM(verified_inflows) - SUM(external_outflows) === cashFlow.netCashFlow` |
| **Late / Historical Entries** | `late_entries` *(new topic)* | Exact count & value of rows with `effective_business_date < recorded_date` |
| **Cash Custody / Variance** | `cash_custody` *(new topic)* | Exact chronological custody ledger reconciling Opening -> Movements -> Expected -> Counted -> Variance |

All drill-down topics support text search, column sorting, server-side pagination (with full-query aggregate header so page sums vs full-topic totals are always reconciled), and CSV/XLSX/PDF export.

### 7.2 Canonical Financial Calculation Specification (Exact `NUMERIC(12, 2)` & `BigInt` Cents)

1. **Canonical Effective Date Resolution Rule (Single Source of Truth):**
   For every entity $E$, let $\text{Attr}(E)$ be the latest revision row (`ORDER BY revision DESC LIMIT 1`) in `public.financial_event_attributions`, if any:
   - $\text{effective\_sale\_date}(i) = \text{COALESCE}(\text{Attr}(i).\text{effective\_business\_date},\ i.\text{recorded\_sale\_date},\ \text{DATE}(i.\text{issued\_at AT TIME ZONE 'Asia/Colombo'}))$
   - $\text{effective\_payment\_date}(p) = \text{COALESCE}(\text{Attr}(p).\text{effective\_business\_date},\ p.\text{recorded\_payment\_date},\ \text{DATE}(p.\text{created\_at AT TIME ZONE 'Asia/Colombo'}))$
   - $\text{effective\_payment\_method}(p) = \text{COALESCE}(\text{Attr}(p).\text{effective\_payment\_method},\ p.\text{payment\_method})$
   - $\text{effective\_settlement\_status}(p) = \text{COALESCE}(\text{Attr}(p).\text{effective\_settlement\_status},\ p.\text{settlement\_status})$
   - $\text{effective\_paid\_date}(oe) = \text{COALESCE}(\text{Attr}(oe).\text{effective\_business\_date},\ oe.\text{actual\_paid\_date},\ oe.\text{expense\_date})$
   - $\text{effective\_occurrence\_date}(oe) = \text{COALESCE}(\text{Attr}(oe).\text{effective\_secondary\_date},\ oe.\text{expense\_occurrence\_date},\ oe.\text{expense\_date})$
   - Analogous resolution applies to `worker_advances` (`advance_date`), `salary_payments` (`actual_paid_date` / `paid_at`), `payment_adjustments` (`actual_effective_date` / `created_at`), and `credit_notes` (`effective_credit_date` / `created_at`).

2. **Effective Adjustment Resolution (Eliminating the Adjustment Date Skew):**
   - For `operational_expenses`, `worker_advances`, and `salary_payments`, the effective monetary amount of record $r$ on its `effective_paid_date` is determined by its latest non-superseded adjustment revision (`0.00` if `VOID`, `corrected_amount` if `AMOUNT_CORRECTION`), while the adjustment event itself is additionally surfaced in audit/historical monitoring logs on `adj.created_at`. This prevents negative expense categories on later dates when a historical expense is voided.
   - For `payment_adjustments`:
     - `ENTRY_REVERSAL` reduces the erroneously recorded receipt on its `effective_adjustment_date` (defaulting to the original payment's `effective_payment_date` when reversing a data-entry typo so false receipts do not inflate historical day collections, or Owner-specified date) and **never** counts as an external cash outflow.
     - `CASH_REFUND` represents real money returned to a customer on `effective_refund_date`; in Stage 17 it is classified explicitly under **Section C — Customer Refunds Paid** (`External Outflows`), while **Section B — Verified Money Received** reports net verified collections (`Verified Gross Receipts − Entry Reversals`) so refunds are **never subtracted twice** in Net Cash Flow!
     - Let's verify the Net Cash Flow algebraic identity under this rule:
       $$\text{Verified Money Received} = \text{Verified Gross Payments} - \text{Entry Reversals}$$
       $$\text{Total External Outflows} = \text{Expenses Paid} + \text{Worker Advances Paid} + \text{Salaries Paid} + \text{Customer Refunds Paid}$$
       $$\text{Net Cash Flow} = \text{Verified Money Received} - \text{Total External Outflows}$$
       Notice how every rupee of `CASH_REFUND` reduces `Net Cash Flow` **exactly once** (via `Total External Outflows`), matching Section 6C (*"Show separately: ... Refunds paid"*) and Section 6D (*"Total verified external money received minus total actual external money paid"*).

3. **Payroll & Worker Advance Non-Duplication Invariant:**
   - When an advance of $A$ is paid on date $d_1$, `Worker Advances Paid` records $+A$ on $d_1$.
   - When payroll is approved for gross wage $G$, `payroll_entries.net_payable` $= G - A$ (non-cash accrual liability).
   - When salary is paid on date $d_2$ up to $G - A$, `Actual Salary Payments` records $+(G - A)$ on $d_2$.
   - Total lifetime/period external cash outflow to the worker $= A + (G - A) = G$. Advance $A$ is **never** counted twice.

4. **Internal Treasury Neutrality Invariant:**
   - `OWNER_TO_CASHIER_HANDOVER`, `CASHIER_TO_OWNER_HANDOVER`, and `CASH_BANK_DEPOSIT` (moving physical workshop cash into NPR's own bank account) shift balances between internal custody buckets (`Cashier Drawer`, `Owner Safe`, `Own Bank Account`) and contribute **`LKR 0.00`** to `Verified Money Received`, `Total External Outflows`, and `Net Cash Flow`.

---

## 8. Complete 25-Scenario Financial Classification Matrix

In the matrix below, $T$ denotes Today (`Asia/Colombo`), and $P$ denotes an earlier business date ($P < T$).

| # | Scenario | Sales Performance (Sec A) | Money Received (Sec B) | Outstanding Debt | External Cash Flow (Sec C & D) | Physical Cash Custody (Sec F) | Audit & Historical Monitoring (Sec E) |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Sale made & paid in cash today ($T$)** | $+X$ on $T$ | $+X$ Same-Period Cash on $T$ | $+0.00$ (`PAID`) | Inflow $+X$, Net $+X$ on $T$ | $+X$ to receiving Cashier/Owner on $T$ | `SAME_DAY`; standard issuance & receipt audit logs. |
| **2** | **Credit sale made today ($T$)** | $+X$ on $T$; New Credit $+X$ | $0.00$ | $+X$ (`UNPAID`) | $0.00$ | $0.00$ | `SAME_DAY`; invoice issuance audit log. |
| **3** | **Partially paid sale made today ($T$: total $X$, cash $Y < X$)** | $+X$ on $T$; New Credit $+(X-Y)$ | $+Y$ Same-Period Cash on $T$ | $+(X-Y)$ (`PARTIALLY_PAID`) | Inflow $+Y$, Net $+Y$ on $T$ | $+Y$ to receiver on $T$ (net of any change returned) | `SAME_DAY`; linked invoice + initial payment logs. |
| **4** | **Previous credit sale ($P$) entered today ($T$)** | $+X$ on **$P$** (`0.00` on $T$) | $0.00$ | $+X$ as of $P$ & current | $0.00$ | $0.00$ | Flagged in Sec E (`sale_date=P`, `recorded=T`, mandatory Late Entry Reason). |
| **5** | **Previous credit sale ($P$) paid in cash today ($T$)** | Sale remains $+X$ on $P$ (`0.00` on $T$) | $+X$ **Earlier-Sales Cash** on **$T$** | $0.00$ current ($+X$ historical as-of $P$) | Inflow $+X$, Net $+X$ on **$T$** | $+X$ to receiver on **$T$** | Normal `SAME_DAY` debt collection on $T$ (NOT a late entry). |
| **6** | **Previous payment ($P$) for older sale entered today ($T$)** | Unchanged | $+Y$ Cash/Bank on **$P$** (`0.00` on $T$) | Reduced by $Y$ as-of $P$ & current | Inflow $+Y$, Net $+Y$ on **$P$** | $+Y$ to actual receiver on **$P$** | Flagged in Sec E (`payment_date=P`, `recorded=T`, mandatory Late Entry Reason). |
| **7** | **Previous sale ($P_1$) & its previous payment ($P_2$, $P_1 \le P_2 < T$) entered together today ($T$)** | $+X$ on **$P_1$** | $+Y$ on **$P_2$** (Same-Period if $P_1=P_2$ in filter; Earlier-Sales if $P_2$ filter excludes $P_1$) | $+(X-Y)$ current | Inflow $+Y$ on **$P_2$** | $+Y$ to actual receiver on **$P_2$** | Both sale ($P_1$) and payment ($P_2$) logged in Sec E with independent dates & reasons. |
| **8** | **Today's expense incurred & paid today ($T$)** | $0.00$ | $0.00$ | Unchanged | Outflow $+E$ (Same-Period Expense), Net $-E$ on $T$ | $-E$ from payer cash custody on $T$ (if paid in cash) | `SAME_DAY` expense audit log. |
| **9** | **Previous expense incurred & paid on $P$, entered today ($T$)** | $0.00$ | $0.00$ | Unchanged | Outflow $+E$, Net $-E$ on **$P$** (`0.00` on $T$) | $-E$ from actual payer custody on **$P$** | Flagged in Sec E (`paid_date=P`, `recorded=T`, mandatory Late Entry Reason). |
| **10** | **Previous expense incurred on $P$, actually paid in cash today ($T$)** | $0.00$ | $0.00$ | Unchanged | Outflow $+E$ (**Previous Expense Settled in Period**), Net $-E$ on **$T$** | $-E$ from payer cash custody on **$T$** | Normal `SAME_DAY` payment on $T$ (`occurrence_date=P`, `paid_date=T`); occurrence vs settlement dates both visible. |
| **11** | **Historical worker advance ($P$) entered today ($T$)** | $0.00$ | $0.00$ | Unchanged | Outflow $+A$ (Worker Advances) on **$P$** *(rejected if $P$ is in an `APPROVED` payroll period per Migration `029`)* | $-A$ from payer cash custody on **$P$** | Flagged in Sec E (`advance_date=P`, `recorded=T`, mandatory Late Entry Reason). |
| **12** | **Actual salary payment ($G-A$) today ($T$) with prior advance deduction ($A$)** | $0.00$ | $0.00$ | Unchanged (reduces approved payroll liability by $G-A$) | Outflow $+(G-A)$ (Salaries Paid) on **$T$**; advance $A$ is **not** re-counted | $-(G-A)$ from payer cash custody on **$T$** | `SAME_DAY` (or Sec E if `actual_paid_date < T`); payroll entry links deducted advances. |
| **13** | **Customer cash refund ($R$) paid on $T$ (`CASH_REFUND`)** | Unchanged (unless paired with Credit Note, which reduces Sales by $C$) | Unchanged (Verified Receipts stay intact; refund shown in Sec C) | Invoice balance increases by $+R$ (or clears $-R$ customer refund liability) | Outflow $+R$ (**Customer Refunds Paid**), Net $-R$ on **$T$** | $-R$ from disburser (`performed_by_user_id`) cash custody on $T$ | Owner-authorized `PAYMENT_ADJUSTMENT` audit log (+ Sec E if historical refund date). |
| **14** | **Bookkeeping-only corrections (`ENTRY_REVERSAL`, credit note on unpaid invoice, expense/advance void)** | Credit note reduces Net Sales by $-C$ | `ENTRY_REVERSAL` reduces Verified Receipts by $-V$ | Restores/reduces invoice balance accordingly | **`0.00` direct external outflow** (voided expense removes erroneous prior outflow) | Adjusts expected drawer balance where false cash entry was reversed; no new physical payout | Immutable adjustment record + Owner reason + `audit_logs` entry. |
| **15** | **Customer bank payment (`BANK_DEPOSIT` / `BANK_TRANSFER`)** | Unchanged (or $+X$ if initial payment on new sale) | $+Y$ under **Verified Bank Collections** (or **Pending** until verified) | $-Y$ customer balance due | Inflow $+Y$, Net $+Y$ once `VERIFIED` | **`0.00` physical cash drawer impact** (credited to Bank track) | Records slip/reference, bank label, method, and verification actor. |
| **16** | **Internal deposit of physical workshop cash into NPR's own bank account** | $0.00$ | $0.00$ (already counted when customer paid!) | Unchanged | **`0.00` effect on external outflows & Net Cash Flow** | **$-D$ Physical Cash Custody** (Cashier/Owner), **$+D$ Own Bank Custody** | Owner/treasury `CASH_BANK_DEPOSIT` custody record with bank slip reference. |
| **17** | **Owner-to-Cashier cash handover (opening float / change top-up $+F$)** | $0.00$ | $0.00$ | Unchanged | **`0.00` effect on Net Cash Flow** | **$-F$ Owner Safe**, **$+F$ Cashier Drawer** | Append-only `OWNER_TO_CASHIER_HANDOVER` custody log. |
| **18** | **Cashier-to-Owner cash handover ($+H$)** | $0.00$ | $0.00$ | Unchanged | **`0.00` effect on Net Cash Flow** | **$-H$ Cashier Drawer**, **$+H$ Owner Safe** | Append-only `CASHIER_TO_OWNER_HANDOVER` custody log. |
| **19** | **Multiple cashiers active on same business day** | Combined in Sec A; filterable by issuer | Combined in Sec B; broken down per receiver | Combined AR ledger | Combined business Net Cash Flow | **Tracked per-cashier custody bucket** (`Cashier A` vs `Cashier B`) in Sec F | Every intent, invoice, receipt, and payout carries exact `user_id`. |
| **20** | **Cash received directly by Owner during Cashier absence** | $+X$ if new sale | $+Y$ Physical Cash Collection | $-Y$ customer debt | Inflow $+Y$, Net $+Y$ | **$+Y$ attributed to `Owner Safe` (`OWNER` user ID)**, zero impact on absent Cashier's drawer | Audit log records `OWNER` as actual receiver. |
| **21** | **Unknown historical cash receiver (`UNKNOWN_HISTORICAL`)** | Unchanged | $+Y$ Physical Cash Collection (business received money) | $-Y$ customer debt | Inflow $+Y$, Net $+Y$ | Attributed to **`UNATTRIBUTED_HISTORICAL_CASH`** bucket; **never** silently assigned to a Cashier | Explicitly flagged in Sec E, Sec F, and Section H disclosure until Owner resolves if known. |
| **22** | **Duplicate requests & network interruptions** | Committed at most once | Committed at most once | Debited/credited at most once | Counted at most once | Counted at most once | Durable intent `client_intent_key` + `request_hash` + `idempotency_key` replay existing result (`replayed: true`). |
| **23** | **Historical correction affecting previously reviewed reports** | Shifts sale between $D_{\text{old}}$ and $D_{\text{new}}$; lifetime sum unchanged | Shifts payment/method between dates/tracks; lifetime sum unchanged | Unchanged for date/method attribution fixes | Period $D_{\text{old}}$ and $D_{\text{new}}$ reflect corrected dates; lifetime Net Cash Flow unchanged (unless method changes `PENDING`↔`VERIFIED`) | Recomputes physical cash custody for affected day/method (e.g., `CASH` -> `BANK_DEPOSIT` removes `42,000` phantom cash) | New revision in `financial_event_attributions` increments report revision watermark & logs before/after state. |
| **24** | **Transactions crossing midnight in Sri Lanka (`23:58` -> `00:03 Asia/Colombo`)** | Uses intent's confirmed `recorded_sale_date` (or explicit `Previous Date` if committed after `00:00` for pre-midnight sale) | Uses confirmed `recorded_payment_date` | Immediate transactional consistency | Bucketed strictly by `Asia/Colombo` (`UTC+05:30`) `DATE`, never UTC midnight (`05:30` SLST) | Bucketed by `Asia/Colombo` custody date | Preserves exact UTC `TIMESTAMPTZ` commit time alongside `Asia/Colombo` business `DATE`. |
| **25** | **Specific-date, range & lifetime reporting** | Period sales in Sec A; all-time sales in Sec H | Period receipts (Same vs Earlier relative to range) in Sec B; all-time in Sec H | Period-invoice due + Historical As-Of + Current Overall AR | Period Net Cash Flow in Sec D; Lifetime Net Cash Flow in Sec H | Daily/range custody reconciliation in Sec F | Sec H remains invariant regardless of Sec A–G filter preset. |

---

## 9. Historical Data Recovery Centre (Owner-Only)

### 9.1 Purpose & Core Safety Guarantees
The **Historical Data Recovery Centre** is a dedicated, **Owner-only** workspace (`OwnerDashboard` -> `Historical Recovery Centre`) designed to let the Owner review, verify, and correct historical business dates, payment methods, and receivers — supporting the December 12–14, 2026 production investigation through **100% generic, reusable rules** without hardcoding incident dates or invoice numbers.

**Hard Invariants:**
1. **Never auto-assigns dates from remarks:** Remarks such as `"YESTERDAY"` or `"BANK DEPOSIT"` only generate **review candidates/suggestions** — nothing changes until the Owner explicitly confirms.
2. **Decoupled Sale vs Payment Review:** Changing an invoice's `effective_sale_date` from `2026-12-14` to `2026-12-13` **does NOT automatically move** its associated payment(s) to `2026-12-13`! For each associated payment, the Owner explicitly selects:
   - *Keep payment date on `2026-12-14`* (e.g., load delivered Dec 13, cash collected Dec 14), **or**
   - *Set payment date to `2026-12-13`* (cash actually collected Dec 13 and entered late on Dec 14), **and**
   - *Confirm payment method (`CASH` vs `BANK_DEPOSIT` / `BANK_TRANSFER`) and actual receiver (`Cashier`, `Owner`, or `Unknown Historical`)*.
3. **Zero Mutation of Original Records:** Original `invoices`, `payments`, `collection_batches`, `operational_expenses`, `created_at`, `issued_at`, `invoice_number`, `receipt_number`, and Migration `023` payment receipt snapshots remain byte-for-byte untouched. Corrections append a revision to `public.financial_event_attributions`.

### 9.2 Generic Candidate Detection Heuristics (Read-Only Scanner)
The Recovery Centre query scans any Owner-selected recording date range (e.g., `2026-12-12` to `2026-12-14`) and surfaces filterable candidate queues:
1. **Temporal Remark Keyword Signals:** Case-insensitive regex match on `invoices.invoice_remarks` or `payments.notes` for `\b(yesterday|prev(ious)?\s*day|\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b` (surfaces the `35` Dec 14 `"YESTERDAY"` invoices totalling `LKR 429,975.00`).
2. **Payment Method Remark Signals:** Match on `invoice_remarks` / `payments.notes` for `\b(bank\s*deposit|bank\s*transfer|online\s*transfer|slip|cheque|check|boc|peoples|sampath|commercial\s*bank|hnb)\b` where `effective_payment_method = 'CASH'` (surfaces `NPR-INV-000378` `"BANK DEPOSIT"` with `LKR 42,000.00` `CASH` payment).
3. **Zero-Activity Gap / High-Volume Batch Entry Signals:** Calendar days with `0` invoices adjacent to days with concentrated rapid durable-intent commits (surfaces the `43` unmarked Dec 14 invoices totalling `LKR 582,570.00` and the `7` prior-invoice payments totalling `LKR 91,698.65` for optional Owner inspection).
4. **Unverified Legacy / Outflow Queue:** Historical expenses, worker advances, salary payments, and refunds recorded within the selected window.

### 9.3 Individual & Controlled Bulk Review Workflow
1. **Side-by-Side Evidence Table:** Displays `Invoice/Receipt #`, `Customer`, `Grand Total`, `Paid Amount`, `Balance Due`, `Exact Remarks / Notes`, `System Recorded Timestamp (Asia/Colombo)`, `Recorded By`, `Current Effective Date & Status` (`LEGACY_INFERRED` / `OWNER_VERIFIED` / `OWNER_CORRECTED`), and `Proposed Effective Date / Method / Receiver`.
2. **Individual & Controlled Bulk Confirmation (Max 50 items per atomic batch):**
   - Owner can select verified rows (e.g., a verified subset of the 35 `"YESTERDAY"` invoices), choose explicit sale-date action, explicit payment-date/method/receiver action (never implicit!), select a mandatory standardized `reason_code` + `owner_review_note` (`>= 10` chars), and preview the **Pre-Commit Reconciliation Impact Summary** before clicking **Confirm & Apply Attribution**.
3. **Stale-Data, Revision Carry-Forward, Batch Consistency & Duplicate Prevention:**
   - **Revision Carry-Forward Rule:** Every `financial_event_attributions` row stores the **complete effective attribute state** (`effective_business_date`, `effective_secondary_date`, `effective_payment_method`, `effective_settlement_status`, `effective_external_reference`, `effective_custody_status`, `effective_custody_user_id`), copying unchanged fields from the prior revision (or base row if `revision = 1`). Thus `ORDER BY revision DESC LIMIT 1` is always self-contained.
   - **Collection Batch ↔ Payment Synchronization:** Attributions on a `COLLECTION_BATCH` or any child `PAYMENT` enforce atomic synchronization across the batch and all child `payments` so a single batch cannot split across conflicting dates, methods, or custody holders.
   - **Worker Advance Migration `029` Guard:** Re-dating a `WORKER_ADVANCE` acquires `pg_advisory_xact_lock('worker_payroll_adv_lock:' || worker_id)` in deterministic `worker_id ASC` order and rejects if **either** the original `effective_advance_date` **or** the target `effective_advance_date` falls inside an `APPROVED` `payroll_entries` period (`409 ADVANCE_LOCKED_BY_APPROVED_PAYROLL`), enforced in both backend service and DB `BEFORE INSERT` trigger.
   - **Multi-Invoice Payment Date Invariant:** Re-dating an invoice forward or a payment backward validates `effective_payment_date >= effective_sale_date` for **every** allocated invoice (unless resolved together in the same atomic batch).
   - **Optimistic Locking & Idempotency:** Every item carries `expectedPriorRevision` (`409 STALE_ATTRIBUTION_REVISION` on conflict); duplicate `(entity_type, entity_id)` within a batch are rejected; `financial_attribution_batches.idempotency_key` (`UNIQUE`) prevents duplicate requests.
4. **Concurrency-Safe Zero-Delta Financial Verification (No Database-Wide Locks):**
   Instead of running database-wide `SUM(...)` table scans that conflict with concurrent Cashier activity under `READ COMMITTED`, the attribution transaction:
   - Acquires deterministic row-level `SELECT ... FOR SHARE` locks **only** on the targeted `entity_id` rows (and advisory locks on `(entity_type, entity_id)` in ascending order) — never locking unrelated tables or blocking concurrent Cashiers.
   - Enforces structural zero-mutation: `financial_event_attributions` contains **zero monetary columns**, and base ledger tables (`invoices`, `payments`, `credit_notes`, `operational_expenses`, `worker_advances`, `salary_payments`) receive **zero `INSERT`/`UPDATE`/`DELETE` operations**.
   - Records a **row-scoped pre/post checksum** (exact count and `SUM` of `grand_total`, `amount`, `balance_due` across the locked target entities and affected customers) in `financial_attribution_batches.reconciliation_proof`, rolling back fail-closed if any monetary delta `<> 0.00`.

---

## 10. Existing-Data Compatibility Strategy

1. **Distinguishing Legacy Inferred Dates & Methods from Confirmed Records:**
   - All existing rows in `invoices` (`325+`), `payments` (`261+`), `operational_expenses`, `worker_advances`, and `salary_payments` retain `date_entry_mode = 'LEGACY_INFERRED'` after Migration `030`, and legacy `payments` receive `actual_receiver_status = 'LEGACY_UNVERIFIED'`.
   - **Zero blind backfilling as verified:** Legacy rows are **not** marked `SAME_DAY`, `OWNER_VERIFIED`, or `RECORDED_USER` physical cash. Their effective reporting date falls back deterministically to `DATE(issued_at AT TIME ZONE 'Asia/Colombo')` (or existing `expense_date` / `advance_date`) and their totals remain 100% preserved in business receipts, while being transparently labeled as legacy unverified until an Owner explicitly confirms them via `financial_event_attributions`.
2. **Immutable Receipt & Printed Document Compatibility:**
   - Printed historical invoices and Migration `023` payment receipts continue displaying their immutable `issued_at` / `created_at` system timestamps and original balance snapshots. When an `OWNER_CORRECTED` attribution exists, the detail view and reprint optionally display an unobtrusive audit line: *"Verified Sale Date: 2026-12-13 (Recorded: 2026-12-14 10:15 SLST)"* without altering commercial figures or receipt numbers.
3. **Immutable `intent_hash_version` (`v1` vs `v2`), Midnight Rollover & Cutover Compatibility:**
   - `invoice_issuance_intents` and `payment_intents` carry an **immutable `intent_hash_version SMALLINT NOT NULL DEFAULT 1 CHECK (intent_hash_version IN (1, 2))`** set at intent creation and never mutated on `DRAFT -> READY -> COMMITTED`.
   - **`v1` intents** (all pre-cutover `DRAFT`/`READY`/`COMMITTED` intents) preserve **100% unchanged `v1` canonicalization** (`computeSemanticInvoiceRequestHash`, `computeConfirmedInvoiceRequestHash`, `computeSemanticCreationHash`, `computeCanonicalRequestHash`) and commit cleanly using `v1` defaults (`SAME_DAY` at commit, `CASH`, `VERIFIED`).
   - **`v2` intents** (all Stage 17 intents) bind **every new financial/date/method/custody field** (`saleDateEntryMode`, `actualSaleDate`, `saleLateEntryReasonCode`, `saleLateEntryReasonNote`, `initialPaymentDateEntryMode`, `initialPaymentDate`, `initialPaymentMethod`, `initialPaymentReference`, `initialPaymentLateReasonCode`, `initialPaymentLateReasonNote`, `designatedReceiverStatus`, `designatedReceiverUserId` on invoices; `paymentDateEntryMode`, `actualPaymentDate`, `paymentMethod`, `externalReference`, `lateEntryReasonCode`, `lateEntryReasonNote`, `designatedReceiverStatus`, `designatedReceiverUserId` on payment intents) into the `v2` canonical hash.
   - **Midnight Rollover (`23:58 -> 00:02 Asia/Colombo`):** `v2` `READY` intents freeze the server-resolved `actualSaleDate` / `actualPaymentDate` inside `request_hash`. If a `SAME_DAY` `DRAFT` crosses Sri Lanka midnight before `READY`/`submit`, the server detects `frozenDate < colomboToday` and prompts for explicit `LATE_ENTRY` confirmation (`409 BUSINESS_DATE_CROSSED_MIDNIGHT`) rather than silently shifting dates.

---

## 11. Proposed Additive Database Schema and Migration `030` Design (Blueprint Only — Not Executed in Stage 17A)

> **Stage 17A Rule:** The SQL below is an architectural specification only. No file is created in `database/migrations/` during Stage 17A.

### 11.1 Standardized Enums & Null-Safe `CHECK` Domains
Because PostgreSQL `CHECK` constraints treat `UNKNOWN` (`NULL`) as passing, **every conditional `CHECK` constraint MUST include explicit `IS NOT NULL` guards** so missing dates or reasons on `LATE_ENTRY` can never silently pass:
- **Date Entry Mode:** `'LEGACY_INFERRED' | 'SAME_DAY' | 'LATE_ENTRY'` (`NOT NULL`)
- **Late Entry Reason Codes:** `'CASHIER_ON_LEAVE' | 'SYSTEM_UPDATE' | 'POWER_CUT' | 'TECHNICAL_ERROR' | 'INTERNET_CONNECTION_ISSUE' | 'DELAYED_MANUAL_RECORDS' | 'EMERGENCY_CLOSURE' | 'OTHER'`
  - Null-safe constraint:
    `date_entry_mode <> 'LATE_ENTRY' OR (business_date IS NOT NULL AND late_entry_reason_code IS NOT NULL AND late_entry_reason_code IN (...) AND (late_entry_reason_code <> 'OTHER' OR (late_entry_reason_note IS NOT NULL AND length(btrim(late_entry_reason_note)) >= 5)))`
- **Payment Methods:** `'CASH' | 'BANK_DEPOSIT' | 'BANK_TRANSFER' | 'CHEQUE'`
- **Intent Lifecycle & Bank Verification:** Pending bank payments remain in `payment_intents.status = 'PENDING_BANK_VERIFICATION'` (or `REJECTED`) and **never** insert into `public.payments` until Owner verification commits them as `VERIFIED`! Thus `public.payments` only ever holds verified/committed payments (`settlement_status = 'VERIFIED'`), guaranteeing pending bank payments never reduce `invoice_ledger_view.balance_due` or generate confirmed receipts prematurely.

### 11.2 Additive Columns on Existing Tables (Migration `030`)

```sql
-- NON-EXECUTABLE ARCHITECTURAL SPECIFICATION (STAGE 17A BLUEPRINT)

-- 1. Durable Invoice Issuance Intents & Invoices
ALTER TABLE public.invoice_issuance_intents
    ADD COLUMN actual_sale_date DATE,
    ADD COLUMN sale_date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'SAME_DAY'
        CHECK (sale_date_entry_mode IN ('SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN sale_late_entry_reason_code VARCHAR(40),
    ADD COLUMN sale_late_entry_reason_note VARCHAR(300),
    ADD COLUMN initial_payment_date DATE,
    ADD COLUMN initial_payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH'
        CHECK (initial_payment_method IN ('CASH', 'BANK_DEPOSIT', 'BANK_TRANSFER', 'CHEQUE')),
    ADD COLUMN initial_payment_reference VARCHAR(120),
    ADD COLUMN initial_payment_late_reason_code VARCHAR(40),
    ADD COLUMN initial_payment_late_reason_note VARCHAR(300),
    ADD COLUMN designated_receiver_status VARCHAR(36) NOT NULL DEFAULT 'ACTOR_SELF'
        CHECK (designated_receiver_status IN ('ACTOR_SELF', 'DESIGNATED_USER', 'BANK_ACCOUNT', 'PENDING_OWNER_CUSTODY_VERIFICATION', 'UNKNOWN_HISTORICAL')),
    ADD COLUMN intent_hash_version SMALLINT NOT NULL DEFAULT 1 CHECK (intent_hash_version IN (1, 2));

ALTER TABLE public.invoices
    ADD COLUMN recorded_sale_date DATE,
    ADD COLUMN sale_date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_INFERRED'
        CHECK (sale_date_entry_mode IN ('LEGACY_INFERRED', 'SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN late_entry_reason_code VARCHAR(40),
    ADD COLUMN late_entry_reason_note VARCHAR(300),
    CONSTRAINT chk_invoices_late_entry_reason CHECK (
        sale_date_entry_mode <> 'LATE_ENTRY'
        OR (
            recorded_sale_date IS NOT NULL
            AND late_entry_reason_code IS NOT NULL
            AND late_entry_reason_code IN (
                'CASHIER_ON_LEAVE', 'SYSTEM_UPDATE', 'POWER_CUT', 'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE', 'DELAYED_MANUAL_RECORDS', 'EMERGENCY_CLOSURE', 'OTHER'
            )
            AND (
                late_entry_reason_code <> 'OTHER'
                OR (late_entry_reason_note IS NOT NULL AND length(btrim(late_entry_reason_note)) >= 5)
            )
        )
    );

-- 2. Durable Payment Intents, Collection Batches & Payments
-- Drop cash-only CHECK on payments while keeping pending bank payments OUT of public.payments until verified
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_payment_method_check;

ALTER TABLE public.payments
    ADD CONSTRAINT payments_payment_method_check
        CHECK (payment_method IN ('CASH', 'BANK_DEPOSIT', 'BANK_TRANSFER', 'CHEQUE')),
    ADD COLUMN settlement_status VARCHAR(24) NOT NULL DEFAULT 'VERIFIED'
        CHECK (settlement_status = 'VERIFIED'),
    ADD COLUMN external_reference VARCHAR(120),
    ADD COLUMN recorded_payment_date DATE,
    ADD COLUMN payment_date_entry_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_INFERRED'
        CHECK (payment_date_entry_mode IN ('LEGACY_INFERRED', 'SAME_DAY', 'LATE_ENTRY')),
    ADD COLUMN actual_receiver_status VARCHAR(36) NOT NULL DEFAULT 'LEGACY_UNVERIFIED'
        CHECK (actual_receiver_status IN ('LEGACY_UNVERIFIED', 'RECORDED_USER', 'DESIGNATED_USER', 'BANK_ACCOUNT', 'PENDING_OWNER_CUSTODY_VERIFICATION', 'UNKNOWN_HISTORICAL')),
    ADD COLUMN actual_receiver_user_id UUID REFERENCES public.users(id),
    ADD COLUMN late_entry_reason_code VARCHAR(40),
    ADD COLUMN late_entry_reason_note VARCHAR(300),
    ADD CONSTRAINT chk_payments_late_entry_reason CHECK (
        payment_date_entry_mode <> 'LATE_ENTRY'
        OR (
            recorded_payment_date IS NOT NULL
            AND late_entry_reason_code IS NOT NULL
            AND late_entry_reason_code IN (
                'CASHIER_ON_LEAVE', 'SYSTEM_UPDATE', 'POWER_CUT', 'TECHNICAL_ERROR',
                'INTERNET_CONNECTION_ISSUE', 'DELAYED_MANUAL_RECORDS', 'EMERGENCY_CLOSURE', 'OTHER'
            )
            AND (
                late_entry_reason_code <> 'OTHER'
                OR (late_entry_reason_note IS NOT NULL AND length(btrim(late_entry_reason_note)) >= 5)
            )
        )
    ),
    ADD CONSTRAINT chk_payments_cash_settlement_invariants CHECK (
        (payment_method = 'CASH' AND settlement_status = 'VERIFIED')
        OR (payment_method <> 'CASH' AND change_returned = 0.00 AND cash_tendered = amount AND external_reference IS NOT NULL AND length(btrim(external_reference)) >= 3)
    );

-- Mirror analogous columns onto public.payment_intents (adding status 'PENDING_BANK_VERIFICATION' and 'REJECTED',
-- bank_verification_idempotency_key, verified_by_owner_id, verified_at, rejection_reason) and public.collection_batches,
-- plus recorded_occurrence_date / actual_paid_date / late_entry_reason_code / paid_from_custody
-- onto public.operational_expenses, public.worker_advances, public.salary_payments,
-- public.payment_adjustments, and public.credit_notes.
```

### 11.3 New Append-Only Tables (Migration `030` / `031`)

1. **`public.financial_attribution_batches` & `public.financial_event_attributions` (Append-Only Historical Recovery & Verification Overlay):**
   - `financial_attribution_batches`:
     - `id BIGSERIAL PRIMARY KEY`, `batch_number VARCHAR(32) NOT NULL UNIQUE` (`ATTR-000001`), `authorized_by_owner_id UUID NOT NULL REFERENCES public.users(id)`, `reason_code VARCHAR(40) NOT NULL`, `owner_review_note TEXT NOT NULL CHECK (length(btrim(owner_review_note)) >= 10)`, `item_count INTEGER NOT NULL CHECK (item_count BETWEEN 1 AND 50)`, `idempotency_key VARCHAR(128) NOT NULL UNIQUE`, `reconciliation_proof JSONB NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
   - `financial_event_attributions`:
     - `id BIGSERIAL PRIMARY KEY`, `attribution_batch_id BIGINT NOT NULL REFERENCES public.financial_attribution_batches(id)`, `entity_type VARCHAR(32) NOT NULL CHECK (entity_type IN ('INVOICE', 'PAYMENT', 'COLLECTION_BATCH', 'OPERATIONAL_EXPENSE', 'WORKER_ADVANCE', 'SALARY_PAYMENT', 'PAYMENT_ADJUSTMENT', 'CREDIT_NOTE'))`, `entity_id BIGINT NOT NULL`, `revision INTEGER NOT NULL CHECK (revision >= 1)`, `attribution_status VARCHAR(24) NOT NULL CHECK (attribution_status IN ('OWNER_VERIFIED', 'OWNER_CORRECTED'))`,
     - `previous_effective_date DATE NOT NULL`, `effective_business_date DATE NOT NULL`, `effective_secondary_date DATE` (for `expense_occurrence_date`),
     - `previous_payment_method VARCHAR(20)`, `effective_payment_method VARCHAR(20)`, `effective_settlement_status VARCHAR(24)`, `effective_external_reference VARCHAR(120)`,
     - `effective_custody_status VARCHAR(24)`, `effective_custody_user_id UUID REFERENCES public.users(id)`,
     - `evidence_snapshot JSONB NOT NULL`, `authorized_by_owner_id UUID NOT NULL REFERENCES public.users(id)`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
     - `UNIQUE (entity_type, entity_id, revision)`.
   - Protected by `forbid_append_only_mutation()` (`BEFORE UPDATE OR DELETE`), a `BEFORE INSERT` referential/revision/Migration-029 trigger, `ENABLE/FORCE ROW LEVEL SECURITY`, and an Owner-only `INSERT` RLS policy bound to the transaction-local authenticated actor: `authorized_by_owner_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid AND current_setting('app.current_user_role', true) = 'OWNER' AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = authorized_by_owner_id AND u.role = 'OWNER' AND u.is_active = true)`.

2. **`public.cash_custody_movements` & `public.cash_reconciliation_records` (Section F Cash Accountability):**
   - `cash_custody_movements` (append-only, with Owner reversal movement support rather than destructive `UPDATE`/`DELETE`):
     - `id BIGSERIAL PRIMARY KEY`, `movement_number VARCHAR(32) NOT NULL UNIQUE`, `business_date DATE NOT NULL`, `movement_type VARCHAR(36) NOT NULL CHECK (movement_type IN ('OPENING_FLOAT_VERIFICATION', 'OWNER_TO_CASHIER_HANDOVER', 'CASHIER_TO_OWNER_HANDOVER', 'CASH_BANK_DEPOSIT', 'MOVEMENT_REVERSAL'))`,
     - `from_custody_type VARCHAR(24)` (`'CASHIER_DRAWER'`, `'OWNER_SAFE'`, `'EXTERNAL_OPENING'`), `from_user_id UUID REFERENCES public.users(id)`,
     - `to_custody_type VARCHAR(24)` (`'CASHIER_DRAWER'`, `'OWNER_SAFE'`, `'OWN_BANK_ACCOUNT'`), `to_user_id UUID REFERENCES public.users(id)`,
     - `amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0)`, `bank_reference VARCHAR(120)`, `notes TEXT`, `reverses_movement_id BIGINT UNIQUE REFERENCES public.cash_custody_movements(id)`, `recorded_by_user_id UUID NOT NULL REFERENCES public.users(id)`, `idempotency_key VARCHAR(128) NOT NULL UNIQUE`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
   - `cash_reconciliation_records` (append-only revisioned physical cash counts & Owner variance resolutions per `(business_date, custody_type, custody_user_id, revision)`):
     - Captures `expected_opening_cash NUMERIC(12, 2)` (`NULL` if unknown!), `computed_net_cash_movement NUMERIC(12, 2) NOT NULL`, `expected_closing_cash NUMERIC(12, 2)` (`NULL` if opening unknown), `actual_counted_cash NUMERIC(12, 2)`, `variance_amount NUMERIC(12, 2)`, `variance_classification VARCHAR(32)` (`'MATCHED'`, `'SHORTAGE'`, `'EXCESS'`, `'OPENING_UNVERIFIED'`, `'COUNT_MISSING'`), `cashier_explanation TEXT`, `owner_resolution_status VARCHAR(32)` (`'OPEN'`, `'UNDER_REVIEW'`, `'RESOLVED_EXPLAINED'`, `'UNRESOLVED_HISTORICAL'`), `owner_resolution_note TEXT`, `recorded_by_owner_id UUID NOT NULL REFERENCES public.users(id)`, `idempotency_key VARCHAR(128) NOT NULL UNIQUE`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.

### 11.4 Indexes & Query Performance
- `CREATE INDEX idx_invoices_recorded_sale_date ON public.invoices (recorded_sale_date) WHERE status IN ('ISSUED', 'CANCELLED');`
- `CREATE INDEX idx_payments_recorded_payment_date_method ON public.payments (recorded_payment_date, payment_method, settlement_status);`
- `CREATE INDEX idx_fin_attr_lookup ON public.financial_event_attributions (entity_type, entity_id, revision DESC);`
- `CREATE INDEX idx_fin_attr_effective_date ON public.financial_event_attributions (entity_type, effective_business_date);`
- `CREATE INDEX idx_cash_custody_movements_date ON public.cash_custody_movements (business_date, from_user_id, to_user_id);`
- Because `financial_event_attributions` is sparse (containing only Owner-verified/corrected records, typically hundreds to low thousands of rows), joining a `LATERAL` or CTE `DISTINCT ON (entity_type, entity_id) ORDER BY entity_type, entity_id, revision DESC` adds `< 1 ms` overhead while preserving full B-tree range performance on `invoices` and `payments`.

---

## 12. API and Backend Implementation Plan

1. **Extend `reporting-period.ts` & Shared Business-Date Validator (`backend/src/utils/business-date.ts`):**
   - Add `"this_year"` to `ReportingPreset` (`${colomboToday.slice(0, 4)}-01-01` through `colomboToday`).
   - Implement `validateTransactionalBusinessDate({ mode, providedDate, lateEntryReasonCode, lateEntryReasonNote, colomboToday })`:
     - Trusted server-side `getColomboTodayDateString(now)` determines `SAME_DAY` date (never trusts client clock!).
     - Rejects any `providedDate > colomboToday` (`400 FUTURE_BUSINESS_DATE_FORBIDDEN`).
     - Requires valid `lateEntryReasonCode` (+ `lateEntryReasonNote >= 5` chars when `OTHER`) whenever `providedDate < colomboToday`.
2. **Extend Durable Intent Endpoints (Backward-Compatible Optional Fields):**
   - `POST /api/invoice-intents`, `PUT /api/invoice-intents/:id`, `POST /api/invoice-intents/:id/submit`
   - `POST /api/payment-intents`, `PUT /api/payment-intents/:id`, `POST /api/payment-intents/:id/preview`, `POST /api/payment-intents/:id/submit`
   - Keep `intent_hash_version = 1` hash calculation for existing legacy payloads; use `intent_hash_version = 2` when Stage 17 business-date/payment-method fields are present.
3. **Extend Expense, Payroll & Refund Endpoints:**
   - `POST /api/expenses` (`occurrenceDate`, `actualPaidDate`, `dateEntryMode`, `lateEntryReasonCode`, `lateEntryReasonNote`).
   - `POST /api/payroll/advances` & `POST /api/payroll/entries/:id/payments` (`dateEntryMode`, `actualPaidDate`, `lateEntryReasonCode`, `lateEntryReasonNote`).
   - `POST /api/payments/:id/adjust` (`actualEffectiveDate`, `refundMethod`, `lateEntryReasonCode`, `lateEntryReasonNote`).
4. **New Owner-Only Historical Data Recovery & Bank Verification Endpoints (`/api/owner/historical-recovery`, `/api/owner/bank-verifications`, `requireRole("OWNER")`):**
   - `GET /api/owner/historical-recovery/candidates` (filters: recording date range, entity type, signal filter `REMARK_DATE | REMARK_METHOD | BATCH_CLUSTER | ALL`, verification status, pagination).
   - `POST /api/owner/historical-recovery/preview` (dry-run reconciliation impact preview showing before/after daily totals for affected dates + row-scoped zero-delta proof).
   - `POST /api/owner/historical-recovery/apply` (atomic transaction binding `authorizedByOwnerId` exclusively from `req.user.id` + `SET LOCAL app.current_user_id/role`, applying 1–50 attributions with `expectedPriorRevision` optimistic locking, Migration `029` payroll lock check on both original and target periods, and row-scoped zero-delta proof).
   - `GET /api/owner/historical-recovery/batches` (full audit history of all applied attribution batches).
   - `GET /api/owner/bank-verifications/pending`, `POST /api/owner/bank-verifications/:intentId/verify` (locks invoices `ORDER BY id ASC FOR UPDATE`, revalidates `balance_due`, inserts `collection_batches` + `payments` + receipt, or rejects `409 STALE_ALLOCATION_REVALIDATION_REQUIRED`), and `POST /api/owner/bank-verifications/:intentId/reject` (mandatory reason, zero balance impact, idempotent).
5. **New Owner-Only Cash Accountability Endpoints (`/api/owner/cash-accountability`, `requireRole("OWNER")`):**
   - `GET /api/owner/cash-accountability/summary` (custody ledger per holder & day for selected period).
   - `POST /api/owner/cash-accountability/movements` (record opening float verification, Owner↔Cashier handover, own-bank cash deposit, or movement reversal).
   - `POST /api/owner/cash-accountability/reconciliations` (record counted closing cash, cashier explanation, and Owner variance resolution).
6. **Upgrade Owner Reporting & Drill-Down Endpoints (`/api/reports/financial*`, `requireRole("OWNER")`):**
   - Return structured Sections A–F metrics + report `attributionRevisionWatermark`, add `GET /api/reports/financial/lifetime-summary` (Section H filter-independent summary), and add drill-down endpoints for `worker-advances`, `salary-payments`, `refunds`, `late-entries`, and `cash-custody`.

---

## 13. Frontend Component Implementation Plan

1. **Shared Minimal Cashier Date & Reason Control (`frontend/src/components/forms/BusinessDateFieldset.tsx`):**
   - Reusable, accessible (`aria-pressed`, keyboard-friendly) `Today | Previous Date` pill + conditional date input + conditional 8-option `Late Entry Reason` dropdown + conditional `Other` explanation input (English & Sinhala `i18n` translations).
   - Integrated minimally into:
     - `NewInvoicePage.tsx` / `PaymentDetailsSection.tsx` / `useInvoiceForm.ts`
     - `CollectCustomerPaymentModal.tsx`
     - `PayrollPage.tsx` (Expenses form, Advances form, Salary Payment modal)
     - `InvoiceDetailPage.tsx` (Owner Refund modal)
   - **`CashierDashboard.tsx` is untouched** (no graphs, no analytics, no Start/Close My Day).
2. **Owner Dashboard Upgrade (`frontend/src/features/owner/components/`):**
   - `DateRangeFilterBar.tsx`: Add `This Year` preset (`this_year`).
   - `OwnerDashboard.tsx`: Organize financial overview into Sections **A–H** with clickable `FinancialSummaryCard` triggers.
   - `TransactionDrillDown.tsx`: Add reconciling views, search, sort, pagination, and export triggers for `worker_advances`, `salary_payments`, `refunds`, `late_entries`, and `cash_custody`.
   - `FinancialCharts.tsx`: Upgrade Chart 1 to *Sales vs Money Received vs External Outflows* and add Chart 4 (*Paid vs Outstanding on Period Sales*).
   - `LifetimeBusinessSummarySection.tsx` *(new component)*: Bottom filter-independent Section H with historical coverage & unverified-record disclosure.
   - `CashAccountabilitySection.tsx` *(new Owner-only component)*: Section F custody ledger, handover/bank-deposit entry modal, and counted-cash variance review modal.
   - `HistoricalRecoveryCentreModal.tsx` / `HistoricalRecoveryPage.tsx` *(new Owner-only view)*: Candidate scanner, decoupled sale-vs-payment date/method/receiver review table, dry-run impact preview, and batch confirmation.

---

## 14. Permissions and Security Model

| Capability | `CASHIER` | `OWNER` | Database / Server Enforcement |
| :--- | :---: | :---: | :--- |
| Issue invoice / collect payment with `Today` or `Previous Date` + mandatory Late Entry Reason | Allowed *(subject to optional max backdate window — Decision D3)* | Allowed | Server Zod + service validation + DB `CHECK (chk_*_late_entry_reason)`; client clock never trusted. |
| Attribute cash receipt to *another* user or `UNKNOWN_HISTORICAL` | **DENIED** (always self) | Allowed (with mandatory reason) | `InvoiceIntentsService` / `PaymentIntentsService` RBAC check (`403 FORBIDDEN`). |
| Record / verify non-cash payment (`BANK_DEPOSIT`, `BANK_TRANSFER`) | Configurable (`PENDING_VERIFICATION` vs `VERIFIED` — Decision D1) | Allowed (`VERIFIED` / `DISHONOURED`) | Server RBAC + settlement status guard. |
| Access Owner Financial Dashboard (Sections A–H), Graphs, Exports, Cash Accountability, or Historical Recovery Centre | **DENIED** | Allowed | `requireRole("OWNER")` on all `/api/reports/*`, `/api/owner/*` routes; zero sensitive financial aggregate leakage to Cashier APIs. |
| Post-commit Historical Date / Method / Receiver Verification or Correction (`financial_event_attributions`) | **DENIED** | Allowed | `requireRole("OWNER")` + PostgreSQL `FORCE RLS` policy checking `u.role = 'OWNER' AND u.is_active = true` + `forbid_append_only_mutation()`. |
| Modify or delete committed `invoices`, `payments`, `collection_batches`, `audit_logs`, or `financial_event_attributions` | **DENIED** | **DENIED** | `npr_app_user` (`NOBYPASSRLS`) has **no `DELETE` grant** and **no commercial/amount `UPDATE` grant**; append-only triggers reject mutations even from privileged sessions. |

- **Shared Database-Role Trust Boundary & Actor Binding:** Because `npr_app_user` (`NOBYPASSRLS`) is a shared application connection-pool role (not per-user PostgreSQL logins), an RLS check that only verifies `users.role = 'OWNER'` for a client-supplied UUID would be vulnerable to actor spoofing if a buggy route trusted request input. Therefore: (1) backend controllers/services **never** accept `authorizedByOwnerId` from HTTP request bodies and bind it strictly from `req.user.id` after `requireAuth` + `requireRole("OWNER")`; and (2) write transactions set transaction-local PostgreSQL context (`SET LOCAL app.current_user_id`, `SET LOCAL app.current_user_role`) checked by `FORCE RLS` policies as defense-in-depth.
- **SQL & CSRF Security:** 100% parameterized queries (`$1, $2`), `X-Requested-With: XMLHttpRequest` CSRF enforcement on all `POST`/`PUT`/`DELETE` routes, centralized error sanitization (zero SQL state/schema leakage), and `SET search_path = pg_catalog, public` on any `SECURITY DEFINER` helper.

---

## 15. Comprehensive Testing Plan (22 Mandatory Dimensions)

All integration and migration tests execute exclusively against **isolated, task-owned disposable local PostgreSQL 17.11 clusters** on verified unused ports (never production Supabase and never manual demo port `55432`):

1. **Existing Backend & Frontend Regressions:** All `37` backend test suites and `26` frontend test suites pass with `0` assertion weakenings.
2. **Historical Migration Compatibility (`001` -> `030+`):** Fresh cluster migration + `check-migrations.ts` offline static verification (`EXIT_CODE = 0`) + SHA-256 verification that `001`–`029` remain byte-for-byte unchanged.
3. **Populated Database Upgrades (`016` / `028` / `029` -> `030+`):** Pre-upgrade vs post-upgrade canonical record-level projection diff proving 100% preservation of user IDs, password hashes, customer balances, invoices, receipts, and `023` snapshots.
4. **Exact Decimal & `BigInt` Arithmetic:** Penny-exact (`0.01` LKR) and volume (`0.001` $\text{m}^3$ / $\text{ft}^3$) invariant tests across multi-item invoices, partial allocations, adjustments, and net cash flow.
5. **Date & `Asia/Colombo` Timezone Boundaries:** Midnight boundary tests at `18:29:59Z` (`23:59:59+05:30`) vs `18:30:00Z` (`00:00:00+05:30` next day), leap years (`2024-02-29` valid, `2026-02-29` rejected), and future-date rejection.
6. **Late Entry Validation & Negative `CHECK` Constraint Tests:** Rejects `actual_date < colombo_today` without `lateEntryReasonCode`; rejects `OTHER` with `< 5` chars explanation; accepts fast-path `SAME_DAY` with zero extra fields; **plus negative direct-SQL tests** attempting `LATE_ENTRY` with `NULL` date, `NULL` reason code, or `OTHER` with `NULL`/short note, asserting SQLSTATE `23514` (`check_violation`) so `NULL`/`UNKNOWN` never bypasses `CHECK`.
7. **Durable Pending Bank Payment, Invoice Recovery & Cutover Tests:** Verifies `PENDING_BANK_VERIFICATION` leaves `balance_due` and `payments` untouched until Owner verification, revalidates allocations `FOR UPDATE` upon verify (`409` on concurrent partial payment), handles rejection & idempotent retries, and commits pre-cutover `v1` `DRAFT`/`READY` intents alongside `v2` date-aware intents across Sri Lanka midnight.
8. **Idempotent Submissions:** Duplicate network retries (`client_intent_key`, `idempotency_key`) on late-dated invoices, multi-invoice collections, expenses, custody movements, and historical attribution batches replay exact original responses without duplicate rows.
9. **Concurrency & Race Conditions:** Parallel attribution submissions on the same invoice/payment serialize via advisory lock + `expectedPriorRevision` (`1` succeeds, `1` fails `409 STALE_ATTRIBUTION_REVISION`); parallel multi-invoice collections lock `ORDER BY id ASC FOR UPDATE`.
10. **Multi-Invoice Collections:** Current-day payment across 3 older invoices (`SAME_DAY`, no late reason) vs late-entered payment across 3 older invoices (`LATE_ENTRY`, reason required, payment date validated against allocated invoices).
11. **Expense Deduction & Occurrence-vs-Paid Accuracy:** Scenario 8 (`occ=T, paid=T`), Scenario 9 (`occ=P, paid=P, rec=T`), Scenario 10 (`occ=P, paid=T, rec=T`), and Stage 09 expense void/correction without cross-day negative category distortion.
12. **Payroll & Worker Advance Safeguards:** Confirms advances are never double-counted upon salary disbursement AND confirms Migration `029` blocks both newly inserted late advances and Historical Recovery re-dating of advances when **either** the original or target payroll period is `APPROVED`, serialized via `worker_payroll_adv_lock:{workerId}`.
13. **Refund vs Reversal Classification:** Proves `CASH_REFUND` enters Section C External Outflows once (not double-subtracted from Section B), while `ENTRY_REVERSAL` reduces Section B receipts with `0.00` Section C outflow.
14. **Cash Custody, Handovers & Own-Bank Deposits:** Proves `OWNER_TO_CASHIER_HANDOVER`, `CASHIER_TO_OWNER_HANDOVER`, and `CASH_BANK_DEPOSIT` update drawer/safe expected closing cash accurately while changing business `Net Cash Flow` by `0.00`, and proves missing opening float displays `OPENING_UNVERIFIED` rather than fabricated `0.00`.
15. **Historical Correction Synthetic Dec 12–14 Rehearsal:** Synthetic dataset mirroring the exact Dec 12 (`33` inv / `554,574.10`), Dec 13 (`0` inv), and Dec 14 (`35` `"YESTERDAY"` inv `429,975.00` + `43` inv `582,570.00` + `7` prior payments `91,698.65` + `NPR-INV-000378` `"BANK DEPOSIT"` `42,000.00`) incident; verifies decoupled sale vs payment date attribution, `CASH -> BANK_DEPOSIT` reclassification, corrected Dec 13 & Dec 14 reports, and `0.00` lifetime financial delta.
16. **Summary-to-Detail Drill-Down Reconciliation:** Automated assertion for every clickable card (`sales`, `receipts`, `outstanding`, `expenses`, `worker_advances`, `salary_payments`, `refunds`, `cash_flow`, `late_entries`, `cash_custody`) that paginated detail sums equal summary card totals to the cent.
17. **Graph & Export Consistency:** Asserts chart series points and CSV/XLSX/PDF export totals match `GET /api/reports/financial` totals identically.
18. **Specific-Date, Range & `This Year` Reports:** Tests `today`, `yesterday`, `this_week`, `this_month`, `this_year`, `specific_date`, `custom`, and `all_time`.
19. **Filter-Independent Lifetime Totals (Section H):** Proves Section H lifetime metrics remain invariant while switching top filter presets across `Today`, `Yesterday`, and `Custom Range`.
20. **Owner & Cashier RBAC Authorization & Actor Spoofing Prevention:** Integration tests proving `CASHIER` receives `403 FORBIDDEN` on all `/api/reports/*`, `/api/owner/historical-recovery/*`, `/api/owner/cash-accountability/*`, `/api/owner/bank-verifications/*`, cross-user receiver assignment, and post-commit attributions; plus negative tests proving `SET LOCAL` + `FORCE RLS` rejects mismatched/spoofed `authorized_by_owner_id`.
21. **Mobile-Responsive & Accessible Cashier/Owner UI:** Viewport & ARIA tests verifying minimal Cashier form controls, A5/80mm print layout preservation, and responsive Owner dashboard cards/tables.
22. **Zero Unauthorized Financial Data Exposure:** Verifies Cashier endpoints never leak lifetime totals, Owner cash-count variances, or restricted audit logs, and HTTP responses retain `Cache-Control: no-store`.

---

## 16. Production Deployment Strategy

1. **Pre-Deployment Mandatory Safeguard:** Capture a fresh read-only MVCC-consistent production full dump + public-schema snapshot to encrypted storage (`scripts/database/backup-supabase.ps1`) and rehearse Migration `030` + `apply_runtime_role_policies.sql` on an isolated local restore (`restore-rehearsal.ps1`) before touching production.
2. **Rolling Compatibility & Feature-Flagged Cutover Ordering:**
   - **Step 1 — Additive Database Migration (`030`):** All new columns on existing tables are nullable or have safe backward-compatible defaults (`'LEGACY_INFERRED'`, `'LEGACY_UNVERIFIED'`, `'CASH'`, `'VERIFIED'`, `intent_hash_version = 1`), and new tables are purely additive. The currently running `ecab19c` Render backend continues operating without errors during the migration window while `STAGE17_BUSINESS_DATES_ENABLED=false` and `STAGE17_NON_CASH_ENABLED=false`.
   - **Step 2 — Apply Updated Runtime Role Policies (`apply_runtime_role_policies.sql`):** Grant `SELECT, INSERT` and column-restricted privileges + `FORCE RLS` policies (including `app.current_user_id` / `app.current_user_role` checks) to `npr_app_user` inside the same maintenance step.
   - **Step 3 — Deploy New Backend & Frontend (`Flags OFF -> Verify -> Flags ON`):** Deploy the Stage 17 backend (accepting both `v1` in-flight intents and `v2` payloads) and frontend; once **all** running instances are on the Stage 17 build, enable `STAGE17_BUSINESS_DATES_ENABLED=true` and `STAGE17_NON_CASH_ENABLED=true`.
   - **Step 4 — Post-Deploy Smoke Check & Owner-Led Dec 14 Review:** Verify health, same-day Cashier invoice/payment speed, and Owner dashboard reconciliation; Owner then reviews the Dec 14 records at their own pace in the Historical Data Recovery Centre.
3. **Strict Application Rollback Constraint (Why Older Backends Must Never Process `v2` / Non-Cash Records):**
   - Because `public.schema_migrations` is forward-only and an older (`ecab19c`) backend ignores `recorded_sale_date`, `financial_event_attributions`, and non-cash `payment_method` (treating `BANK_DEPOSIT` as physical `CASH` and failing `v2` intent hashes), **never roll back to pre-Stage-17 application code once Stage 17 feature flags have been enabled and `v2` or non-cash transactions exist**.
   - Safe emergency mitigation after activation is **flagging off new non-cash / `v2` creation** while keeping the Stage 17 backend's read/reporting/attribution engine active (or restoring the verified pre-deployment encrypted backup in a closed maintenance window).

---

## 17. Risks, Blockers and Unresolved Business Decisions

No technical blockers prevent Stage 17 implementation, **provided** the Owner/Operator confirms the following four business-rule decisions before Stage 17B coding begins:

| ID | Business Decision Required from Owner | Recommended Default (Safe & Simple) |
| :--- | :--- | :--- |
| **D1** | **Non-Cash Payment Methods & Verification Authority:** Which non-cash customer payment methods should Cashiers be allowed to select (`BANK_DEPOSIT`, `BANK_TRANSFER`, `CHEQUE`), and should Cashier-entered bank payments start as `PENDING_VERIFICATION` (counted in Verified Money Received once Owner clicks Verify against bank SMS/statement) or immediately `VERIFIED` when slip reference is entered? | Allow **`CASH`**, **`BANK_DEPOSIT`**, and **`BANK_TRANSFER`** first (add `CHEQUE` only if cheques are accepted at NPR). Cashier-entered bank payments require a mandatory slip/reference number and start as **`PENDING_VERIFICATION`** (shown clearly in Section B *Pending/Uncleared* until Owner verifies in 1 click); Owner-entered bank payments can be marked **`VERIFIED`** immediately. |
| **D2** | **Unpaid Expense Bills vs Paid-Only Expenses:** Confirmed that `operational_expenses` currently tracks **paid expenses only**. Adding `expense_occurrence_date` + `actual_paid_date` already distinguishes *Same-Period Expenses Paid* vs *Previous Expenses Settled in Period* (Scenarios 8–10). Does the Owner want to keep expenses strictly as **paid expenses** (recommended), or also track **unpaid supplier bills** awaiting future payment? | **Keep paid-only expenses with `occurrence_date` + `actual_paid_date`** in Stage 17. Avoids a duplicate accounts-payable ledger and keeps Cashier expense entry simple. |
| **D3** | **Cashier Backdating Window Limit:** How many days back should a `CASHIER` be allowed to backdate a `Previous Date` transaction directly on forms before Owner entry/approval is required (e.g., `7` days, `30` days, or unlimited)? | **`7` calendar days** for `CASHIER` (covers weekends, holidays, power/internet outages, and short leave), while `OWNER` has unrestricted historical date authority (subject to Migration `029` approved-payroll lock on worker advances). |
| **D4** | **Credit Note Effective Date Policy on Historical Sales:** When an Owner cancels/credits a historical invoice days later, should the Credit Note default to reducing Net Sales on the **cancellation date** (current Stage 03 rule, preserving previously closed daily sales snapshots) or allow Owner choice between *Cancellation Date* vs *Original Sale Date* (for pure void of a duplicate/erroneous invoice)? | Default to **Cancellation Date**, with an explicit Owner option **`Void on Original Sale Date`** when cancelling an invoice that never represented a real delivery. |

---

## 18. Phased Implementation Roadmap (Stage 17B Onward)

To minimize risk and keep diffs small, auditable, and independently testable on disposable PostgreSQL 17.11 clusters:

1. **Stage 17B — Database Migration `030`, RLS Policies & Backend Core Business-Date Engine:**
   - Implement Migration `030` (additive business-date/method columns, `financial_attribution_batches`, `financial_event_attributions`, `cash_custody_movements`, `cash_reconciliation_records`) + `apply_runtime_role_policies.sql` updates + `check-migrations.ts` validation + populated `016`/`029` -> `030` upgrade tests + durable intent `v1`/`v2` hash compatibility.
2. **Stage 17C — Minimal Cashier Form Enhancements (Zero Dashboard Clutter):**
   - Implement `BusinessDateFieldset` (`Today | Previous Date` + 8-option `Late Entry Reason` + non-cash payment method selector) across Invoice Entry, Customer Payment Entry, Expenses, Advances, Salary Payments, and Owner Refunds, preserving fast same-day defaults and A5/80mm printing.
3. **Stage 17D — Owner Historical Data Recovery Centre & Synthetic Dec 12–14 Rehearsal:**
   - Implement candidate detection APIs, decoupled sale-vs-payment attribution preview & atomic batch apply, optimistic concurrency, in-tx zero-delta financial proof, Owner UI, and full synthetic Dec 12–14 production-incident rehearsal tests.
4. **Stage 17E — Cash Accountability & Custody Reconciliation (Section F):**
   - Implement custody calculation engine, opening float verification, Owner↔Cashier handovers, own-bank cash deposits, counted closing cash & non-blaming variance investigation UI.
5. **Stage 17F — Owner Financial Dashboard Sections A–H, Reconciling Drill-Downs, `This Year` Analytics & Final Release Gate:**
   - Complete Sections A–H layout, 12 clickable card drill-downs, 4 charts, daily/weekly/monthly summaries, CSV/XLSX/PDF export alignment, filter-independent bottom Lifetime Summary, full backend/frontend regression, and pre-deployment backup/restore rehearsal.
