# Stage 05 — Outstanding & Collections Workspace

## 1. Overview
Stage 05 delivers the **Outstanding & Collections** workspace for authorized `OWNER` and `CASHIER` users, allowing counter staff to search unpaid and partially paid invoices, inspect authoritative balances, record `CASH`-only partial or full settlements against the original invoice, and view receipt references without creating duplicate sales or duplicate debt tables.

---

## 2. Authoritative Outstanding Search API (`GET /api/invoices/outstanding`)
- **Authorization:** `requireAuth` + `requireRole("OWNER", "CASHIER")` (does not expose Owner-only financial dashboard totals or cash flow).
- **Source of Truth:** Queries `public.invoice_ledger_view` inside `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY` (`backend/src/modules/invoices/outstanding-invoices.repository.ts`), filtering strictly on `invoice_status = 'ISSUED' AND balance_due > 0.00` (excluding `CANCELLED`, `PAID`, and `REFUND_DUE`).
- **Parameters:**
  - `search`: parameterized `ILIKE ... ESCAPE '\\'` across `invoice_number`, `customer_name_snapshot`, and `customer_phone_snapshot`.
  - `status`: `ALL` (default) | `UNPAID` (`effective_paid <= 0.00`) | `PARTIAL` (`effective_paid > 0.00`).
  - `customerId`: optional positive integer to isolate one customer even when names or phone numbers are shared.
  - `dateFrom`, `dateTo`: strict `YYYY-MM-DD` bounds against `business_date` (`Asia/Colombo`).
  - `sort`: `oldest_first` (default, `ORDER BY issued_at ASC, invoice_id ASC`) | `recent_first` (`ORDER BY issued_at DESC, invoice_id DESC`).
  - `page` (default `1`), `pageSize` (default `20`, max `100`).
- **Response:** Includes `pagination`, `filteredOutstandingTotal` (independent of `page`), and per-row authoritative fields (`originalGrandTotal`, `totalCredited`, `effectiveGrandTotal`, `grossRecordedReceipts`, `totalEntryReversals`, `totalCashRefunded`, `effectivePaid`, `balanceDue`, `ageDays`, `hasAdjustmentsOrCredits`).

---

## 3. Payment Workflow, Idempotency & Concurrency
- **Existing Endpoint Reused:** `POST /api/payments` (`PaymentsService.recordCashPayment`) — `CASH` only, server-authoritative `NOW()` timestamp, `BigInt` cents validation, `acquireIdempotencyLock`, `lockInvoicePaymentBounds` row lock (`SELECT ... FOR UPDATE`), `409 Conflict` on overpayment / stale balance / cancelled invoice / conflicting idempotency payload, and `replayed: true` on safe same-key retry.
- **Frontend (`OutstandingCollectionsPage.tsx` & `RecordPaymentModal.tsx`):**
  - Debounced search (`250ms`) with `AbortController` + sequence-ID guard.
  - Customer-level context panel via `GET /api/customers/:id` (`fetchCustomerDetail`).
  - Re-fetches fresh `fetchInvoiceDetail(invoiceId)` before opening `RecordPaymentModal`.
  - Preserves `idempotencyKey` across uncertain network timeout retries, provides `Refresh Invoice Balance` on `409 Conflict`, and displays receipt reference (`NPR-REC-...`) + updated balance + `View Invoice & Receipt` action after confirmation.

---

## 4. Receipt & Future Stage Limitations
- Existing `payments` rows store `receipt_number`, `amount`, `cash_tendered`, and `change_returned`, without `previous_balance_snapshot` / `resulting_balance_snapshot`. Standalone printable payment receipt templates and Customer Account Statements remain reserved for **Stage 06**, and multi-invoice allocation batches (`collection_batches`) remain reserved for **Stage 07** (migration `023+`).
