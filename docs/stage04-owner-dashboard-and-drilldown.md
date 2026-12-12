# Stage 04 — Professional Owner Financial Dashboard & Transaction Drill-Down

## 1. Overview
Stage 04 upgrades the Owner Management Portal (`frontend/src/features/owner/components/OwnerDashboard.tsx`) and adds Owner-only, snapshot-consistent drill-down and trend endpoints in `backend/src/modules/reports/` built directly on the Stage 03 reporting foundation (`reporting-period.ts`, `money.ts`, `financial-report.repository.ts`).

---

## 2. Drill-Down & Trends API Contracts (Owner-Only)
All routes are mounted under `/api/reports` and enforce `requireAuth` + `requireRole("OWNER")` (`401` unauthenticated, `403` Cashier). Every query executes inside `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY` to guarantee a consistent MVCC snapshot across paginated rows, filtered aggregates, and unfiltered totals.

| Endpoint | Query Parameters | Purpose & Reconciliation |
|---|---|---|
| `GET /api/reports/financial/trends` | `preset`, `date`, `dateFrom`, `dateTo` | Full-period trend dataset (`daily` up to 90 days; `monthly` capped at latest 60 months for longer/`all_time` ranges) + full-period `expenseCategories`. |
| `GET /api/reports/financial/drill-down/sales` | Period params + `eventType` (`ALL \| INVOICE \| CREDIT_NOTE`), `search`, `page`, `pageSize` | Unifies issued `invoices` and `credit_notes` (including credit notes on older invoices). `unfilteredNetSales === financial.sales.netSales`. |
| `GET /api/reports/financial/drill-down/receipts` | Period params + `transactionType` (`ALL \| PAYMENT \| ENTRY_REVERSAL \| CASH_REFUND`), `collectionScope` (`ALL \| SAME_PERIOD \| PREVIOUS_INVOICE`), `search`, `page`, `pageSize` | Unifies `payments` and `payment_adjustments` (including adjustments on older payments). `unfilteredNetEffectiveReceipts === financial.receipts.netEffectiveReceipts`. |
| `GET /api/reports/financial/drill-down/outstanding` | Period params + `mode` (`period_invoices \| overall_current \| historical_as_of`), `statusFilter` (`ALL \| UNPAID \| PARTIAL`), `search`, `page`, `pageSize` | Lists open unpaid/partial invoices per mode; flags `available: false` if any cancelled invoice lacks a credit note. |
| `GET /api/reports/financial/drill-down/expenses` | Period params + `category`, `search`, `page`, `pageSize` | Unifies `operational_expenses`, `worker_advances`, and effective `salary_payments` (net of `salary_payment_adjustments`). `unfilteredTotalCashExpenses === financial.expenses.totalCashExpenses`. |
| `GET /api/reports/financial/drill-down/cash-flow` | Period params + `flowDirection` (`ALL \| INFLOW \| OUTFLOW`), `search`, `page`, `pageSize` | Full cash-flow event ledger and formula breakdown (`netEffectiveReceipts - totalCashExpenses = netCashFlow`) without double-deduction. |

---

## 3. Dashboard Behavior & UI Architecture
- **Date Filter Toolbar (`DateRangeFilterBar.tsx`):** Defaults to `Today` (`Asia/Colombo`), supports all 7 Stage 03 presets (`Today`, `Yesterday`, `This Week`, `This Month`, `Specific Date`, `Custom Date Range`, `All Time`), validates calendar & range bounds before dispatching, cancels obsolete requests with `AbortController`, and persists user-selected filters in `sessionStorage` (`npr_owner_report_filter:<userId>`) across `InvoiceDetailPage` navigation.
- **5 Clickable KPI Cards (`FinancialSummaryCard.tsx`):** Total Sales (Net), Money Received (Net Effective + expandable breakdown), Outstanding Amount (Period Invoices + Overall Current + Historical As-Of + Customer Refund Liabilities), Total Expenses (Operational + Advances + Net Salary Payments, separate from Approved Payroll Liability), and Net Cash Flow (supports negative values without clamping, with explicit profit/drawer disclaimer).
- **Daily Summary & Charts (`DailyFinancialSummaryTable.tsx`, `FinancialCharts.tsx`):** Paginated daily summary with expandable breakdown, `View Day` action, and lightweight accessible charts powered by `GET /api/reports/financial/trends` (never aggregating only the visible table page).
- **Error & Loading States (`StateFeedback.tsx`):** Explicit `ErrorBanner` with Retry replaces previously silent `Promise.allSettled` failures; stale period numbers are cleared while loading a new period.

---

## 4. Known Limitations & Out-of-Scope Items
- Persistent daily cash closing / physical cash drawer opening float remains deferred.
- Payment collection workspace (Stage 05), receipt balance snapshots & customer account statements (Stage 06), multi-invoice allocation (Stage 07), and new refund/correction write endpoints (Stage 08–09) are intentionally excluded from Stage 04.
