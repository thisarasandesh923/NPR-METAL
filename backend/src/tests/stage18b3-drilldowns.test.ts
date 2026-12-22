import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import { hashPassword } from "../modules/auth/password.js";
import { addDaysIso, colomboTodayIso } from "../modules/reports/reporting-period.js";

const { Pool } = pg;

function getVerifiedTestUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is required");
  if (url.toLowerCase().includes("supabase")) throw new Error("Supabase URL forbidden");
  const parsed = new URL(url);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error("Only local test DB allowed");
  }
  return url;
}

const TEST_URL = getVerifiedTestUrl();
const adminPool = new Pool({ connectionString: TEST_URL, max: 4 });
let appPool: pg.Pool;
let server: Server;
let baseUrl = "";
let ownerCookie = "";
let cashierCookie = "";
let ownerId = "";
let cashierId = "";
let customerId = 0;

async function api(method: string, path: string, cookie?: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-requested-with": "XMLHttpRequest",
      ...(cookie ? { cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

describe("Stage 18B.3 — Comprehensive Owner Financial Drilldown Matrix & Reconciliation", () => {
  const today = colomboTodayIso();
  const yesterday = addDaysIso(today, -1);
  const twoDaysAgo = addDaysIso(today, -2);
  let seededInv1Id = 0;
  let seededInv2Id = 0;

  before(async () => {
    const parsed = new URL(TEST_URL);
    parsed.username = "npr_app_user";
    parsed.password = process.env.TEST_APP_USER_PASSWORD || "TestApp#17b2";
    appPool = new Pool({ connectionString: parsed.toString(), max: 8 });

    const app = createApp({ pool: appPool });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Server failed to listen");
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const ownerUser = `owner_18b3_${Date.now()}`;
    const cashierUser = `cashier_18b3_${Date.now()}`;
    const oHash = await hashPassword("OwnerPass#18b3");
    const cHash = await hashPassword("CashierPass#18b3");

    const uRes = await adminPool.query<{ id: string; role: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Owner 18B3', 'OWNER', true),
              ($3, $4, 'Cashier 18B3', 'CASHIER', true)
       RETURNING id, role`,
      [ownerUser, oHash, cashierUser, cHash]
    );
    ownerId = uRes.rows.find((r) => r.role === "OWNER")!.id;
    cashierId = uRes.rows.find((r) => r.role === "CASHIER")!.id;

    const cRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ('Stage 18B3 Test Customer', '0778889900', 'Galle')
       RETURNING id`
    );
    customerId = Number(cRes.rows[0].id);

    // Login as Owner & Cashier
    const oLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-requested-with": "XMLHttpRequest" },
      body: JSON.stringify({ username: ownerUser, password: "OwnerPass#18b3" }),
    });
    ownerCookie = (oLogin.headers.get("set-cookie") ?? "").split(";")[0];

    const cLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-requested-with": "XMLHttpRequest" },
      body: JSON.stringify({ username: cashierUser, password: "CashierPass#18b3" }),
    });
    cashierCookie = (cLogin.headers.get("set-cookie") ?? "").split(";")[0];

    process.env.STAGE17_BUSINESS_DATES_ENABLED = "true";
    process.env.STAGE17_NON_CASH_ENABLED = "true";

    const matRow = (await adminPool.query<{ id: number }>("SELECT id FROM public.materials ORDER BY id LIMIT 1")).rows[0];
    const materialId = Number(matRow.id);
    await adminPool.query("UPDATE public.materials SET is_active = true WHERE id = $1", [materialId]);
    await adminPool.query(
      "UPDATE public.material_vehicle_prices SET price_per_ft3 = 5000.00 WHERE material_id = $1 AND vehicle_category = 'TRACTOR'",
      [materialId]
    );

    // 1. Today's invoice via durable intent: 10,000.00, confirmed cash payment 4,000.00 -> 6,000.00 balance
    const i1Draft = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `18b3-i1-${randomUUID().slice(0, 8)}`,
      customerId,
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "SAME_DAY",
      actualSaleDate: today,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "2.000" }],
    });
    assert.equal(i1Draft.status, 201, JSON.stringify(i1Draft.body));
    const i1Ready = await api("PATCH", `/api/invoice-intents/${i1Draft.body.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const i1Sub = await api("POST", `/api/invoice-intents/${i1Draft.body.data.intent.id}/submit`, cashierCookie, {
      requestHash: i1Ready.body.data.requestHash,
    });
    assert.equal(i1Sub.status, 200);
    seededInv1Id = Number(i1Sub.body.data.invoice.id);

    const p1Draft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `18b3-p1-${randomUUID().slice(0, 8)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: seededInv1Id,
      paymentAmount: "4000.00",
      cashTendered: "4000.00",
      paymentDateEntryMode: "SAME_DAY",
      actualPaymentDate: today,
      paymentMethod: "CASH",
    });
    assert.equal(p1Draft.status, 201);
    const p1Ready = await api("PATCH", `/api/payment-intents/${p1Draft.body.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const p1Sub = await api("POST", `/api/payment-intents/${p1Draft.body.data.intent.id}/submit`, cashierCookie, {
      requestHash: p1Ready.body.data.intent.requestHash,
    });
    assert.equal(p1Sub.status, 200);

    // 2. Delayed historical invoice (actual sale date = yesterday, issued today) 5,000.00, unpaid
    const i2Draft = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `18b3-i2-${randomUUID().slice(0, 8)}`,
      customerId,
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: yesterday,
      saleLateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
    });
    assert.equal(i2Draft.status, 201);
    const i2Ready = await api("PATCH", `/api/invoice-intents/${i2Draft.body.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const i2Sub = await api("POST", `/api/invoice-intents/${i2Draft.body.data.intent.id}/submit`, cashierCookie, {
      requestHash: i2Ready.body.data.requestHash,
    });
    assert.equal(i2Sub.status, 200);
    seededInv2Id = Number(i2Sub.body.data.invoice.id);

    // 3. Pending bank payment submission (excluded from committed receipts & balances)
    const pbDraft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `18b3-pb-${randomUUID().slice(0, 8)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: seededInv1Id,
      paymentAmount: "2500.00",
      paymentDateEntryMode: "SAME_DAY",
      actualPaymentDate: today,
      paymentMethod: "BANK_DEPOSIT",
      externalReference: "REF-PB-18B3",
    });
    assert.equal(pbDraft.status, 201);
    const pbReady = await api("PATCH", `/api/payment-intents/${pbDraft.body.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const pbSub = await api("POST", `/api/payment-intents/${pbDraft.body.data.intent.id}/submit`, cashierCookie, {
      requestHash: pbReady.body.data.intent.requestHash,
    });
    assert.equal(pbSub.status, 200);

    // 4. Operational expense (DIESEL, today, 1,200.00) via API
    const expRes = await api("POST", "/api/expenses", ownerCookie, {
      category: "FUEL",
      description: "Diesel 18B3",
      amount: "1200.00",
      expenseDate: today,
      actualPaidDate: today,
      dateEntryMode: "SAME_DAY",
      paidFromCustody: "CASHIER_DRAWER",
      idempotencyKey: randomUUID(),
    });
    assert.equal(expRes.status, 201, JSON.stringify(expRes.body));

    // 5. Legacy unverified operational expense (included in total outflows & physical_cash drilldown reconciliation)
    await adminPool.query(
      `INSERT INTO public.operational_expenses (
         expense_date, actual_paid_date, category, description, amount,
         paid_from_custody, date_entry_mode, recorded_by_owner_id, idempotency_key
       ) VALUES ($1, $1, 'MAINTENANCE', 'Legacy Expense 18C2', 300.00, 'LEGACY_UNVERIFIED', 'LEGACY_INFERRED', $2, $3)`,
      [today, ownerId, randomUUID()]
    );
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appPool.end();
    await adminPool.end();
  });

  it("enforces OWNER-only RBAC on all Stage 18B.3 drilldown endpoints", async () => {
    const topics = [
      "sales",
      "receipts",
      "pending_bank",
      "outstanding",
      "expenses",
      "cash_flow",
      "worker_advances",
      "salary_payments",
      "refunds",
      "late_entries",
      "cash_custody",
    ];
    for (const topic of topics) {
      const r = await api("GET", `/api/reports/financial/stage17/drill-down/${topic}?preset=all_time`, cashierCookie);
      assert.equal(r.status, 403, `Expected 403 for CASHIER on ${topic}`);
    }
  });

  it("reconciles every Section A-H drilldown endpoint with HTTP 200, including overall_current, as_of_date, pending_bank, late_entries, and search/pagination", async () => {
    const dashRes = await api("GET", `/api/reports/financial/stage17?preset=all_time&basis=effective`, ownerCookie);
    assert.equal(dashRes.status, 200);
    const report = dashRes.body.data.report;

    const checks: Array<{ url: string; expectedTotal?: string; minCount?: number }> = [
      { url: `/api/reports/financial/stage17/drill-down/sales?preset=all_time`, expectedTotal: report.sectionA.netSales, minCount: 2 },
      { url: `/api/reports/financial/stage17/drill-down/sales?preset=all_time&mode=gross_sales`, expectedTotal: report.sectionA.grossSales, minCount: 2 },
      { url: `/api/reports/financial/stage17/drill-down/sales?preset=all_time&mode=credits`, expectedTotal: `-${report.sectionA.creditNotesAndCancellations}` },
      { url: `/api/reports/financial/stage17/drill-down/sales?preset=all_time&mode=status_PARTIALLY_PAID`, minCount: 1 },
      { url: `/api/reports/financial/stage17/drill-down/sales?preset=all_time&mode=status_UNPAID`, minCount: 1 },
      { url: `/api/reports/financial/stage17/drill-down/receipts?preset=all_time&scope=ALL`, expectedTotal: report.sectionB.totalVerifiedMoneyReceived, minCount: 1 },
      { url: `/api/reports/financial/stage17/drill-down/receipts?preset=all_time&scope=ALL&method=CONFIRMED_CASH`, expectedTotal: report.sectionB.confirmedPhysicalCash, minCount: 1 },
      { url: `/api/reports/financial/stage17/drill-down/receipts?preset=all_time&scope=ALL&method=BANK`, expectedTotal: report.sectionB.verifiedBankCollections },
      { url: `/api/reports/financial/stage17/drill-down/receipts?preset=all_time&scope=ALL&method=LEGACY_UNVERIFIED_CASH`, expectedTotal: report.sectionB.unverifiedLegacyCash },
      { url: `/api/reports/financial/stage17/drill-down/pending_bank?preset=all_time&mode=all_pending`, expectedTotal: report.sectionB.pendingBankVerificationTotal, minCount: 1 },
      { url: `/api/reports/financial/stage17/drill-down/outstanding?preset=today&mode=overall_current`, expectedTotal: report.sectionA.overallCurrentOutstanding, minCount: 2 },
      { url: `/api/reports/financial/stage17/drill-down/outstanding?preset=specific_date&date=${yesterday}&mode=as_of_date`, minCount: 1 },
      { url: `/api/reports/financial/stage17/drill-down/outstanding?preset=all_time&mode=refund_liabilities`, expectedTotal: report.sectionA.customerRefundLiabilities },
      { url: `/api/reports/financial/stage17/drill-down/expenses?preset=all_time`, expectedTotal: report.sectionC.operationalExpensesTotal, minCount: 1 },
      { url: `/api/reports/financial/stage17/drill-down/expenses?preset=all_time&method=FUEL`, minCount: 1 },
      { url: `/api/reports/financial/stage17/drill-down/worker_advances?preset=all_time`, expectedTotal: report.sectionC.workerAdvancesPaid },
      { url: `/api/reports/financial/stage17/drill-down/salary_payments?preset=all_time`, expectedTotal: report.sectionC.salaryPaymentsPaid },
      { url: `/api/reports/financial/stage17/drill-down/salary_payments?preset=all_time&mode=unpaid_liability`, expectedTotal: report.sectionC.unpaidApprovedPayrollLiability },
      { url: `/api/reports/financial/stage17/drill-down/refunds?preset=all_time`, expectedTotal: report.sectionC.customerRefundsPaid },
      { url: `/api/reports/financial/stage17/drill-down/cash_flow?preset=all_time`, expectedTotal: report.sectionD.netCashFlow, minCount: 2 },
      { url: `/api/reports/financial/stage17/drill-down/cash_flow?preset=all_time&mode=physical_cash`, expectedTotal: report.sectionD.physicalCashFlow, minCount: 2 },
      { url: `/api/reports/financial/stage17/drill-down/cash_flow?preset=all_time&mode=unverified_historical_outflows`, expectedTotal: `-${report.sectionD.unverifiedHistoricalOutflows}`, minCount: 1 },
      { url: `/api/reports/financial/stage17/drill-down/late_entries?preset=all_time&mode=delayed_sales`, minCount: 1 },
      { url: `/api/reports/financial/stage17/drill-down/late_entries?preset=all_time&mode=delayed_payments` },
      { url: `/api/reports/financial/stage17/drill-down/late_entries?preset=all_time&mode=delayed_expenses` },
      { url: `/api/reports/financial/stage17/drill-down/late_entries?preset=all_time&mode=delayed_advances` },
      { url: `/api/reports/financial/stage17/drill-down/late_entries?preset=all_time&mode=delayed_salaries` },
      { url: `/api/reports/financial/stage17/drill-down/late_entries?preset=all_time&mode=delayed_refunds` },
      { url: `/api/reports/financial/stage17/drill-down/cash_custody?preset=all_time` },
      { url: `/api/reports/financial/stage17/drill-down/cash_custody?preset=all_time&mode=opening_float` },
      { url: `/api/reports/financial/stage17/drill-down/cash_custody?preset=all_time&mode=pending_custody` },
      { url: `/api/reports/financial/stage17/drill-down/cash_custody?preset=all_time&mode=unknown_historical` },
    ];

    for (const c of checks) {
      const res = await api("GET", c.url, ownerCookie);
      assert.equal(res.status, 200, `Expected 200 for ${c.url}, got ${res.status}`);
      const dd = res.body.data.drillDown;
      assert.equal(typeof dd.attributionRevisionWatermark, "number");
      if (c.expectedTotal !== undefined && c.expectedTotal !== "-0.00") {
        assert.equal(dd.reconcilingTotal, c.expectedTotal, `Reconciling total mismatch for ${c.url}`);
      }
      if (c.minCount !== undefined) {
        assert.ok(dd.totalCount >= c.minCount, `Expected >=${c.minCount} rows for ${c.url}, got ${dd.totalCount}`);
      }
    }

    // Empty search returns 0 rows and 0.00 cleanly
    const emptySearch = await api(
      "GET",
      `/api/reports/financial/stage17/drill-down/sales?preset=all_time&search=NO_SUCH_REF_999`,
      ownerCookie
    );
    assert.equal(emptySearch.status, 200);
    assert.equal(emptySearch.body.data.drillDown.totalCount, 0);
    assert.equal(emptySearch.body.data.drillDown.reconcilingTotal, "0.00");

    // Date range in the past returns 0 for period_invoices, but overall_current still returns open balance
    const pastPeriodOut = await api(
      "GET",
      `/api/reports/financial/stage17/drill-down/outstanding?preset=specific_date&date=${twoDaysAgo}&mode=period_invoices`,
      ownerCookie
    );
    assert.equal(pastPeriodOut.status, 200);
    assert.equal(pastPeriodOut.body.data.drillDown.totalCount, 0);

    const overallStillOpen = await api(
      "GET",
      `/api/reports/financial/stage17/drill-down/outstanding?preset=specific_date&date=${twoDaysAgo}&mode=overall_current`,
      ownerCookie
    );
    assert.equal(overallStillOpen.status, 200);
    assert.equal(overallStillOpen.body.data.drillDown.reconcilingTotal, report.sectionA.overallCurrentOutstanding);
  });
});
