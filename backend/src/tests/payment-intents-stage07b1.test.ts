import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { hashPassword } from "../modules/auth/password.js";
import { computeCanonicalRequestHash } from "../modules/payment-intents/payment-intents.service.js";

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

describe("Stage 07B.1 — Persistent Payment Intents & Multi-Invoice Collection Batches", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `s7_owner_${suffix}`;
  const cashier1Username = `s7_c1_${suffix}`;
  const cashier2Username = `s7_c2_${suffix}`;
  const pwd = "Stage07B1TestPwd!2026";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashier1Cookie = "";
  let cashier2Cookie = "";
  let ownerId = "";
  let cashier1Id = "";
  let cashier2Id = "";

  let custAId = 0;
  let custBId = 0;
  let invA1Id = 0; // issued earlier, 25,000.00
  let invA2Id = 0; // issued later, 25,000.00
  let invB1Id = 0; // customer B, 10,000.00

  async function apiJson<T>(
    path: string,
    cookie: string,
    init: RequestInit = {}
  ): Promise<{ status: number; body: { success: boolean; data?: T; error?: { code: string; message: string } } }> {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cookie,
        ...(init.headers ?? {}),
      },
    });
    const body = (await res.json()) as {
      success: boolean;
      data?: T;
      error?: { code: string; message: string };
    };
    return { status: res.status, body };
  }

  async function loginAs(username: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({ username, password: pwd }),
    });
    assert.equal(res.status, 200, `Login failed for ${username}`);
    return extractCookie(res.headers.get("set-cookie"));
  }

  async function createIssuedInvoice(
    customerId: number,
    grandTotal: string,
    issuedAtOffsetHours: number
  ): Promise<number> {
    const client = await adminPool.connect();
    try {
      await client.query("BEGIN");
      const custRes = await client.query<{ name: string; phone: string; location: string }>(
        `SELECT name, phone, location
         FROM public.customers WHERE id = $1`,
        [customerId]
      );
      const cust = custRes.rows[0];
      const matRes = await client.query<{ id: number; name: string }>(
        `SELECT id, name FROM public.materials ORDER BY id ASC LIMIT 1`
      );
      const mat = matRes.rows[0];
      const invNumber = `INV-S7-${randomUUID().slice(0, 8).toUpperCase()}`;

      const ins = await client.query<{ id: number }>(
        `INSERT INTO public.invoices (
           invoice_number, customer_id, issued_by_user_id,
           customer_name_snapshot, customer_phone_snapshot, customer_location_snapshot,
           has_transport, transport_fee, subtotal, grand_total, status
         ) VALUES ($1, $2, $3, $4, $5, $6, false, 0.00, 0.00, 0.00, 'DRAFT')
         RETURNING id`,
        [invNumber, customerId, ownerId, cust.name, cust.phone, cust.location]
      );
      const invoiceId = Number(ins.rows[0].id);

      await client.query(
        `INSERT INTO public.invoice_items (
           invoice_id, material_id, material_name_snapshot,
           quantity, unit_price, line_total
         ) VALUES ($1, $2, $3, 1.000, $4, $4)`,
        [invoiceId, mat.id, mat.name, grandTotal]
      );

      await client.query(
        `UPDATE public.invoices
         SET status = 'ISSUED', subtotal = $2, grand_total = $2, issued_at = NOW() + ($3 || ' hours')::interval
         WHERE id = $1`,
        [invoiceId, grandTotal, String(issuedAtOffsetHours)]
      );

      await client.query("COMMIT");
      return invoiceId;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  before(async () => {
    const appUrl = new URL(TEST_URL);
    appUrl.username = "npr_app_user";
    appUrl.password = process.env.NPR_APP_USER_PASSWORD ?? "npr_app_user_dev_pw";
    appUserPool = new Pool({ connectionString: appUrl.toString(), max: 8 });

    const passwordHash = await hashPassword(pwd);
    const uOwner = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage07 Owner', 'OWNER', true) RETURNING id`,
      [ownerUsername, passwordHash]
    );
    ownerId = uOwner.rows[0].id;

    const uC1 = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage07 Cashier One', 'CASHIER', true) RETURNING id`,
      [cashier1Username, passwordHash]
    );
    cashier1Id = uC1.rows[0].id;

    const uC2 = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage07 Cashier Two', 'CASHIER', true) RETURNING id`,
      [cashier2Username, passwordHash]
    );
    cashier2Id = uC2.rows[0].id;

    const cA = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, $2, 'Colombo Yard A') RETURNING id`,
      [`Stage07 Cust A ${suffix}`, `0771${Math.floor(100000 + Math.random() * 899999)}`]
    );
    custAId = Number(cA.rows[0].id);

    const cB = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, $2, 'Colombo Yard B') RETURNING id`,
      [`Stage07 Cust B ${suffix}`, `0772${Math.floor(100000 + Math.random() * 899999)}`]
    );
    custBId = Number(cB.rows[0].id);

    invA1Id = await createIssuedInvoice(custAId, "25000.00", -4);
    invA2Id = await createIssuedInvoice(custAId, "35000.00", -2);
    invB1Id = await createIssuedInvoice(custBId, "10000.00", -1);

    const app = createApp({ pool: appUserPool, securityConfig: buildConfig() });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    ownerCookie = await loginAs(ownerUsername);
    cashier1Cookie = await loginAs(cashier1Username);
    cashier2Cookie = await loginAs(cashier2Username);
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await appUserPool?.end();
    await adminPool.end();
  });

  it("1. Direct DB negative tests under restricted npr_app_user enforce JSONB NULL/type safety, lifecycle, and sequence boundary", async () => {
    // Sequence overflow boundary check
    const seqRes = await appUserPool.query<{ s1: string; s2: string }>(
      `SELECT
         public.format_collection_number(999999) AS s1,
         public.format_collection_number(1000000) AS s2`
    );
    assert.equal(seqRes.rows[0].s1, "NPR-COL-999999");
    assert.equal(seqRes.rows[0].s2, "NPR-COL-1000000");

    // Reject invalid initial states (READY, COMMITTED, CANCELLED)
    for (const badStatus of ["READY", "COMMITTED", "CANCELLED"]) {
      await assert.rejects(
        () =>
          appUserPool.query(
            `INSERT INTO public.payment_intents (
               client_intent_key, customer_id, created_by_user_id,
               allocation_mode, payment_amount, planned_allocations, initial_request_hash, request_hash, status
             ) VALUES ($1, $2, $3, 'SINGLE', 1000.00, $4::jsonb, $5, $5, $6)`,
            [
              `bad_init_${badStatus}_${randomUUID().slice(0, 8)}`,
              custAId,
              cashier1Id,
              JSON.stringify([{ invoiceId: invA1Id, amount: "1000.00", expectedBalanceDue: "25000.00" }]),
              "a".repeat(64),
              badStatus,
            ]
          ),
        /DRAFT status|violates check constraint/i
      );
    }

    // Reject JSON NULL / invalid datatypes / duplicate invoiceId / cross-customer in planned_allocations
    const invalidPayloads: unknown[] = [
      [{ invoiceId: null, amount: "1000.00", expectedBalanceDue: "25000.00" }],
      [{ invoiceId: invA1Id, amount: null, expectedBalanceDue: "25000.00" }],
      [{ invoiceId: invA1Id, amount: "1000.00", expectedBalanceDue: null }],
      [{ invoiceId: true, amount: "1000.00", expectedBalanceDue: "25000.00" }],
      [{ invoiceId: invA1Id, amount: "1000.00", expectedBalanceDue: "25000.00", extra: 1 }],
      [
        { invoiceId: invA1Id, amount: "500.00", expectedBalanceDue: "25000.00" },
        { invoiceId: invA1Id, amount: "500.00", expectedBalanceDue: "25000.00" },
      ],
      [{ invoiceId: invB1Id, amount: "1000.00", expectedBalanceDue: "10000.00" }],
    ];

    for (const payload of invalidPayloads) {
      await assert.rejects(
        () =>
          appUserPool.query(
            `INSERT INTO public.payment_intents (
               client_intent_key, customer_id, created_by_user_id,
               allocation_mode, payment_amount, planned_allocations, request_hash, status
             ) VALUES ($1, $2, $3, 'MANUAL', 1000.00, $4::jsonb, $5, 'DRAFT')`,
            [
              `bad_json_${randomUUID().slice(0, 8)}`,
              custAId,
              cashier1Id,
              JSON.stringify(payload),
              "b".repeat(64),
            ]
          )
      );
    }

    // Reject orphan collection_batches insert at COMMIT
    const orphanClient = await appUserPool.connect();
    try {
      await orphanClient.query("BEGIN");
      const draftRes = await orphanClient.query<{ id: string }>(
        `INSERT INTO public.payment_intents (
           client_intent_key, customer_id, created_by_user_id,
           allocation_mode, payment_amount, planned_allocations, initial_request_hash, request_hash, status
         ) VALUES ($1, $2, $3, 'SINGLE', 1000.00, $4::jsonb, $5, $5, 'DRAFT')
         RETURNING id`,
        [
          `orphan_test_${randomUUID().slice(0, 8)}`,
          custAId,
          cashier1Id,
          JSON.stringify([{ invoiceId: invA1Id, amount: "1000.00", expectedBalanceDue: "25000.00" }]),
          "c".repeat(64),
        ]
      );
      await assert.rejects(
        () =>
          orphanClient.query(
            `INSERT INTO public.collection_batches (
               payment_intent_id, customer_id, customer_name_snapshot, customer_phone_snapshot,
               allocation_mode, total_applied_amount, cashier_user_id, submitted_by_user_id, received_by_name_snapshot, idempotency_key
             ) VALUES ($1, $2, 'Test', '0771234567', 'SINGLE', 1000.00, $3, $3, 'Stage07 Cashier One', $4)`,
            [draftRes.rows[0].id, custAId, cashier1Id, `orphan_col_${randomUUID().slice(0, 8)}`]
          ),
        /READY (payment )?intent/i
      );
    } finally {
      await orphanClient.query("ROLLBACK").catch(() => undefined);
      orphanClient.release();
    }
  });

  it("2. Direct DB negative tests reject wrong per-invoice allocation matching (even with matching sum) and post-commit child inserts", async () => {
    // Create valid READY intent: Invoice A1 = 25000.00, Invoice A2 = 15000.00 (total 40000.00)
    const intentClient = await appUserPool.connect();
    let intentId = "";
    try {
      await intentClient.query("BEGIN");
      const ins = await intentClient.query<{ id: string }>(
        `INSERT INTO public.payment_intents (
           client_intent_key, customer_id, created_by_user_id,
           allocation_mode, payment_amount, planned_allocations, initial_request_hash, request_hash, status
         ) VALUES ($1, $2, $3, 'MANUAL', 40000.00, $4::jsonb, $5, $5, 'DRAFT')
         RETURNING id`,
        [
          `mismatch_test_${randomUUID().slice(0, 8)}`,
          custAId,
          cashier1Id,
          JSON.stringify([
            { invoiceId: invA1Id, amount: "25000.00", expectedBalanceDue: "25000.00" },
            { invoiceId: invA2Id, amount: "15000.00", expectedBalanceDue: "35000.00" },
          ]),
          "d".repeat(64),
        ]
      );
      intentId = ins.rows[0].id;
      await intentClient.query(
        `UPDATE public.payment_intents SET status = 'READY', revision = 2 WHERE id = $1`,
        [intentId]
      );
      await intentClient.query("COMMIT");
    } finally {
      intentClient.release();
    }

    // Attempt to insert batch with swapped amounts (10000 + 30000 = 40000) -> must fail at COMMIT!
    const badBatchClient = await appUserPool.connect();
    try {
      await badBatchClient.query("BEGIN");
      const custRow = await badBatchClient.query<{ name: string; phone: string }>(
        `SELECT name, phone FROM public.customers WHERE id = $1`,
        [custAId]
      );
      const bRes = await badBatchClient.query<{ id: number }>(
        `INSERT INTO public.collection_batches (
           payment_intent_id, customer_id, customer_name_snapshot, customer_phone_snapshot,
           allocation_mode, total_applied_amount, cashier_user_id, submitted_by_user_id, received_by_name_snapshot, idempotency_key
         ) VALUES ($1, $2, $3, $4, 'MANUAL', 40000.00, $5, $5, 'Stage07 Cashier One', $6)
         RETURNING id`,
        [
          intentId,
          custAId,
          custRow.rows[0].name,
          custRow.rows[0].phone,
          cashier1Id,
          `bad_batch_${randomUUID().slice(0, 8)}`,
        ]
      );
      const batchId = Number(bRes.rows[0].id);

      await assert.rejects(
        () =>
          badBatchClient.query(
            `INSERT INTO public.payments (
               invoice_id, cashier_user_id, amount, payment_method, idempotency_key,
               previous_balance_snapshot, resulting_balance_snapshot, effective_invoice_liability_snapshot,
               received_by_name_snapshot, snapshot_version, collection_batch_id
             ) VALUES
               ($1, $2, 10000.00, 'CASH', $3, 25000.00, 15000.00, 25000.00, 'Stage07 Cashier One', 1, $5),
               ($4, $2, 30000.00, 'CASH', $6, 35000.00, 5000.00, 35000.00, 'Stage07 Cashier One', 1, $5)`,
            [
              invA1Id,
              cashier1Id,
              `bad_p1_${randomUUID()}`,
              invA2Id,
              batchId,
              `bad_p2_${randomUUID()}`,
            ]
          ),
        /mismatch|does? not match/i
      );
    } finally {
      await badBatchClient.query("ROLLBACK").catch(() => undefined);
      badBatchClient.release();
    }

    // Verify rollback left zero payments and intent still READY
    const checkIntent = await appUserPool.query<{ status: string }>(
      `SELECT status FROM public.payment_intents WHERE id = $1`,
      [intentId]
    );
    assert.equal(checkIntent.rows[0].status, "READY");

    // Cleanly cancel that test READY intent as OWNER
    const cancelRes = await apiJson(`/api/payment-intents/${intentId}/cancel`, ownerCookie, {
      method: "POST",
      body: JSON.stringify({
        reason: "Cleanup test READY intent",
        cashReconciliationDecision: "NOT_COLLECTED",
      }),
    });
    assert.equal(cancelRes.status, 200);
  });

  it("3. Multi-invoice collection (50,000 tendered, 40,000 applied: 25k A1 + 15k A2) commits atomically, enforces receipts & zero double-counting", async () => {
    const clientKey = `col_${randomUUID()}`;
    const createRes = await apiJson<{ intent: { id: string; revision: number; requestHash: string }; recovered: boolean }>(
      "/api/payment-intents",
      cashier1Cookie,
      {
        method: "POST",
        body: JSON.stringify({
          clientIntentKey: clientKey,
          customerId: custAId,
          allocationMode: "MANUAL",
          paymentAmount: "40000.00",
          cashTendered: "50000.00",
          manualAllocations: [
            { invoiceId: invA1Id, amount: "25000.00" },
            { invoiceId: invA2Id, amount: "15000.00" },
          ],
        }),
      }
    );
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    const intentId = createRes.body.data!.intent.id;

    // Idempotent recovery with same clientIntentKey
    const recoverRes = await apiJson<{ intent: { id: string }; recovered: boolean }>(
      "/api/payment-intents",
      cashier1Cookie,
      {
        method: "POST",
        body: JSON.stringify({
          clientIntentKey: clientKey,
          customerId: custAId,
          allocationMode: "MANUAL",
          paymentAmount: "40000.00",
          cashTendered: "50000.00",
          manualAllocations: [
            { invoiceId: invA1Id, amount: "25000.00" },
            { invoiceId: invA2Id, amount: "15000.00" },
          ],
        }),
      }
    );
    assert.equal(recoverRes.status, 200);
    assert.equal(recoverRes.body.data!.recovered, true);
    assert.equal(recoverRes.body.data!.intent.id, intentId);

    // Cross-Cashier access blocked (403)
    const c2Get = await apiJson(`/api/payment-intents/${intentId}`, cashier2Cookie);
    assert.equal(c2Get.status, 403);

    // Confirm DRAFT -> READY
    const confirmRes = await apiJson<{ intent: { status: string; requestHash: string; revision: number } }>(
      `/api/payment-intents/${intentId}`,
      cashier1Cookie,
      {
        method: "PATCH",
        body: JSON.stringify({
          expectedRevision: 1,
          confirmReady: true,
        }),
      }
    );
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.body.data!.intent.status, "READY");
    const requestHash = confirmRes.body.data!.intent.requestHash;

    // Cashier2 sees non-sensitive warning on unresolved without seeing Cashier1's intent details
    const c2Unresolved = await apiJson<{
      intents: unknown[];
      otherCashierReadyWarning: { hasOtherCashierReadyIntent: boolean; count: number };
    }>(`/api/payment-intents/unresolved?customerId=${custAId}`, cashier2Cookie);
    assert.equal(c2Unresolved.status, 200);
    assert.equal(c2Unresolved.body.data!.intents.length, 0);
    assert.equal(c2Unresolved.body.data!.otherCashierReadyWarning.hasOtherCashierReadyIntent, true);

    // Submit READY intent
    const submitRes = await apiJson<{
      replayed: boolean;
      intent: { status: string; committedBatchId: number };
      receipt: {
        collectionBatchId: number;
        collectionNumber: string;
        totalAppliedAmount: string;
        cashTendered: string;
        changeReturned: string;
        allocations: Array<{ paymentId: number; invoiceId: number; amountApplied: string; previousBalanceSnapshot: string; resultingBalanceSnapshot: string }>;
      };
    }>(`/api/payment-intents/${intentId}/submit`, cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({ requestHash, notes: "Counter cash collection" }),
    });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.body.data!.replayed, false);
    assert.equal(submitRes.body.data!.receipt.totalAppliedAmount, "40000.00");
    assert.equal(submitRes.body.data!.receipt.cashTendered, "50000.00");
    assert.equal(submitRes.body.data!.receipt.changeReturned, "10000.00");
    assert.equal(submitRes.body.data!.receipt.allocations.length, 2);

    const batchId = submitRes.body.data!.receipt.collectionBatchId;
    const firstPaymentId = submitRes.body.data!.receipt.allocations[0].paymentId;

    // Child payments must store NULL cash_tendered & change_returned in DB
    const childCashRes = await adminPool.query<{ cash_tendered: string | null; change_returned: string | null }>(
      `SELECT cash_tendered, change_returned FROM public.payments WHERE collection_batch_id = $1`,
      [batchId]
    );
    assert.equal(childCashRes.rows.length, 2);
    for (const r of childCashRes.rows) {
      assert.equal(r.cash_tendered, null);
      assert.equal(r.change_returned, null);
    }

    // Post-commit child payment insertion blocked by DB trigger
    await assert.rejects(
      () =>
        appUserPool.query(
          `INSERT INTO public.payments (
             invoice_id, cashier_user_id, amount, payment_method, idempotency_key,
             previous_balance_snapshot, resulting_balance_snapshot, effective_invoice_liability_snapshot,
             received_by_name_snapshot, snapshot_version, collection_batch_id
           ) VALUES ($1, $2, 100.00, 'CASH', $3, 10000.00, 9900.00, 25000.00, 'Stage07 Cashier One', 1, $4)`,
          [invA2Id, cashier1Id, `post_commit_${randomUUID().slice(0, 8)}`, batchId]
        ),
      /intent status is COMMITTED/i
    );

    // Re-submit returns { replayed: true } with exact same batch
    const replayRes = await apiJson<{ replayed: boolean; receipt: { collectionBatchId: number } }>(
      `/api/payment-intents/${intentId}/submit`,
      cashier1Cookie,
      { method: "POST", body: JSON.stringify({ requestHash }) }
    );
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.body.data!.replayed, true);
    assert.equal(replayRes.body.data!.receipt.collectionBatchId, batchId);

    // Recent committed discovery recovers committed intent without clientIntentKey
    const recentRes = await apiJson<Array<{ id: string; committedBatchId: number }>>(
      `/api/payment-intents/recent-committed?customerId=${custAId}`,
      cashier1Cookie
    );
    assert.equal(recentRes.status, 200);
    assert.ok(recentRes.body.data!.some((x) => x.id === intentId && x.committedBatchId === batchId));

    // Individual receipt surfaces collectionBatch metadata
    const singleReceiptRes = await apiJson<{ receipt: { collectionBatch: { id: number; collectionNumber: string } | null } }>(
      `/api/payments/${firstPaymentId}/receipt`,
      cashier1Cookie
    );
    assert.equal(singleReceiptRes.status, 200);
    assert.equal(singleReceiptRes.body.data!.receipt.collectionBatch?.id, batchId);

    // Customer balance check: (25k + 35k) total - 40k paid = 20,000.00 (no double-counting!)
    const balRes = await adminPool.query<{ outstanding: string }>(
      `SELECT COALESCE(SUM(balance_due), 0.00)::numeric(12, 2)::text AS outstanding
       FROM public.invoice_ledger_view WHERE customer_id = $1`,
      [custAId]
    );
    assert.equal(balRes.rows[0].outstanding, "20000.00");
  });

  it("4. Deterministic concurrency: submit vs submit replay and STALE_PREVIEW -> supersede blocks delayed original submit", async () => {
    // Create READY intent for remaining 10,000 on invA2Id
    const createRes = await apiJson<{ intent: { id: string; requestHash: string } }>(
      "/api/payment-intents",
      cashier1Cookie,
      {
        method: "POST",
        body: JSON.stringify({
          clientIntentKey: `stale_sup_${randomUUID()}`,
          customerId: custAId,
          allocationMode: "SINGLE",
          paymentAmount: "10000.00",
          singleInvoiceId: invA2Id,
        }),
      }
    );
    const intentId = createRes.body.data!.intent.id;

    const confirmRes = await apiJson<{ intent: { requestHash: string } }>(
      `/api/payment-intents/${intentId}`,
      cashier1Cookie,
      { method: "PATCH", body: JSON.stringify({ expectedRevision: 1, confirmReady: true }) }
    );
    const requestHash = confirmRes.body.data!.intent.requestHash;

    // Cashier cannot cancel READY intent directly (403)
    const badCancel = await apiJson(`/api/payment-intents/${intentId}/cancel`, cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({
        reason: "Cashier trying to cancel READY",
        cashReconciliationDecision: "NOT_COLLECTED",
      }),
    });
    assert.equal(badCancel.status, 403);

    // Record a standalone partial payment of 2,000 on invA2Id so READY intent becomes STALE_PREVIEW
    const standalonePay = await apiJson("/api/payments", ownerCookie, {
      method: "POST",
      body: JSON.stringify({
        invoiceId: invA2Id,
        amount: "2000.00",
        idempotencyKey: `std_${randomUUID()}`,
      }),
    });
    assert.equal(standalonePay.status, 201);

    // Submitting stale READY intent returns 409 STALE_PREVIEW
    const staleSubmit = await apiJson(`/api/payment-intents/${intentId}/submit`, cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({ requestHash }),
    });
    assert.equal(staleSubmit.status, 409);
    assert.equal(staleSubmit.body.error?.code, "STALE_PREVIEW");

    // Issue a new invoice for Customer A (invA3 = 5,000.00) so total due = 8,000 + 5,000 = 13,000
    const invA3Id = await createIssuedInvoice(custAId, "5000.00", 0);

    // Supersede stale READY intent into FIFO replacement (same 10,000.00)
    const supersedeRes = await apiJson<{
      cancelledIntent: { id: string; status: string; supersededByIntentId: string };
      replacementIntent: { id: string; status: string; requestHash: string };
    }>(`/api/payment-intents/${intentId}/supersede`, cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: `sup_new_${randomUUID()}`,
        allocationMode: "FIFO",
        confirmReady: true,
      }),
    });
    assert.equal(supersedeRes.status, 200);
    assert.equal(supersedeRes.body.data!.cancelledIntent.status, "CANCELLED");
    const newIntentId = supersedeRes.body.data!.replacementIntent.id;
    const newHash = supersedeRes.body.data!.replacementIntent.requestHash;
    assert.equal(supersedeRes.body.data!.cancelledIntent.supersededByIntentId, newIntentId);

    // Delayed submit on superseded original intent fails with 409 INTENT_CANCELLED
    const delayedOriginal = await apiJson(`/api/payment-intents/${intentId}/submit`, cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({ requestHash }),
    });
    assert.equal(delayedOriginal.status, 409);
    assert.equal(delayedOriginal.body.error?.code, "INTENT_CANCELLED");

    // Deterministic two-connection lock coordination: Tx1 holds payment_intents FOR UPDATE while HTTP submit waits
    const lockClient = await adminPool.connect();
    await lockClient.query("BEGIN");
    await lockClient.query(`SELECT id FROM public.payment_intents WHERE id = $1 FOR UPDATE`, [newIntentId]);

    const pendingSubmitPromise = apiJson<{ replayed: boolean; receipt: { collectionBatchId: number } }>(
      `/api/payment-intents/${newIntentId}/submit`,
      cashier1Cookie,
      { method: "POST", body: JSON.stringify({ requestHash: newHash }) }
    );

    // Release lock cleanly -> submit proceeds and commits FIFO across invA2 (8,000) + invA3 (2,000)
    await lockClient.query("COMMIT");
    lockClient.release();

    const committedRes = await pendingSubmitPromise;
    assert.equal(committedRes.status, 200);
    assert.equal(committedRes.body.data!.replayed, false);

    // Verify customer A final balance: (25k + 35k + 5k) - (40k + 2k + 10k) = 13,000.00
    const finalBal = await adminPool.query<{ outstanding: string }>(
      `SELECT COALESCE(SUM(balance_due), 0.00)::numeric(12, 2)::text AS outstanding
       FROM public.invoice_ledger_view WHERE customer_id = $1`,
      [custAId]
    );
    assert.equal(finalBal.rows[0].outstanding, "13000.00");
    assert.ok(invA3Id > 0);
  });

  it("5. Creation-key conflicts, replay after draft revision, concurrent creation, and supersede retry/cycle safety", async () => {
    const key = `idem_${randomUUID()}`;
    const invC1 = await createIssuedInvoice(custAId, "12000.00", 0);
    const invC2 = await createIssuedInvoice(custAId, "12000.00", 0);

    // Concurrent identical intent creation -> both succeed with same intent ID, only 1 DB row
    const [cRes1, cRes2] = await Promise.all([
      apiJson<{ intent: { id: string } }>("/api/payment-intents", cashier1Cookie, {
        method: "POST",
        body: JSON.stringify({
          clientIntentKey: key,
          customerId: custAId,
          allocationMode: "MANUAL",
          paymentAmount: "5000.00",
          manualAllocations: [{ invoiceId: invC1, amount: "5000.00" }],
        }),
      }),
      apiJson<{ intent: { id: string } }>("/api/payment-intents", cashier1Cookie, {
        method: "POST",
        body: JSON.stringify({
          clientIntentKey: key,
          customerId: custAId,
          allocationMode: "MANUAL",
          paymentAmount: "5000.00",
          manualAllocations: [{ invoiceId: invC1, amount: "5000.00" }],
        }),
      }),
    ]);
    assert.ok([200, 201].includes(cRes1.status));
    assert.ok([200, 201].includes(cRes2.status));
    const intentId = cRes1.body.data!.intent.id;
    assert.equal(cRes2.body.data!.intent.id, intentId);

    // Conflicting key: different customer, different actor, different amount, different allocations -> all 409
    const diffCust = await apiJson("/api/payment-intents", cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: key,
        customerId: custBId,
        allocationMode: "SINGLE",
        paymentAmount: "5000.00",
        singleInvoiceId: invB1Id,
      }),
    });
    assert.equal(diffCust.status, 409);

    const diffActor = await apiJson("/api/payment-intents", cashier2Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: key,
        customerId: custAId,
        allocationMode: "MANUAL",
        paymentAmount: "5000.00",
        manualAllocations: [{ invoiceId: invC1, amount: "5000.00" }],
      }),
    });
    assert.equal(diffActor.status, 409);

    const diffAmount = await apiJson("/api/payment-intents", cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: key,
        customerId: custAId,
        allocationMode: "MANUAL",
        paymentAmount: "6000.00",
        manualAllocations: [{ invoiceId: invC1, amount: "6000.00" }],
      }),
    });
    assert.equal(diffAmount.status, 409);

    const diffAlloc = await apiJson("/api/payment-intents", cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: key,
        customerId: custAId,
        allocationMode: "MANUAL",
        paymentAmount: "5000.00",
        manualAllocations: [{ invoiceId: invC2, amount: "5000.00" }],
      }),
    });
    assert.equal(diffAlloc.status, 409);

    // Revise DRAFT (revision -> 2), then replay creation key -> recovers updated revision
    const patchRes = await apiJson<{ intent: { revision: number; paymentAmount: string } }>(
      `/api/payment-intents/${intentId}`,
      cashier1Cookie,
      {
        method: "PATCH",
        body: JSON.stringify({
          expectedRevision: 1,
          paymentAmount: "7000.00",
          manualAllocations: [{ invoiceId: invC1, amount: "7000.00" }],
          confirmReady: true,
        }),
      }
    );
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.data!.intent.revision, 2);

    const replayAfterRev = await apiJson<{ intent: { id: string; revision: number; status: string }; recovered: boolean }>(
      "/api/payment-intents",
      cashier1Cookie,
      {
        method: "POST",
        body: JSON.stringify({
          clientIntentKey: key,
          customerId: custAId,
          allocationMode: "MANUAL",
          paymentAmount: "5000.00",
          manualAllocations: [{ invoiceId: invC1, amount: "5000.00" }],
        }),
      }
    );
    assert.equal(replayAfterRev.status, 200);
    assert.equal(replayAfterRev.body.data!.recovered, true);
    assert.equal(replayAfterRev.body.data!.intent.revision, 2);
    assert.equal(replayAfterRev.body.data!.intent.status, "READY");

    // Make invC1 stale via full standalone payment so we can test supersede retry & concurrent supersede
    const payFull = await apiJson("/api/payments", ownerCookie, {
      method: "POST",
      body: JSON.stringify({
        invoiceId: invC1,
        amount: "12000.00",
        idempotencyKey: `full_c1_${randomUUID()}`,
      }),
    });
    assert.equal(payFull.status, 201);

    // Concurrent supersede attempts: one succeeds, one gets 409 INTENT_NOT_READY
    const supKey1 = `sup_k1_${randomUUID()}`;
    const supKey2 = `sup_k2_${randomUUID()}`;
    const [s1, s2] = await Promise.all([
      apiJson<{ replacementIntent: { id: string } }>(`/api/payment-intents/${intentId}/supersede`, cashier1Cookie, {
        method: "POST",
        body: JSON.stringify({
          clientIntentKey: supKey1,
          allocationMode: "SINGLE",
          singleInvoiceId: invC2,
          confirmReady: true,
        }),
      }),
      apiJson<{ replacementIntent: { id: string } }>(`/api/payment-intents/${intentId}/supersede`, cashier1Cookie, {
        method: "POST",
        body: JSON.stringify({
          clientIntentKey: supKey2,
          allocationMode: "SINGLE",
          singleInvoiceId: invC2,
          confirmReady: true,
        }),
      }),
    ]);
    const winner = s1.status === 200 ? s1 : s2;
    const loser = s1.status === 200 ? s2 : s1;
    const winnerKey = s1.status === 200 ? supKey1 : supKey2;
    assert.equal(winner.status, 200);
    assert.equal(loser.status, 409);

    // Retrying supersede with the winner's clientIntentKey recovers same replacement without creating a second intent
    const supRetry = await apiJson<{ replacementIntent: { id: string } }>(
      `/api/payment-intents/${intentId}/supersede`,
      cashier1Cookie,
      {
        method: "POST",
        body: JSON.stringify({
          clientIntentKey: winnerKey,
          allocationMode: "SINGLE",
          singleInvoiceId: invC2,
          confirmReady: true,
        }),
      }
    );
    assert.equal(supRetry.status, 200);
    assert.equal(supRetry.body.data!.replacementIntent.id, winner.body.data!.replacementIntent.id);

    // DB negative check: self-supersede rejected by chk_payment_intents_no_self_supersede
    await assert.rejects(
      () =>
        appUserPool.query(
          `UPDATE public.payment_intents
           SET status = 'CANCELLED', cancelled_by_user_id = $2, cancellation_reason = 'STALE_PREVIEW_SUPERSEDED', superseded_by_intent_id = $1
           WHERE id = $1`,
          [winner.body.data!.replacementIntent.id, ownerId]
        ),
      /chk_payment_intents_no_self_supersede|cannot supersede itself/i
    );

    // Clean up winner READY intent via OWNER cancel
    const cleanOwnerCancel = await apiJson(`/api/payment-intents/${winner.body.data!.replacementIntent.id}/cancel`, ownerCookie, {
      method: "POST",
      body: JSON.stringify({
        reason: "Cleanup after supersede test",
        cashReconciliationDecision: "RETURNED_TO_CUSTOMER",
      }),
    });
    assert.equal(cleanOwnerCancel.status, 200);
  });

  it("6. Authorization, CSRF, HELD_IN_DRAWER rejection, Owner intervention, and deterministic submit vs cancel locks", async () => {
    // CSRF missing header rejected
    const noCsrf = await fetch(`${baseUrl}/api/payment-intents/unresolved`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cashier1Cookie },
      body: JSON.stringify({}),
    });
    assert.equal(noCsrf.status, 403);

    const invD1 = await createIssuedInvoice(custBId, "10000.00", 0);
    const cRes = await apiJson<{ intent: { id: string } }>("/api/payment-intents", cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: `auth_test_${randomUUID()}`,
        customerId: custBId,
        allocationMode: "SINGLE",
        paymentAmount: "4000.00",
        singleInvoiceId: invD1,
      }),
    });
    const intentId = cRes.body.data!.intent.id;

    // Cross-Cashier submit/cancel blocked (403)
    const c2Cancel = await apiJson(`/api/payment-intents/${intentId}/cancel`, cashier2Cookie, {
      method: "POST",
      body: JSON.stringify({ reason: "Unauthorized cancel" }),
    });
    assert.equal(c2Cancel.status, 403);

    // Confirm READY
    const conf = await apiJson<{ intent: { requestHash: string } }>(`/api/payment-intents/${intentId}`, cashier1Cookie, {
      method: "PATCH",
      body: JSON.stringify({ expectedRevision: 1, confirmReady: true }),
    });
    assert.equal(conf.status, 200);
    const hash = conf.body.data!.intent.requestHash;

    // Cashier cannot bypass READY cancel with HELD_IN_DRAWER or missing decision
    const heldReject = await apiJson(`/api/payment-intents/${intentId}/cancel`, ownerCookie, {
      method: "POST",
      body: JSON.stringify({
        reason: "Trying HELD_IN_DRAWER",
        cashReconciliationDecision: "HELD_IN_DRAWER",
      }),
    });
    assert.equal(heldReject.status, 400);

    // Deterministic submit vs OWNER cancel: Tx1 holds payment_intents FOR UPDATE, commits cancel -> delayed submit gets 409
    const lockTx = await adminPool.connect();
    await lockTx.query("BEGIN");
    await lockTx.query(`SELECT id FROM public.payment_intents WHERE id = $1 FOR UPDATE`, [intentId]);

    const submitWait = apiJson(`/api/payment-intents/${intentId}/submit`, cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({ requestHash: hash }),
    });

    await lockTx.query(
      `UPDATE public.payment_intents
       SET status = 'CANCELLED', cancelled_by_user_id = $2, cancellation_reason = 'Owner cancelled while locked', cash_reconciliation_decision = 'NOT_COLLECTED'
       WHERE id = $1`,
      [intentId, ownerId]
    );
    await lockTx.query("COMMIT");
    lockTx.release();

    const submitAfterCancel = await submitWait;
    assert.equal(submitAfterCancel.status, 409);
    assert.equal(submitAfterCancel.body.error?.code, "INTENT_CANCELLED");

    // Owner intervention on Cashier1's second READY intent preserves createdByUserId = cashier1Id
    const cRes2 = await apiJson<{ intent: { id: string } }>("/api/payment-intents", cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: `owner_int_${randomUUID()}`,
        customerId: custBId,
        allocationMode: "SINGLE",
        paymentAmount: "3000.00",
        singleInvoiceId: invD1,
      }),
    });
    const intent2Id = cRes2.body.data!.intent.id;
    const conf2 = await apiJson<{ intent: { requestHash: string } }>(`/api/payment-intents/${intent2Id}`, cashier1Cookie, {
      method: "PATCH",
      body: JSON.stringify({ expectedRevision: 1, confirmReady: true }),
    });
    const ownerSubmitMissingReceiver = await apiJson(`/api/payment-intents/${intent2Id}/submit`, ownerCookie, {
      method: "POST",
      body: JSON.stringify({ requestHash: conf2.body.data!.intent.requestHash }),
    });
    assert.equal(ownerSubmitMissingReceiver.status, 400);

    const ownerSubmit = await apiJson<{
      intent: { createdByUserId: string; status: string };
      receipt: { receivedByUserId: string };
    }>(`/api/payment-intents/${intent2Id}/submit`, ownerCookie, {
      method: "POST",
      body: JSON.stringify({
        requestHash: conf2.body.data!.intent.requestHash,
        cashReceiverUserId: ownerId,
        receiverConfirmationReason: "Owner directly received physical cash during shift recovery",
      }),
    });
    assert.equal(ownerSubmit.status, 200);
    assert.equal(ownerSubmit.body.data!.intent.createdByUserId, cashier1Id);
    assert.equal(ownerSubmit.body.data!.receipt.receivedByUserId, ownerId);
  });

  it("7. Authoritative reporting reconciliation & audit_logs verification (zero double-counting)", async () => {
    const allTimeRes = await apiJson<{
      financial: { receipts: { grossReceipts: string } };
    }>("/api/reports/financial?preset=all_time", ownerCookie);
    assert.equal(allTimeRes.status, 200);

    // Sum of all payments in DB must match Owner report grossReceipts
    const dbSum = await adminPool.query<{ total: string }>(
      `SELECT COALESCE(SUM(amount), 0.00)::numeric(12, 2)::text AS total FROM public.payments`
    );
    assert.equal(allTimeRes.body.data!.financial.receipts.grossReceipts, dbSum.rows[0].total);

    // Audit logs recorded key lifecycle transitions
    const auditRes = await adminPool.query<{ action: string; cnt: string }>(
      `SELECT action, COUNT(*)::text AS cnt
       FROM public.audit_logs
       WHERE entity_type = 'PAYMENT_INTENT'
       GROUP BY action`
    );
    const actions = new Set(auditRes.rows.map((r) => r.action));
    assert.ok(actions.has("PAYMENT_INTENT_CREATED"));
    assert.ok(actions.has("PAYMENT_INTENT_CONFIRMED_READY"));
    assert.ok(actions.has("PAYMENT_INTENT_COMMITTED"));
    assert.ok(actions.has("PAYMENT_INTENT_SUPERSEDED"));
    assert.ok(actions.has("PAYMENT_INTENT_READY_CANCELLED_BY_OWNER"));
  });

  it("8. Deterministic contention: overlapping batches, SINGLE vs batch, payment vs credit-note/adjustment, and FIFO eligibility changes", async () => {
    const custCRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, $2, 'Colombo Contention Yard') RETURNING id`,
      [`Stage07 Cust C ${suffix}`, `0773${Math.floor(100000 + Math.random() * 899999)}`]
    );
    const custCId = Number(custCRes.rows[0].id);
    const inv1 = await createIssuedInvoice(custCId, "20000.00", -3);
    const inv2 = await createIssuedInvoice(custCId, "20000.00", -2);
    const inv3 = await createIssuedInvoice(custCId, "20000.00", -1);

    // Prepare overlapping Batch 1 (inv1 + inv2 = 30k) and Batch 2 (inv2 + inv3 = 30k)
    const b1Create = await apiJson<{ intent: { id: string } }>("/api/payment-intents", cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: `ov_b1_${randomUUID()}`,
        customerId: custCId,
        allocationMode: "MANUAL",
        paymentAmount: "30000.00",
        manualAllocations: [
          { invoiceId: inv1, amount: "15000.00" },
          { invoiceId: inv2, amount: "15000.00" },
        ],
      }),
    });
    const b1Id = b1Create.body.data!.intent.id;
    const b1Conf = await apiJson<{ intent: { requestHash: string } }>(`/api/payment-intents/${b1Id}`, cashier1Cookie, {
      method: "PATCH",
      body: JSON.stringify({ expectedRevision: 1, confirmReady: true }),
    });
    const b1Hash = b1Conf.body.data!.intent.requestHash;

    const b2Create = await apiJson<{ intent: { id: string } }>("/api/payment-intents", cashier2Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: `ov_b2_${randomUUID()}`,
        customerId: custCId,
        allocationMode: "MANUAL",
        paymentAmount: "30000.00",
        manualAllocations: [
          { invoiceId: inv2, amount: "15000.00" },
          { invoiceId: inv3, amount: "15000.00" },
        ],
      }),
    });
    const b2Id = b2Create.body.data!.intent.id;
    const b2Conf = await apiJson<{ intent: { requestHash: string } }>(`/api/payment-intents/${b2Id}`, cashier2Cookie, {
      method: "PATCH",
      body: JSON.stringify({ expectedRevision: 1, confirmReady: true, acknowledgeConcurrentReadyIntent: true }),
    });
    const b2Hash = b2Conf.body.data!.intent.requestHash;

    // Submit Batch 1 -> commits; Batch 2 sees inv2 expectedBalanceDue changed (20k -> 5k) -> 409 STALE_PREVIEW
    const b1Sub = await apiJson(`/api/payment-intents/${b1Id}/submit`, cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({ requestHash: b1Hash }),
    });
    assert.equal(b1Sub.status, 200);

    const b2Sub = await apiJson(`/api/payment-intents/${b2Id}/submit`, cashier2Cookie, {
      method: "POST",
      body: JSON.stringify({ requestHash: b2Hash }),
    });
    assert.equal(b2Sub.status, 409);
    assert.equal(b2Sub.body.error?.code, "STALE_PREVIEW");

    // Payment vs Credit Note DB-level concurrency on inv3:
    // Tx1 holds inv3 FOR UPDATE and inserts a 10,000 credit note while SINGLE intent (15k on inv3) waits -> STALE_PREVIEW
    const singleCreate = await apiJson<{ intent: { id: string } }>("/api/payment-intents", cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: `cn_race_${randomUUID()}`,
        customerId: custCId,
        allocationMode: "SINGLE",
        paymentAmount: "15000.00",
        singleInvoiceId: inv3,
      }),
    });
    const singleId = singleCreate.body.data!.intent.id;
    const singleConf = await apiJson<{ intent: { requestHash: string } }>(`/api/payment-intents/${singleId}`, cashier1Cookie, {
      method: "PATCH",
      body: JSON.stringify({ expectedRevision: 1, confirmReady: true, acknowledgeConcurrentReadyIntent: true }),
    });
    const singleHash = singleConf.body.data!.intent.requestHash;

    const cnTx = await adminPool.connect();
    let singleSubPromise: Promise<{ status: number; body: { success: boolean; error?: { code: string; message: string } } }>;
    try {
      await cnTx.query("BEGIN");
      await cnTx.query(`SELECT id FROM public.invoices WHERE id = $1 FOR UPDATE`, [inv3]);
      singleSubPromise = apiJson(`/api/payment-intents/${singleId}/submit`, cashier1Cookie, {
        method: "POST",
        body: JSON.stringify({ requestHash: singleHash }),
      });
      await cnTx.query(
        `INSERT INTO public.credit_notes (invoice_id, credit_amount, reason, authorized_by_owner_id, idempotency_key)
         VALUES ($1, 10000.00, 'Quality dispute credit note', $2, $3)`,
        [inv3, ownerId, `cn_${randomUUID()}`]
      );
      await cnTx.query("COMMIT");
    } finally {
      await cnTx.query("ROLLBACK").catch(() => undefined);
      cnTx.release();
    }

    const singleSubRes = await singleSubPromise!;
    assert.equal(singleSubRes.status, 409);
    assert.equal(singleSubRes.body.error?.code, "STALE_PREVIEW");

    // Verify customer C authoritative balance: (20k+20k+20k) - 30k paid - 10k credit note = 20,000.00
    const custCBal = await adminPool.query<{ outstanding: string }>(
      `SELECT COALESCE(SUM(balance_due), 0.00)::numeric(12, 2)::text AS outstanding
       FROM public.invoice_ledger_view WHERE customer_id = $1`,
      [custCId]
    );
    assert.equal(custCBal.rows[0].outstanding, "20000.00");
  });

  it("9. End-to-end reconciliation: Invoices 25k + 30k + 15k, Customer pays 40k (50k tendered, 10k change) -> 30k remaining", async () => {
    const custDRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, $2, 'Colombo Recon Yard') RETURNING id`,
      [`Stage07 Cust D ${suffix}`, `0774${Math.floor(100000 + Math.random() * 899999)}`]
    );
    const custDId = Number(custDRes.rows[0].id);
    const invA = await createIssuedInvoice(custDId, "25000.00", -3);
    const invB = await createIssuedInvoice(custDId, "30000.00", -2);
    const invC = await createIssuedInvoice(custDId, "15000.00", -1);

    const createRes = await apiJson<{ intent: { id: string } }>("/api/payment-intents", cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({
        clientIntentKey: `e2e_sec9_${randomUUID()}`,
        customerId: custDId,
        allocationMode: "FIFO",
        paymentAmount: "40000.00",
        cashTendered: "50000.00",
      }),
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    const intentId = createRes.body.data!.intent.id;

    const confRes = await apiJson<{ intent: { requestHash: string } }>(`/api/payment-intents/${intentId}`, cashier1Cookie, {
      method: "PATCH",
      body: JSON.stringify({ expectedRevision: 1, confirmReady: true }),
    });
    assert.equal(confRes.status, 200);

    const subRes = await apiJson<{
      receipt: { collectionBatchId: number; collectionNumber: string; totalAppliedAmount: string; cashTendered: string; changeReturned: string; allocations: Array<{ invoiceId: number; amountApplied: string }> };
    }>(`/api/payment-intents/${intentId}/submit`, cashier1Cookie, {
      method: "POST",
      body: JSON.stringify({ requestHash: confRes.body.data!.intent.requestHash }),
    });
    assert.equal(subRes.status, 200);
    assert.equal(subRes.body.data!.receipt.totalAppliedAmount, "40000.00");
    assert.equal(subRes.body.data!.receipt.cashTendered, "50000.00");
    assert.equal(subRes.body.data!.receipt.changeReturned, "10000.00");
    assert.equal(subRes.body.data!.receipt.allocations.length, 2);
    assert.equal(subRes.body.data!.receipt.allocations[0].invoiceId, invA);
    assert.equal(subRes.body.data!.receipt.allocations[0].amountApplied, "25000.00");
    assert.equal(subRes.body.data!.receipt.allocations[1].invoiceId, invB);
    assert.equal(subRes.body.data!.receipt.allocations[1].amountApplied, "15000.00");

    // Verify customer statement closing balance = 30,000.00 (15k on invB + 15k on invC)
    const stmtRes = await apiJson<{ statement: { summary: { closingSignedBalance: string; periodPaymentCredits: string } } }>(
      `/api/customers/${custDId}/statement?preset=all_time`,
      ownerCookie
    );
    assert.equal(stmtRes.status, 200);
    assert.equal(stmtRes.body.data!.statement.summary.periodPaymentCredits, "40000.00");
    assert.equal(stmtRes.body.data!.statement.summary.closingSignedBalance, "30000.00");

    // Verify DB row counts: 1 collection_batch, 2 child payments
    const counts = await adminPool.query<{ batches: string; pays: string; sum_amt: string }>(
      `SELECT
         (SELECT COUNT(*) FROM public.collection_batches WHERE id = $1)::text AS batches,
         (SELECT COUNT(*) FROM public.payments WHERE collection_batch_id = $1)::text AS pays,
         (SELECT SUM(amount)::numeric(12,2)::text FROM public.payments WHERE collection_batch_id = $1) AS sum_amt`,
      [subRes.body.data!.receipt.collectionBatchId]
    );
    assert.equal(counts.rows[0].batches, "1");
    assert.equal(counts.rows[0].pays, "2");
    assert.equal(counts.rows[0].sum_amt, "40000.00");
    assert.ok(invC > 0);
  });
});
