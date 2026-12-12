import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { hashPassword } from "../modules/auth/password.js";
import { sumDecimals } from "../modules/reports/money.js";

const { Pool } = pg;

function getVerifiedLocalTestUrl(): string {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error("SAFETY ABORT: TEST_DATABASE_URL is not set.");
  }
  if (testUrl.toLowerCase().includes("supabase")) {
    throw new Error("SAFETY ABORT: TEST_DATABASE_URL references Supabase.");
  }
  const parsed = new URL(testUrl);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error("SAFETY ABORT: Host must be local.");
  }
  if (parsed.port !== (process.env.NPR_TEST_APPROVED_PORT?.trim() || "55432") || parsed.pathname !== "/npr_test_db") {
    throw new Error("SAFETY ABORT: Target must be 127.0.0.1:55432/npr_test_db.");
  }
  return testUrl;
}

const TEST_URL = getVerifiedLocalTestUrl();
const adminPool = new Pool({ connectionString: TEST_URL, max: 4 });
let appUserPool: pg.Pool;

function extractCookie(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, "Expected Set-Cookie header");
  return setCookieHeader.split(";")[0];
}

function buildConfig(): SecurityConfig {
  return {
    isProduction: false,
    allowedOrigins: new Set(["http://localhost:5173"]),
    cookieSecure: false,
    trustProxy: 1,
    sessionIdleTtlMs: 30 * 60 * 1000,
    sessionMaxLifetimeMs: 12 * 60 * 60 * 1000,
    sessionRenewThresholdMs: 15 * 60 * 1000,
    loginRateLimitMaxFailures: 5,
    loginRateLimitWindowMs: 15 * 60 * 1000,
  };
}

describe("Stage 03 — Authoritative Financial Reporting Integration Tests", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `stg3_owner_${suffix}`;
  const cashierUsername = `stg3_cashier_${suffix}`;
  const pwd = "Stage03TestPwd!2026";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let ownerId = "";
  let cashierId = "";
  let customerId = 0;
  let materialId = 0;

  async function getFinancial(query = "", cookie = ownerCookie) {
    const res = await fetch(`${baseUrl}/api/reports/financial${query}`, {
      method: "GET",
      headers: cookie ? { Cookie: cookie } : {},
    });
    const body = await res.json();
    return { status: res.status, body };
  }

  async function seedInvoice(opts: {
    number: string;
    total: string;
    issuedAt: string;
  }): Promise<number> {
    const client = await adminPool.connect();
    try {
      await client.query("BEGIN");
      const invRes = await client.query<{ id: number }>(
        `INSERT INTO public.invoices (
           invoice_number, customer_id, customer_name_snapshot, customer_phone_snapshot,
           customer_location_snapshot, has_transport, transport_fee, subtotal, grand_total,
           status, issued_by_user_id, vehicle_category, unit_snapshot
         )
         VALUES ($1, $2, 'Stage03 Customer', '0771234567', 'Colombo', false, '0.00', '0.00', '0.00', 'DRAFT', $3, 'TRACTOR', 'ft³')
         RETURNING id`,
        [opts.number, customerId, ownerId]
      );
      const invId = invRes.rows[0].id;
      const qty = (Number(opts.total) / 1000).toFixed(3);
      await client.query(
        `INSERT INTO public.invoice_items (
           invoice_id, material_id, material_name_snapshot,
           unit_snapshot, vehicle_category_snapshot, quantity, unit_price, line_total
         )
         VALUES ($1, $2, 'Stage03 Aggregate', 'ft³', 'TRACTOR', $3, '1000.00', $4)`,
        [invId, materialId, qty, opts.total]
      );
      await client.query(
        `UPDATE public.invoices
         SET subtotal = $3, grand_total = $3, status = 'ISSUED', issued_at = $2::timestamptz
         WHERE id = $1`,
        [invId, opts.issuedAt, opts.total]
      );
      await client.query("COMMIT");
      return invId;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async function seedPayment(opts: {
    invoiceId: number;
    receiptNumber: string;
    amount: string;
    createdAt: string;
  }): Promise<number> {
    const client = await adminPool.connect();
    try {
      await client.query("BEGIN");
      const snapRes = await client.query<{
        effective_liability: string;
        prev_balance: string;
        actor_name: string;
      }>(
        `SELECT
           (i.grand_total - COALESCE((SELECT SUM(cn.credit_amount) FROM public.credit_notes cn WHERE cn.invoice_id = i.id), 0.00))::numeric(12, 2)::text AS effective_liability,
           (
             i.grand_total
             - COALESCE((SELECT SUM(cn.credit_amount) FROM public.credit_notes cn WHERE cn.invoice_id = i.id), 0.00)
             - (
                 COALESCE((SELECT SUM(p.amount) FROM public.payments p WHERE p.invoice_id = i.id), 0.00)
                 - COALESCE((SELECT SUM(pa.adjustment_amount) FROM public.payment_adjustments pa JOIN public.payments p ON p.id = pa.payment_id WHERE p.invoice_id = i.id), 0.00)
               )
           )::numeric(12, 2)::text AS prev_balance,
           u.full_name AS actor_name
         FROM public.invoices i
         JOIN public.users u ON u.id = $2
         WHERE i.id = $1
         FOR UPDATE OF i`,
        [opts.invoiceId, cashierId]
      );
      const snap = snapRes.rows[0];
      assert.ok(snap, `Invoice ${opts.invoiceId} or cashier ${cashierId} not found for seedPayment`);

      const prevCents = BigInt(snap.prev_balance.replace(".", ""));
      const amtCents = BigInt(Number(opts.amount).toFixed(2).replace(".", ""));
      const resCents = prevCents - amtCents;
      const resBalance = `${(resCents / 100n).toString()}.${String(resCents % 100n).padStart(2, "0")}`;

      const res = await client.query<{ id: number }>(
        `INSERT INTO public.payments (
           invoice_id, receipt_number, amount, cash_tendered, change_returned,
           payment_method, cashier_user_id, idempotency_key, created_at,
           previous_balance_snapshot, resulting_balance_snapshot,
           effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
         )
         VALUES ($1, $2, $3, $3, '0.00', 'CASH', $4, $5, $6::timestamptz, $7, $8, $9, $10, 1)
         RETURNING id`,
        [
          opts.invoiceId,
          opts.receiptNumber,
          opts.amount,
          cashierId,
          randomUUID(),
          opts.createdAt,
          snap.prev_balance,
          resBalance,
          snap.effective_liability,
          snap.actor_name,
        ]
      );
      await client.query("COMMIT");
      return res.rows[0].id;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  before(async () => {
    const dbCheck = await adminPool.query<{ db: string }>("SELECT current_database() AS db");
    assert.equal(dbCheck.rows[0]?.db, "npr_test_db");

    const alreadySeeded = await adminPool.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM public.invoices WHERE invoice_number LIKE 'STG3-%') AS exists`
    );
    if (alreadySeeded.rows[0]?.exists) {
      await adminPool.query(
        `TRUNCATE TABLE
           public.salary_payment_adjustments,
           public.salary_payments,
           public.payroll_entries,
           public.payroll_periods,
           public.worker_advances,
           public.operational_expenses,
           public.credit_notes,
           public.payment_adjustments,
           public.payments,
           public.invoice_items,
           public.invoices
         RESTART IDENTITY CASCADE`
      );
    }

    const hash = await hashPassword(pwd);
    const usersRes = await adminPool.query<{ id: string; role: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage03 Owner', 'OWNER', true),
              ($3, $2, 'Stage03 Cashier', 'CASHIER', true)
       RETURNING id, role`,
      [ownerUsername, hash, cashierUsername]
    );
    ownerId = usersRes.rows.find((r) => r.role === "OWNER")!.id;
    cashierId = usersRes.rows.find((r) => r.role === "CASHIER")!.id;

    const custRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ('Stage03 Customer', '0771234567', 'Colombo')
       RETURNING id`
    );
    customerId = custRes.rows[0].id;

    const matRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.materials (code, name, unit, current_unit_price, is_active)
       VALUES ($1, 'Stage03 Aggregate', 'm³', '1000.00', true)
       RETURNING id`,
      [`MAT_S3_${suffix}`]
    );
    materialId = matRes.rows[0].id;

    await adminPool.query(
      `INSERT INTO public.material_vehicle_prices (material_id, vehicle_category, price_per_ft3, version)
       VALUES ($1, 'TRACTOR', '1000.00', 1), ($1, 'TIPPER', '1000.00', 1)`,
      [materialId]
    );

    const appUrl = new URL(TEST_URL);
    appUrl.username = "npr_app_user";
    appUrl.password = process.env.TEST_APP_USER_PASSWORD ?? "test_only_app_password_2b2";
    appUserPool = new Pool({ connectionString: appUrl.toString(), max: 8 });

    const app = createApp({ pool: appUserPool, securityConfig: buildConfig() });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const ownerLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({ username: ownerUsername, password: pwd }),
    });
    assert.equal(ownerLogin.status, 200);
    ownerCookie = extractCookie(ownerLogin.headers.get("set-cookie"));

    const cashierLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({ username: cashierUsername, password: pwd }),
    });
    assert.equal(cashierLogin.status, 200);
    cashierCookie = extractCookie(cashierLogin.headers.get("set-cookie"));

    // Seed isolated historical test fixtures across 2026-09 and 2026-10:
    // 1) Earlier invoice on 2026-09-20 (20,000.00, unpaid initially)
    const invSep20 = await seedInvoice({
      number: `STG3-SEP20-${suffix}`,
      total: "20000.00",
      issuedAt: "2026-09-20T10:00:00+05:30",
    });

    // 2) Scenario A on 2026-10-05 (Colombo midnight 00:05+05:30 = 2026-10-04T18:35:00Z):
    //    Sales 180,000.00, Receipt 100,000.00, Expense 5,000.00 -> Outstanding 80k, Net Cash Flow 95k
    const invOct05 = await seedInvoice({
      number: `STG3-OCT05-${suffix}`,
      total: "180000.00",
      issuedAt: "2026-10-05T00:05:00+05:30",
    });
    await seedPayment({
      invoiceId: invOct05,
      receiptNumber: `STG3-R-OCT05-${suffix}`,
      amount: "100000.00",
      createdAt: "2026-10-05T14:00:00+05:30",
    });
    await adminPool.query(
      `INSERT INTO public.operational_expenses (
         expense_number, expense_date, category, description, amount, recorded_by_owner_id, idempotency_key
       )
       VALUES ($1, '2026-10-05', 'FUEL', 'Diesel for crusher', '5000.00', $2, $3)`,
      [`STG3-EXP1-${suffix}`, ownerId, randomUUID()]
    );

    // 3) Scenario B on 2026-10-07:
    //    Previous-invoice collection 15,000.00 on invSep20 + same-day sale/receipt 100,000.00 + expense 5,000.00
    await seedPayment({
      invoiceId: invSep20,
      receiptNumber: `STG3-R-PREV-${suffix}`,
      amount: "15000.00",
      createdAt: "2026-10-07T09:30:00+05:30",
    });
    const invOct07 = await seedInvoice({
      number: `STG3-OCT07-${suffix}`,
      total: "100000.00",
      issuedAt: "2026-10-07T11:00:00+05:30",
    });
    await seedPayment({
      invoiceId: invOct07,
      receiptNumber: `STG3-R-OCT07-${suffix}`,
      amount: "100000.00",
      createdAt: "2026-10-07T11:05:00+05:30",
    });
    await adminPool.query(
      `INSERT INTO public.operational_expenses (
         expense_number, expense_date, category, description, amount, recorded_by_owner_id, idempotency_key
       )
       VALUES ($1, '2026-10-07', 'SPARES', 'Jaw plate bolts', '5000.00', $2, $3)`,
      [`STG3-EXP2-${suffix}`, ownerId, randomUUID()]
    );

    // 4) Scenario C on 2026-10-08:
    //    Payment 25,000.00 + ENTRY_REVERSAL (-10,000.00) + CASH_REFUND (-5,000.00)
    const invOct08 = await seedInvoice({
      number: `STG3-OCT08-${suffix}`,
      total: "25000.00",
      issuedAt: "2026-10-08T10:00:00+05:30",
    });
    const payOct08 = await seedPayment({
      invoiceId: invOct08,
      receiptNumber: `STG3-R-OCT08-${suffix}`,
      amount: "25000.00",
      createdAt: "2026-10-08T10:15:00+05:30",
    });
    await adminPool.query(
      `INSERT INTO public.payment_adjustments (
         payment_id, authorized_by_owner_id, performed_by_user_id,
         adjustment_type, adjustment_amount, idempotency_key, reason, created_at
       )
       VALUES ($1, $2, $2, 'ENTRY_REVERSAL', '10000.00', $3, 'Cashier typed extra 10k', '2026-10-08T12:00:00+05:30'),
              ($1, $2, $2, 'CASH_REFUND', '5000.00', $4, 'Returned excess cash', '2026-10-08T13:00:00+05:30')`,
      [payOct08, ownerId, randomUUID(), randomUUID()]
    );

    // 5) Scenario D: Issued Monday 2026-10-12 (30,000.00, paid 30,000.00),
    //    cancelled via credit note Wednesday 2026-10-14 (excess_cash_resolution = REFUND_DUE)
    const invOct12 = await seedInvoice({
      number: `STG3-OCT12-${suffix}`,
      total: "30000.00",
      issuedAt: "2026-10-12T10:00:00+05:30",
    });
    await seedPayment({
      invoiceId: invOct12,
      receiptNumber: `STG3-R-OCT12-${suffix}`,
      amount: "30000.00",
      createdAt: "2026-10-12T10:05:00+05:30",
    });
    await adminPool.query(
      `INSERT INTO public.credit_notes (
         credit_note_number, invoice_id, reason, credit_amount,
         excess_cash_resolution, authorized_by_owner_id, idempotency_key, created_at
       )
       VALUES ($1, $2, 'Order cancelled by customer', '30000.00', 'PENDING_CUSTOMER_REFUND', $3, $4, '2026-10-14T15:00:00+05:30')`,
      [`STG3-CRN-${suffix}`, invOct12, ownerId, randomUUID()]
    );
    await adminPool.query(
      `UPDATE public.invoices SET status = 'CANCELLED' WHERE id = $1`,
      [invOct12]
    );

    // 6) Scenario E on 2026-10-20:
    //    Operational expenses (DRIVER_TIPS 2000 + legacy TEA_MEALS 1000) + worker advance 4000
    //    + salary payment 10000 adjusted to 8500 + approved payroll liability 20000
    await adminPool.query(
      `INSERT INTO public.operational_expenses (
         expense_number, expense_date, category, description, amount, recorded_by_owner_id, idempotency_key
       )
       VALUES ($1, '2026-10-20', 'DRIVER_TIPS', 'Tipper driver allowance', '2000.00', $3, $4),
              ($2, '2026-10-20', 'TEA_MEALS', 'Historical tea/meals', '1000.00', $3, $5)`,
      [`STG3-EXP3-${suffix}`, `STG3-EXP4-${suffix}`, ownerId, randomUUID(), randomUUID()]
    );

    const workerRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.workers (worker_code, full_name, designation, employment_status, created_by_user_id)
       VALUES ($1, 'Stage03 Worker', 'Operator', 'ACTIVE', $2)
       RETURNING id`,
      [`W-S3-${suffix}`, ownerId]
    );
    const workerId = workerRes.rows[0].id;

    await adminPool.query(
      `INSERT INTO public.worker_advances (
         advance_number, worker_id, advance_date, amount, reason, authorized_by_owner_id, idempotency_key
       )
       VALUES ($1, $2, '2026-10-20', '4000.00', 'Festival advance', $3, $4)`,
      [`STG3-ADV-${suffix}`, workerId, ownerId, randomUUID()]
    );

    const periodRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.payroll_periods (
         period_label, start_date, end_date, status, created_by_owner_id, approved_by_owner_id, approved_at
       )
       VALUES ($1, '2026-10-16', '2026-10-20', 'APPROVED', $2, $2, '2026-10-20T17:00:00+05:30')
       RETURNING id`,
      [`STG3-PP-${suffix}`, ownerId]
    );
    const periodId = periodRes.rows[0].id;

    const entryRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.payroll_entries (
         payroll_period_id, worker_id, pay_arrangement_snapshot, calculation_mode,
         approved_days_count, approved_regular_hours, approved_overtime_hours,
         base_pay, overtime_pay, allowances, deductions, advance_deduction,
         gross_pay, net_payable, status, approved_by_owner_id, approved_at
       )
       VALUES ($1, $2, 'DAILY', 'OWNER_MANUAL_DRAFT', 15, 120, 0, '24000.00', '0.00', '0.00', '0.00', '4000.00', '24000.00', '20000.00', 'APPROVED', $3, '2026-10-20T17:00:00+05:30')
       RETURNING id`,
      [periodId, workerId, ownerId]
    );
    const entryId = entryRes.rows[0].id;

    const salPayRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.salary_payments (
         salary_receipt_number, payroll_entry_id, worker_id, payment_date,
         amount, payment_method, paid_by_owner_id, idempotency_key
       )
       VALUES ($1, $2, $3, '2026-10-20', '10000.00', 'CASH', $4, $5)
       RETURNING id`,
      [`STG3-SAL-${suffix}`, entryId, workerId, ownerId, randomUUID()]
    );
    const salPayId = salPayRes.rows[0].id;

    await adminPool.query(
      `INSERT INTO public.salary_payment_adjustments (
         salary_payment_id, payroll_entry_id, worker_id, adjustment_type,
         prior_effective_amount, corrected_amount, adjustment_delta,
         reason, authorized_by_owner_id, idempotency_key
       )
       VALUES ($1, $2, $3, 'AMOUNT_CORRECTION', '10000.00', '8500.00', '-1500.00', 'Corrected payout entry', $4, $5)`,
      [salPayId, entryId, workerId, ownerId, randomUUID()]
    );
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appUserPool.end();
    await adminPool.end();
  });

  it("enforces RBAC: 401 unauthenticated, 403 cashier, 200 owner default today", async () => {
    const unauth = await getFinancial("", "");
    assert.equal(unauth.status, 401);

    const cashier = await getFinancial("", cashierCookie);
    assert.equal(cashier.status, 403);

    const owner = await getFinancial("", ownerCookie);
    assert.equal(owner.status, 200);
    assert.equal(owner.body.data.financial.period.preset, "today");
    assert.equal(owner.body.data.financial.period.timezone, "Asia/Colombo");
  });

  it("rejects invalid calendar dates, reversed ranges, future dates, and conflicting presets", async () => {
    const invalidFeb = await getFinancial("?preset=specific_date&date=2026-02-30");
    assert.equal(invalidFeb.status, 400);

    const invalidLeap = await getFinancial("?preset=specific_date&date=2025-02-29");
    assert.equal(invalidLeap.status, 400);

    const validLeap = await getFinancial("?preset=specific_date&date=2024-02-29");
    assert.equal(validLeap.status, 200);

    const future = await getFinancial("?preset=specific_date&date=2099-01-01");
    assert.equal(future.status, 400);

    const reversed = await getFinancial("?preset=custom&dateFrom=2026-10-10&dateTo=2026-10-05");
    assert.equal(reversed.status, 400);

    const conflict = await getFinancial("?preset=all_time&dateFrom=2026-10-01");
    assert.equal(conflict.status, 400);
  });

  it("Scenario A + Colombo midnight: computes 180k sales, 100k receipts, 80k period outstanding, 5k expenses, 95k net cash flow", async () => {
    const res = await getFinancial("?preset=specific_date&date=2026-10-05");
    assert.equal(res.status, 200);
    const f = res.body.data.financial;

    assert.equal(f.sales.originalSales, "180000.00");
    assert.equal(f.sales.netSales, "180000.00");
    assert.equal(f.receipts.grossReceipts, "100000.00");
    assert.equal(f.receipts.samePeriodCollections, "100000.00");
    assert.equal(f.receipts.previousInvoiceCollections, "0.00");
    assert.equal(f.receipts.netEffectiveReceipts, "100000.00");
    assert.equal(f.outstanding.periodInvoicesOutstanding, "80000.00");
    assert.equal(f.expenses.operationalExpenses, "5000.00");
    assert.equal(f.expenses.totalCashExpenses, "5000.00");
    assert.equal(f.cashFlow.netCashFlow, "95000.00");

    // 2026-10-04 must NOT include 2026-10-05T00:05:00+05:30
    const oct04 = await getFinancial("?preset=specific_date&date=2026-10-04");
    assert.equal(oct04.status, 200);
    assert.equal(oct04.body.data.financial.sales.originalSales, "0.00");
  });

  it("Scenario B: separates same-period (100k) and previous-invoice collections (15k) and reconstructs historical as-of balances", async () => {
    const res = await getFinancial("?preset=specific_date&date=2026-10-07");
    assert.equal(res.status, 200);
    const f = res.body.data.financial;

    assert.equal(f.sales.originalSales, "100000.00");
    assert.equal(f.receipts.grossReceipts, "115000.00");
    assert.equal(f.receipts.samePeriodCollections, "100000.00");
    assert.equal(f.receipts.previousInvoiceCollections, "15000.00");
    assert.equal(f.receipts.netEffectiveReceipts, "115000.00");
    assert.equal(f.expenses.totalCashExpenses, "5000.00");
    assert.equal(f.cashFlow.netCashFlow, "110000.00");

    // Historical as-of 2026-10-05 includes invSep20 (20k) + invOct05 (80k)
    const asOfOct05 = await getFinancial("?preset=specific_date&date=2026-10-05");
    assert.equal(asOfOct05.body.data.financial.outstanding.historicalAsOfOutstanding.available, true);
    assert.equal(asOfOct05.body.data.financial.outstanding.historicalAsOfOutstanding.total, "100000.00");

    // Historical as-of 2026-10-07 reflects the 15k collection on invSep20 (5k left) + invOct05 (80k) = 85k
    assert.equal(f.outstanding.historicalAsOfOutstanding.available, true);
    assert.equal(f.outstanding.historicalAsOfOutstanding.total, "85000.00");
  });

  it("Scenario C: distinguishes ENTRY_REVERSAL vs CASH_REFUND in receipts breakdown", async () => {
    const res = await getFinancial("?preset=specific_date&date=2026-10-08");
    assert.equal(res.status, 200);
    const r = res.body.data.financial.receipts;

    assert.equal(r.grossReceipts, "25000.00");
    assert.equal(r.entryReversals, "10000.00");
    assert.equal(r.correctedReceipts, "15000.00");
    assert.equal(r.cashRefunds, "5000.00");
    assert.equal(r.netEffectiveReceipts, "10000.00");
  });

  it("Scenario D: attributes credit note cancellation to Wednesday without deleting Monday sale and tracks customer refund liabilities", async () => {
    const mon = await getFinancial("?preset=specific_date&date=2026-10-12");
    assert.equal(mon.body.data.financial.sales.originalSales, "30000.00");
    assert.equal(mon.body.data.financial.sales.creditNotesAndCancellations, "0.00");
    assert.equal(mon.body.data.financial.sales.netSales, "30000.00");

    const wed = await getFinancial("?preset=specific_date&date=2026-10-14");
    assert.equal(wed.body.data.financial.sales.originalSales, "0.00");
    assert.equal(wed.body.data.financial.sales.creditNotesAndCancellations, "30000.00");
    assert.equal(wed.body.data.financial.sales.netSales, "-30000.00");

    const span = await getFinancial("?preset=custom&dateFrom=2026-10-12&dateTo=2026-10-14");
    assert.equal(span.body.data.financial.sales.originalSales, "30000.00");
    assert.equal(span.body.data.financial.sales.creditNotesAndCancellations, "30000.00");
    assert.equal(span.body.data.financial.sales.netSales, "0.00");
    assert.ok(Number(span.body.data.financial.outstanding.customerRefundLiabilities) >= 30000);
  });

  it("Scenario E: reconciles operational expenses, salary advances, and adjusted salary payments while keeping payroll liability separate", async () => {
    const res = await getFinancial("?preset=specific_date&date=2026-10-20");
    assert.equal(res.status, 200);
    const f = res.body.data.financial;

    assert.equal(f.recordedExpensesTotal, "3000.00");
    assert.equal(f.expenses.operationalExpenses, "3000.00");
    assert.equal(f.expenses.salaryAdvances, "4000.00");
    assert.equal(f.expenses.salaryPayments, "8500.00");
    assert.equal(f.expenses.totalCashExpenses, "15500.00");
    assert.equal(f.payroll.approvedLiabilityTotal, "20000.00");

    const sumCats = sumDecimals(
      f.expenses.categories.map((c: { totalAmount: string }) => c.totalAmount)
    );
    assert.equal(sumCats, f.expenses.totalCashExpenses);
  });

  it("Scenario F: paginates daily summary independently of full-period totals and supports all_time", async () => {
    const p1 = await getFinancial("?preset=custom&dateFrom=2026-10-05&dateTo=2026-10-14&page=1&pageSize=4");
    const p2 = await getFinancial("?preset=custom&dateFrom=2026-10-05&dateTo=2026-10-14&page=2&pageSize=4");
    assert.equal(p1.status, 200);
    assert.equal(p2.status, 200);

    const f1 = p1.body.data.financial;
    const f2 = p2.body.data.financial;

    assert.equal(f1.dailySummary.totalDays, 10);
    assert.equal(f1.dailySummary.totalPages, 3);
    assert.equal(f1.dailySummary.rows.length, 4);
    assert.equal(f2.dailySummary.rows.length, 4);
    assert.equal(f1.dailySummary.rows[0].date, "2026-10-14");
    assert.equal(f1.dailySummary.rows[0].creditNotesAndCancellations, "30000.00");

    // Full-period totals remain invariant across pages
    assert.deepEqual(f1.sales, f2.sales);
    assert.deepEqual(f1.receipts, f2.receipts);
    assert.deepEqual(f1.expenses, f2.expenses);
    assert.deepEqual(f1.cashFlow, f2.cashFlow);

    const allTime = await getFinancial("?preset=all_time&page=1&pageSize=5");
    assert.equal(allTime.status, 200);
    assert.equal(allTime.body.data.financial.period.isAllTime, true);
    assert.equal(allTime.body.data.financial.period.dateFrom, null);
    assert.equal(allTime.body.data.financial.period.dateTo, null);
  });
});
