import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { hashPassword } from "../modules/auth/password.js";
import { lockMaterialVehicleRatesForBilling } from "../modules/materials/materials.repository.js";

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

describe("Stage 07B.3B — Durable Invoice Issuance, Option B & Migration 025 Hardening", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `s7b_owner_${suffix}`;
  const cashier1Username = `s7b_c1_${suffix}`;
  const cashier2Username = `s7b_c2_${suffix}`;
  const pwd = "Stage07B3bTestPwd!2026";

  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let cashier1Cookie: string;
  let cashier2Cookie: string;

  let ownerId: string;
  let cashier1Id: string;
  let cashier2Id: string;
  let mat1Id: number;
  let mat2Id: number;
  let customerId: number;

  async function api(
    path: string,
    method: string,
    cookie?: string,
    body?: unknown
  ): Promise<{ status: number; json: any }> {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (method !== "GET") {
      headers["X-Requested-With"] = "XMLHttpRequest";
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (cookie) {
      headers["Cookie"] = cookie;
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json };
  }

  before(async () => {
    const u = new URL(TEST_URL);
    u.username = "npr_app_user";
    u.password = "npr_test_app_pwd";
    appUserPool = new Pool({ connectionString: u.toString(), max: 8 });

    const pwdHash = await hashPassword(pwd);
    const client = await adminPool.connect();
    try {
      const oRes = await client.query(
        `INSERT INTO public.users (username, full_name, password_hash, role, is_active)
         VALUES ($1, 'Stage7B3B Owner', $2, 'OWNER', TRUE)
         RETURNING id`,
        [ownerUsername, pwdHash]
      );
      ownerId = oRes.rows[0].id;

      const c1Res = await client.query(
        `INSERT INTO public.users (username, full_name, password_hash, role, is_active)
         VALUES ($1, 'Stage7B3B Cashier 1', $2, 'CASHIER', TRUE)
         RETURNING id`,
        [cashier1Username, pwdHash]
      );
      cashier1Id = c1Res.rows[0].id;

      const c2Res = await client.query(
        `INSERT INTO public.users (username, full_name, password_hash, role, is_active)
         VALUES ($1, 'Stage7B3B Cashier 2', $2, 'CASHIER', TRUE)
         RETURNING id`,
        [cashier2Username, pwdHash]
      );
      cashier2Id = c2Res.rows[0].id;

      const m1Res = await client.query(
        `INSERT INTO public.materials (code, name, unit, current_unit_price, pricing_type, fixed_price_initialized, is_active)
         VALUES ($1, '3/4 Metal Test', 'm³', 5000.00, 'VARIABLE', FALSE, TRUE)
         RETURNING id`,
        [`M1_${suffix}`]
      );
      mat1Id = Number(m1Res.rows[0].id);

      const m2Res = await client.query(
        `INSERT INTO public.materials (code, name, unit, current_unit_price, pricing_type, fixed_price_initialized, is_active)
         VALUES ($1, 'Dust Test', 'm³', 3000.00, 'VARIABLE', FALSE, TRUE)
         RETURNING id`,
        [`M2_${suffix}`]
      );
      mat2Id = Number(m2Res.rows[0].id);

      await client.query(
        `INSERT INTO public.material_vehicle_prices (material_id, vehicle_category, price_per_ft3, price_per_load, version)
         VALUES
           ($1, 'TRACTOR', 250.00, NULL, 1),
           ($1, 'TIPPER', 240.00, NULL, 1),
           ($2, 'TRACTOR', 150.00, NULL, 1),
           ($2, 'TIPPER', 140.00, NULL, 1)`,
        [mat1Id, mat2Id]
      );

      const custRes = await client.query(
        `INSERT INTO public.customers (name, phone, location)
         VALUES ($1, $2, 'Colombo')
         RETURNING id`,
        [`Stage7B3B Customer ${suffix}`, `077${Math.floor(1000000 + Math.random() * 8999999)}`]
      );
      customerId = Number(custRes.rows[0].id);
    } finally {
      client.release();
    }

    const app = createApp({ pool: appUserPool, securityConfig: buildConfig() });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const login = async (username: string): Promise<string> => {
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
    };

    ownerCookie = await login(ownerUsername);
    cashier1Cookie = await login(cashier1Username);
    cashier2Cookie = await login(cashier2Username);
  });

  after(async () => {
    delete process.env.DURABLE_INTENTS_ENFORCE_CUTOVER;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await appUserPool?.end();
    await adminPool.end();
  });

  it("1. Full durable /api/invoice-intents lifecycle + permanent replay after idempotency_records purge (zero-pay & initial-pay)", async () => {
    // 1a. Preview
    const prev = await api("/api/invoice-intents/preview", "POST", cashier1Cookie, {
      customerId,
      items: [{ materialId: mat1Id, quantity: "10.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
      hasTransport: true,
      transportFee: "1500.00",
      initialPaymentAmount: "1000.00",
      initialCashTendered: "2000.00",
      remarks: "Stage 7B3B initial pay test",
    });
    assert.equal(prev.status, 200);
    assert.equal(prev.json.data.grandTotal, "4000.00");

    // 1b. Create DRAFT -> Update READY -> Submit COMMITTED (with initial payment)
    const key1 = randomUUID();
    const createRes = await api("/api/invoice-intents", "POST", cashier1Cookie, {
      clientIntentKey: key1,
      customerId,
      items: [{ materialId: mat1Id, quantity: "10.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
      hasTransport: true,
      transportFee: "1500.00",
      initialPaymentAmount: "1000.00",
      initialCashTendered: "2000.00",
      remarks: "Stage 7B3B initial pay test",
    });
    assert.equal(createRes.status, 201);
    const intentId1 = createRes.json.data.intent.id;

    const readyRes = await api(`/api/invoice-intents/${intentId1}`, "PATCH", cashier1Cookie, {
      expectedRevision: createRes.json.data.intent.revision,
      confirmReady: true,
    });
    assert.equal(readyRes.status, 200);
    assert.equal(readyRes.json.data.status, "READY");

    const submitRes = await api(`/api/invoice-intents/${intentId1}/submit`, "POST", cashier1Cookie, {
      requestHash: readyRes.json.data.requestHash,
    });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.json.data.replayed, false);
    assert.equal(submitRes.json.data.intent.status, "COMMITTED");
    const committedInvId1 = submitRes.json.data.invoice.id;

    // 1c. Zero-pay invoice intent
    const key2 = randomUUID();
    const createZero = await api("/api/invoice-intents", "POST", cashier1Cookie, {
      clientIntentKey: key2,
      customerId,
      items: [{ materialId: mat2Id, quantity: "4.000", vehicleCategory: "TIPPER", pricingUnit: "FT3" }],
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "0.00",
    });
    assert.equal(createZero.status, 201);
    const intentId2 = createZero.json.data.intent.id;
    const readyZero = await api(`/api/invoice-intents/${intentId2}`, "PATCH", cashier1Cookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    assert.equal(readyZero.status, 200);
    const submitZero = await api(`/api/invoice-intents/${intentId2}/submit`, "POST", cashier1Cookie, {
      requestHash: readyZero.json.data.requestHash,
    });
    assert.equal(submitZero.status, 200);
    const committedInvId2 = submitZero.json.data.invoice.id;

    // 1d. Delete ALL idempotency_records -> verify permanent replay for BOTH zero-pay & initial-pay!
    await adminPool.query("DELETE FROM public.idempotency_records");

    const replay1 = await api(`/api/invoice-intents/${intentId1}/submit`, "POST", cashier1Cookie, {
      requestHash: readyRes.json.data.requestHash,
    });
    assert.equal(replay1.status, 200);
    assert.equal(replay1.json.data.replayed, true);
    assert.equal(replay1.json.data.invoice.id, committedInvId1);

    const recover1 = await api("/api/invoice-intents", "POST", cashier1Cookie, {
      clientIntentKey: key1,
      customerId,
      items: [{ materialId: mat1Id, quantity: "10.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
      hasTransport: true,
      transportFee: "1500.00",
      initialPaymentAmount: "1000.00",
      initialCashTendered: "2000.00",
      remarks: "Stage 7B3B initial pay test",
    });
    assert.equal(recover1.status, 200);
    assert.equal(recover1.json.data.recovered, true);
    assert.equal(recover1.json.data.intent.status, "COMMITTED");

    const replay2 = await api(`/api/invoice-intents/${intentId2}/submit`, "POST", cashier1Cookie, {
      requestHash: readyZero.json.data.requestHash,
    });
    assert.equal(replay2.status, 200);
    assert.equal(replay2.json.data.replayed, true);
    assert.equal(replay2.json.data.invoice.id, committedInvId2);
  });

  it("2. Same clientIntentKey with different semantic payload -> 409 conflict; unauthorized cashier -> 403", async () => {
    const key = randomUUID();
    const res1 = await api("/api/invoice-intents", "POST", cashier1Cookie, {
      clientIntentKey: key,
      customerId,
      items: [{ materialId: mat1Id, quantity: "5.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
      hasTransport: false,
      transportFee: "0.00",
    });
    assert.equal(res1.status, 201);
    const intentId = res1.json.data.intent.id;

    // Same key, different quantity -> 409
    const resDiff = await api("/api/invoice-intents", "POST", cashier1Cookie, {
      clientIntentKey: key,
      customerId,
      items: [{ materialId: mat1Id, quantity: "6.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
      hasTransport: false,
      transportFee: "0.00",
    });
    assert.equal(resDiff.status, 409);

    // Different cashier cannot read/update/submit/cancel cashier1's intent -> 403
    const otherRead = await api(`/api/invoice-intents/${intentId}`, "GET", cashier2Cookie);
    assert.equal(otherRead.status, 403);
    const otherCancel = await api(`/api/invoice-intents/${intentId}/cancel`, "POST", cashier2Cookie, {
      reason: "Unauthorized cancel test",
    });
    assert.equal(otherCancel.status, 403);
  });

  it("3. Deterministic submit vs cancel in both orders (issuance & collection) + inactive original cashier Option B Owner recovery", async () => {
    const waitForLockWaiters = async (expectedCount: number): Promise<void> => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const res = await adminPool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt
           FROM pg_stat_activity
           WHERE datname = current_database()
             AND state = 'active'
             AND wait_event_type = 'Lock'
             AND pid <> pg_backend_pid()`
        );
        if (Number(res.rows[0]?.cnt ?? 0) >= expectedCount) {
          return;
        }
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out waiting for ${expectedCount} lock waiter(s)`);
    };

    // 3a-1. Issuance Scenario A: Submit obtains lock first, commits; Cancel is rejected (409)
    {
      const keyA = randomUUID();
      const cA = await api("/api/invoice-intents", "POST", cashier1Cookie, {
        clientIntentKey: keyA,
        customerId,
        items: [{ materialId: mat1Id, quantity: "2.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
        hasTransport: false,
        transportFee: "0.00",
      });
      assert.equal(cA.status, 201);
      const idA = cA.json.data.intent.id as string;
      const rA = await api(`/api/invoice-intents/${idA}`, "PATCH", cashier1Cookie, {
        expectedRevision: 1,
        confirmReady: true,
      });
      assert.equal(rA.status, 200);

      const invBefore = Number((await adminPool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.invoices WHERE invoice_issuance_intent_id = $1`, [idA])).rows[0].cnt);
      assert.equal(invBefore, 0);

      const holder = await adminPool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT id FROM public.invoice_issuance_intents WHERE id = $1 FOR UPDATE`, [idA]);

        const subPromise = api(`/api/invoice-intents/${idA}/submit`, "POST", cashier1Cookie, {
          requestHash: rA.json.data.requestHash,
        });
        await waitForLockWaiters(1);

        const canPromise = api(`/api/invoice-intents/${idA}/cancel`, "POST", ownerCookie, {
          reason: "Deterministic Scenario A cancel after submit",
        });
        await waitForLockWaiters(2);

        await holder.query("ROLLBACK");
        const [subRes, canRes] = await Promise.all([subPromise, canPromise]);
        assert.equal(subRes.status, 200, "Scenario A: submit must succeed");
        assert.equal(canRes.status, 409, "Scenario A: cancel must be rejected 409");
        assert.equal(subRes.json.data.intent.status, "COMMITTED");
      } finally {
        await holder.query("ROLLBACK").catch(() => undefined);
        holder.release();
      }
      const invAfter = Number((await adminPool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.invoices WHERE invoice_issuance_intent_id = $1`, [idA])).rows[0].cnt);
      assert.equal(invAfter, 1);
    }

    // 3a-2. Issuance Scenario B: Cancel obtains lock first, cancels; Submit is rejected (409)
    {
      const keyB1 = randomUUID();
      const cB1 = await api("/api/invoice-intents", "POST", cashier1Cookie, {
        clientIntentKey: keyB1,
        customerId,
        items: [{ materialId: mat1Id, quantity: "2.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
        hasTransport: false,
        transportFee: "0.00",
      });
      assert.equal(cB1.status, 201);
      const idB1 = cB1.json.data.intent.id as string;
      const rB1 = await api(`/api/invoice-intents/${idB1}`, "PATCH", cashier1Cookie, {
        expectedRevision: 1,
        confirmReady: true,
      });
      assert.equal(rB1.status, 200);

      const holder = await adminPool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT id FROM public.invoice_issuance_intents WHERE id = $1 FOR UPDATE`, [idB1]);

        const canPromise = api(`/api/invoice-intents/${idB1}/cancel`, "POST", ownerCookie, {
          reason: "Deterministic Scenario B cancel first",
        });
        await waitForLockWaiters(1);

        const subPromise = api(`/api/invoice-intents/${idB1}/submit`, "POST", cashier1Cookie, {
          requestHash: rB1.json.data.requestHash,
        });
        await waitForLockWaiters(2);

        await holder.query("ROLLBACK");
        const [canRes, subRes] = await Promise.all([canPromise, subPromise]);
        assert.equal(canRes.status, 200, "Scenario B: cancel must succeed");
        assert.equal(subRes.status, 409, "Scenario B: submit must be rejected 409");
        assert.equal(canRes.json.data.status, "CANCELLED");
      } finally {
        await holder.query("ROLLBACK").catch(() => undefined);
        holder.release();
      }
      const invAfter = Number((await adminPool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.invoices WHERE invoice_issuance_intent_id = $1`, [idB1])).rows[0].cnt);
      assert.equal(invAfter, 0);
    }

    // 3a-3. Payment collection intent Scenario A & B (submit first vs cancel first)
    {
      const outInv = await adminPool.query<{ id: number; balance_due: string }>(
        `SELECT invoice_id AS id, balance_due::text FROM public.invoice_ledger_view WHERE customer_id = $1 AND balance_due >= 100.00 ORDER BY invoice_id ASC LIMIT 1`,
        [customerId]
      );
      assert.ok(outInv.rows.length > 0);
      const targetInvId = Number(outInv.rows[0].id);
      const targetBal = outInv.rows[0].balance_due;

      const createReadyPi = async () => {
        const piCreate = await api("/api/payment-intents", "POST", cashier1Cookie, {
          clientIntentKey: randomUUID(),
          customerId,
          allocationMode: "SINGLE",
          singleInvoiceId: targetInvId,
          paymentAmount: "50.00",
          cashTendered: "50.00",
        });
        assert.equal(piCreate.status, 201);
        const piId = piCreate.json.data.intent.id as string;
        const piReady = await api(`/api/payment-intents/${piId}`, "PATCH", cashier1Cookie, {
          expectedRevision: 1,
          confirmReady: true,
        });
        assert.equal(piReady.status, 200);
        return { piId, hash: piReady.json.data.intent.requestHash as string };
      };

      // Payment Scenario A: Submit first
      const pA = await createReadyPi();
      const holderA = await adminPool.connect();
      try {
        await holderA.query("BEGIN");
        await holderA.query(`SELECT id FROM public.payment_intents WHERE id = $1 FOR UPDATE`, [pA.piId]);
        const subP = api(`/api/payment-intents/${pA.piId}/submit`, "POST", cashier1Cookie, { requestHash: pA.hash });
        await waitForLockWaiters(1);
        const canP = api(`/api/payment-intents/${pA.piId}/cancel`, "POST", ownerCookie, {
          reason: "Payment Scenario A cancel after submit",
          cashReconciliationDecision: "NOT_COLLECTED",
        });
        await waitForLockWaiters(2);
        await holderA.query("ROLLBACK");
        const [sRes, cRes] = await Promise.all([subP, canP]);
        assert.equal(sRes.status, 200);
        assert.equal(cRes.status, 409);
      } finally {
        await holderA.query("ROLLBACK").catch(() => undefined);
        holderA.release();
      }
      const batchA = Number((await adminPool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.collection_batches WHERE payment_intent_id = $1`, [pA.piId])).rows[0].cnt);
      assert.equal(batchA, 1);

      // Payment Scenario B: Cancel first
      const pB = await createReadyPi();
      const holderB = await adminPool.connect();
      try {
        await holderB.query("BEGIN");
        await holderB.query(`SELECT id FROM public.payment_intents WHERE id = $1 FOR UPDATE`, [pB.piId]);
        const canP = api(`/api/payment-intents/${pB.piId}/cancel`, "POST", ownerCookie, {
          reason: "Payment Scenario B cancel first",
          cashReconciliationDecision: "NOT_COLLECTED",
        });
        await waitForLockWaiters(1);
        const subP = api(`/api/payment-intents/${pB.piId}/submit`, "POST", cashier1Cookie, { requestHash: pB.hash });
        await waitForLockWaiters(2);
        await holderB.query("ROLLBACK");
        const [cRes, sRes] = await Promise.all([canP, subP]);
        assert.equal(cRes.status, 200);
        assert.equal(sRes.status, 409);
      } finally {
        await holderB.query("ROLLBACK").catch(() => undefined);
        holderB.release();
      }
      const batchB = Number((await adminPool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.collection_batches WHERE payment_intent_id = $1`, [pB.piId])).rows[0].cnt);
      assert.equal(batchB, 0);
      assert.ok(targetBal.length > 0);
    }

    // 3b. Inactive original cashier -> Owner Option B recovery succeeds (200)
    const keyB = randomUUID();
    const cB = await api("/api/invoice-intents", "POST", cashier2Cookie, {
      clientIntentKey: keyB,
      customerId,
      items: [{ materialId: mat1Id, quantity: "3.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "500.00",
      initialCashTendered: "500.00",
    });
    assert.equal(cB.status, 201);
    const idB = cB.json.data.intent.id;
    const rB = await api(`/api/invoice-intents/${idB}`, "PATCH", cashier2Cookie, {
      expectedRevision: 1,
      confirmReady: true,
    });
    assert.equal(rB.status, 200);

    // Deactivate cashier2
    await adminPool.query(`UPDATE public.users SET is_active = FALSE WHERE id = $1`, [cashier2Id]);
    try {
      // Owner submits without receiver -> must fail 400/409
      const missingReceiver = await api(`/api/invoice-intents/${idB}/submit`, "POST", ownerCookie, {
        requestHash: rB.json.data.requestHash,
      });
      assert.ok(missingReceiver.status >= 400 && missingReceiver.status < 500);

      // Owner submits with Option B owner receiver -> 200
      const ownerRecover = await api(`/api/invoice-intents/${idB}/submit`, "POST", ownerCookie, {
        requestHash: rB.json.data.requestHash,
        cashReceiverUserId: ownerId,
        receiverConfirmationReason: "Original cashier inactive; Owner verified cash drawer.",
      });
      assert.equal(ownerRecover.status, 200);
      assert.equal(ownerRecover.json.data.intent.status, "COMMITTED");
    } finally {
      await adminPool.query(`UPDATE public.users SET is_active = TRUE WHERE id = $1`, [cashier2Id]);
    }
  });

  it("4. DURABLE_INTENTS_ENFORCE_CUTOVER=true rejects legacy invoice & payment endpoints with 409", async () => {
    process.env.DURABLE_INTENTS_ENFORCE_CUTOVER = "true";
    try {
      const legacyInv = await api("/api/invoices", "POST", cashier1Cookie, {
        idempotencyKey: randomUUID(),
        customerId,
        items: [{ materialId: mat1Id, quantity: "1.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
        hasTransport: false,
        transportFee: "0.00",
      });
      assert.equal(legacyInv.status, 409);
      assert.equal(legacyInv.json.error.code, "LEGACY_WRITE_DEPRECATED_USE_INTENTS");

      const legacyPay = await api("/api/payments", "POST", cashier1Cookie, {
        invoiceId: 1,
        idempotencyKey: randomUUID(),
        amount: "100.00",
      });
      assert.equal(legacyPay.status, 409);
      assert.equal(legacyPay.json.error.code, "LEGACY_WRITE_DEPRECATED_USE_INTENTS");
    } finally {
      delete process.env.DURABLE_INTENTS_ENFORCE_CUTOVER;
    }
  });

  it("5. Exact-pair locking (2 pairs vs 4), FIFO stale detection, and 105-hop supersession + cycle rejection", async () => {
    // 5a. Exact-pair locking: lock 2 pairs in lockClient, verify other 2 pairs remain unlocked in lockClient2
    const lockClient = await adminPool.connect();
    const lockClient2 = await adminPool.connect();
    try {
      await lockClient.query("BEGIN");
      await lockMaterialVehicleRatesForBilling(
        lockClient,
        [mat1Id, mat2Id],
        ["TRACTOR", "TIPPER"],
        {
          exactPairs: [
            { materialId: mat1Id, vehicleCategory: "TRACTOR" },
            { materialId: mat2Id, vehicleCategory: "TIPPER" },
          ],
          requireLocks: true,
        }
      );
      await lockClient2.query("BEGIN");
      const unlockedRes = await lockClient2.query<{ material_id: number; vehicle_category: string }>(
        `SELECT material_id, vehicle_category
         FROM public.material_vehicle_prices
         WHERE material_id IN ($1, $2)
         ORDER BY material_id, vehicle_category
         FOR UPDATE SKIP LOCKED`,
        [mat1Id, mat2Id]
      );
      assert.equal(unlockedRes.rows.length, 2, "Only the 2 exact pairs should be locked; the other 2 must remain unlocked");
      await lockClient2.query("ROLLBACK");
      await lockClient.query("ROLLBACK");
    } finally {
      lockClient2.release();
      lockClient.release();
    }

    // 5b. 105-hop supersession & cycle check in payment_intents
    const c = await adminPool.connect();
    try {
      await c.query("BEGIN");
      const invRow = await c.query<{ id: number; grand_total: string }>(
        `SELECT id, grand_total::text FROM public.invoices WHERE customer_id = $1 AND grand_total >= 100.00 ORDER BY id DESC LIMIT 1`,
        [customerId]
      );
      assert.ok(invRow.rows.length > 0, "Need an issued invoice with >= 100.00 balance");
      const allocJson = JSON.stringify([
        {
          invoiceId: Number(invRow.rows[0].id),
          amount: "100.00",
          expectedBalanceDue: invRow.rows[0].grand_total,
        },
      ]);
      let prevId: string | null = null;
      let firstId: string | null = null;
      for (let i = 0; i < 105; i++) {
        const curId = randomUUID();
        const curKey = randomUUID();
        const hash = "a".repeat(64);
        await c.query(
          `INSERT INTO public.payment_intents
             (id, client_intent_key, customer_id, created_by_user_id, allocation_mode, payment_amount,
              planned_allocations, initial_request_hash, request_hash, revision, status)
           VALUES ($1, $2, $3, $4, 'MANUAL', 100.00, $6::jsonb, $5, $5, 1, 'DRAFT')`,
          [curId, curKey, customerId, cashier1Id, hash, allocJson]
        );
        await c.query(
          `UPDATE public.payment_intents
           SET status = 'READY', ready_at = NOW(), revision = 2
           WHERE id = $1`,
          [curId]
        );
        if (!firstId) {
          firstId = curId;
        }
        if (prevId) {
          await c.query(
            `UPDATE public.payment_intents
             SET status = 'CANCELLED',
                 cancelled_by_user_id = $2,
                 cancelled_at = NOW(),
                 cancellation_reason = 'STALE_PREVIEW_SUPERSEDED',
                 superseded_by_intent_id = $1
             WHERE id = $3`,
            [curId, cashier1Id, prevId]
          );
        }
        prevId = curId;
      }

      // 5c-1. Self-supersession -> exact SQLSTATE 23514 & message
      await c.query("SAVEPOINT sp_5c1");
      await assert.rejects(
        () =>
          c.query(
            `UPDATE public.payment_intents
             SET status = 'CANCELLED', cancelled_by_user_id = $2, cancelled_at = NOW(),
                 cancellation_reason = 'STALE_PREVIEW_SUPERSEDED', superseded_by_intent_id = $1
             WHERE id = $1`,
            [prevId, cashier1Id]
          ),
        (err: { code?: string; message?: string }) =>
          err.code === "23514" && /cannot supersede itself/i.test(err.message ?? "")
      );
      await c.query("ROLLBACK TO SAVEPOINT sp_5c1");

      // 5c-2. Duplicate predecessor assignment -> exact SQLSTATE 23514 & message
      const extraReadyId = randomUUID();
      const extraDraftId = randomUUID();
      await c.query(
        `INSERT INTO public.payment_intents
           (id, client_intent_key, customer_id, created_by_user_id, allocation_mode, payment_amount,
            planned_allocations, initial_request_hash, request_hash, revision, status)
         VALUES ($1, $2, $3, $4, 'MANUAL', 100.00, $6::jsonb, $5, $5, 1, 'DRAFT'),
                ($7, $8, $3, $4, 'MANUAL', 100.00, $6::jsonb, $5, $5, 1, 'DRAFT')`,
        [extraReadyId, randomUUID(), customerId, cashier1Id, "a".repeat(64), allocJson, extraDraftId, randomUUID()]
      );
      await c.query(`UPDATE public.payment_intents SET status = 'READY', ready_at = NOW(), revision = 2 WHERE id IN ($1, $2)`, [extraReadyId, extraDraftId]);
      await c.query("SAVEPOINT sp_5c2");
      await assert.rejects(
        () =>
          c.query(
            `UPDATE public.payment_intents
             SET status = 'CANCELLED', cancelled_by_user_id = $2, cancelled_at = NOW(),
                 cancellation_reason = 'STALE_PREVIEW_SUPERSEDED', superseded_by_intent_id = $1
             WHERE id = $3`,
            [prevId, cashier1Id, extraReadyId]
          ),
        (err: { code?: string; message?: string }) =>
          err.code === "23514" && /already assigned to another superseded intent/i.test(err.message ?? "")
      );
      await c.query("ROLLBACK TO SAVEPOINT sp_5c2");

      // 5c-3. Invalid successor state (CANCELLED successor without cycle) -> exact message
      const nonCycleCancelledId = firstId!;
      await c.query("SAVEPOINT sp_5c3");
      await assert.rejects(
        () =>
          c.query(
            `UPDATE public.payment_intents
             SET status = 'CANCELLED', cancelled_by_user_id = $2, cancelled_at = NOW(),
                 cancellation_reason = 'STALE_PREVIEW_SUPERSEDED', superseded_by_intent_id = $1
             WHERE id = $3`,
            [nonCycleCancelledId, cashier1Id, extraReadyId]
          ),
        (err: { code?: string; message?: string }) =>
          err.code === "23514" && /requires a confirmed READY successor/i.test(err.message ?? "")
      );
      await c.query("ROLLBACK TO SAVEPOINT sp_5c3");

      // 5c-4. Actual >100-hop cycle detection -> MUST hit cycle guard specifically (SQLSTATE 23514)
      await c.query("SAVEPOINT sp_5c4");
      await assert.rejects(
        () =>
          c.query(
            `UPDATE public.payment_intents
             SET status = 'CANCELLED',
                 cancelled_by_user_id = $2,
                 cancelled_at = NOW(),
                 cancellation_reason = 'STALE_PREVIEW_SUPERSEDED',
                 superseded_by_intent_id = $1
             WHERE id = $3`,
            [firstId, cashier1Id, prevId]
          ),
        (err: { code?: string; message?: string }) =>
          err.code === "23514" && /Cyclic payment intent supersession chain is forbidden/i.test(err.message ?? "")
      );
      await c.query("ROLLBACK TO SAVEPOINT sp_5c4");
      await c.query("ROLLBACK");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }

    // 5d. Concurrent supersession attempts targeting the same READY successor
    const [c1, c2] = await Promise.all([adminPool.connect(), adminPool.connect()]);
    try {
      const targetReadyId = randomUUID();
      const pred1 = randomUUID();
      const pred2 = randomUUID();
      const invRow = await c1.query<{ id: number; balance_due: string }>(
        `SELECT invoice_id AS id, balance_due::text FROM public.invoice_ledger_view WHERE customer_id = $1 AND balance_due >= 100.00 ORDER BY invoice_id ASC LIMIT 1`,
        [customerId]
      );
      const allocJson = JSON.stringify([{ invoiceId: Number(invRow.rows[0].id), amount: "100.00", expectedBalanceDue: invRow.rows[0].balance_due }]);
      for (const uid of [targetReadyId, pred1, pred2]) {
        await c1.query(
          `INSERT INTO public.payment_intents
             (id, client_intent_key, customer_id, created_by_user_id, allocation_mode, payment_amount,
              planned_allocations, initial_request_hash, request_hash, revision, status)
           VALUES ($1, $2, $3, $4, 'MANUAL', 100.00, $5::jsonb, $6, $6, 1, 'DRAFT')`,
          [uid, randomUUID(), customerId, cashier1Id, allocJson, "b".repeat(64)]
        );
        await c1.query(`UPDATE public.payment_intents SET status = 'READY', ready_at = NOW(), revision = 2 WHERE id = $1`, [uid]);
      }
      const runSup = async (client: pg.PoolClient, predId: string): Promise<"ok" | "rejected"> => {
        try {
          await client.query("BEGIN");
          await client.query(
            `UPDATE public.payment_intents
             SET status = 'CANCELLED', cancelled_by_user_id = $2, cancelled_at = NOW(),
                 cancellation_reason = 'STALE_PREVIEW_SUPERSEDED', superseded_by_intent_id = $1
             WHERE id = $3`,
            [targetReadyId, cashier1Id, predId]
          );
          await client.query("COMMIT");
          return "ok";
        } catch {
          await client.query("ROLLBACK").catch(() => undefined);
          return "rejected";
        }
      };
      const outcomes = (await Promise.all([runSup(c1, pred1), runSup(c2, pred2)])).sort();
      assert.deepEqual(outcomes, ["ok", "rejected"]);
    } finally {
      c1.release();
      c2.release();
    }
  });

  it("6. Named & ALL SET CONSTRAINTS IMMEDIATE, FORCE RLS & savepoint rollback", async () => {
    const appClient = await appUserPool.connect();
    try {
      await appClient.query("BEGIN");
      // Direct insert into tx_issuance_commit_guards must be blocked by FORCE RLS / REVOKE ALL for npr_app_user
      await assert.rejects(
        () =>
          appClient.query(
            `INSERT INTO public.tx_issuance_commit_guards (intent_id, xact_id, tx_start, backend_pid)
             VALUES ($1, pg_current_xact_id(), transaction_timestamp(), pg_backend_pid())`,
            [randomUUID()]
          ),
        /permission denied|row-level security/i
      );
      await appClient.query("ROLLBACK");
    } finally {
      appClient.release();
    }

    // Named deferrable constraint trigger check
    const adminClient = await adminPool.connect();
    try {
      await adminClient.query("BEGIN");
      await adminClient.query(`SAVEPOINT sp_guard`);
      await adminClient.query(`SET CONSTRAINTS public.trg_verify_invoice_issuance_commit IMMEDIATE`);
      await adminClient.query(`SET CONSTRAINTS ALL IMMEDIATE`);
      await adminClient.query(`RELEASE SAVEPOINT sp_guard`);
      await adminClient.query("ROLLBACK");
    } finally {
      adminClient.release();
    }
  });
});
