# Stage 06 — Payment Receipts, Immutable Snapshots & Customer Account Statements

> **Production Containment Notice:** Migration `023_immutable_payment_receipt_snapshots.sql` is implemented and verified ONLY on local/disposable synthetic PostgreSQL 17.11 test databases. Production deployment and migration are **NOT** authorized. Any future production rollout must include a verified production baseline, approved maintenance containment, verified offline backup, isolated restore rehearsal, migration reconciliation, application deployment, and post-deploy financial reconciliation before reopening.

---

## 1. Read-Only Payment Receipt Architecture (`GET /api/payments/:id/receipt`)

- **Authorization:** `requireAuth`, `requireRole("OWNER", "CASHIER")`.
- **Transaction Isolation:** Runs inside `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY` with sequential parameterized `await client.query(...)` calls.
- **Read-Only Guarantee:** Viewing, printing, or reprinting a receipt never inserts or mutates `public.payments`, `public.invoices`, or `public.payment_adjustments`.
- **Post-023 Immutable Snapshots (`snapshotAvailable: true`):**
  - `previousBalanceSnapshot`: Authoritative collectible invoice balance immediately before the payment (`effective_total - effective_paid_before`).
  - `resultingBalanceSnapshot`: Authoritative collectible invoice balance immediately after the payment (`previous_balance_snapshot - amount`).
  - `effectiveInvoiceLiabilitySnapshot`: `grand_total - prior_credit_notes` at payment time.
  - `receivedByName` (`receivedByNameIsSnapshot: true`): Historical `users.full_name` captured at payment time (`received_by_name_snapshot`), immune to later user profile renames.
  - `snapshotVersion`: `1`.
- **Legacy Pre-023 Rows (`snapshotAvailable: false`):**
  - Pre-023 payment rows retain `NULL` for all 5 snapshot columns (zero speculative historical backfill).
  - Returns `snapshotAvailable: false`, `NULL` snapshot balances, `receivedByNameIsSnapshot: false` (cashier name read from current user profile), and an explicit `legacyNotice`. Current invoice balance is clearly separated from historical payment facts.
- **Adjustment & Refund Annotations:**
  - `adjustmentStatus`: `UNADJUSTED` | `PARTIALLY_ADJUSTED` | `REVERSED` | `REFUNDED`
  - `totalAdjustedAmount`: `SUM(adjustment_amount)` across `public.payment_adjustments`
  - `adjustments[]`: chronological list of `ENTRY_REVERSAL` and `CASH_REFUND` records.
- **Frontend UI (`PaymentReceiptModal.tsx`):**
  - Supports **A5** and **80mm Thermal** print layouts via `index.css` (`@media print` `.print-a5-sheet` / `.print-thermal-sheet`).

---

## 2. Migration `023_immutable_payment_receipt_snapshots.sql`

- **Columns added on `public.payments`:**
  - `previous_balance_snapshot NUMERIC(12, 2) NULL`
  - `resulting_balance_snapshot NUMERIC(12, 2) NULL`
  - `effective_invoice_liability_snapshot NUMERIC(12, 2) NULL`
  - `received_by_name_snapshot VARCHAR(100) NULL`
  - `snapshot_version SMALLINT NULL`
- **Database-Enforced Invariants:**
  - `chk_payments_snapshot_completeness`: Either ALL 5 columns are `NULL` (legacy pre-023 rows) OR ALL 5 are `NOT NULL` with `snapshot_version = 1` and `length(trim(received_by_name_snapshot)) >= 2`.
  - `chk_payments_snapshot_arithmetic`: When populated, `effective_invoice_liability_snapshot >= 0.00`, `previous_balance_snapshot >= amount`, `previous_balance_snapshot <= effective_invoice_liability_snapshot`, `resulting_balance_snapshot >= 0.00`, and `resulting_balance_snapshot = previous_balance_snapshot - amount`.
  - `public.enforce_payment_insert_bounds()` (`BEFORE INSERT ON public.payments`, `SECURITY INVOKER`, `SET search_path = public, pg_catalog`): Acquires `FOR UPDATE` on `public.invoices`, computes authoritative `v_effective_total` and `v_remaining_balance`, rejects any post-023 insert with `NULL` snapshot fields, verifies `received_by_name_snapshot` matches `public.users.full_name` for `cashier_user_id`, and rejects any snapshot that disagrees with authoritative balances.
- **Updated Payment Insertion Paths (all production inserts flow through `insertCashPayment` in `payments.repository.ts`):**
  1. Initial payment during invoice issuance (`invoices.service.ts` `createInvoice`).
  2. Subsequent collection (`payments.service.ts` `recordCashPayment`).

---

## 3. Permanent Idempotency & Uncertain-Payment Recovery

- **Backend Permanent Idempotency (`payments.service.ts` + `payments.repository.ts`):**
  - `public.payments.idempotency_key` is `UNIQUE` and permanent.
  - Even if `public.idempotency_records` (24h cache) has expired or been evicted, `recordCashPayment` checks `findExistingPaymentByIdempotencyKey` before inserting: identical actor/invoice/amount/tendered/notes replays cleanly (`replayed: true`); mismatched payload/actor/invoice throws `409 IDEMPOTENCY_CONFLICT`.
- **Read-Only Status Lookup (`GET /api/payments/idempotency/:key?invoiceId=...`):**
  - Returns `COMMITTED` (with authoritative receipt and invoice) when committed for `(idempotencyKey, invoiceId, actorUserId)`, `409 IDEMPOTENCY_CONFLICT` on actor/invoice mismatch, or `UNRESOLVED` when no committed row exists.
  - **Race-Condition Safeguard:** Absence of a committed row returns `UNRESOLVED` (never `NOT_COMMITTED`). The frontend (`RecordPaymentModal.tsx`) **never** allows abandoning an unresolved request into a fresh-key replacement; it preserves the exact `idempotencyKey` and payload across modal closure, navigation, and browser refresh via `sessionStorage` (`npr_pending_payment:${userId}:${invoiceId}`) and supports safe same-key retry or **Check Server Status**.
- **Remaining Browser/Session Limitations:**
  - `sessionStorage` does not survive closing the browser tab/window, switching browser tabs, logging out, session expiration, or another Cashier opening the same invoice on another device.

---

## 4. Authoritative Customer Account Statement (`GET /api/customers/:id/statement`)

- Snapshot columns on `public.payments` are strictly historical receipt metadata and are **never** aggregated to compute current receivables or dashboard metrics.
- `fetchCustomerStatement` reconciles `INVOICE (+)`, `PAYMENT (-)`, `CREDIT_NOTE (-)`, `ENTRY_REVERSAL (+)`, and `CASH_REFUND (+)` in `Asia/Colombo`, preserves paginated running balances via SQL window sums + `BigInt` cents, flags unbacked cancellations, and separates `currentCollectibleOutstanding` from `currentRefundLiability`.

---

## 5. Application / Schema Compatibility

| Application Version | Schema 022 | Schema 023 |
| --- | --- | --- |
| **Pre-023 App** | Compatible | **Incompatible (Blocked)** — inserts without snapshot fields are rejected by `enforce_payment_insert_bounds()` |
| **Stage 06B.2 App** | **Incompatible** — queries/inserts 023 columns | **Compatible (Target)** |

- **Rollback Note:** Pre-023 application builds are NOT a valid rollback target once Migration `023` is applied; issues after `023` require a forward-fix deployment.

---

## 6. Stage 06B.3 Targeted Hardening & Stage 07 Architectural Risk Note

- **CHECK Constraint & Finite Monetary Safety (`023_immutable_payment_receipt_snapshots.sql`):**
  - `chk_payments_snapshot_completeness` explicitly enforces `snapshot_version IS NOT NULL AND snapshot_version = 1` in the populated branch (preventing PostgreSQL 3-valued `UNKNOWN` bypass).
  - `chk_payments_amount_finite` and `chk_payments_snapshot_arithmetic` explicitly reject PostgreSQL non-finite `NUMERIC` special values (`'NaN'`, `'Infinity'`, `'-Infinity'`) and enforce `<= 9999999999.99`.
- **Why Permanent Idempotency Keys Alone Cannot Prevent Cross-Session Human Duplicates (Stage 07 Consideration):**
  - If a Cashier closes the browser/tab, switches tabs/devices, or logs out after an uncertain attempt, `sessionStorage` is lost and a new `idempotencyKey` is generated on the next screen open — the server treats a fresh key as a new payment intent.
  - **Recommended Future Design (Deferred — NOT Implemented Here):** Introduce a durable server-side `payment_intents` (pending-intent) table with a deterministic client/server attempt identity, atomic state transitions (`PENDING -> COMMITTED | FAILED_EXPIRED`), strict `(cashier_user_id, invoice_id)` ownership/RBAC, auditable resolution of stale uncertain attempts, and safe integration with future multi-invoice allocation — while recognizing that no persistent intent table eliminates every manual human double-entry if a user intentionally starts a separate physical entry.

