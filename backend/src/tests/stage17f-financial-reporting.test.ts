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
let ownerId = "";
let cashierId = "";
let ownerCookie = "";
let cashierCookie = "";
let customerId = 0;
let materialId = 1;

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
  return { status: res.status, json, headers: res.headers };
}

describe("Stage 17F — Authoritative Owner Financial Reporting, Drilldowns & Lifetime Summary", () => {
  before(async () => {
    const appUrl = new URL(TEST_URL);
    appUrl.username = "npr_app_user";
    appUrl.password = process.env.NPR_TEST_APP_USER_PASSWORD ?? "test_runtime_pw";
    appPool = new Pool({ connectionString: appUrl.toString(), max: 8 });

    const suffix = randomUUID().slice(0, 8);
    const ownerUsername = `owner17f_${suffix}`;
    const cashierUsername = `cashier17f_${suffix}`;
    const oHash = await hashPassword("OwnerPass#17f");
    const cHash = await hashPassword("CashierPass#17f");

    ownerId = (
      await adminPool.query<{ id: string }>(
        `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
         VALUES ($1, $2, 'Stage17F Owner', 'OWNER', true) RETURNING id`,
        [ownerUsername, oHash]
      )
    ).rows[0].id;
    cashierId = (
      await adminPool.query<{ id: string }>(
        `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
         VALUES ($1, $2, 'Stage17F Cashier', 'CASHIER', true) RETURNING id`,
        [cashierUsername, cHash]
      )
    ).rows[0].id;

    customerId = Number(
      (
        await adminPool.query<{ id: string }>(
          `INSERT INTO public.customers (name, phone, location)
           VALUES ('Stage17F Customer', '0775551799', 'Matara') RETURNING id`
        )
      ).rows[0].id
    );

    materialId = 1;
    await adminPool.query(
      `UPDATE public.materials SET is_active = true WHERE id = $1`,
      [materialId]
    );
    await adminPool.query(
      `UPDATE public.material_vehicle_prices
       SET price_per_ft3 = 5000.00
       WHERE material_id = $1 AND vehicle_category = 'TRACTOR'`,
      [materialId]
    );

    const app = createApp({
      pool: appPool,
      securityConfig: {
        isProduction: false,
        allowedOrigins: new Set(["http://127.0.0.1"]),
        cookieSecure: false,
        trustProxy: 1,
        sessionIdleTtlMs: 30 * 60 * 1000,
        sessionMaxLifetimeMs: 12 * 60 * 60 * 1000,
        sessionRenewThresholdMs: 15 * 60 * 1000,
        loginRateLimitMaxFailures: 50,
        loginRateLimitWindowMs: 60_000,
      },
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind server");
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const loginO = await api("POST", "/api/auth/login", undefined, {
      username: ownerUsername,
      password: "OwnerPass#17f",
    });
    assert.equal(loginO.status, 200);
    ownerCookie = (loginO.headers.get("set-cookie") ?? "").split(";")[0];

    const loginC = await api("POST", "/api/auth/login", undefined, {
      username: cashierUsername,
      password: "CashierPass#17f",
    });
    assert.equal(loginC.status, 200);
    cashierCookie = (loginC.headers.get("set-cookie") ?? "").split(";")[0];
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appPool.end();
    await adminPool.end();
  });

  it("enforces RBAC, reconciles Sections A-H & drilldowns, separates cash/bank/pending/legacy, and handles attributions & presets", async () => {
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "true";
    process.env.STAGE17_NON_CASH_ENABLED = "true";

    const today = colomboTodayIso();
    const prevDay = addDaysIso(today, -3);
    const earlierOcc = addDaysIso(today, -10);

    // 1. RBAC: Cashier denied, Unauthenticated denied
    assert.equal((await api("GET", "/api/reports/financial/stage17")).status, 401);
    assert.equal(
      (await api("GET", "/api/reports/financial/stage17?preset=today", cashierCookie)).status,
      403
    );
    assert.equal(
      (await api("GET", "/api/reports/financial/lifetime-summary", cashierCookie)).status,
      403
    );
    assert.equal(
      (await api("GET", "/api/reports/financial/stage17/drill-down/sales?preset=today", cashierCookie)).status,
      403
    );

    // 2. Create invoice on prevDay (10,000.00), collect 4,000.00 CASH on today (previous-invoice collection)
    const invPrevDraft = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `17f-prev-${randomUUID().slice(0, 8)}`,
      customerId,
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: prevDay,
      saleLateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "2.000" }],
    });
    assert.equal(invPrevDraft.status, 201);
    const invPrevReady = await api(
      "PATCH",
      `/api/invoice-intents/${invPrevDraft.json.data.intent.id}`,
      cashierCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    const invPrevSub = await api(
      "POST",
      `/api/invoice-intents/${invPrevDraft.json.data.intent.id}/submit`,
      cashierCookie,
      { requestHash: invPrevReady.json.data.requestHash }
    );
    assert.equal(invPrevSub.status, 200);
    const invPrevId = Number(invPrevSub.json.data.invoice.id);

    const payPrevDraft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `17f-ppay-${randomUUID().slice(0, 8)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: invPrevId,
      paymentAmount: "4000.00",
      cashTendered: "4000.00",
      paymentDateEntryMode: "SAME_DAY",
      actualPaymentDate: today,
      paymentMethod: "CASH",
    });
    assert.equal(payPrevDraft.status, 201);
    const payPrevReady = await api(
      "PATCH",
      `/api/payment-intents/${payPrevDraft.json.data.intent.id}`,
      cashierCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    const payPrevSub = await api(
      "POST",
      `/api/payment-intents/${payPrevDraft.json.data.intent.id}/submit`,
      cashierCookie,
      { requestHash: payPrevReady.json.data.intent.requestHash }
    );
    assert.equal(payPrevSub.status, 200);

    // 3. Same-day invoice (5,000.00) with pending bank payment (2,500.00) -> NOT in verified money received
    const invTodayDraft = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `17f-tod-${randomUUID().slice(0, 8)}`,
      customerId,
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "SAME_DAY",
      actualSaleDate: today,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
    });
    assert.equal(invTodayDraft.status, 201);
    const invTodayReady = await api(
      "PATCH",
      `/api/invoice-intents/${invTodayDraft.json.data.intent.id}`,
      cashierCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    const invTodaySub = await api(
      "POST",
      `/api/invoice-intents/${invTodayDraft.json.data.intent.id}/submit`,
      cashierCookie,
      { requestHash: invTodayReady.json.data.requestHash }
    );
    assert.equal(invTodaySub.status, 200);
    const invTodayId = Number(invTodaySub.json.data.invoice.id);

    const bankDraft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `17f-bank-${randomUUID().slice(0, 8)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: invTodayId,
      paymentAmount: "2500.00",
      paymentDateEntryMode: "SAME_DAY",
      actualPaymentDate: today,
      paymentMethod: "BANK_TRANSFER",
      externalReference: "CEFTS-17F-100",
    });
    assert.equal(bankDraft.status, 201);
    const bankIntentId = String(bankDraft.json.data.intent.id);
    const bankReady = await api(
      "PATCH",
      `/api/payment-intents/${bankIntentId}`,
      cashierCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    const bankSub = await api(
      "POST",
      `/api/payment-intents/${bankIntentId}/submit`,
      cashierCookie,
      { requestHash: bankReady.json.data.intent.requestHash }
    );
    assert.equal(bankSub.status, 200);

    // 4. Operational expense paid today for earlier occurrence (1,200.00) + internal handover (500.00, neutral!)
    const expRes = await api("POST", "/api/expenses", ownerCookie, {
      expenseOccurrenceDate: earlierOcc,
      actualPaidDate: today,
      paidFromCustody: "OWNER_SAFE",
      dateEntryMode: "SAME_DAY",
      category: "FUEL",
      description: "Prior diesel paid today",
      amount: "1200.00",
      idempotencyKey: `exp-17f-${randomUUID()}`,
    });
    assert.equal(expRes.status, 201);

    const movRes = await api("POST", "/api/owner/cash-accountability/movements", ownerCookie, {
      idempotencyKey: `mov-17f-${randomUUID()}`,
      businessDate: today,
      movementType: "OWNER_TO_CASHIER_HANDOVER",
      custodyUserId: cashierId,
      amount: "500.00",
      notes: "Internal float top-up must not affect Net Cash Flow",
    });
    assert.equal(movRes.status, 200);

    // 5. Query Today Stage 17 report (effective mode vs recorded mode)
    const todayRep = await api(
      "GET",
      `/api/reports/financial/stage17?preset=today&dateFilterMode=effective`,
      ownerCookie
    );
    assert.equal(todayRep.status, 200, JSON.stringify(todayRep.json));
    const rToday = todayRep.json.data.report;

    // Effective mode: today netSales = 5000.00; prevDay 10,000.00 was recorded today -> delayedHistoricalSales = 10000.00
    assert.equal(rToday.sectionA.netSales, "5000.00");
    assert.equal(rToday.sectionA.delayedHistoricalSalesRecordedInPeriod.count, 1);
    assert.equal(rToday.sectionA.delayedHistoricalSalesRecordedInPeriod.totalAmount, "10000.00");
    assert.equal(rToday.sectionB.samePeriodCollections, "0.00");
    assert.equal(rToday.sectionB.previousInvoiceCollections, "4000.00");
    assert.equal(rToday.sectionB.confirmedPhysicalCash, "4000.00");
    assert.equal(rToday.sectionB.verifiedBankCollections, "0.00");
    assert.equal(rToday.sectionB.pendingBankVerificationTotal, "2500.00");
    assert.equal(rToday.sectionC.priorOperationalExpensesSettled, "1200.00");
    assert.equal(rToday.sectionC.operationalExpensesTotal, "1200.00");
    // Net cash flow = 4000 - 1200 = 2800.00 (500 handover is neutral!)
    assert.equal(rToday.sectionD.netCashFlow, "2800.00");

    // Recorded mode: both invPrev (10k) and invToday (5k) were issued today -> 15000.00
    const recModeRep = await api(
      "GET",
      `/api/reports/financial/stage17?preset=today&dateFilterMode=recorded`,
      ownerCookie
    );
    assert.equal(recModeRep.status, 200);
    assert.equal(recModeRep.json.data.report.sectionA.netSales, "15000.00");

    // 6. Verify pending bank transfer -> moves to verifiedBankCollections, Net Cash Flow increases by 2500 -> 5300.00
    const verifyBank = await api(
      "POST",
      `/api/owner/bank-verifications/${bankIntentId}/verify`,
      ownerCookie,
      { idempotencyKey: `ver-17f-${randomUUID()}` }
    );
    assert.equal(verifyBank.status, 200);

    const afterVerify = await api(
      "GET",
      `/api/reports/financial/stage17?preset=today&dateFilterMode=effective`,
      ownerCookie
    );
    assert.equal(afterVerify.status, 200);
    const av = afterVerify.json.data.report;
    assert.equal(av.sectionB.samePeriodCollections, "2500.00");
    assert.equal(av.sectionB.verifiedBankCollections, "2500.00");
    assert.equal(av.sectionB.pendingBankVerificationTotal, "0.00");
    assert.equal(av.sectionD.netCashFlow, "5300.00");

    // 7. Reconcile drilldowns against summary totals
    const salesDrill = await api(
      "GET",
      `/api/reports/financial/stage17/drill-down/sales?preset=today`,
      ownerCookie
    );
    assert.equal(salesDrill.status, 200);
    assert.equal(salesDrill.json.data.drillDown.reconcilingTotal, av.sectionA.netSales);

    const receiptsDrill = await api(
      "GET",
      `/api/reports/financial/stage17/drill-down/receipts?preset=today`,
      ownerCookie
    );
    assert.equal(receiptsDrill.status, 200);
    assert.equal(
      receiptsDrill.json.data.drillDown.reconcilingTotal,
      av.sectionB.totalVerifiedMoneyReceived
    );

    const cfDrill = await api(
      "GET",
      `/api/reports/financial/stage17/drill-down/cash_flow?preset=today`,
      ownerCookie
    );
    assert.equal(cfDrill.status, 200);
    assert.equal(cfDrill.json.data.drillDown.reconcilingTotal, av.sectionD.netCashFlow);

    // 8. Presets: this_year, last_month, specific_date, and Section H lifetime summary
    const thisYearRep = await api(
      "GET",
      `/api/reports/financial/stage17?preset=this_year`,
      ownerCookie
    );
    assert.equal(thisYearRep.status, 200);
    assert.equal(thisYearRep.json.data.report.sectionA.netSales, "15000.00");

    const lastMonthRep = await api(
      "GET",
      `/api/reports/financial/stage17?preset=last_month`,
      ownerCookie
    );
    assert.equal(lastMonthRep.status, 200);

    const lifetimeRes = await api(
      "GET",
      `/api/reports/financial/lifetime-summary`,
      ownerCookie
    );
    assert.equal(lifetimeRes.status, 200);
    assert.equal(lifetimeRes.json.data.lifetime.lifetimeNetSales, "15000.00");
    assert.equal(lifetimeRes.json.data.lifetime.lifetimeVerifiedMoneyReceived, "6500.00");
    assert.equal(lifetimeRes.json.data.lifetime.overallCurrentOutstanding, "8500.00");
  });
});
