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

describe("Stage 17E — Owner Cash Accountability & Custody Reconciliation", () => {
  before(async () => {
    const appUrl = new URL(TEST_URL);
    appUrl.username = "npr_app_user";
    appUrl.password = process.env.NPR_TEST_APP_USER_PASSWORD ?? "test_runtime_pw";
    appPool = new Pool({ connectionString: appUrl.toString(), max: 8 });

    const suffix = randomUUID().slice(0, 8);
    const ownerUsername = `owner17e_${suffix}`;
    const cashierUsername = `cashier17e_${suffix}`;
    const oHash = await hashPassword("OwnerPass#17e");
    const cHash = await hashPassword("CashierPass#17e");

    ownerId = (
      await adminPool.query<{ id: string }>(
        `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
         VALUES ($1, $2, 'Stage17E Owner', 'OWNER', true) RETURNING id`,
        [ownerUsername, oHash]
      )
    ).rows[0].id;
    cashierId = (
      await adminPool.query<{ id: string }>(
        `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
         VALUES ($1, $2, 'Stage17E Cashier', 'CASHIER', true) RETURNING id`,
        [cashierUsername, cHash]
      )
    ).rows[0].id;

    customerId = Number(
      (
        await adminPool.query<{ id: string }>(
          `INSERT INTO public.customers (name, phone, location)
           VALUES ('Stage17E Customer', '0775551755', 'Kandy') RETURNING id`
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
      password: "OwnerPass#17e",
    });
    assert.equal(loginO.status, 200);
    ownerCookie = (loginO.headers.get("set-cookie") ?? "").split(";")[0];

    const loginC = await api("POST", "/api/auth/login", undefined, {
      username: cashierUsername,
      password: "CashierPass#17e",
    });
    assert.equal(loginC.status, 200);
    cashierCookie = (loginC.headers.get("set-cookie") ?? "").split(";")[0];
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appPool.end();
    await adminPool.end();
  });

  it("enforces RBAC, incomplete opening safety, custody separation, handovers, bank deposits, reversals, reconciliations, and append-only DB guards", async () => {
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "true";
    process.env.STAGE17_NON_CASH_ENABLED = "true";
    const today = colomboTodayIso();
    const tomorrow = addDaysIso(today, 1);
    const targetDay = addDaysIso(today, -2);

    // 1. RBAC: Unauthenticated 401, Cashier 403
    const unauth = await api(
      "GET",
      `/api/owner/cash-accountability/summary?dateFrom=${targetDay}&dateTo=${targetDay}`
    );
    assert.equal(unauth.status, 401);

    const cashierGet = await api(
      "GET",
      `/api/owner/cash-accountability/summary?dateFrom=${targetDay}&dateTo=${targetDay}`,
      cashierCookie
    );
    assert.equal(cashierGet.status, 403);

    const cashierMove = await api(
      "POST",
      "/api/owner/cash-accountability/movements",
      cashierCookie,
      {
        idempotencyKey: `cashier-forbid-${randomUUID()}`,
        businessDate: targetDay,
        movementType: "OPENING_FLOAT_VERIFICATION",
        custodyType: "OWNER_SAFE",
        amount: "1000.00",
        notes: "Cashier should not be able to record movement",
      }
    );
    assert.equal(cashierMove.status, 403);

    // 2. Reject future business dates
    const futureMove = await api(
      "POST",
      "/api/owner/cash-accountability/movements",
      ownerCookie,
      {
        idempotencyKey: `future-mov-${randomUUID()}`,
        businessDate: tomorrow,
        movementType: "OPENING_FLOAT_VERIFICATION",
        custodyType: "OWNER_SAFE",
        amount: "1000.00",
        notes: "Future movement must fail",
      }
    );
    assert.equal(futureMove.status, 400);
    assert.equal(futureMove.json.error.code, "FUTURE_BUSINESS_DATE");

    // 3. Create Cashier invoice on targetDay via durable invoice-intent, Cashier cash payment (5000.00),
    //    Cashier pending custody payment (2000.00), and Cashier pending bank deposit (3000.00) on targetDay
    const invDraft = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `17e-inv-${randomUUID().slice(0, 10)}`,
      customerId,
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: targetDay,
      saleLateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "2.000" }], // 10,000.00
    });
    assert.equal(invDraft.status, 201, JSON.stringify(invDraft.json));
    const invReady = await api(
      "PATCH",
      `/api/invoice-intents/${invDraft.json.data.intent.id}`,
      cashierCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    assert.equal(invReady.status, 200, JSON.stringify(invReady.json));
    const inv1 = await api(
      "POST",
      `/api/invoice-intents/${invDraft.json.data.intent.id}/submit`,
      cashierCookie,
      { requestHash: invReady.json.data.requestHash }
    );
    assert.equal(inv1.status, 200, JSON.stringify(inv1.json));
    const invoiceId = Number(inv1.json.data.invoice.id);

    // Confirmed cash receipt by Cashier (5000.00) via durable payment intent
    const cashDraft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `17e-cash-${randomUUID().slice(0, 10)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: invoiceId,
      paymentAmount: "5000.00",
      cashTendered: "5000.00",
      paymentDateEntryMode: "LATE_ENTRY",
      actualPaymentDate: targetDay,
      lateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
      paymentMethod: "CASH",
    });
    assert.equal(cashDraft.status, 201, JSON.stringify(cashDraft.json));
    const cashReady = await api(
      "PATCH",
      `/api/payment-intents/${cashDraft.json.data.intent.id}`,
      cashierCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    assert.equal(cashReady.status, 200, JSON.stringify(cashReady.json));
    const payCash = await api(
      "POST",
      `/api/payment-intents/${cashDraft.json.data.intent.id}/submit`,
      cashierCookie,
      { requestHash: cashReady.json.data.intent.requestHash }
    );
    assert.equal(payCash.status, 200, JSON.stringify(payCash.json));

    // Pending custody cash receipt (2000.00) -> NOT in confirmed cash until Owner verifies
    const pendDraft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `17e-pend-${randomUUID().slice(0, 10)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: invoiceId,
      paymentAmount: "2000.00",
      cashTendered: "2000.00",
      paymentDateEntryMode: "LATE_ENTRY",
      actualPaymentDate: targetDay,
      lateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
      paymentMethod: "CASH",
      designatedReceiverStatus: "PENDING_OWNER_CUSTODY_VERIFICATION",
    });
    assert.equal(pendDraft.status, 201, JSON.stringify(pendDraft.json));
    const pendReady = await api(
      "PATCH",
      `/api/payment-intents/${pendDraft.json.data.intent.id}`,
      cashierCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    assert.equal(pendReady.status, 200, JSON.stringify(pendReady.json));
    const payPendingCustody = await api(
      "POST",
      `/api/payment-intents/${pendDraft.json.data.intent.id}/submit`,
      cashierCookie,
      { requestHash: pendReady.json.data.intent.requestHash }
    );
    assert.equal(payPendingCustody.status, 200, JSON.stringify(payPendingCustody.json));
    const pendingCustodyPaymentId = Number(
      payPendingCustody.json.data.receipt?.allocations?.[0]?.paymentId ??
        payPendingCustody.json.data.payments?.[0]?.id
    );
    assert.ok(
      Number.isInteger(pendingCustodyPaymentId) && pendingCustodyPaymentId > 0,
      JSON.stringify(payPendingCustody.json)
    );

    // Pending bank deposit (3000.00) via payment intent -> NOT in confirmed cash or verified bank
    const bankIntent = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `17e-bank-${randomUUID().slice(0, 10)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: invoiceId,
      paymentAmount: "3000.00",
      paymentDateEntryMode: "LATE_ENTRY",
      actualPaymentDate: targetDay,
      lateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
      paymentMethod: "BANK_DEPOSIT",
      externalReference: "BOC-17E-901",
    });
    assert.equal(bankIntent.status, 201, JSON.stringify(bankIntent.json));
    const bankIntentId = String(bankIntent.json.data.intent.id);
    const bankReady = await api(
      "PATCH",
      `/api/payment-intents/${bankIntentId}`,
      cashierCookie,
      { expectedRevision: 1, confirmReady: true }
    );
    assert.equal(bankReady.status, 200, JSON.stringify(bankReady.json));
    const submitIntent = await api(
      "POST",
      `/api/payment-intents/${bankIntentId}/submit`,
      cashierCookie,
      { requestHash: bankReady.json.data.intent.requestHash }
    );
    assert.equal(submitIntent.status, 200, JSON.stringify(submitIntent.json));

    // Owner cash expense (1000.00) on targetDay
    const expRes = await api("POST", "/api/expenses", ownerCookie, {
      expenseOccurrenceDate: targetDay,
      actualPaidDate: targetDay,
      paidFromCustody: "OWNER_SAFE",
      dateEntryMode: "LATE_ENTRY",
      lateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
      category: "FUEL",
      description: "Stage 17E diesel expense",
      amount: "1000.00",
      idempotencyKey: `exp-17e-${randomUUID()}`,
    });
    assert.equal(expRes.status, 201, JSON.stringify(expRes.json));

    // 4. Before opening float & custody verification -> INCOMPLETE status, NULL expectedClosingCash
    const sBefore = await api(
      "GET",
      `/api/owner/cash-accountability/summary?dateFrom=${targetDay}&dateTo=${targetDay}`,
      ownerCookie
    );
    assert.equal(sBefore.status, 200);
    assert.equal(sBefore.json.data.status, "INCOMPLETE");
    assert.ok(sBefore.json.data.incompleteReasons.includes("MISSING_OPENING_FLOAT"));
    assert.ok(
      sBefore.json.data.incompleteReasons.includes("PENDING_CUSTODY_VERIFICATION")
    );
    assert.equal(sBefore.json.data.totals.verifiedOpeningCash, null);
    assert.equal(sBefore.json.data.totals.expectedClosingCash, null);
    assert.equal(sBefore.json.data.totals.confirmedCashReceipts, "5000.00");
    assert.equal(sBefore.json.data.totals.pendingCustodyCash, "2000.00");
    assert.equal(sBefore.json.data.totals.pendingBankVerification, "3000.00");
    assert.equal(sBefore.json.data.totals.verifiedBankCollections, "0.00");
    assert.equal(sBefore.json.data.totals.cashExpenses, "1000.00");

    // 5. Verify pending bank deposit -> moves to verifiedBankCollections (NOT physical cash)
    const verifyBank = await api(
      "POST",
      `/api/owner/bank-verifications/${bankIntentId}/verify`,
      ownerCookie,
      { idempotencyKey: `verify-bank-${randomUUID()}` }
    );
    assert.equal(verifyBank.status, 200, JSON.stringify(verifyBank.json));

    // 6. Verify pending custody payment -> assign to Cashier drawer via custody-verifications
    const verifyCustody = await api(
      "POST",
      "/api/owner/cash-accountability/custody-verifications",
      ownerCookie,
      {
        idempotencyKey: `verify-cust-${randomUUID()}`,
        paymentId: pendingCustodyPaymentId,
        expectedRevision: 0,
        custodyStatus: "DESIGNATED_USER",
        custodyUserId: cashierId,
        effectiveBusinessDate: targetDay,
        reasonCode: "DELAYED_MANUAL_RECORDS",
        ownerReviewNote: "Confirmed cashier held the Rs. 2000 cash in drawer.",
      }
    );
    assert.equal(verifyCustody.status, 200, JSON.stringify(verifyCustody.json));

    // 7. Record opening floats: Owner Safe 10000.00, Cashier Drawer 4000.00
    const openOwner = await api(
      "POST",
      "/api/owner/cash-accountability/movements",
      ownerCookie,
      {
        idempotencyKey: `open-owner-${randomUUID()}`,
        businessDate: targetDay,
        movementType: "OPENING_FLOAT_VERIFICATION",
        custodyType: "OWNER_SAFE",
        amount: "10000.00",
        notes: "Verified Owner Safe opening float",
      }
    );
    assert.equal(openOwner.status, 200, JSON.stringify(openOwner.json));

    const openCashier = await api(
      "POST",
      "/api/owner/cash-accountability/movements",
      ownerCookie,
      {
        idempotencyKey: `open-cashier-${randomUUID()}`,
        businessDate: targetDay,
        movementType: "OPENING_FLOAT_VERIFICATION",
        custodyType: "CASHIER_DRAWER",
        custodyUserId: cashierId,
        amount: "4000.00",
        notes: "Verified Cashier Drawer opening float",
      }
    );
    assert.equal(openCashier.status, 200, JSON.stringify(openCashier.json));

    // 8. Handover Cashier -> Owner (3000.00), erroneous Owner -> Cashier (500.00) + Reversal, and Bank Deposit from Owner Safe (2500.00)
    const c2o = await api(
      "POST",
      "/api/owner/cash-accountability/movements",
      ownerCookie,
      {
        idempotencyKey: `c2o-${randomUUID()}`,
        businessDate: targetDay,
        movementType: "CASHIER_TO_OWNER_HANDOVER",
        custodyUserId: cashierId,
        amount: "3000.00",
        notes: "Cashier handed over Rs. 3000 to Owner safe",
      }
    );
    assert.equal(c2o.status, 200);

    const errO2C = await api(
      "POST",
      "/api/owner/cash-accountability/movements",
      ownerCookie,
      {
        idempotencyKey: `o2c-err-${randomUUID()}`,
        businessDate: targetDay,
        movementType: "OWNER_TO_CASHIER_HANDOVER",
        custodyUserId: cashierId,
        amount: "500.00",
        notes: "Erroneous handover entry to be reversed",
      }
    );
    assert.equal(errO2C.status, 200);
    const errMovId = Number(errO2C.json.data.movement.id);

    const revErr = await api(
      "POST",
      "/api/owner/cash-accountability/movements",
      ownerCookie,
      {
        idempotencyKey: `rev-err-${randomUUID()}`,
        businessDate: targetDay,
        movementType: "MOVEMENT_REVERSAL",
        reversesMovementId: errMovId,
        amount: "500.00",
        notes: "Reversing erroneous handover entry",
      }
    );
    assert.equal(revErr.status, 200);

    // Double-reversal rejected
    const revTwice = await api(
      "POST",
      "/api/owner/cash-accountability/movements",
      ownerCookie,
      {
        idempotencyKey: `rev-twice-${randomUUID()}`,
        businessDate: targetDay,
        movementType: "MOVEMENT_REVERSAL",
        reversesMovementId: errMovId,
        amount: "500.00",
        notes: "Should reject duplicate reversal",
      }
    );
    assert.equal(revTwice.status, 409);
    assert.equal(revTwice.json.error.code, "ALREADY_REVERSED");

    const bankDep = await api(
      "POST",
      "/api/owner/cash-accountability/movements",
      ownerCookie,
      {
        idempotencyKey: `bank-dep-${randomUUID()}`,
        businessDate: targetDay,
        movementType: "CASH_BANK_DEPOSIT",
        fromCustodyType: "OWNER_SAFE",
        amount: "2500.00",
        bankReference: "BOC-SAFE-772",
        notes: "Deposited Rs. 2500 cash from Owner safe to bank",
      }
    );
    assert.equal(bankDep.status, 200);

    // 9. Check math before physical counts:
    // Owner Safe: opening 10000 + handoverIn 3000 - expense 1000 - bankDeposit 2500 = 9500.00
    // Cashier Drawer: opening 4000 + cashReceipts (5000+2000=7000) - handoverOut 3000 = 8000.00
    const sMid = await api(
      "GET",
      `/api/owner/cash-accountability/summary?dateFrom=${targetDay}&dateTo=${targetDay}`,
      ownerCookie
    );
    assert.equal(sMid.status, 200);
    assert.equal(sMid.json.data.totals.confirmedCashReceipts, "7000.00");
    assert.equal(sMid.json.data.totals.verifiedBankCollections, "3000.00");
    assert.equal(sMid.json.data.totals.pendingCustodyCash, "0.00");
    assert.equal(sMid.json.data.totals.pendingBankVerification, "0.00");

    const ownerHolder = sMid.json.data.holders.find(
      (h: { custodyType: string }) => h.custodyType === "OWNER_SAFE"
    );
    const cashierHolder = sMid.json.data.holders.find(
      (h: { custodyType: string; userId: string }) =>
        h.custodyType === "CASHIER_DRAWER" && h.userId === cashierId
    );
    assert.equal(ownerHolder.expectedClosingCash, "9500.00");
    assert.equal(cashierHolder.expectedClosingCash, "8000.00");

    // 10. Record physical cash counts:
    // Owner Safe: exact match 9500.00 -> MATCHED
    // Cashier Drawer: shortage 7900.00 -> -100.00 SHORTAGE, then revision 2 RESOLVED_EXPLAINED
    const recOwner = await api(
      "POST",
      "/api/owner/cash-accountability/reconciliations",
      ownerCookie,
      {
        idempotencyKey: `rec-owner-${randomUUID()}`,
        businessDate: targetDay,
        custodyType: "OWNER_SAFE",
        actualCountedCash: "9500.00",
        ownerResolutionStatus: "RESOLVED_EXPLAINED",
        ownerResolutionNote: "Owner safe cash matched expected closing balance.",
      }
    );
    assert.equal(recOwner.status, 200, JSON.stringify(recOwner.json));
    assert.equal(recOwner.json.data.reconciliation.varianceClassification, "MATCHED");
    assert.equal(recOwner.json.data.reconciliation.varianceAmount, "0.00");

    const recCashier1 = await api(
      "POST",
      "/api/owner/cash-accountability/reconciliations",
      ownerCookie,
      {
        idempotencyKey: `rec-cashier-1-${randomUUID()}`,
        businessDate: targetDay,
        custodyType: "CASHIER_DRAWER",
        custodyUserId: cashierId,
        actualCountedCash: "7900.00",
        cashierExplanation: "Misplaced Rs. 100 note",
        ownerResolutionStatus: "UNDER_REVIEW",
      }
    );
    assert.equal(recCashier1.status, 200);
    assert.equal(recCashier1.json.data.reconciliation.revision, 1);
    assert.equal(recCashier1.json.data.reconciliation.varianceClassification, "SHORTAGE");
    assert.equal(recCashier1.json.data.reconciliation.varianceAmount, "-100.00");

    const recCashier2 = await api(
      "POST",
      "/api/owner/cash-accountability/reconciliations",
      ownerCookie,
      {
        idempotencyKey: `rec-cashier-2-${randomUUID()}`,
        businessDate: targetDay,
        custodyType: "CASHIER_DRAWER",
        custodyUserId: cashierId,
        actualCountedCash: "8000.00",
        cashierExplanation: "Found Rs. 100 note under tray",
        ownerResolutionStatus: "RESOLVED_EXPLAINED",
        ownerResolutionNote: "Recounted drawer with cashier; full Rs. 8000 verified.",
      }
    );
    assert.equal(recCashier2.status, 200);
    assert.equal(recCashier2.json.data.reconciliation.revision, 2);
    assert.equal(recCashier2.json.data.reconciliation.varianceClassification, "MATCHED");

    // Final summary is COMPLETE with 0.00 variance!
    const sFinal = await api(
      "GET",
      `/api/owner/cash-accountability/summary?dateFrom=${targetDay}&dateTo=${targetDay}`,
      ownerCookie
    );
    assert.equal(sFinal.status, 200);
    assert.equal(sFinal.json.data.status, "COMPLETE");
    assert.equal(sFinal.json.data.totals.varianceAmount, "0.00");

    // 11. Append-only DB immutability checks
    await assert.rejects(
      () =>
        adminPool.query(
          "UPDATE public.cash_custody_movements SET amount = 1.00 WHERE id = $1",
          [errMovId]
        ),
      /append-only|immutable/i
    );
    await assert.rejects(
      () =>
        adminPool.query(
          "DELETE FROM public.cash_reconciliation_records WHERE id = $1",
          [recOwner.json.data.reconciliation.id]
        ),
      /append-only|immutable/i
    );
  });
});
