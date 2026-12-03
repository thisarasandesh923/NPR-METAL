# Business & Technical Requirements Specification

## Project: NPR Metal Crusher — Billing & Management System

---

## 1. Executive Summary
The NPR Metal Crusher Billing & Management System is an enterprise-grade operational management and billing application built for a real-world Sri Lankan metal crusher workshop. The system automates invoice issuance, cash receipt collection, customer receivables tracking, material price governance, and daily cash reconciliation.

---

## 2. Stakeholders & User Roles

### 2.1 User Roles
1. **Cashier (2 Accounts Initially):**
   - Workstation-oriented, desktop-first fast billing interface.
   - Authorized to create new customer invoices using server-enforced vehicle-specific (`TRACTOR` / `TIPPER`, `ft³`) material prices.
   - Authorized to search customer records and purchase history.
   - Authorized to record new cash payments against unpaid or partially paid invoices.
   - Authorized to print confirmed A5 and 80mm thermal invoices.
   - Authorized to add standard `VARIABLE` materials, activate/deactivate fully configured materials, update `VARIABLE` material prices immediately, and update **initialized** `FIXED` material prices (always requiring a valid trimmed reason >= 5 characters).
   - **Strict Restriction:** Cannot edit or delete issued invoices.
   - **Strict Restriction:** Cannot edit or delete recorded payments.
   - **Strict Restriction:** Cannot initialize/confirm fixed material prices (`6×9`, `Metal Grey`) or edit uninitialized fixed prices.
   - **Strict Restriction:** Cannot modify material pricing classification (`VARIABLE` vs `FIXED`).
   - **Strict Restriction:** Cannot access executive reports, material price history, or material activity audit trails.

2. **Owner (1 Account Initially):**
   - Responsive management dashboard accessible on desktop, tablet, and mobile.
   - Full oversight of sales, collected cash, outstanding debts, and customer ledgers.
   - Exclusive authority to initialize/confirm `FIXED` material prices (`6×9`, `Metal Grey`) with both Tractor and Tipper `ft³` rates and a mandatory reason.
   - Authority (shared with Cashiers for initialized materials) to update Tractor/Tipper `ft³` prices with mandatory reason validation, full audit logging, and optimistic concurrency.
   - Authority to execute auditable payment adjustments and issue invoice credit notes.
   - Exclusive authority to view material price history, material activity audit logs, cashier activity logs, and cash drawer reconciliations.

### 2.2 Account Governance
- Fixed initial user provisioning: Exactly 1 Owner and 2 Cashiers.
- Individual login credentials for each user (no shared logins).
- **Public self-registration is strictly prohibited.**
- Session expiration, remote revocation, and rate-limited login protection.

---

## 3. Functional Business Requirements

### 3.1 Materials Management & Pricing Classifications (`VARIABLE` and `FIXED`)
- **Initial & Expanded Catalog:** Foundational aggregates (`3/4"`, `Dust`, `6×9`, `ABC`), expanded 7 catalog products (`Chip`, `2×2`, `1" (Inch)`, `1 1/2`, `SubBase`, `Mix`, `Quarry Muck`), plus `Metal Grey` (`METAL_GREY`), and dynamic `VARIABLE` materials created through Material Price Management.
- **Pricing Classifications (`VARIABLE` vs `FIXED`):**
  - **`VARIABLE`:** Standard materials (`3/4 Metal`, `Dust`, `ABC`, `Chip`, dynamically created materials). Both `OWNER` and `CASHIER` may update Tractor and Tipper `ft³` prices with mandatory reason (`>= 5` chars) and optimistic version locking.
  - **`FIXED`:** Designated materials (`6×9 (Aggregate)` [`6X9`] and `Metal Grey` [`METAL_GREY`]) carrying standing Owner-initialized Tractor and Tipper `ft³` prices that persist permanently until explicitly updated.
- **Owner-Only Fixed-Price Initialization:**
  - `6X9` preserves its existing ID, prices, status, and sales continuity before Owner confirmation (`fixed_price_initialized = false`), while Cashiers are blocked from editing unconfirmed fixed prices.
  - `METAL_GREY` (`Metal Grey`) starts `is_active = false` and `fixed_price_initialized = false` with `NULL` rates (never fabricated zero or `Rs. 1.00` prices) and cannot be activated or billed until the Owner initializes both positive Tractor and Tipper `ft³` prices (`POST /api/materials/:id/initialize-fixed-price`).
- **Permanent Price Updates & Audit Visibility:**
  - Once initialized by the Owner, both `OWNER` and `CASHIER` may permanently update Tractor and Tipper rates independently (requiring a valid non-empty reason >= 5 chars). Updated rates apply to subsequent invoices without altering historical invoices.
  - Pricing classification (`VARIABLE`/`FIXED`) is Owner/schema controlled (`npr_app_user` cannot mutate `pricing_type`), and all price history and material activity audit logs remain strictly `OWNER`-only.
- **Unit of Measurement & Quantities:** New sales bill in cubic feet (`ft³`, preserving legacy `m³` historical invoices) with positive decimals up to 3 decimal places (`NUMERIC(10, 3)`).
- **Historical Snapshot Rule:** When an invoice is created, the agreed unit price, unit, vehicle category, and material name are frozen permanently on the line item record. Subsequent price updates never alter historical invoices.
- **Migration & Rollout Precautions:** Forward-only migrations `018_allow_material_creation.sql` and `019_fixed_material_pricing.sql` (plus `database/scripts/apply_runtime_role_policies.sql`) must be applied safely via `MIGRATION_DATABASE_URL` after verified backup before rolling out this feature to production.

### 3.2 Invoicing Workflow
- **Customer Information:**
  - Customer / Company Name (Mandatory)
  - Contact Telephone Number (Mandatory, formatted for Sri Lanka)
  - Delivery Location / Site Address (Mandatory)
- **Multi-Item Support:** An invoice can contain multiple material line items.
- **Line Item Details:**
  - Selected material from server catalogue
  - Positive decimal quantity (m³)
  - Locked unit price (LKR / m³)
  - Line total = `ROUND(quantity * unit_price, 2)`
- **Transport Handling:**
  - Option 1: "With Transport" (delivery provided; optional positive transport fee in LKR added).
  - Option 2: "Without Transport" (customer pickup; transport fee locked to `0.00`).
- **Financial Calculations:**
  - Subtotal = Sum of all line item totals
  - Grand Total = Subtotal + Transport Fee
  - Initial Paid Amount = Cash received at invoice creation (`0 <= paid <= grand_total`)
  - Balance Due = Grand Total - Initial Paid Amount
  - Payment Status = `UNPAID` (paid = 0), `PARTIALLY_PAID` (0 < paid < grand_total), or `PAID` (paid = grand_total)
- **Invoice Numbering:** Unique, server-generated, sequential invoice numbers (e.g., `NPR-INV-2026-00001`).
- **Server Timestamps:** Issue timestamp assigned by server (`Asia/Colombo`).
- **A5 Invoice Printing:**
  - Supported directly from cashier workstation upon confirmed database persistence.
  - Formatted strictly for standard A5 sheets (or half-letter).

### 3.3 Cash Payment Collection
- **Payment Method:** Strictly **CASH ONLY**.
- **Payment Flexibility:** Invoices can be fully paid at creation, partially paid, or issued on credit (unpaid).
- **Subsequent Payments:** Cashiers can search unpaid invoices and record additional cash installments.
- **Append-Only Ledger:** Every payment is recorded as an immutable receipt event with cashier ID, receipt number, timestamp, invoice reference, and amount.
- **Integrity Bounds:** Payments must be strictly positive (`> 0`) and cannot exceed the current outstanding balance.
- **Idempotency & Concurrency:** Protected against double submissions (client UUID keys) and concurrent overpayments (`SELECT ... FOR UPDATE`).
- **Corrections:** In case of data entry error, the Owner executes an auditable adjustment record; original payment records are never modified.

### 3.4 Owner Management & Reporting
- **Executive Dashboard:** Live metrics for today's sales, collected cash, outstanding receivables, and invoice count.
- **Date-Range Reports:** Filterable sales and volume breakdown by material across custom date intervals.
- **Cashier Shift Reconciliation:** Report showing exact cash collected per cashier for end-of-day drawer balancing.
- **Customer Debtor Ledger:** Comprehensive list of customers with aging outstanding balances and payment history.
- **Audit Trail:** Complete log of material price alterations, payment adjustments, and system events.

### 3.5 Future Operational Modules (Confirmed Client Scope — Not Yet Implemented)
The following operational modules are confirmed for future implementation phases and are **not** included in the current Billing & Payments MVP:

- **Worker Attendance & Salary Management:** Track daily employee attendance, work shifts, and wage/salary calculations. Workers' confidential wage rates and payroll approvals remain strictly **OWNER-only** by default.
- **Machine Working Hours & Downtime Tracking:** Log daily operating hours, maintenance pauses, and unplanned downtime across crusher and workshop machinery.
- **Daily Metal Crushing / Production Quantities:** Record daily crushed aggregate production outputs across workshop material categories.
- **Spreadsheet-Style Daily Operations Entry & Approval Workflow:** Provide a structured grid/spreadsheet-style daily operations input screen where Cashiers submit daily operational records and the Owner reviews, verifies, and approves entries.
- **Owner Operational & Financial Reports:** Unified executive views combining production output, machine utilization, labor cost summaries, and billing revenue.

#### Open Client Decisions Pending Before Future Operations Schema Design
1. **Payroll Rules:** Daily wage vs. hourly/piece-rate calculation rules, overtime thresholds/multipliers, salary advances/deductions, and weekly vs. monthly payroll cycles.
2. **Machine-Hour Measurement:** Direct hour-meter start/end readings vs. elapsed shift hours, exact list of tracked machines, and standardized downtime reason categories.
3. **Production Quantity Measurement:** Unit standardization (`m³` vs. metric tons/cube equivalents), stockpile vs. direct-load tracking, and waste/reject handling.
4. **Post-Approval Immutability:** Amendment rules and audit requirements when correcting an operational entry after Owner approval.

---

## 4. Non-Functional Requirements

### 4.1 Language, Localization & Currency
- **Language:** Entire application interface, navigation, buttons, error messages, and printed invoices must be in **English**.
- **Currency:** Sri Lankan Rupees (`LKR` or `Rs.`), formatted as `Rs. 102,000.00`.
- **Timezone:** All reporting and business dates respect Sri Lanka Standard Time (`Asia/Colombo`, UTC+05:30).

### 4.2 Performance & Reliability
- Fast cashier interface: Sub-second response times for customer searches and invoice calculations.
- Transactional ACID guarantees on all invoice and payment operations.
- Clean offline-ready error notifications without unhandled promise rejections.

### 4.3 Security & Compliance
- Passwords hashed with `scrypt` or `bcrypt` (work factor 12).
- Zero-knowledge database session storage (SHA-256 token hashing).
- HttpOnly, SameSite, Secure cookies for all session data.
- Server-side RBAC independent of client UI rendering.
- Parameterized SQL queries throughout to eliminate SQL injection vulnerabilities.
- Complete audit trail for financial oversight.
