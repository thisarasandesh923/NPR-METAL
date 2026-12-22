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

describe("Stage 18A.1 — Stage 17 Flag-Disable Safe Recovery & Existing Record Visibility", () => {
  before(async () => {
    const appUrl = new URL(TEST_URL);
    appUrl.username = "npr_app_user";
    appUrl.password = process.env.NPR_TEST_APP_USER_PASSWORD ?? "test_runtime_pw";
    appPool = new Pool({ connectionString: appUrl.toString(), max: 8 });

    const suffix = randomUUID().slice(0, 8);
    const ownerUsername = `owner18a_${suffix}`;
    const cashierUsername = `cashier18a_${suffix}`;
    const oHash = await hashPassword("OwnerPass#18a");
    const cHash = await hashPassword("CashierPass#18a");

    await adminPool.query(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage18A Owner', 'OWNER', true),
              ($3, $4, 'Stage18A Cashier', 'CASHIER', true)`,
      [ownerUsername, oHash, cashierUsername, cHash]
    );

    customerId = Number(
      (
        await adminPool.query<{ id: string }>(
          `INSERT INTO public.customers (name, phone, location)
           VALUES ('Stage18A Customer', '0775551800', 'Galle') RETURNING id`
        )
      ).rows[0].id
    );

    materialId = 1;
    await adminPool.query(`UPDATE public.materials SET is_active = true WHERE id = $1`, [materialId]);
    await adminPool.query(
      `UPDATE public.material_vehicle_prices SET price_per_ft3 = 5000.00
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

    ownerCookie = ((await api("POST", "/api/auth/login", undefined, { username: ownerUsername, password: "OwnerPass#18a" })).headers.get("set-cookie") ?? "").split(";")[0];
    cashierCookie = ((await api("POST", "/api/auth/login", undefined, { username: cashierUsername, password: "CashierPass#18a" })).headers.get("set-cookie") ?? "").split(";")[0];
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appPool.end();
    await adminPool.end();
  });

  it("preserves & processes existing v2 intents, pending bank verifications, attributions & custody records after disabling Stage 17 flags", async () => {
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "true";
    process.env.STAGE17_NON_CASH_ENABLED = "true";

    const today = colomboTodayIso();
    const yesterday = addDaysIso(today, -1);

    // 1. Create v2 backdated invoice while flags are enabled
    const invDraft = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `18a-inv-${randomUUID().slice(0, 8)}`,
      customerId,
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: yesterday,
      saleLateEntryReasonCode: "POWER_CUT",
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
    });
    assert.equal(invDraft.status, 201);
    const invReady = await api("PATCH", `/api/invoice-intents/${invDraft.json.data.intent.id}`, cashierCookie, { expectedRevision: 1, confirmReady: true });
    const invSub = await api("POST", `/api/invoice-intents/${invDraft.json.data.intent.id}/submit`, cashierCookie, { requestHash: invReady.json.data.requestHash });
    assert.equal(invSub.status, 200);
    const invoiceId = Number(invSub.json.data.invoice.id);

    // 2. Create pending bank verification intent, historical attribution batch, and cash custody movement
    const bankDraft = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `18a-bank-${randomUUID().slice(0, 8)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: invoiceId,
      paymentAmount: "2000.00",
      paymentDateEntryMode: "SAME_DAY",
      actualPaymentDate: today,
      paymentMethod: "BANK_DEPOSIT",
      externalReference: "BOC-18A-555",
    });
    assert.equal(bankDraft.status, 201);
    const bankIntentId = String(bankDraft.json.data.intent.id);
    const bankReady = await api("PATCH", `/api/payment-intents/${bankIntentId}`, cashierCookie, { expectedRevision: 1, confirmReady: true });
    assert.equal((await api("POST", `/api/payment-intents/${bankIntentId}/submit`, cashierCookie, { requestHash: bankReady.json.data.intent.requestHash })).status, 200);

    const attrRes = await api("POST", "/api/owner/historical-recovery/batches", ownerCookie, {
      idempotencyKey: `18a-attr-${randomUUID()}`,
      reasonCode: "DELAYED_MANUAL_RECORDS",
      ownerReviewNote: "Verified Stage 18A attribution before flag disable.",
      items: [{ entityType: "INVOICE", entityId: invoiceId, expectedRevision: 0, attributionStatus: "OWNER_VERIFIED", effectiveBusinessDate: yesterday }],
    });
    assert.equal(attrRes.status, 200);

    const movRes = await api("POST", "/api/owner/cash-accountability/movements", ownerCookie, {
      idempotencyKey: `18a-mov-${randomUUID()}`,
      businessDate: today,
      movementType: "OPENING_FLOAT_VERIFICATION",
      custodyType: "OWNER_SAFE",
      amount: "5000.00",
      notes: "Stage 18A safe opening float",
    });
    assert.equal(movRes.status, 200);

    // 3. Disable Stage 17 feature flags
    process.env.STAGE17_BUSINESS_DATES_ENABLED = "false";
    process.env.STAGE17_NON_CASH_ENABLED = "false";

    // New backdated & non-cash drafts rejected cleanly with 409
    const blockedLate = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `18a-blk1-${randomUUID().slice(0, 8)}`,
      customerId,
      hasTransport: false,
      transportFee: "0.00",
      saleDateEntryMode: "LATE_ENTRY",
      actualSaleDate: yesterday,
      saleLateEntryReasonCode: "POWER_CUT",
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
    });
    assert.equal(blockedLate.status, 409);

    const blockedBank = await api("POST", "/api/payment-intents", cashierCookie, {
      clientIntentKey: `18a-blk2-${randomUUID().slice(0, 8)}`,
      customerId,
      allocationMode: "SINGLE",
      singleInvoiceId: invoiceId,
      paymentAmount: "1000.00",
      paymentMethod: "BANK_TRANSFER",
      externalReference: "CEFTS-BLK",
    });
    assert.equal(blockedBank.status, 409);

    // Existing pending bank verifications remain visible and Owner can still verify & commit!
    const pendQueue = await api("GET", "/api/owner/bank-verifications/pending", ownerCookie);
    assert.equal(pendQueue.status, 200);
    const pendList = Array.isArray(pendQueue.json.data)
      ? pendQueue.json.data
      : pendQueue.json.data.items ?? pendQueue.json.data.pending ?? [];
    assert.ok(pendList.some((it: { id: string }) => it.id === bankIntentId));

    const verifyAfterDisable = await api("POST", `/api/owner/bank-verifications/${bankIntentId}/verify`, ownerCookie, {
      idempotencyKey: `18a-ver-${randomUUID()}`,
    });
    assert.equal(verifyAfterDisable.status, 200);

    // Existing attributions and custody records remain preserved and visible
    const attrRecords = await api("GET", "/api/owner/historical-recovery/records", ownerCookie);
    assert.equal(attrRecords.status, 200);
    assert.ok(attrRecords.json.data.items.some((r: { entityId: number; latestRevision: number }) => r.entityId === invoiceId && r.latestRevision === 1));

    const cashSummary = await api("GET", `/api/owner/cash-accountability/summary?dateFrom=${today}&dateTo=${today}`, ownerCookie);
    assert.equal(cashSummary.status, 200);
    assert.equal(cashSummary.json.data.totals.verifiedOpeningCash, "5000.00");

    // Legacy v1 invoice intent still succeeds when flags are disabled
    const v1Draft = await api("POST", "/api/invoice-intents", cashierCookie, {
      clientIntentKey: `18a-v1-legacy-${randomUUID().slice(0, 8)}`,
      customerId,
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "0.00",
      items: [{ materialId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
    });
    assert.equal(v1Draft.status, 201, JSON.stringify(v1Draft.json));
    assert.equal(v1Draft.json.data.intent.intentHashVersion, 1);
  });
});
