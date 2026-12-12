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

describe("Stage 04 — Owner Drill-Down & Trends Integration Tests", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `stg4_owner_${suffix}`;
  const cashierUsername = `stg4_cashier_${suffix}`;
  const pwd = "Stage04TestPwd!2026";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let ownerId = "";
  let cashierId = "";
  let customerId = 0;
  let materialId = 0;

  async function apiGet(path: string, cookie = ownerCookie) {
    const res = await fetch(`${baseUrl}${path}`, {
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
         VALUES ($1, $2, 'Stage04 Customer', '0779998888', 'Kandy', false, '0.00', '0.00', '0.00', 'DRAFT', $3, 'TRACTOR', 'ft³')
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
         VALUES ($1, $2, 'Stage04 Aggregate', 'ft³', 'TRACTOR', $3, '1000.00', $4)`,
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
      `SELECT EXISTS (SELECT 1 FROM public.invoices WHERE invoice_number LIKE 'STG4-%') AS exists`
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
       VALUES ($1, $2, 'Stage04 Owner', 'OWNER', true),
              ($3, $2, 'Stage04 Cashier', 'CASHIER', true)
       RETURNING id, role`,
      [ownerUsername, hash, cashierUsername]
    );
    ownerId = usersRes.rows.find((r) => r.role === "OWNER")!.id;
    cashierId = usersRes.rows.find((r) => r.role === "CASHIER")!.id;

    const custRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ('Stage04 Customer', '0779998888', 'Kandy')
       RETURNING id`
    );
    customerId = custRes.rows[0].id;

    const matRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.materials (code, name, unit, current_unit_price, is_active)
       VALUES ($1, 'Stage04 Aggregate', 'm³', '1000.00', true)
       RETURNING id`,
      [`MAT_S4_${suffix}`]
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
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({ username: ownerUsername, password: pwd }),
    });
    assert.equal(ownerLogin.status, 200);
    ownerCookie = extractCookie(ownerLogin.headers.get("set-cookie"));

    const cashierLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({ username: cashierUsername, password: pwd }),
    });
    assert.equal(cashierLogin.status, 200);
    cashierCookie = extractCookie(cashierLogin.headers.get("set-cookie"));

    // Seed isolated 2026-08 dataset for Stage 04 drill-down reconciliation
    // 1) Older invoice on 2026-08-01 (50,000.00), paid 20,000.00 on 2026-08-01
    const invAug01 = await seedInvoice({
      number: `STG4-AUG01-${suffix}`,
      total: "50000.00",
      issuedAt: "2026-08-01T10:00:00+05:30",
    });
    const payAug01 = await seedPayment({
      invoiceId: invAug01,
      receiptNumber: `STG4-R-AUG01-${suffix}`,
      amount: "20000.00",
      createdAt: "2026-08-01T10:10:00+05:30",
    });

    // 2) Older invoice on 2026-08-02 (15,000.00), cancelled via credit note on 2026-08-10
    const invAug02 = await seedInvoice({
      number: `STG4-AUG02-${suffix}`,
      total: "15000.00",
      issuedAt: "2026-08-02T10:00:00+05:30",
    });
    await adminPool.query(
      `INSERT INTO public.credit_notes (
         credit_note_number, invoice_id, reason, credit_amount,
         excess_cash_resolution, authorized_by_owner_id, idempotency_key, created_at
       )
       VALUES ($1, $2, 'Returned order', '15000.00', 'NONE', $3, $4, '2026-08-10T11:00:00+05:30')`,
      [`STG4-CRN-${suffix}`, invAug02, ownerId, randomUUID()]
    );
    await adminPool.query(`UPDATE public.invoices SET status = 'CANCELLED' WHERE id = $1`, [invAug02]);

    // 3) Target date 2026-08-10:
    //    - New invoice 120,000.00 (paid 80,000.00 -> 40,000.00 balance)
    //    - Previous-invoice collection 10,000.00 on invAug01
    //    - ENTRY_REVERSAL (-2,000.00) on payAug01 (older payment adjusted on 2026-08-10!)
    //    - CASH_REFUND (-1,000.00) on new payment
    //    - Operational expense 5,000.00 (FUEL) + Worker advance 2,000.00 + Salary payment 6,000.00 adjusted to 4,500.00
    const invAug10 = await seedInvoice({
      number: `STG4-AUG10-${suffix}`,
      total: "120000.00",
      issuedAt: "2026-08-10T09:00:00+05:30",
    });
    const payAug10 = await seedPayment({
      invoiceId: invAug10,
      receiptNumber: `STG4-R-AUG10-${suffix}`,
      amount: "80000.00",
      createdAt: "2026-08-10T09:15:00+05:30",
    });
    await seedPayment({
      invoiceId: invAug01,
      receiptNumber: `STG4-R-PREV-${suffix}`,
      amount: "10000.00",
      createdAt: "2026-08-10T10:30:00+05:30",
    });
    await adminPool.query(
      `INSERT INTO public.payment_adjustments (
         payment_id, authorized_by_owner_id, performed_by_user_id,
         adjustment_type, adjustment_amount, idempotency_key, reason, created_at
       )
       VALUES ($1, $3, $3, 'ENTRY_REVERSAL', '2000.00', $4, 'Clerical entry correction', '2026-08-10T12:00:00+05:30'),
              ($2, $3, $3, 'CASH_REFUND', '1000.00', $5, 'Cash refund at counter', '2026-08-10T13:00:00+05:30')`,
      [payAug01, payAug10, ownerId, randomUUID(), randomUUID()]
    );

    await adminPool.query(
      `INSERT INTO public.operational_expenses (
         expense_number, expense_date, category, description, amount, recorded_by_owner_id, idempotency_key
       )
       VALUES ($1, '2026-08-10', 'FUEL', 'Crusher generator diesel', '5000.00', $2, $3)`,
      [`STG4-EXP-${suffix}`, ownerId, randomUUID()]
    );

    const wRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.workers (worker_code, full_name, designation, employment_status, created_by_user_id)
       VALUES ($1, 'Stage04 Worker', 'Driver', 'ACTIVE', $2)
       RETURNING id`,
      [`W-S4-${suffix}`, ownerId]
    );
    const workerId = wRes.rows[0].id;

    await adminPool.query(
      `INSERT INTO public.worker_advances (
         advance_number, worker_id, advance_date, amount, reason, authorized_by_owner_id, idempotency_key
       )
       VALUES ($1, $2, '2026-08-10', '2000.00', 'Mid-month advance', $3, $4)`,
      [`STG4-ADV-${suffix}`, workerId, ownerId, randomUUID()]
    );

    const ppRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.payroll_periods (
         period_label, start_date, end_date, status, created_by_owner_id, approved_by_owner_id, approved_at
       )
       VALUES ($1, '2026-08-01', '2026-08-10', 'APPROVED', $2, $2, '2026-08-10T17:00:00+05:30')
       RETURNING id`,
      [`STG4-PP-${suffix}`, ownerId]
    );
    const ppId = ppRes.rows[0].id;

    const peRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.payroll_entries (
         payroll_period_id, worker_id, pay_arrangement_snapshot, calculation_mode,
         approved_days_count, approved_regular_hours, approved_overtime_hours,
         base_pay, overtime_pay, allowances, deductions, advance_deduction,
         gross_pay, net_payable, status, approved_by_owner_id, approved_at
       )
       VALUES ($1, $2, 'DAILY', 'OWNER_MANUAL_DRAFT', 10, 80, 0, '12000.00', '0.00', '0.00', '0.00', '2000.00', '12000.00', '10000.00', 'APPROVED', $3, '2026-08-10T17:00:00+05:30')
       RETURNING id`,
      [ppId, workerId, ownerId]
    );
    const peId = peRes.rows[0].id;

    const spRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.salary_payments (
         salary_receipt_number, payroll_entry_id, worker_id, payment_date,
         amount, payment_method, paid_by_owner_id, idempotency_key
       )
       VALUES ($1, $2, $3, '2026-08-10', '6000.00', 'CASH', $4, $5)
       RETURNING id`,
      [`STG4-SAL-${suffix}`, peId, workerId, ownerId, randomUUID()]
    );
    await adminPool.query(
      `INSERT INTO public.salary_payment_adjustments (
         salary_payment_id, payroll_entry_id, worker_id, adjustment_type,
         prior_effective_amount, corrected_amount, adjustment_delta,
         reason, authorized_by_owner_id, idempotency_key
       )
       VALUES ($1, $2, $3, 'AMOUNT_CORRECTION', '6000.00', '4500.00', '-1500.00', 'Corrected payout amount', $4, $5)`,
      [spRes.rows[0].id, peId, workerId, ownerId, randomUUID()]
    );
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appUserPool.end();
    await adminPool.end();
  });

  it("enforces Owner-only RBAC across all 6 Stage 04 drill-down & trends endpoints", async () => {
    const endpoints = [
      "/api/reports/financial/trends",
      "/api/reports/financial/drill-down/sales",
      "/api/reports/financial/drill-down/receipts",
      "/api/reports/financial/drill-down/outstanding",
      "/api/reports/financial/drill-down/expenses",
      "/api/reports/financial/drill-down/cash-flow",
    ];
    for (const ep of endpoints) {
      const unauth = await apiGet(ep, "");
      assert.equal(unauth.status, 401, `Expected 401 on ${ep}`);
      const cashier = await apiGet(ep, cashierCookie);
      assert.equal(cashier.status, 403, `Expected 403 for Cashier on ${ep}`);
      const owner = await apiGet(ep, ownerCookie);
      assert.equal(owner.status, 200, `Expected 200 for Owner on ${ep}`);
    }
  });

  it("rejects invalid dates and invalid drill-down filter enums", async () => {
    const badDate = await apiGet("/api/reports/financial/drill-down/sales?preset=specific_date&date=2026-02-30");
    assert.equal(badDate.status, 400);

    const badEnum = await apiGet("/api/reports/financial/drill-down/outstanding?mode=invalid_mode");
    assert.equal(badEnum.status, 400);
  });

  it("reconciles all 5 drill-downs and trends identically to GET /api/reports/financial for 2026-08-10", async () => {
    const finRes = await apiGet("/api/reports/financial?preset=specific_date&date=2026-08-10");
    assert.equal(finRes.status, 200);
    const fin = finRes.body.data.financial;

    // 1. Sales drill-down (120k invoice - 15k credit note on older Aug 02 invoice = 105k net sales)
    const salesRes = await apiGet("/api/reports/financial/drill-down/sales?preset=specific_date&date=2026-08-10");
    assert.equal(salesRes.status, 200);
    const sales = salesRes.body.data.drillDown;
    assert.equal(sales.totals.unfilteredOriginalSales, fin.sales.originalSales);
    assert.equal(sales.totals.unfilteredCreditNotes, fin.sales.creditNotesAndCancellations);
    assert.equal(sales.totals.unfilteredNetSales, fin.sales.netSales);
    assert.equal(sales.totals.unfilteredNetSales, "105000.00");
    assert.equal(sales.rows.length, 2);

    // Search filters filteredNetSales while preserving unfilteredNetSales
    const filteredSales = await apiGet(`/api/reports/financial/drill-down/sales?preset=specific_date&date=2026-08-10&search=STG4-CRN-${suffix}`);
    assert.equal(filteredSales.body.data.drillDown.pagination.totalItems, 1);
    assert.equal(filteredSales.body.data.drillDown.totals.filteredNetSales, "-15000.00");
    assert.equal(filteredSales.body.data.drillDown.totals.unfilteredNetSales, "105000.00");

    // 2. Receipts drill-down (80k same-period + 10k prev-invoice - 2k reversal on Aug01 payment - 1k cash refund = 87k)
    const recRes = await apiGet("/api/reports/financial/drill-down/receipts?preset=specific_date&date=2026-08-10");
    assert.equal(recRes.status, 200);
    const rec = recRes.body.data.drillDown;
    assert.equal(rec.totals.unfilteredGrossReceipts, fin.receipts.grossReceipts);
    assert.equal(rec.totals.unfilteredSamePeriodCollections, fin.receipts.samePeriodCollections);
    assert.equal(rec.totals.unfilteredPreviousInvoiceCollections, fin.receipts.previousInvoiceCollections);
    assert.equal(rec.totals.unfilteredEntryReversals, fin.receipts.entryReversals);
    assert.equal(rec.totals.unfilteredCashRefunds, fin.receipts.cashRefunds);
    assert.equal(rec.totals.unfilteredNetEffectiveReceipts, fin.receipts.netEffectiveReceipts);
    assert.equal(rec.totals.unfilteredNetEffectiveReceipts, "87000.00");

    // 3. Outstanding drill-down (period_invoices, overall_current, historical_as_of)
    const outPeriod = await apiGet("/api/reports/financial/drill-down/outstanding?preset=specific_date&date=2026-08-10&mode=period_invoices");
    assert.equal(outPeriod.body.data.drillDown.totals.unfilteredTotal, fin.outstanding.periodInvoicesOutstanding);

    const outOverall = await apiGet("/api/reports/financial/drill-down/outstanding?preset=specific_date&date=2026-08-10&mode=overall_current");
    assert.equal(outOverall.body.data.drillDown.totals.unfilteredTotal, fin.outstanding.overallCurrentOutstanding);

    const outHist = await apiGet("/api/reports/financial/drill-down/outstanding?preset=specific_date&date=2026-08-10&mode=historical_as_of");
    assert.equal(outHist.body.data.drillDown.available, true);
    assert.equal(outHist.body.data.drillDown.totals.unfilteredTotal, fin.outstanding.historicalAsOfOutstanding.total);

    // 4. Expenses drill-down (5000 FUEL + 2000 Advance + 4500 adjusted Salary = 11500)
    const expRes = await apiGet("/api/reports/financial/drill-down/expenses?preset=specific_date&date=2026-08-10");
    assert.equal(expRes.status, 200);
    const exp = expRes.body.data.drillDown;
    assert.equal(exp.totals.unfilteredTotalCashExpenses, fin.expenses.totalCashExpenses);
    assert.equal(exp.totals.unfilteredTotalCashExpenses, "11500.00");
    const salRow = exp.rows.find((r: { eventType: string }) => r.eventType === "SALARY_PAYMENT");
    assert.equal(salRow.amount, "4500.00");
    assert.equal(salRow.originalAmount, "6000.00");
    assert.equal(salRow.hasAdjustment, true);

    // 5. Cash Flow drill-down (87000 - 11500 = 75500, sum(rows.signedAmount) === netCashFlow)
    const cfRes = await apiGet("/api/reports/financial/drill-down/cash-flow?preset=specific_date&date=2026-08-10&pageSize=100");
    assert.equal(cfRes.status, 200);
    const cf = cfRes.body.data.drillDown;
    assert.equal(cf.breakdown.netCashFlow, fin.cashFlow.netCashFlow);
    assert.equal(cf.breakdown.netCashFlow, "75500.00");
    const sumSigned = sumDecimals(cf.rows.map((r: { signedAmount: string }) => r.signedAmount));
    assert.equal(sumSigned, cf.breakdown.netCashFlow);

    // 6. Trends endpoint (daily for 2026-08-01..2026-08-10, monthly for all_time)
    const trDaily = await apiGet("/api/reports/financial/trends?preset=custom&dateFrom=2026-08-01&dateTo=2026-08-10");
    assert.equal(trDaily.status, 200);
    assert.equal(trDaily.body.data.trends.granularity, "daily");
    assert.equal(trDaily.body.data.trends.points.length, 10);

    const trAll = await apiGet("/api/reports/financial/trends?preset=all_time");
    assert.equal(trAll.status, 200);
    assert.equal(trAll.body.data.trends.granularity, "monthly");
  });
});
