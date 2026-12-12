# Stage 03 — Authoritative Financial Reporting & Accounts Receivable Architecture

## 1. Overview
Stage 03 establishes the authoritative financial reporting foundation for `GET /api/reports/financial` (Owner-only) in `backend/src/modules/reports/` without adding database migrations (`023+`) or modifying `001`–`022`.

All monetary calculations use `NUMERIC(12, 2)` / `NUMERIC(18, 2)` in PostgreSQL and exact `bigint` integer-cents arithmetic (`backend/src/modules/reports/money.ts`) in TypeScript. IEEE-754 floating-point numbers are never used for financial sums or differences.

---

## 2. Reporting Period & `Asia/Colombo` Date Semantics
Handled by `backend/src/modules/reports/reporting-period.ts`:
- **Timezone:** All business dates and daily aggregations use `Asia/Colombo` (UTC+05:30).
- **Default Period:** `GET /api/reports/financial` defaults to `preset=today` when no date or preset parameters are provided, while preserving backward compatibility for callers passing `dateFrom` and `dateTo`.
- **Supported Presets:**
  - `today`
  - `yesterday`
  - `this_week` (Monday-based week in `Asia/Colombo`)
  - `this_month` (1st of current Colombo month through today)
  - `specific_date` (`date=YYYY-MM-DD`)
  - `custom` (`dateFrom` and `dateTo`)
  - `all_time` (unbounded range; `dateFrom: null`, `dateTo: null`, `asOfDate: today`)
- **Strict Validation:**
  - Calendar round-trip verification (supports `2024-02-29`, rejects `2025-02-29`, `2026-02-30`, `2026-04-31`).
  - Rejects `dateFrom > dateTo`, future dates (`> colomboToday`), unknown presets, and conflicting/ambiguous parameter combinations (`preset=all_time` with `dateFrom`, `preset=today` with mismatched `date`, etc.).
- **Index-Friendly Timestamp Bounds:**
  - Timestamp columns (`invoices.issued_at`, `payments.created_at`, `payment_adjustments.created_at`, `credit_notes.created_at`) are queried using `[startTimestamp, endExclusiveTimestamp)` in `+05:30` (`YYYY-MM-DDT00:00:00+05:30`), preserving exact Colombo midnight boundaries and enabling B-tree index range scans.

---

## 3. Authoritative Financial Metric Definitions

### 3.1 Sales (`sales`)
- **`originalSales`:** `SUM(grand_total)` of invoices whose `issued_at` falls in the selected period.
- **`creditNotesAndCancellations` (`salesAdjustments`):** `SUM(credit_amount)` of `credit_notes` whose `created_at` falls in the selected period.
- **`netSales`:** `originalSales - creditNotesAndCancellations`.
- **Historical Adjustment Policy:** An invoice issued on Monday and cancelled via a Credit Note on Wednesday remains in Monday's `originalSales` and reduces Wednesday's `netSales` via Wednesday's `creditNotesAndCancellations`. Monday's original sale is never silently deleted or double-counted.

### 3.2 Money Received (`receipts`)
Attributed strictly to actual payment/adjustment dates (`created_at` in `Asia/Colombo`):
- **`grossReceipts`:** `SUM(payments.amount)` in the period.
- **`samePeriodCollections`:** Payments received in the period for invoices also issued in the period (`all_time` treats all receipts as same-period collections).
- **`previousInvoiceCollections`:** Payments received in the period for invoices issued before the period start (`samePeriodCollections + previousInvoiceCollections === grossReceipts`).
- **`entryReversals`:** Magnitude of `ENTRY_REVERSAL` adjustments in `payment_adjustments` (`created_at` in period).
- **`correctedReceipts`:** `grossReceipts - entryReversals`.
- **`cashRefunds`:** Magnitude of `CASH_REFUND` adjustments in `payment_adjustments` (`created_at` in period).
- **`netEffectiveReceipts`:** `correctedReceipts - cashRefunds`.

### 3.3 Outstanding Receivables & Customer Refund Liabilities (`outstanding`)
Outstanding is **never** calculated as `Period Sales - All Period Receipts` (because receipts can include collections for prior-period invoices):
- **`periodInvoicesOutstanding`:** Current unpaid balance (`balance_due > 0`) on non-cancelled invoices issued within the selected period.
- **`overallCurrentOutstanding`:** Current total unpaid balance across all non-cancelled invoices.
- **`customerRefundLiabilities`:** Total `refund_due_to_customer` (`ABS(LEAST(signed_balance, 0))`) where credits/payments exceed invoice `grand_total`.
- **`historicalAsOfOutstanding`:** Point-in-time balance reconstructed as of `asOfDate` (`asOfEndExclusiveTimestamp`) from append-only `invoices`, `credit_notes`, `payments`, and `payment_adjustments`. Explicitly sets `available: false` with a reason if any cancelled invoice lacks a backing credit note record.

### 3.4 Cash Expenses & Payroll (`expenses`, `payroll`)
- **`operationalExpenses`:** `SUM(operational_expenses.amount)` in period (preserves historical categories such as `FUEL`, `ELECTRICITY`, `SPARES`, `EXPLOSIVES`, `MAINTENANCE`, `TEA_MEALS`, `OFFICE`, `MISC` alongside `DRIVER_TIPS`, `WATER`, `TEA`, `LUNCH_MEALS`, `OTHER`).
- **`salaryAdvances`:** `SUM(worker_advances.amount)` in period.
- **`salaryPayments`:** Effective cash salaries paid (`salary_payments` net of latest `salary_payment_adjustments` per payment via `ORDER BY spa.id DESC LIMIT 1`).
- **`totalCashExpenses`:** `operationalExpenses + salaryAdvances + salaryPayments`. Always equals `sum(expenses.categories)`.
- **`payroll.approvedLiabilityTotal`:** Total approved `payroll_entries.net_payable` for periods ending in range; kept strictly separate from cash expenses.

### 3.5 Net Cash Flow (`cashFlow`)
- **`netCashFlow`:** `netEffectiveReceipts - totalCashExpenses`.
- **Explicit Limitation:** Represents operational net cash flow for the selected period only—it is **not** accounting profit (accrual basis) and **not** a physical cash drawer balance (which requires opening float and cash-closing records).

### 3.6 Paginated Daily Summary (`dailySummary`)
- Bounded ranges up to 366 days use a `generate_series` calendar spine so empty days, collection-only days, and adjustment-only days are represented.
- Ranges exceeding 366 days and `all_time` aggregate only active dates across the 7 financial event tables to avoid unbounded calendar generation.
- Full-period totals (`sales`, `receipts`, `expenses`, `cashFlow`) remain invariant across `page` and `pageSize`.

---

## 4. Accounts Receivable (AR) & Collections Architecture Analysis (Future Stage 07+)

### 4.1 Current Capabilities & Gaps
- **Single-Invoice Collection:** `POST /api/payments` (`OWNER`/`CASHIER`) locks the target invoice via `lockInvoicePaymentBounds` (`SELECT ... FOR UPDATE`), validates `amount <= remaining_balance`, enforces `idempotency_key`, and records an append-only `CASH` row in `public.payments`.
- **Balance Views:** `invoice_ledger_view` and `customer_balances_view` (`004_audit_and_reporting.sql`, `016`) derive authoritative balances from `invoices`, `credit_notes`, `payments`, and `payment_adjustments`.
- **Payment Receipt Snapshot Gap:** `public.payments` (`003_payments_and_adjustments.sql`) currently stores `amount`, `cash_tendered`, and `change_returned`, but does **not** store `previous_balance_snapshot` or `resulting_balance_snapshot`. While historical remaining balances can be approximated by timestamp ordering, future **migration `023+`** should add nullable/forward-only `previous_balance_snapshot` and `resulting_balance_snapshot` columns on `payments` for deterministic receipt reprints.

### 4.2 Proposed Outstanding & Collections Workspace, Customer Statements, and Multi-Invoice Allocation
For future implementation (requires migration `023+`):
1. **Outstanding & Collections Workspace:** Filterable list of open/partial invoices (`invoice_ledger_view`) and customer AR summaries (`customer_balances_view`) with one-click single-invoice or multi-invoice settlement.
2. **Customer Account Statement:** Chronological ledger per `customer_id` combining `invoices` (debits), `payments` (credits), `payment_adjustments` (reversals/refunds), `credit_notes` (credits), and running balance.
3. **Multiple Invoice Payment Allocation (`collection_batches`):**
   - Introduce `collection_batches` (batch receipt number, `customer_id`, `total_amount`, `cash_tendered`, `change_returned`, `received_by_user_id`, `idempotency_key`) and nullable `payments.collection_batch_id` FK.
   - Lock all target invoices in deterministic `ORDER BY id ASC FOR UPDATE` order inside a single transaction to prevent deadlocks and overpayments.
   - Count cash once at the batch/receipt level while allocating per-invoice `payments` rows whose sum equals `collection_batches.total_amount`.
