import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { hashPassword } from "../modules/auth/password.js";
import { formatScaledDecimal } from "../utils/money.js";
import { addDecimals, decimalToCents, subtractDecimals } from "../modules/reports/money.js";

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
  const approvedPort = process.env.NPR_TEST_APPROVED_PORT?.trim() || "55432";
  if (parsed.port !== approvedPort || parsed.pathname !== "/npr_test_db") {
    throw new Error(
      `SAFETY ABORT: Target must be 127.0.0.1:${approvedPort}/npr_test_db.`
    );
  }
  return testUrl;
}

const TEST_URL = getVerifiedLocalTestUrl();
const adminPool = new Pool({ connectionString: TEST_URL, max: 6 });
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

function colomboTodayIso(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  const d = parts.find((p) => p.type === "day")!.value;
  return `${y}-${m}-${d}`;
}

describe("Stage 09 — Owner-Controlled Financial Corrections (PG 17 + npr_app_user)", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `s09_owner_${suffix}`;
  const cashierUsername = `s09_cashier_${suffix}`;
  const pwd = "Stage09CorrectionPwd!2026";
  const appPwd = process.env.TEST_APP_USER_PASSWORD?.trim() || "npr_app_local_test";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let ownerUserId = "";
  let cashierUserId = "";
  let materialId = 0;
  let workerId = 0;

  async function api(
    cookie: string,
    method: string,
    path: string,
    body?: unknown
  ): Promise<{ status: number; json: any; headers: Headers }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        "X-Requested-With": "XMLHttpRequest",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  }

  async function createTestCustomer(tag: string): Promise<number> {
    const res = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, $2, 'Colombo Yard')
       RETURNING id`,
      [
        `S09 Cust ${tag} ${suffix}`,
        `077${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`,
      ]
    );
    return Number(res.rows[0].id);
  }

  async function issueFixedAmountInvoice(params: {
    cookie: string;
    customerId: number;
    targetTotalLkr: string;
    initialPaymentAmount?: string;
    initialCashTendered?: string;
    replacesInvoiceId?: number;
  }): Promise<any> {
    const matRes = await adminPool.query<{ price_per_ft3: string }>(
      `SELECT price_per_ft3::text
       FROM public.material_vehicle_prices
       WHERE material_id = $1 AND vehicle_category = 'TRACTOR'
       LIMIT 1`,
      [materialId]
    );
    const unitPriceCents = decimalToCents(matRes.rows[0].price_per_ft3);
    const targetCents = decimalToCents(params.targetTotalLkr);
    const transportCents = targetCents - unitPriceCents;
    assert.ok(
      transportCents >= 0n,
      `Target ${params.targetTotalLkr} must cover 1.000 ft3 unit price`
    );
    const transportStr = formatScaledDecimal(transportCents, 2);

    const key = `s09-inv-${randomUUID()}`;
    const createRes = await api(params.cookie, "POST", "/api/invoice-intents", {
      customerId: params.customerId,
      items: [
        {
          materialId,
          quantity: "1.000",
          vehicleCategory: "TRACTOR",
          pricingUnit: "FT3",
        },
      ],
      hasTransport: transportCents > 0n,
      transportFee: transportStr,
      initialPaymentAmount: params.initialPaymentAmount ?? "0.00",
      ...(params.initialCashTendered
        ? { initialCashTendered: params.initialCashTendered }
        : {}),
      ...(params.replacesInvoiceId !== undefined
        ? { replacesInvoiceId: params.replacesInvoiceId }
        : {}),
      clientIntentKey: key,
    });
    assert.equal(
      createRes.status,
      201,
      `Failed creating intent: ${JSON.stringify(createRes.json)}`
    );
    const draftIntent = createRes.json.data.intent;

    const readyRes = await api(
      params.cookie,
      "PATCH",
      `/api/invoice-intents/${draftIntent.id}`,
      {
        expectedRevision: draftIntent.revision,
        confirmReady: true,
      }
    );
    assert.equal(readyRes.status, 200);
    const readyIntent = readyRes.json.data;

    const subRes = await api(
      params.cookie,
      "POST",
      `/api/invoice-intents/${readyIntent.id}/submit`,
      { requestHash: readyIntent.requestHash }
    );
    assert.equal(subRes.status, 200);
    return subRes.json.data.invoice;
  }

  before(async () => {
    const parsed = new URL(TEST_URL);
    const appUserUrl = `postgresql://npr_app_user:${appPwd}@${parsed.hostname}:${parsed.port}${parsed.pathname}`;
    appUserPool = new Pool({ connectionString: appUserUrl, max: 10 });

    const ownerHash = await hashPassword(pwd);
    const cashierHash = await hashPassword(pwd);

    const oRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage09 Owner', 'OWNER', true)
       RETURNING id`,
      [ownerUsername, ownerHash]
    );
    ownerUserId = oRes.rows[0].id;

    const cRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage09 Cashier', 'CASHIER', true)
       RETURNING id`,
      [cashierUsername, cashierHash]
    );
    cashierUserId = cRes.rows[0].id;

    const matRes = await adminPool.query<{ id: number }>(
      `SELECT m.id
       FROM public.materials m
       JOIN public.material_vehicle_prices mvp
         ON mvp.material_id = m.id AND mvp.vehicle_category = 'TRACTOR'
       WHERE m.is_active = true
         AND COALESCE(m.pricing_type, 'VARIABLE') = 'VARIABLE'
         AND mvp.price_per_ft3 IS NOT NULL
         AND mvp.price_per_ft3 <= 10000.00
       ORDER BY m.id ASC
       LIMIT 1`
    );
    assert.ok(matRes.rows[0], "Expected an active VARIABLE material");
    materialId = Number(matRes.rows[0].id);

    const wRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.workers (worker_code, full_name, phone, designation, employment_status, created_by_user_id)
       VALUES ($1, $2, '0779090909', 'Loader Operator', 'ACTIVE', $3)
       RETURNING id`,
      [`W09-${suffix}`, `Worker Stage09 ${suffix}`, ownerUserId]
    );
    workerId = Number(wRes.rows[0].id);

    const app = createApp({ pool: appUserPool, securityConfig: buildConfig() });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginOwner = await api("", "POST", "/api/auth/login", {
      username: ownerUsername,
      password: pwd,
    });
    assert.equal(loginOwner.status, 200);
    ownerCookie = extractCookie(loginOwner.headers.get("set-cookie"));

    const loginCashier = await api("", "POST", "/api/auth/login", {
      username: cashierUsername,
      password: pwd,
    });
    assert.equal(loginCashier.status, 200);
    cashierCookie = extractCookie(loginCashier.headers.get("set-cookie"));
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await appUserPool?.end();
    await adminPool.end();
  });

  it("1. Invoice cancellation (unpaid + partial), RBAC, linked 1:1 replacement, duplicate rejection & failed replacement recovery", async () => {
    const custId = await createTestCustomer("inv-cancel");

    // Unpaid invoice Rs. 20,000
    const unpaidInv = await issueFixedAmountInvoice({
      cookie: cashierCookie,
      customerId: custId,
      targetTotalLkr: "20000.00",
    });

    // Cashier forbidden from cancelling invoice
    const cashierCancelRes = await api(
      cashierCookie,
      "POST",
      `/api/invoices/${unpaidInv.id}/cancel`,
      {
        reason: "Cashier unauthorized cancel attempt",
        excessCashResolution: "NONE",
        idempotencyKey: `s09-cashier-cancel-${suffix}`,
      }
    );
    assert.equal(cashierCancelRes.status, 403);

    // Owner cancels unpaid invoice cleanly
    const cancelUnpaidRes = await api(
      ownerCookie,
      "POST",
      `/api/invoices/${unpaidInv.id}/cancel`,
      {
        reason: "Wrong delivery quantity issued by clerk",
        excessCashResolution: "NONE",
        idempotencyKey: `s09-cancel-unpaid-${suffix}`,
      }
    );
    assert.equal(cancelUnpaidRes.status, 200);
    assert.equal(cancelUnpaidRes.json.data.invoice.invoiceStatus, "CANCELLED");
    assert.equal(cancelUnpaidRes.json.data.creditNote.excessCashResolution, "NONE");
    assert.equal(cancelUnpaidRes.json.data.creditNote.creditAmount, "20000.00");

    // Duplicate cancellation on already cancelled invoice is rejected (new key)
    const dupCancelRes = await api(
      ownerCookie,
      "POST",
      `/api/invoices/${unpaidInv.id}/cancel`,
      {
        reason: "Duplicate cancellation attempt",
        excessCashResolution: "NONE",
        idempotencyKey: `s09-cancel-dup-${suffix}`,
      }
    );
    assert.equal(dupCancelRes.status, 409);

    // Failed replacement intent (e.g. cancelled before submission) leaves original cancelled invoice cleanly recoverable
    const failedReplIntentRes = await api(
      ownerCookie,
      "POST",
      "/api/invoice-intents",
      {
        customerId: custId,
        items: [{ materialId, quantity: "1.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "0.00",
        replacesInvoiceId: unpaidInv.id,
        clientIntentKey: `s09-repl-fail-${suffix}`,
      }
    );
    assert.equal(failedReplIntentRes.status, 201);
    const abortIntent = failedReplIntentRes.json.data.intent;
    const cancelAbortRes = await api(
      ownerCookie,
      "POST",
      `/api/invoice-intents/${abortIntent.id}/cancel`,
      { reason: "Aborted replacement draft due to typo" }
    );
    assert.equal(cancelAbortRes.status, 200);

    // Cashier forbidden from initiating linked replacement invoice
    const cashierReplRes = await api(cashierCookie, "POST", "/api/invoice-intents", {
      customerId: custId,
      items: [{ materialId, quantity: "1.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "0.00",
      replacesInvoiceId: unpaidInv.id,
      clientIntentKey: `s09-cashier-repl-${suffix}`,
    });
    assert.equal(cashierReplRes.status, 403);

    // Valid Owner linked replacement succeeds
    const replInv = await issueFixedAmountInvoice({
      cookie: ownerCookie,
      customerId: custId,
      targetTotalLkr: "25000.00",
      replacesInvoiceId: unpaidInv.id,
    });
    assert.equal(replInv.replacedFromInvoiceId, unpaidInv.id);
    assert.equal(replInv.replacedFromInvoiceNumber, unpaidInv.invoiceNumber);
    assert.notEqual(replInv.invoiceNumber, unpaidInv.invoiceNumber);

    // Reload original cancelled invoice -> shows replacedBy link
    const origDetailRes = await api(ownerCookie, "GET", `/api/invoices/${unpaidInv.id}`);
    assert.equal(origDetailRes.status, 200);
    assert.equal(origDetailRes.json.data.invoice.replacedByInvoiceId, replInv.id);
    assert.equal(origDetailRes.json.data.invoice.replacedByInvoiceNumber, replInv.invoiceNumber);

    // Duplicate second replacement on same cancelled invoice rejected (409)
    const dupReplRes = await api(ownerCookie, "POST", "/api/invoice-intents", {
      customerId: custId,
      items: [{ materialId, quantity: "1.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "0.00",
      replacesInvoiceId: unpaidInv.id,
      clientIntentKey: `s09-repl-dup-${suffix}`,
    });
    assert.equal(dupReplRes.status, 409);

    // Partially paid invoice cancellation requires PENDING_CUSTOMER_REFUND and never transfers payment to replacement
    const partialInv = await issueFixedAmountInvoice({
      cookie: cashierCookie,
      customerId: custId,
      targetTotalLkr: "30000.00",
      initialPaymentAmount: "10000.00",
    });
    const wrongNoneCancel = await api(
      ownerCookie,
      "POST",
      `/api/invoices/${partialInv.id}/cancel`,
      {
        reason: "Attempt cancelling paid invoice with NONE",
        excessCashResolution: "NONE",
        idempotencyKey: `s09-cancel-none-${suffix}`,
      }
    );
    assert.equal(wrongNoneCancel.status, 400);

    const cancelPartialRes = await api(
      ownerCookie,
      "POST",
      `/api/invoices/${partialInv.id}/cancel`,
      {
        reason: "Cancelled partially paid order cleanly",
        excessCashResolution: "PENDING_CUSTOMER_REFUND",
        idempotencyKey: `s09-cancel-part-${suffix}`,
      }
    );
    assert.equal(cancelPartialRes.status, 200);
    assert.equal(cancelPartialRes.json.data.invoice.refundDueToCustomer, "10000.00");
  });

  it("2. Financial Example B: Bookkeeping ENTRY_REVERSAL updates balance without recording cash refund and keeps receipt immutable", async () => {
    const custId = await createTestCustomer("example-b");
    const inv = await issueFixedAmountInvoice({
      cookie: cashierCookie,
      customerId: custId,
      targetTotalLkr: "50000.00",
      initialPaymentAmount: "30000.00",
    });
    const paymentId = inv.payments[0].id;
    const receiptNo = inv.payments[0].receiptNumber;

    const beforeRepRes = await api(
      ownerCookie,
      "GET",
      "/api/reports/financial?preset=today"
    );
    const beforeRep = beforeRepRes.json.data.financial;

    // Reverse Rs. 5,000 erroneous entry
    const revKey = `s09-exb-rev-${suffix}`;
    const revRes = await api(ownerCookie, "POST", `/api/payments/${paymentId}/adjust`, {
      adjustmentType: "ENTRY_REVERSAL",
      amount: "5000.00",
      reason: "Cashier mistyped Rs. 30,000 instead of Rs. 25,000 cash received",
      idempotencyKey: revKey,
    });
    assert.equal(revRes.status, 201);
    assert.equal(revRes.json.data.replayed, false);
    assert.equal(revRes.json.data.invoice.paidAmount, "25000.00");
    assert.equal(revRes.json.data.invoice.balanceDue, "25000.00");

    // Original receipt stays immutable (amount still 30000.00) with adjustment history attached
    const receiptRes = await api(ownerCookie, "GET", `/api/payments/${paymentId}/receipt`);
    assert.equal(receiptRes.status, 200);
    assert.equal(receiptRes.json.data.receipt.receiptNumber, receiptNo);
    assert.equal(receiptRes.json.data.receipt.amountReceived, "30000.00");
    assert.equal(receiptRes.json.data.receipt.totalAdjustedAmount, "5000.00");

    // Financial report delta shows entryReversals +5000.00 and cashRefunds +0.00
    const afterRepRes = await api(
      ownerCookie,
      "GET",
      "/api/reports/financial?preset=today"
    );
    const afterRep = afterRepRes.json.data.financial;
    assert.equal(
      subtractDecimals(afterRep.receipts.entryReversals, beforeRep.receipts.entryReversals),
      "5000.00"
    );
    assert.equal(
      subtractDecimals(afterRep.receipts.cashRefunds, beforeRep.receipts.cashRefunds),
      "0.00"
    );

    // Permanent idempotency replay AFTER deleting transient idempotency_records entry
    await adminPool.query(
      `DELETE FROM public.idempotency_records WHERE idempotency_key = $1`,
      [revKey]
    );
    const permReplayRes = await api(
      ownerCookie,
      "POST",
      `/api/payments/${paymentId}/adjust`,
      {
        adjustmentType: "ENTRY_REVERSAL",
        amount: "5000.00",
        reason: "Cashier mistyped Rs. 30,000 instead of Rs. 25,000 cash received",
        idempotencyKey: revKey,
      }
    );
    assert.equal(permReplayRes.status, 201);
    assert.equal(permReplayRes.json.data.replayed, true);
    assert.equal(permReplayRes.json.data.invoice.balanceDue, "25000.00");

    // Mismatched payload with same idempotency key returns 409 Conflict
    const conflictRes = await api(
      ownerCookie,
      "POST",
      `/api/payments/${paymentId}/adjust`,
      {
        adjustmentType: "ENTRY_REVERSAL",
        amount: "6000.00",
        reason: "Cashier mistyped Rs. 30,000 instead of Rs. 25,000 cash received",
        idempotencyKey: revKey,
      }
    );
    assert.equal(conflictRes.status, 409);
  });

  it("3. Financial Example C: Cancelled fully-paid invoice preserves refund liability until actual CASH_REFUND + bounds + concurrency", async () => {
    const custId = await createTestCustomer("example-c");
    const inv = await issueFixedAmountInvoice({
      cookie: cashierCookie,
      customerId: custId,
      targetTotalLkr: "50000.00",
      initialPaymentAmount: "50000.00",
    });
    const paymentId = inv.payments[0].id;

    // 1. Cancel fully paid invoice
    const beforeCancelRep = (
      await api(ownerCookie, "GET", "/api/reports/financial?preset=today")
    ).json.data.financial;

    const cancelRes = await api(ownerCookie, "POST", `/api/invoices/${inv.id}/cancel`, {
      reason: "Order cancelled in full before vehicle dispatch",
      excessCashResolution: "PENDING_CUSTOMER_REFUND",
      idempotencyKey: `s09-exc-cancel-${suffix}`,
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.data.invoice.refundDueToCustomer, "50000.00");
    assert.equal(cancelRes.json.data.invoice.paymentStatus, "REFUND_DUE");

    // Cash Flow & Cash Refunds remain untouched until actual cash refund happens
    const afterCancelRep = (
      await api(ownerCookie, "GET", "/api/reports/financial?preset=today")
    ).json.data.financial;
    assert.equal(
      subtractDecimals(
        afterCancelRep.outstanding.customerRefundLiabilities,
        beforeCancelRep.outstanding.customerRefundLiabilities
      ),
      "50000.00"
    );
    assert.equal(
      subtractDecimals(
        afterCancelRep.receipts.cashRefunds,
        beforeCancelRep.receipts.cashRefunds
      ),
      "0.00"
    );
    assert.equal(
      subtractDecimals(
        afterCancelRep.cashFlow.netCashFlow,
        beforeCancelRep.cashFlow.netCashFlow
      ),
      "0.00"
    );

    // 2. Excessive refund rejected
    const excessRes = await api(ownerCookie, "POST", `/api/payments/${paymentId}/adjust`, {
      adjustmentType: "CASH_REFUND",
      amount: "60000.00",
      reason: "Excessive refund attempt above paid amount",
      idempotencyKey: `s09-exc-excess-${suffix}`,
    });
    assert.equal(excessRes.status, 400);

    // 3. Concurrent full CASH_REFUND attempts: exactly one succeeds, one fails
    const [r1, r2] = await Promise.all([
      api(ownerCookie, "POST", `/api/payments/${paymentId}/adjust`, {
        adjustmentType: "CASH_REFUND",
        amount: "50000.00",
        reason: "Physical cash refunded to customer counter 1",
        idempotencyKey: `s09-exc-ref1-${suffix}`,
      }),
      api(ownerCookie, "POST", `/api/payments/${paymentId}/adjust`, {
        adjustmentType: "CASH_REFUND",
        amount: "50000.00",
        reason: "Physical cash refunded to customer counter 2",
        idempotencyKey: `s09-exc-ref2-${suffix}`,
      }),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    // After actual refund: refund liability clears & Net Cash Flow decreases by 50,000.00
    const afterRefundRep = (
      await api(ownerCookie, "GET", "/api/reports/financial?preset=today")
    ).json.data.financial;
    assert.equal(
      subtractDecimals(
        afterRefundRep.outstanding.customerRefundLiabilities,
        beforeCancelRep.outstanding.customerRefundLiabilities
      ),
      "0.00"
    );
    assert.equal(
      subtractDecimals(
        afterRefundRep.receipts.cashRefunds,
        beforeCancelRep.receipts.cashRefunds
      ),
      "50000.00"
    );
    assert.equal(
      subtractDecimals(
        beforeCancelRep.cashFlow.netCashFlow,
        afterRefundRep.cashFlow.netCashFlow
      ),
      "50000.00"
    );

    // Statement shows Invoice, Payment, Credit Note, and Cash Refund with closing 0.00
    const stmtRes = await api(
      ownerCookie,
      "GET",
      `/api/customers/${custId}/statement?preset=today`
    );
    assert.equal(stmtRes.status, 200);
    assert.equal(stmtRes.json.data.statement.summary.currentRefundLiability, "0.00");
    assert.equal(stmtRes.json.data.statement.summary.closingSignedBalance, "0.00");

    // Cashier reconciliation includes negative cash refund impact
    const recView = await adminPool.query<{ cash_refunded_amount: string }>(
      `SELECT COALESCE(SUM(cash_refunded_amount), 0.00)::numeric(12,2)::text AS cash_refunded_amount
       FROM public.cashier_shift_reconciliation_view
       WHERE shift_date = $1::date`,
      [colomboTodayIso()]
    );
    assert.ok(Number(recView.rows[0].cash_refunded_amount) >= 50000);
  });

  it("4. Financial Example A: Operational expense reversal & linked replacement + immutability + permanent idempotency + RBAC", async () => {
    const todayDate = colomboTodayIso();
    const custId = await createTestCustomer("example-a");
    const baseRep = (
      await api(ownerCookie, "GET", "/api/reports/financial?preset=today")
    ).json.data.financial;

    // 1. Collect Rs. 100,000 cash
    await issueFixedAmountInvoice({
      cookie: cashierCookie,
      customerId: custId,
      targetTotalLkr: "100000.00",
      initialPaymentAmount: "100000.00",
    });

    // 2. Record Rs. 25,000 valid fuel expense + Rs. 2,000 erroneous tea expense (Total Rs. 27,000)
    const exp1Res = await api(cashierCookie, "POST", "/api/expenses", {
      expenseDate: todayDate,
      category: "FUEL",
      description: "Diesel delivery Example A",
      amount: "25000.00",
      idempotencyKey: `s09-exa-exp1-${suffix}`,
    });
    assert.equal(exp1Res.status, 201);

    const exp2Res = await api(cashierCookie, "POST", "/api/expenses", {
      expenseDate: todayDate,
      category: "TEA",
      description: "Tea bill entered wrongly as 2000",
      amount: "2000.00",
      idempotencyKey: `s09-exa-exp2-${suffix}`,
    });
    assert.equal(exp2Res.status, 201);
    const badExpId = exp2Res.json.data.expense.id;

    // Cashier forbidden from correcting expenses
    const cashierAdjRes = await api(
      cashierCookie,
      "POST",
      `/api/expenses/${badExpId}/correct`,
      {
        adjustmentType: "ENTRY_REVERSAL",
        adjustmentAmount: "2000.00",
        reason: "Unauthorized cashier expense reversal",
        idempotencyKey: `s09-exa-cashier-${suffix}`,
      }
    );
    assert.equal(cashierAdjRes.status, 403);

    // Owner reverses Rs. 2,000 & records linked Rs. 1,500 replacement
    const corrKey = `s09-exa-corr-${suffix}`;
    const corrRes = await api(ownerCookie, "POST", `/api/expenses/${badExpId}/correct`, {
      adjustmentType: "ENTRY_REVERSAL",
      adjustmentAmount: "2000.00",
      reason: "Actual tea bill receipt was Rs. 1,500 instead of Rs. 2,000",
      idempotencyKey: corrKey,
      replacement: {
        expenseDate: todayDate,
        category: "TEA",
        description: "Corrected tea bill receipt",
        amount: "1500.00",
      },
    });
    assert.equal(corrRes.status, 201);
    assert.equal(corrRes.json.data.replayed, false);
    assert.equal(corrRes.json.data.originalExpense.effectiveAmount, "0.00");
    assert.equal(corrRes.json.data.replacementExpense.amount, "1500.00");
    assert.equal(corrRes.json.data.adjustment.replacementExpenseId, corrRes.json.data.replacementExpense.id);

    // Original expense row stays permanently immutable in DB
    await assert.rejects(
      () =>
        adminPool.query(`UPDATE public.operational_expenses SET amount = 1500.00 WHERE id = $1`, [
          badExpId,
        ]),
      /append-only|immutable/i
    );
    await assert.rejects(
      () => adminPool.query(`DELETE FROM public.operational_expenses WHERE id = $1`, [badExpId]),
      /append-only|immutable/i
    );

    // Duplicate reversal attempt fails (409)
    const dupCorrRes = await api(ownerCookie, "POST", `/api/expenses/${badExpId}/correct`, {
      adjustmentType: "ENTRY_REVERSAL",
      adjustmentAmount: "100.00",
      reason: "Duplicate reversal on already reversed expense",
      idempotencyKey: `s09-exa-dup-${suffix}`,
    });
    assert.equal(dupCorrRes.status, 409);

    // Permanent idempotency replay AFTER deleting idempotency_records entry
    await adminPool.query(
      `DELETE FROM public.idempotency_records WHERE idempotency_key = $1`,
      [corrKey]
    );
    const replayCorrRes = await api(ownerCookie, "POST", `/api/expenses/${badExpId}/correct`, {
      adjustmentType: "ENTRY_REVERSAL",
      adjustmentAmount: "2000.00",
      reason: "Actual tea bill receipt was Rs. 1,500 instead of Rs. 2,000",
      idempotencyKey: corrKey,
      replacement: {
        expenseDate: todayDate,
        category: "TEA",
        description: "Corrected tea bill receipt",
        amount: "1500.00",
      },
    });
    assert.equal(replayCorrRes.status, 201);
    assert.equal(replayCorrRes.json.data.replayed, true);

    // Report delta matches Example A: +100,000 collections, +26,500 effective expenses, +73,500 Net Cash Flow
    const afterRep = (
      await api(ownerCookie, "GET", "/api/reports/financial?preset=today")
    ).json.data.financial;
    assert.equal(
      subtractDecimals(afterRep.receipts.netEffectiveReceipts, baseRep.receipts.netEffectiveReceipts),
      "100000.00"
    );
    assert.equal(
      subtractDecimals(afterRep.expenses.operationalExpenses, baseRep.expenses.operationalExpenses),
      "26500.00"
    );
    assert.equal(
      subtractDecimals(afterRep.cashFlow.netCashFlow, baseRep.cashFlow.netCashFlow),
      "73500.00"
    );
  });

  it("5. Worker advance correction & VOID vs APPROVED payroll safety safeguard + unpaid liability isolation", async () => {
    const beforeTodayRep = (
      await api(ownerCookie, "GET", "/api/reports/financial?preset=today")
    ).json.data.financial;
    const beforeAllRep = (
      await api(ownerCookie, "GET", "/api/reports/financial?preset=all_time")
    ).json.data.financial;

    // Record advance Rs. 5,000 in isolated historical 2019-05 month BEFORE period creation so initial entry captures 5000.00
    const advRes = await api(cashierCookie, "POST", "/api/payroll/advances", {
      workerId,
      advanceDate: "2019-05-10",
      amount: "5000.00",
      reason: "Site medical advance",
      idempotencyKey: `s09-adv-orig-${suffix}`,
    });
    assert.equal(advRes.status, 201);
    const advanceId = advRes.json.data.advance.id;

    // Use isolated historical period in 2019-05 so no overlaps with other suites and valid past reporting window
    const periodRes = await api(ownerCookie, "POST", "/api/payroll/periods", {
      periodLabel: `Stage09 Test Month ${suffix}`,
      startDate: "2019-05-01",
      endDate: "2019-05-31",
    });
    assert.equal(periodRes.status, 201);
    const periodId = periodRes.json.data.period.id;

    // Initialize DRAFT payroll entry (advance_deduction starts at 5000.00)
    const initRes = await api(
      ownerCookie,
      "POST",
      `/api/payroll/periods/${periodId}/initialize`,
      {}
    );
    assert.equal(initRes.status, 200);
    const entry = initRes.json.data.entries.find((e: any) => e.workerId === workerId);
    assert.equal(entry.advanceDeduction, "5000.00");

    // Cashier forbidden from adjusting advance
    const cashierAdvRes = await api(
      cashierCookie,
      "POST",
      `/api/payroll/advances/${advanceId}/adjust`,
      {
        adjustmentType: "AMOUNT_CORRECTION",
        correctedAmount: "3000.00",
        reason: "Cashier unauthorized advance change",
        idempotencyKey: `s09-adv-cashier-${suffix}`,
      }
    );
    assert.equal(cashierAdvRes.status, 403);

    // Owner corrects advance 5000 -> 3000 before payroll approval
    const corrKey = `s09-adv-corr-${suffix}`;
    const corrAdvRes = await api(
      ownerCookie,
      "POST",
      `/api/payroll/advances/${advanceId}/adjust`,
      {
        adjustmentType: "AMOUNT_CORRECTION",
        correctedAmount: "3000.00",
        reason: "Advance voucher verified at Rs. 3,000",
        idempotencyKey: corrKey,
      }
    );
    assert.equal(corrAdvRes.status, 201);
    assert.equal(corrAdvRes.json.data.advance.effectiveAmount, "3000.00");

    // Re-sync draft salary (50,000 gross - 3,000 effective advances = 47,000 net payable)
    const updSalaryRes = await api(
      ownerCookie,
      "PUT",
      `/api/payroll/entries/${entry.id}/salary`,
      {
        expectedVersion: entry.version,
        grossSalary: "50000.00",
        reason: "Monthly salary setup after advance correction",
      }
    );
    assert.equal(updSalaryRes.status, 200);
    assert.equal(updSalaryRes.json.data.entry.advanceDeduction, "3000.00");
    assert.equal(updSalaryRes.json.data.entry.netPayable, "47000.00");

    // Approve payroll entry -> unpaid liability 47,000 must NOT count as cash expense in period report
    const appRes = await api(
      ownerCookie,
      "POST",
      `/api/payroll/entries/${entry.id}/approve`,
      { expectedVersion: updSalaryRes.json.data.entry.version }
    );
    assert.equal(appRes.status, 200);

    const periodRep = (
      await api(
        ownerCookie,
        "GET",
        "/api/reports/financial?preset=custom&dateFrom=2019-05-01&dateTo=2019-05-31"
      )
    ).json.data.financial;
    assert.equal(periodRep.payroll.approvedLiabilityTotal, "47000.00");
    assert.equal(periodRep.expenses.salaryPayments, "0.00");
    assert.equal(addDecimals(periodRep.expenses.salaryAdvances, "0.00"), "5000.00");

    // Adjustment delta (-2,000) affects today's Asia/Colombo reporting period & all_time net is exact Rs. 3,000
    const afterTodayRep = (
      await api(ownerCookie, "GET", "/api/reports/financial?preset=today")
    ).json.data.financial;
    assert.equal(
      subtractDecimals(afterTodayRep.expenses.salaryAdvances, beforeTodayRep.expenses.salaryAdvances),
      "-2000.00"
    );
    const afterAllRep = (
      await api(ownerCookie, "GET", "/api/reports/financial?preset=all_time")
    ).json.data.financial;
    assert.equal(
      subtractDecimals(afterAllRep.expenses.salaryAdvances, beforeAllRep.expenses.salaryAdvances),
      "3000.00"
    );

    // Once APPROVED, adjusting/voiding that incorporated advance MUST be rejected (both API 409 & DB trigger)
    const blockedVoidRes = await api(
      ownerCookie,
      "POST",
      `/api/payroll/advances/${advanceId}/adjust`,
      {
        adjustmentType: "VOID",
        reason: "Unsafe attempt to void settled advance",
        idempotencyKey: `s09-adv-settled-${suffix}`,
      }
    );
    assert.equal(blockedVoidRes.status, 409);

    await assert.rejects(
      () =>
        adminPool.query(
          `INSERT INTO public.worker_advance_adjustments (
             worker_advance_id, worker_id, adjustment_type,
             prior_effective_amount, corrected_amount, adjustment_delta,
             authorized_by_owner_id, reason, idempotency_key
           ) VALUES ($1, $2, 'VOID', 3000.00, 0.00, -3000.00, $3, 'Direct SQL settled advance bypass', $4)`,
          [advanceId, workerId, ownerUserId, `s09-db-settled-${suffix}`]
        ),
      /APPROVED payroll/i
    );
  });

  it("6. Payment ENTRY_REVERSAL vs concurrent collection batch serializes cleanly without deadlocks or partial ledgers", async () => {
    const custId = await createTestCustomer("corr-vs-col");
    const inv = await issueFixedAmountInvoice({
      cookie: cashierCookie,
      customerId: custId,
      targetTotalLkr: "50000.00",
      initialPaymentAmount: "20000.00",
    });
    const initialPaymentId = inv.payments[0].id;

    // Prepare READY FIFO payment intent for Rs. 10,000 while balance is Rs. 30,000
    const intentCreate = await api(cashierCookie, "POST", "/api/payment-intents", {
      clientIntentKey: `s09-col-race-${suffix}`,
      customerId: custId,
      allocationMode: "FIFO",
      paymentAmount: "10000.00",
      cashTendered: "10000.00",
    });
    assert.equal(intentCreate.status, 201);
    const intent = intentCreate.json.data.intent;

    const intentReady = await api(
      cashierCookie,
      "PATCH",
      `/api/payment-intents/${intent.id}`,
      {
        expectedRevision: intent.revision,
        confirmReady: true,
      }
    );
    assert.equal(intentReady.status, 200);
    const readyHash = intentReady.json.data.intent.requestHash;

    // Execute Owner ENTRY_REVERSAL (Rs. 5,000) concurrently against Cashier READY collection submit (Rs. 10,000)
    const [adjRes, colRes] = await Promise.all([
      api(ownerCookie, "POST", `/api/payments/${initialPaymentId}/adjust`, {
        adjustmentType: "ENTRY_REVERSAL",
        amount: "5000.00",
        reason: "Concurrent clerical reversal test against collection",
        idempotencyKey: `s09-race-adj-${suffix}`,
      }),
      api(cashierCookie, "POST", `/api/payment-intents/${intent.id}/submit`, {
        requestHash: readyHash,
        notes: "Concurrent FIFO collection",
      }),
    ]);

    assert.equal(adjRes.status, 201, `Adjustment failed unexpectedly: ${JSON.stringify(adjRes.json)}`);
    assert.ok(
      colRes.status === 200 || colRes.status === 409,
      `Concurrent collection must either commit (200) or fail stale-balance guard (409), got ${colRes.status}: ${JSON.stringify(colRes.json)}`
    );

    const invCheck = await api(ownerCookie, "GET", `/api/invoices/${inv.id}`);
    assert.equal(invCheck.status, 200);
    const finalInv = invCheck.json.data.invoice;
    assert.equal(
      addDecimals(finalInv.paidAmount, finalInv.balanceDue),
      "50000.00",
      "paidAmount + balanceDue must equal grandTotal"
    );

    if (colRes.status === 200) {
      assert.equal(finalInv.paidAmount, "25000.00");
      assert.equal(finalInv.balanceDue, "25000.00");
    } else {
      assert.equal(finalInv.paidAmount, "15000.00");
      assert.equal(finalInv.balanceDue, "35000.00");
    }
  });
});
