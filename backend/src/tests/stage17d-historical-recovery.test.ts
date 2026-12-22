import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import { hashPassword } from "../modules/auth/password.js";
import { colomboTodayIso, addDaysIso } from "../modules/reports/reporting-period.js";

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

describe("Stage 17D — Owner Historical Data Recovery Centre & Auth Feature-Flag Contract", () => {
  before(async () => {
    const appUrl = new URL(TEST_URL);
    appUrl.username = "npr_app_user";
    appUrl.password = process.env.NPR_TEST_APP_USER_PASSWORD ?? "test_runtime_pw";
    appPool = new Pool({ connectionString: appUrl.toString(), max: 8 });

    const suffix = randomUUID().slice(0, 8);
    const ownerUsername = `owner17d_${suffix}`;
    const cashierUsername = `cashier17d_${suffix}`;
    const oHash = await hashPassword("OwnerPass#17d");
    const cHash = await hashPassword("CashierPass#17d");

    ownerId = (
      await adminPool.query<{ id: string }>(
        `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
         VALUES ($1, $2, 'Stage17D Owner', 'OWNER', true) RETURNING id`,
        [ownerUsername, oHash]
      )
    ).rows[0].id;
    cashierId = (
      await adminPool.query<{ id: string }>(
        `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
         VALUES ($1, $2, 'Stage17D Cashier', 'CASHIER', true) RETURNING id`,
        [cashierUsername, cHash]
      )
    ).rows[0].id;

    customerId = Number(
      (
        await adminPool.query<{ id: string }>(
          `INSERT INTO public.customers (name, phone, location)
           VALUES ('Stage17D Customer', '0775551700', 'Gampaha') RETURNING id`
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
      password: "OwnerPass#17d",
    });
    assert.equal(loginO.status, 200);
    ownerCookie = (loginO.headers.get("set-cookie") ?? "").split(";")[0];

    const loginC = await api("POST", "/api/auth/login", undefined, {
      username: cashierUsername,
      password: "CashierPass#17d",
    });
    assert.equal(loginC.status, 200);
    cashierCookie = (loginC.headers.get("set-cookie") ?? "").split(";")[0];
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appPool.end();
    await adminPool.end();
  });

  it("exposes Stage 17 feature flags in /api/auth/me accurately for disabled and enabled states", async () => {
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "false";
    process.env.STAGE17_NON_CASH_ENABLED = "false";
    const meDisabled = await api("GET", "/api/auth/me", cashierCookie);
    assert.equal(meDisabled.status, 200);
    assert.equal(meDisabled.json.data.features.stage17BusinessDatesEnabled, false);
    assert.equal(meDisabled.json.data.features.stage17NonCashEnabled, false);
    assert.match(meDisabled.json.data.features.colomboToday, /^\d{4}-\d{2}-\d{2}$/);

    process.env.STAGE17_BUSINESS_DATES_ENABLED = "true";
    process.env.STAGE17_NON_CASH_ENABLED = "true";
    const meEnabled = await api("GET", "/api/auth/me", ownerCookie);
    assert.equal(meEnabled.status, 200);
    assert.equal(meEnabled.json.data.features.stage17BusinessDatesEnabled, true);
    assert.equal(meEnabled.json.data.features.stage17NonCashEnabled, true);
  });

  it("enforces Owner-only authorization, validates business rules & payroll guard, commits idempotent batches with zero monetary delta, and blocks append-only mutations", async () => {
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "true";
    process.env.STAGE17_NON_CASH_ENABLED = "true";

    const today = colomboTodayIso();
    const tenDaysAgo = addDaysIso(today, -10);
    const fiveDaysAgo = addDaysIso(today, -5);
    const threeDaysAgo = addDaysIso(today, -3);
    const tomorrow = addDaysIso(today, 1);

    // 1. Cashier denied from all Historical Recovery endpoints
    const cList = await api("GET", "/api/owner/historical-recovery/records", cashierCookie);
    assert.equal(cList.status, 403);
    const cPreview = await api("POST", "/api/owner/historical-recovery/batches/preview", cashierCookie, {
      reasonCode: "DELAYED_MANUAL_RECORDS",
      ownerReviewNote: "Cashier should never be allowed here",
      items: [{ entityType: "INVOICE", entityId: 1, expectedRevision: 0, attributionStatus: "OWNER_VERIFIED", effectiveBusinessDate: today }],
    });
    assert.equal(cPreview.status, 403);

    // 2. Create historical invoice (with initial cash payment) + approved worker advance
    const invCreate = await api("POST", "/api/invoice-intents", ownerCookie, {
      clientIntentKey: `17d-inv-${randomUUID().slice(0, 10)}`,
      customerId,
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "2000.00",
      initialCashTendered: "2000.00",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: fiveDaysAgo,
      saleLateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
      initialPaymentDateEntryMode: "LATE_ENTRY",
      initialPaymentDate: threeDaysAgo,
      initialPaymentLateReasonCode: "DELAYED_MANUAL_RECORDS",
    });
    assert.equal(invCreate.status, 201, JSON.stringify(invCreate.json));
    const invReady = await api("PATCH", `/api/invoice-intents/${invCreate.json.data.intent.id}`, ownerCookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    const invCommit = await api("POST", `/api/invoice-intents/${invCreate.json.data.intent.id}/submit`, ownerCookie, {
      requestHash: invReady.json.data.requestHash,
    });
    assert.equal(invCommit.status, 200);
    const invoiceId = Number(invCommit.json.data.invoice.id);
    const invoiceNumber = invCommit.json.data.invoice.invoiceNumber;
    const paymentId = Number(invCommit.json.data.invoice.payments[0].id);
    const receiptNumber = invCommit.json.data.invoice.payments[0].receiptNumber;

    // Seed an APPROVED payroll period in 2025-01 and a worker advance inside it
    const workerId = Number(
      (
        await adminPool.query<{ id: string }>(
          `INSERT INTO public.workers (worker_code, full_name, designation, employment_status, created_by_user_id)
           VALUES ($1, 'Stage17D Worker', 'Driver', 'ACTIVE', $2) RETURNING id`,
          [`W17D-${randomUUID().slice(0, 6)}`, ownerId]
        )
      ).rows[0].id
    );
    const periodRes = await api("POST", "/api/payroll/periods", ownerCookie, {
      periodLabel: `Jan 2025 Locked ${randomUUID().slice(0, 6)}`,
      startDate: "2025-01-01",
      endDate: "2025-01-31",
    });
    assert.equal(periodRes.status, 201, JSON.stringify(periodRes.json));
    const periodId = Number(periodRes.json.data.period.id);

    const advRes = await api("POST", "/api/payroll/advances", ownerCookie, {
      workerId,
      advanceDate: "2025-01-15",
      amount: "1000.00",
      reason: "Approved period advance",
      idempotencyKey: `adv17d-${randomUUID()}`,
    });
    assert.equal(advRes.status, 201, JSON.stringify(advRes.json));
    const advId = Number(advRes.json.data.advance.id);

    const entryRes = await adminPool.query<{ id: string }>(
      `SELECT id::text FROM public.payroll_entries WHERE payroll_period_id = $1 AND worker_id = $2`,
      [periodId, workerId]
    );
    const entryId = Number(entryRes.rows[0].id);
    const manualSalRes = await api("PUT", `/api/payroll/entries/${entryId}/salary`, ownerCookie, {
      expectedVersion: 1,
      grossSalary: "25000.00",
      reason: "Monthly gross for Stage 17D test",
    });
    assert.equal(manualSalRes.status, 200, JSON.stringify(manualSalRes.json));
    const approveEntryRes = await api("POST", `/api/payroll/entries/${entryId}/approve`, ownerCookie, {
      expectedVersion: 2,
    });
    assert.equal(approveEntryRes.status, 200, JSON.stringify(approveEntryRes.json));

    // 3. Browse records as Owner
    const browse = await api("GET", `/api/owner/historical-recovery/records?entityType=INVOICE&search=${encodeURIComponent(invoiceNumber)}`, ownerCookie);
    assert.equal(browse.status, 200);
    assert.equal(browse.json.data.items.length, 1);
    assert.equal(browse.json.data.items[0].effectiveBusinessDate, fiveDaysAgo);

    // 4. Reject invalid attributions: future date, invoice after payment, payment before invoice, non-cash without ref, worker advance out of approved payroll
    const badFuture = await api("POST", "/api/owner/historical-recovery/batches/preview", ownerCookie, {
      reasonCode: "DELAYED_MANUAL_RECORDS",
      ownerReviewNote: "Testing future date rejection",
      items: [{ entityType: "INVOICE", entityId: invoiceId, expectedRevision: 0, attributionStatus: "OWNER_CORRECTED", effectiveBusinessDate: tomorrow }],
    });
    assert.equal(badFuture.status, 400);
    assert.equal(badFuture.json.error.code, "FUTURE_BUSINESS_DATE");

    const badInvAfterPay = await api("POST", "/api/owner/historical-recovery/batches/preview", ownerCookie, {
      reasonCode: "DELAYED_MANUAL_RECORDS",
      ownerReviewNote: "Testing invoice date after payment rejection",
      items: [{ entityType: "INVOICE", entityId: invoiceId, expectedRevision: 0, attributionStatus: "OWNER_CORRECTED", effectiveBusinessDate: today }],
    });
    assert.equal(badInvAfterPay.status, 400);
    assert.equal(badInvAfterPay.json.error.code, "INVOICE_SALE_AFTER_PAYMENT");

    const badPayBeforeInv = await api("POST", "/api/owner/historical-recovery/batches/preview", ownerCookie, {
      reasonCode: "DELAYED_MANUAL_RECORDS",
      ownerReviewNote: "Testing payment date before invoice rejection",
      items: [{ entityType: "PAYMENT", entityId: paymentId, expectedRevision: 0, attributionStatus: "OWNER_CORRECTED", effectiveBusinessDate: tenDaysAgo }],
    });
    assert.equal(badPayBeforeInv.status, 400);
    assert.equal(badPayBeforeInv.json.error.code, "PAYMENT_PREDATES_INVOICE_SALE_DATE");

    const badNoRef = await api("POST", "/api/owner/historical-recovery/batches/preview", ownerCookie, {
      reasonCode: "DELAYED_MANUAL_RECORDS",
      ownerReviewNote: "Testing bank method without reference rejection",
      items: [{ entityType: "PAYMENT", entityId: paymentId, expectedRevision: 0, attributionStatus: "OWNER_CORRECTED", effectiveBusinessDate: threeDaysAgo, effectivePaymentMethod: "BANK_DEPOSIT" }],
    });
    assert.equal(badNoRef.status, 400);
    assert.equal(badNoRef.json.error.code, "EXTERNAL_REFERENCE_REQUIRED");

    const badAdvMove = await api("POST", "/api/owner/historical-recovery/batches", ownerCookie, {
      idempotencyKey: `bad-adv-${randomUUID()}`,
      reasonCode: "DELAYED_MANUAL_RECORDS",
      ownerReviewNote: "Attempt moving advance out of locked payroll",
      items: [{ entityType: "WORKER_ADVANCE", entityId: advId, expectedRevision: 0, attributionStatus: "OWNER_CORRECTED", effectiveBusinessDate: fiveDaysAgo }],
    });
    assert.equal(badAdvMove.status, 409, JSON.stringify(badAdvMove.json));
    assert.equal(badAdvMove.json.error.code, "ATTRIBUTION_GUARD_REJECTED");

    // 5. Valid batch preview & commit (rev 1) with idempotent replay and conflict
    const batchKey = `batch-17d-${randomUUID()}`;
    const previewOk = await api("POST", "/api/owner/historical-recovery/batches/preview", ownerCookie, {
      reasonCode: "DELAYED_MANUAL_RECORDS",
      ownerReviewNote: "Physical quarry book shows invoice issued 10 days ago and paid via bank slip.",
      items: [
        { entityType: "INVOICE", entityId: invoiceId, expectedRevision: 0, attributionStatus: "OWNER_CORRECTED", effectiveBusinessDate: tenDaysAgo },
        {
          entityType: "PAYMENT",
          entityId: paymentId,
          expectedRevision: 0,
          attributionStatus: "OWNER_CORRECTED",
          effectiveBusinessDate: fiveDaysAgo,
          effectivePaymentMethod: "BANK_DEPOSIT",
          effectiveExternalReference: "BOC-HIST-441",
          effectiveCustodyStatus: "BANK_ACCOUNT",
        },
      ],
    });
    assert.equal(previewOk.status, 200);
    assert.equal(previewOk.json.data.valid, true);

    const commitPayload = {
      idempotencyKey: batchKey,
      reasonCode: "DELAYED_MANUAL_RECORDS",
      ownerReviewNote: "Physical quarry book shows invoice issued 10 days ago and paid via bank slip.",
      items: [
        { entityType: "INVOICE", entityId: invoiceId, expectedRevision: 0, attributionStatus: "OWNER_CORRECTED", effectiveBusinessDate: tenDaysAgo },
        {
          entityType: "PAYMENT",
          entityId: paymentId,
          expectedRevision: 0,
          attributionStatus: "OWNER_CORRECTED",
          effectiveBusinessDate: fiveDaysAgo,
          effectivePaymentMethod: "BANK_DEPOSIT",
          effectiveExternalReference: "BOC-HIST-441",
          effectiveCustodyStatus: "BANK_ACCOUNT",
        },
      ],
    };

    const commit1 = await api("POST", "/api/owner/historical-recovery/batches", ownerCookie, commitPayload);
    assert.equal(commit1.status, 200);
    assert.equal(commit1.json.data.replayed, false);
    assert.equal(commit1.json.data.batch.reconciliationProof.verifiedZeroDelta, true);

    // Idempotent replay
    const commitReplay = await api("POST", "/api/owner/historical-recovery/batches", ownerCookie, commitPayload);
    assert.equal(commitReplay.status, 200);
    assert.equal(commitReplay.json.data.replayed, true);

    // Conflicting idempotency key
    const commitConflict = await api("POST", "/api/owner/historical-recovery/batches", ownerCookie, {
      ...commitPayload,
      ownerReviewNote: "Different review note with same idempotency key",
    });
    assert.equal(commitConflict.status, 409);
    assert.equal(commitConflict.json.error.code, "IDEMPOTENCY_CONFLICT");

    // 6. Sequential revision 2 preserving unchanged fields (payment method & ref) + stale expectedRevision 409
    const staleRev = await api("POST", "/api/owner/historical-recovery/batches", ownerCookie, {
      idempotencyKey: `stale-rev-${randomUUID()}`,
      reasonCode: "OTHER",
      ownerReviewNote: "Stale expectedRevision test for payment",
      items: [{ entityType: "PAYMENT", entityId: paymentId, expectedRevision: 0, attributionStatus: "OWNER_CORRECTED", effectiveBusinessDate: threeDaysAgo }],
    });
    assert.equal(staleRev.status, 409);
    assert.equal(staleRev.json.error.code, "STALE_ATTRIBUTION_REVISION");

    const rev2 = await api("POST", "/api/owner/historical-recovery/batches", ownerCookie, {
      idempotencyKey: `rev2-${randomUUID()}`,
      reasonCode: "OTHER",
      ownerReviewNote: "Updating effective payment date to 3 days ago while preserving bank slip",
      items: [{ entityType: "PAYMENT", entityId: paymentId, expectedRevision: 1, attributionStatus: "OWNER_CORRECTED", effectiveBusinessDate: threeDaysAgo }],
    });
    assert.equal(rev2.status, 200);
    assert.equal(rev2.json.data.historyItems[0].revision, 2);
    assert.equal(rev2.json.data.historyItems[0].effectivePaymentMethod, "BANK_DEPOSIT");
    assert.equal(rev2.json.data.historyItems[0].effectiveExternalReference, "BOC-HIST-441");

    // History endpoint shows both revisions
    const histRes = await api("GET", `/api/owner/historical-recovery/records/PAYMENT/${paymentId}/history`, ownerCookie);
    assert.equal(histRes.status, 200);
    assert.equal(histRes.json.data.history.length, 2);

    // 7. Original invoice number, receipt number, and customer balances preserved
    const invCheck = await api("GET", `/api/invoices/${invoiceId}`, ownerCookie);
    assert.equal(invCheck.status, 200);
    assert.equal(invCheck.json.data.invoice.invoiceNumber, invoiceNumber);
    assert.equal(invCheck.json.data.invoice.payments[0].receiptNumber, receiptNumber);
    assert.equal(invCheck.json.data.invoice.paidAmount, "2000.00");

    // 8. Append-only DB protection on financial_event_attributions & financial_attribution_batches
    await assert.rejects(
      () => adminPool.query("UPDATE public.financial_event_attributions SET effective_business_date = '2025-01-01' WHERE entity_id = $1", [paymentId]),
      /immutable|cannot be modified|append-only/i
    );
    await assert.rejects(
      () => adminPool.query("DELETE FROM public.financial_attribution_batches WHERE id = $1", [commit1.json.data.batch.id]),
      /immutable|cannot be deleted|append-only/i
    );

    // 9. Stage 17E Phase A: Row-scoped reconciliation proof & unrelated concurrent financial posting
    assert.equal(commit1.json.data.batch.reconciliationProof.scope, "ROW_SCOPED");
    const [unrelatedInvRes, concurrentAttrRes] = await Promise.all([
      api("POST", "/api/invoices", ownerCookie, {
        idempotencyKey: `inv-conc-${randomUUID()}`,
        customer: {
          name: "Concurrent Unrelated Buyer",
          phone: "0771122334",
          location: "Colombo",
        },
        hasTransport: false,
        transportFee: 0,
        items: [{ materialId, vehicleCategory: "TRACTOR", quantity: 1 }],
      }),
      api("POST", "/api/owner/historical-recovery/batches", ownerCookie, {
        idempotencyKey: `conc-unrelated-${randomUUID()}`,
        reasonCode: "DELAYED_MANUAL_RECORDS",
        ownerReviewNote: "Attribution during unrelated concurrent invoice creation",
        items: [
          {
            entityType: "INVOICE",
            entityId: invoiceId,
            expectedRevision: 1,
            attributionStatus: "OWNER_VERIFIED",
            effectiveBusinessDate: tenDaysAgo,
          },
        ],
      }),
    ]);
    assert.equal(unrelatedInvRes.status, 201, JSON.stringify(unrelatedInvRes.json));
    assert.equal(concurrentAttrRes.status, 200, JSON.stringify(concurrentAttrRes.json));
    assert.equal(concurrentAttrRes.json.data.batch.reconciliationProof.scope, "ROW_SCOPED");

    // 10. Stage 17E Phase A: Concurrent attribution batches on same entity -> 1 wins (200), 1 gets 409 STALE_ATTRIBUTION_REVISION
    const [raceA, raceB] = await Promise.all([
      api("POST", "/api/owner/historical-recovery/batches", ownerCookie, {
        idempotencyKey: `race-a-${randomUUID()}`,
        reasonCode: "OTHER",
        ownerReviewNote: "Concurrent race batch A for payment attribution",
        items: [
          {
            entityType: "PAYMENT",
            entityId: paymentId,
            expectedRevision: 2,
            attributionStatus: "OWNER_CORRECTED",
            effectiveBusinessDate: threeDaysAgo,
          },
        ],
      }),
      api("POST", "/api/owner/historical-recovery/batches", ownerCookie, {
        idempotencyKey: `race-b-${randomUUID()}`,
        reasonCode: "OTHER",
        ownerReviewNote: "Concurrent race batch B for payment attribution",
        items: [
          {
            entityType: "PAYMENT",
            entityId: paymentId,
            expectedRevision: 2,
            attributionStatus: "OWNER_CORRECTED",
            effectiveBusinessDate: threeDaysAgo,
          },
        ],
      }),
    ]);
    const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409], JSON.stringify({ raceA: raceA.json, raceB: raceB.json }));
    const loser = raceA.status === 409 ? raceA : raceB;
    assert.equal(loser.json.error.code, "STALE_ATTRIBUTION_REVISION");
  });
});
