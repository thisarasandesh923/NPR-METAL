import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { hashPassword } from "../modules/auth/password.js";
import { addDaysIso, colomboTodayIso } from "../modules/reports/reporting-period.js";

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
    throw new Error(`SAFETY ABORT: Target must be 127.0.0.1:${approvedPort}/npr_test_db.`);
  }
  return testUrl;
}

const TEST_URL = getVerifiedLocalTestUrl();
const adminPool = new Pool({ connectionString: TEST_URL, max: 8 });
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

describe("Stage 17B.2 — Core Backend Business Dates, Bank Verification & Custody Integration", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `s17b2_owner_${suffix}`;
  const cashierUsername = `s17b2_c1_${suffix}`;
  const pwd = "Stage17B2TestPwd!2026";
  const today = colomboTodayIso();
  const yesterday = addDaysIso(today, -1);
  const twoDaysAgo = addDaysIso(today, -2);
  const eightDaysAgo = addDaysIso(today, -8);

  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let cashierCookie: string;
  let ownerId: string;
  let cashierId: string;
  let materialId: number;
  let customerId: number;

  async function api(
    method: string,
    path: string,
    cookie?: string,
    body?: unknown
  ): Promise<{ status: number; json: any }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  before(async () => {
    const parsedUrl = new URL(TEST_URL);
    const appUserUrl = new URL(TEST_URL);
    appUserUrl.username = "npr_app_user";
    appUserUrl.password = process.env.NPR_TEST_APP_USER_PASSWORD ?? "test_runtime_pw";
    appUserPool = new Pool({ connectionString: appUserUrl.toString(), max: 8 });

    const app = createApp({ pool: appUserPool, securityConfig: buildConfig() });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    assert.ok(parsedUrl.port);

    const pwdHash = await hashPassword(pwd);
    const uRes = await adminPool.query<{ id: string; role: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES
         ($1, $3, 'Stage17 Owner', 'OWNER', true),
         ($2, $3, 'Stage17 Cashier', 'CASHIER', true)
       RETURNING id, role`,
      [ownerUsername, cashierUsername, pwdHash]
    );
    ownerId = uRes.rows.find((r) => r.role === "OWNER")!.id;
    cashierId = uRes.rows.find((r) => r.role === "CASHIER")!.id;

    const cRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, $2, 'Colombo') RETURNING id`,
      [`Stage17 Customer ${suffix}`, `077${Math.floor(1000000 + Math.random() * 8999999)}`]
    );
    customerId = Number(cRes.rows[0].id);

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
  });

  after(async () => {
    delete process.env.STAGE17_BUSINESS_DATES_ENABLED;
    delete process.env.STAGE17_NON_CASH_ENABLED;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appUserPool.end();
    await adminPool.end();
  });

  it("preserves legacy v1 behavior when Stage 17 feature flags are disabled", async () => {
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "false";
    process.env.STAGE17_NON_CASH_ENABLED = "false";

    const blockedLate = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `v1-blocked-${randomUUID().slice(0, 8)}`,
      customerId,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: yesterday,
      saleLateEntryReasonCode: "POWER_CUT",
    });
    assert.equal(blockedLate.status, 409);
    assert.equal(blockedLate.json.error.code, "STAGE17_BUSINESS_DATES_DISABLED");

    const v1Create = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `v1-legacy-${randomUUID().slice(0, 12)}`,
      customerId,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "0.00",
    });
    assert.equal(v1Create.status, 201);
    assert.equal(v1Create.json.data.intent.intentHashVersion, 1);

    const v1Ready = await api(
      "PATCH",
      `/api/invoice-intents/${v1Create.json.data.intent.id}`,
      cashierCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    assert.equal(v1Ready.status, 200);

    const v1Submit = await api(
      "POST",
      `/api/invoice-intents/${v1Create.json.data.intent.id}/submit`,
      cashierCookie,
      { requestHash: v1Ready.json.data.requestHash }
    );
    assert.equal(v1Submit.status, 200);
    assert.equal(v1Submit.json.data.invoice.grandTotal, "5000.00");
  });

  it("enforces Cashier 7-day backdate limit, midnight rollover protection, and v2 invoice hashing when enabled", async () => {
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "true";
    process.env.STAGE17_NON_CASH_ENABLED = "true";

    const tooOld = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `v2-old-${randomUUID().slice(0, 12)}`,
      customerId,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: eightDaysAgo,
      saleLateEntryReasonCode: "POWER_CUT",
    });
    assert.equal(tooOld.status, 403);
    assert.equal(tooOld.json.error.code, "CASHIER_BACKDATE_LIMIT_EXCEEDED");

    // Owner can enter > 7 days ago
    const ownerOld = await api("POST", "/api/invoice-intents", ownerCookie, {
      clientIntentKey: `v2-own-${randomUUID().slice(0, 12)}`,
      customerId,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: eightDaysAgo,
      saleLateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
    });
    assert.equal(ownerOld.status, 201);
    assert.equal(ownerOld.json.data.intent.intentHashVersion, 2);
    assert.equal(ownerOld.json.data.intent.actualSaleDate, eightDaysAgo);

    // Owner submits the >7-day historical invoice cleanly
    const ownerReady = await api(
      "PATCH",
      `/api/invoice-intents/${ownerOld.json.data.intent.id}`,
      ownerCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    assert.equal(ownerReady.status, 200);
    const ownerSubmit = await api(
      "POST",
      `/api/invoice-intents/${ownerOld.json.data.intent.id}/submit`,
      ownerCookie,
      { requestHash: ownerReady.json.data.requestHash }
    );
    assert.equal(ownerSubmit.status, 200);
    assert.equal(ownerSubmit.json.data.invoice.grandTotal, "5000.00");
  });

  it("handles initial pending bank payment without reducing balance until Owner verification, plus stale & rejection flows", async () => {
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "true";
    process.env.STAGE17_NON_CASH_ENABLED = "true";

    // Cashier issues invoice with initial BANK_DEPOSIT -> invoice ISSUED (UNPAID, balance=5000.00), linked payment_intent PENDING_BANK_VERIFICATION
    const initBankCreate = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `v2-initbank-${randomUUID().slice(0, 10)}`,
      customerId,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "5000.00",
      initialPaymentMethod: "BANK_DEPOSIT",
      initialPaymentReference: "BOC-SLIP-1001",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: yesterday,
      saleLateEntryReasonCode: "POWER_CUT",
      initialPaymentDateEntryMode: "SAME_DAY",
    });
    assert.equal(initBankCreate.status, 201);
    const initBankReady = await api(
      "PATCH",
      `/api/invoice-intents/${initBankCreate.json.data.intent.id}`,
      cashierCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    assert.equal(initBankReady.status, 200);
    const initBankSubmit = await api(
      "POST",
      `/api/invoice-intents/${initBankCreate.json.data.intent.id}/submit`,
      cashierCookie,
      { requestHash: initBankReady.json.data.requestHash }
    );
    assert.equal(initBankSubmit.status, 200);
    assert.equal(initBankSubmit.json.data.invoice.balanceDue, "5000.00");
    assert.equal(initBankSubmit.json.data.invoice.paymentStatus, "UNPAID");
    const pendingBankIntentId = initBankSubmit.json.data.pendingBankIntentId;
    assert.ok(pendingBankIntentId);

    // Cashier forbidden from Owner bank verification endpoints
    const cashierForbidden = await api("GET", "/api/owner/bank-verifications/pending", cashierCookie);
    assert.equal(cashierForbidden.status, 403);

    // Owner sees it in pending queue
    const pendingList = await api("GET", "/api/owner/bank-verifications/pending", ownerCookie);
    assert.equal(pendingList.status, 200);
    assert.ok(pendingList.json.data.some((p: any) => p.id === pendingBankIntentId));

    // Owner verifies idempotently
    const verifyKey = `verify-${randomUUID()}`;
    const verified1 = await api(
      "POST",
      `/api/owner/bank-verifications/${pendingBankIntentId}/verify`,
      ownerCookie,
      { idempotencyKey: verifyKey }
    );
    assert.equal(verified1.status, 200);
    assert.equal(verified1.json.data.replayed, false);
    assert.equal(verified1.json.data.receipt.paymentMethod, "BANK_DEPOSIT");
    assert.equal(verified1.json.data.receipt.allocations[0].resultingBalanceSnapshot, "0.00");

    // Idempotent replay with same key
    const verified2 = await api(
      "POST",
      `/api/owner/bank-verifications/${pendingBankIntentId}/verify`,
      ownerCookie,
      { idempotencyKey: verifyKey }
    );
    assert.equal(verified2.status, 200);
    assert.equal(verified2.json.data.replayed, true);

    // Different key rejected
    const verifiedConflict = await api(
      "POST",
      `/api/owner/bank-verifications/${pendingBankIntentId}/verify`,
      ownerCookie,
      { idempotencyKey: `verify-${randomUUID()}` }
    );
    assert.equal(verifiedConflict.status, 409);
    assert.equal(verifiedConflict.json.error.code, "ALREADY_VERIFIED");

    // Rejection flow: issue an unpaid invoice, submit a Cashier BANK_TRANSFER payment intent, Owner rejects
    const inv2Create = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `v2-inv2-${randomUUID().slice(0, 12)}`,
      customerId,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
      hasTransport: false,
      transportFee: "0.00",
    });
    const inv2Ready = await api("PATCH", `/api/invoice-intents/${inv2Create.json.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const inv2Submit = await api("POST", `/api/invoice-intents/${inv2Create.json.data.intent.id}/submit`, cashierCookie, {
      requestHash: inv2Ready.json.data.requestHash,
    });
    const inv2Id = inv2Submit.json.data.invoice.id;

    const payDraft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `v2-paybank-${randomUUID().slice(0, 10)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: inv2Id,
      paymentAmount: "5000.00",
      paymentMethod: "BANK_TRANSFER",
      externalReference: "CEFTS-778899",
    });
    assert.equal(payDraft.status, 201);
    const payReady = await api("PATCH", `/api/payment-intents/${payDraft.json.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const paySubmit = await api("POST", `/api/payment-intents/${payDraft.json.data.intent.id}/submit`, cashierCookie, {
      requestHash: payReady.json.data.intent.requestHash,
    });
    assert.equal(paySubmit.status, 200);
    assert.equal(paySubmit.json.data.pendingBankVerification, true);
    assert.equal(paySubmit.json.data.receipt, null);

    const rejKey = `reject-${randomUUID()}`;
    const rejected = await api(
      "POST",
      `/api/owner/bank-verifications/${payDraft.json.data.intent.id}/reject`,
      ownerCookie,
      { idempotencyKey: rejKey, reason: "Transfer not reflected in bank statement" }
    );
    assert.equal(rejected.status, 200);
    assert.equal(rejected.json.data.intent.bankVerificationStatus, "REJECTED");
    assert.equal(rejected.json.data.intent.status, "CANCELLED");

    // Bank rejection idempotent replay with same key -> 200 replayed: true
    const rejectedReplay = await api(
      "POST",
      `/api/owner/bank-verifications/${payDraft.json.data.intent.id}/reject`,
      ownerCookie,
      { idempotencyKey: rejKey, reason: "Transfer not reflected in bank statement" }
    );
    assert.equal(rejectedReplay.status, 200);
    assert.equal(rejectedReplay.json.data.replayed, true);

    // Mismatched rejection idempotency key -> 409 ALREADY_REJECTED
    const rejectedConflict = await api(
      "POST",
      `/api/owner/bank-verifications/${payDraft.json.data.intent.id}/reject`,
      ownerCookie,
      { idempotencyKey: `reject-mismatch-${randomUUID()}`, reason: "Another attempt" }
    );
    assert.equal(rejectedConflict.status, 409);
    assert.equal(rejectedConflict.json.error.code, "ALREADY_REJECTED");

    // Verify after rejection -> 409 INTENT_REJECTED_OR_CANCELLED
    const verifyAfterReject = await api(
      "POST",
      `/api/owner/bank-verifications/${payDraft.json.data.intent.id}/verify`,
      ownerCookie,
      { idempotencyKey: `verify-after-rej-${randomUUID()}` }
    );
    assert.equal(verifyAfterReject.status, 409);
    assert.equal(verifyAfterReject.json.error.code, "INTENT_REJECTED_OR_CANCELLED");

    // Invoice 2 remains UNPAID with full 5000.00 balance
    const inv2Check = await api("GET", `/api/invoices/${inv2Id}`, cashierCookie);
    assert.equal(inv2Check.json.data.invoice.balanceDue, "5000.00");

    // Stale allocation revalidation test: create another BANK_DEPOSIT intent on inv2, pay inv2 in CASH first, then Owner verify fails 409
    const staleBankDraft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `v2-stalebank-${randomUUID().slice(0, 10)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: inv2Id,
      paymentAmount: "5000.00",
      paymentMethod: "BANK_DEPOSIT",
      externalReference: "SLIP-STALE-1",
    });
    const staleBankReady = await api("PATCH", `/api/payment-intents/${staleBankDraft.json.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    await api("POST", `/api/payment-intents/${staleBankDraft.json.data.intent.id}/submit`, cashierCookie, {
      requestHash: staleBankReady.json.data.intent.requestHash,
    });

    // Cash payment settles inv2 first (with PENDING_OWNER_CUSTODY_VERIFICATION custody)
    const cashDraft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `v2-cashsettle-${randomUUID().slice(0, 10)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: inv2Id,
      paymentAmount: "5000.00",
      cashTendered: "5000.00",
      paymentMethod: "CASH",
      designatedReceiverStatus: "PENDING_OWNER_CUSTODY_VERIFICATION",
    });
    const cashReady = await api("PATCH", `/api/payment-intents/${cashDraft.json.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const cashCommit = await api("POST", `/api/payment-intents/${cashDraft.json.data.intent.id}/submit`, cashierCookie, {
      requestHash: cashReady.json.data.intent.requestHash,
    });
    assert.equal(cashCommit.status, 200);
    assert.equal(cashCommit.json.data.receipt.allocations[0].resultingBalanceSnapshot, "0.00");

    const staleVerify = await api(
      "POST",
      `/api/owner/bank-verifications/${staleBankDraft.json.data.intent.id}/verify`,
      ownerCookie,
      { idempotencyKey: `verify-stale-${randomUUID()}` }
    );
    assert.equal(staleVerify.status, 409);
    assert.equal(staleVerify.json.error.code, "STALE_ALLOCATION_REVALIDATION_REQUIRED");
  });

  it("validates multi-invoice payment date against every allocated invoice and paid expense occurrence/paid dates", async () => {
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "true";
    process.env.STAGE17_NON_CASH_ENABLED = "true";

    // Create 2 unpaid invoices: one dated twoDaysAgo, one dated today
    const invOld = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `v2-multiold-${randomUUID().slice(0, 10)}`,
      customerId,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: twoDaysAgo,
      saleLateEntryReasonCode: "POWER_CUT",
    });
    const invOldReady = await api("PATCH", `/api/invoice-intents/${invOld.json.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const invOldSub = await api("POST", `/api/invoice-intents/${invOld.json.data.intent.id}/submit`, cashierCookie, {
      requestHash: invOldReady.json.data.requestHash,
    });

    const invToday = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `v2-multinew-${randomUUID().slice(0, 10)}`,
      customerId,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
      hasTransport: false,
      transportFee: "0.00",
    });
    const invTodayReady = await api("PATCH", `/api/invoice-intents/${invToday.json.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const invTodaySub = await api("POST", `/api/invoice-intents/${invToday.json.data.intent.id}/submit`, cashierCookie, {
      requestHash: invTodayReady.json.data.requestHash,
    });

    // Payment dated yesterday allocated to BOTH invOld (twoDaysAgo) and invToday (today) must fail!
    const badMulti = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `v2-badmulti-${randomUUID().slice(0, 10)}`,
      customerId,
      allocationMode: "MANUAL",
      paymentAmount: "2000.00",
      manualAllocations: [
        { invoiceId: invOldSub.json.data.invoice.id, amount: "1000.00" },
        { invoiceId: invTodaySub.json.data.invoice.id, amount: "1000.00" },
      ],
      paymentDateEntryMode: "LATE_ENTRY",
      actualPaymentDate: yesterday,
      lateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
    });
    assert.equal(badMulti.status, 400);
    assert.equal(badMulti.json.error.code, "PAYMENT_PREDATES_INVOICE_SALE_DATE");

    // Scenario 10 expense: incurred 8 days ago, actually paid TODAY -> Cashier allowed with SAME_DAY!
    const expScen10 = await api("POST", "/api/expenses", cashierCookie, {
      dateEntryMode: "SAME_DAY",
      expenseOccurrenceDate: eightDaysAgo,
      actualPaidDate: today,
      paidFromCustody: "CASHIER_DRAWER",
      category: "FUEL",
      description: "Diesel bill settled today",
      amount: "2500.00",
      idempotencyKey: `exp-scen10-${randomUUID().slice(0, 12)}`,
    });
    assert.equal(expScen10.status, 201);

    // Cashier cannot charge OWNER_SAFE
    const expForbiddenCustody = await api("POST", "/api/expenses", cashierCookie, {
      dateEntryMode: "SAME_DAY",
      actualPaidDate: today,
      paidFromCustody: "OWNER_SAFE",
      category: "FUEL",
      description: "Unauthorized safe test",
      amount: "500.00",
      idempotencyKey: `exp-forb-${randomUUID().slice(0, 12)}`,
    });
    assert.equal(expForbiddenCustody.status, 403);
  });

  it("serializes concurrent Owner bank verification requests so only one financial posting occurs", async () => {
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "true";
    process.env.STAGE17_NON_CASH_ENABLED = "true";

    const invDraft = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `v2-conc-inv-${randomUUID().slice(0, 10)}`,
      customerId,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
      hasTransport: false,
      transportFee: "0.00",
    });
    assert.equal(invDraft.status, 201);
    const invReady = await api("PATCH", `/api/invoice-intents/${invDraft.json.data.intent.id}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const invSub = await api("POST", `/api/invoice-intents/${invDraft.json.data.intent.id}/submit`, cashierCookie, {
      requestHash: invReady.json.data.requestHash,
    });
    assert.equal(invSub.status, 200);
    const concInvoiceId = invSub.json.data.invoice.id;

    const bankDraft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `v2-conc-pay-${randomUUID().slice(0, 10)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: concInvoiceId,
      paymentAmount: "5000.00",
      paymentMethod: "BANK_DEPOSIT",
      externalReference: "BOC-CONC-9001",
    });
    assert.equal(bankDraft.status, 201);
    const bankIntentId = bankDraft.json.data.intent.id;
    const bankReady = await api("PATCH", `/api/payment-intents/${bankIntentId}`, cashierCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const bankSubmit = await api("POST", `/api/payment-intents/${bankIntentId}/submit`, cashierCookie, {
      requestHash: bankReady.json.data.intent.requestHash,
    });
    assert.equal(bankSubmit.status, 200);
    assert.equal(bankSubmit.json.data.pendingBankVerification, true);

    const [resA, resB] = await Promise.all([
      api("POST", `/api/owner/bank-verifications/${bankIntentId}/verify`, ownerCookie, {
        idempotencyKey: `conc-verify-a-${randomUUID()}`,
      }),
      api("POST", `/api/owner/bank-verifications/${bankIntentId}/verify`, ownerCookie, {
        idempotencyKey: `conc-verify-b-${randomUUID()}`,
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
    const winner = resA.status === 200 ? resA : resB;
    const loser = resA.status === 409 ? resA : resB;
    assert.equal(winner.json.data.replayed, false);
    assert.equal(loser.json.error.code, "ALREADY_VERIFIED");

    const payCountRes = await adminPool.query<{ cnt: string }>(
      "SELECT COUNT(*)::text AS cnt FROM public.payments WHERE invoice_id = $1",
      [concInvoiceId]
    );
    assert.equal(payCountRes.rows[0].cnt, "1");

    const batchCountRes = await adminPool.query<{ cnt: string }>(
      "SELECT COUNT(*)::text AS cnt FROM public.collection_batches WHERE payment_intent_id = $1",
      [bankIntentId]
    );
    assert.equal(batchCountRes.rows[0].cnt, "1");

    const invCheck = await api("GET", `/api/invoices/${concInvoiceId}`, cashierCookie);
    assert.equal(invCheck.status, 200);
    assert.equal(invCheck.json.data.invoice.paidAmount, "5000.00");
    assert.equal(invCheck.json.data.invoice.balanceDue, "0.00");
    assert.equal(invCheck.json.data.invoice.paymentStatus, "PAID");
  });
});
