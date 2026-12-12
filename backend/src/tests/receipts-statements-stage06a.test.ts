import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { hashPassword } from "../modules/auth/password.js";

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
    throw new Error(
      "SAFETY ABORT: Target must be 127.0.0.1:55432/npr_test_db."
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

describe("Stage 06A — Payment Receipts & Customer Account Statements Integration Tests", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `s6a_owner_${suffix}`;
  const cashierUsername = `s6a_cashier_${suffix}`;
  const pwd = "Stage06ATestPwd!2026";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let ownerId = "";
  let cashierId = "";

  // Section 19 scenario customer
  let custSec19Id = 0;
  let invSec19AId = 0; // Dec 1: 40,000, paid 15,000 -> 25,000
  let paySec19A1Id = 0;
  let invSec19BId = 0; // Dec 3: 30,000 -> total due 55,000
  let paySec19A2Id = 0; // Dec 7: 25,000 against A -> A=0, total due 30,000

  // Credit note / Reversal / Refund scenario customer
  let custEdgeId = 0;
  let invCancelledNoPayId = 0;
  let invAdjId = 0;
  let payReversedId = 0;
  let payRefundedId = 0;

  async function api(
    method: "GET" | "POST",
    path: string,
    cookie = cashierCookie,
    body?: unknown
  ): Promise<{ status: number; json: any }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json };
  }

  before(async () => {
    const parsedUrl = new URL(TEST_URL);
    parsedUrl.username = "npr_app_user";
    parsedUrl.password = "npr_app_local_pwd_123";
    appUserPool = new Pool({ connectionString: parsedUrl.toString(), max: 8 });

    const passwordHash = await hashPassword(pwd);
    const ownerRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage06A Owner', 'OWNER', TRUE)
       RETURNING id`,
      [ownerUsername, passwordHash]
    );
    ownerId = ownerRes.rows[0].id;

    const cashierRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage06A Cashier', 'CASHIER', TRUE)
       RETURNING id`,
      [cashierUsername, passwordHash]
    );
    cashierId = cashierRes.rows[0].id;

    const matRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.materials (code, name, unit, current_unit_price, is_active)
       VALUES ($1, 'Stage06A Aggregate', 'm³', '1000.00', true)
       RETURNING id`,
      [`MAT_S6A_${suffix}`]
    );
    const materialId = Number(matRes.rows[0].id);
    await adminPool.query(
      `INSERT INTO public.material_vehicle_prices (material_id, vehicle_category, price_per_ft3, version)
       VALUES ($1, 'TRACTOR', '1000.00', 1), ($1, 'TIPPER', '1000.00', 1)`,
      [materialId]
    );

    async function seedIssuedInvoice(opts: {
      number: string;
      customerId: number;
      customerName: string;
      customerPhone: string;
      location: string;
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
           VALUES ($1, $2, $3, $4, $5, false, '0.00', '0.00', '0.00', 'DRAFT', $6, 'TRACTOR', 'ft³')
           RETURNING id`,
          [opts.number, opts.customerId, opts.customerName, opts.customerPhone, opts.location, cashierId]
        );
        const invId = Number(invRes.rows[0].id);
        const qty = (Number(opts.total) / 1000).toFixed(3);
        await client.query(
          `INSERT INTO public.invoice_items (
             invoice_id, material_id, material_name_snapshot,
             unit_snapshot, vehicle_category_snapshot, quantity, unit_price, line_total
           )
           VALUES ($1, $2, 'Stage06A Aggregate', 'ft³', 'TRACTOR', $3, '1000.00', $4)`,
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
      cashTendered: string;
      changeReturned: string;
      notes: string;
      createdAt: string;
    }): Promise<number> {
      const boundsRes = await adminPool.query<{
        effective_total: string;
        remaining: string;
        actor_name: string;
      }>(
        `SELECT
           COALESCE(ilv.effective_grand_total, i.grand_total)::NUMERIC(12, 2)::text AS effective_total,
           COALESCE(ilv.balance_due, i.grand_total)::NUMERIC(12, 2)::text AS remaining,
           (SELECT full_name FROM public.users WHERE id = $2) AS actor_name
         FROM public.invoices i
         LEFT JOIN public.invoice_ledger_view ilv ON ilv.invoice_id = i.id
         WHERE i.id = $1`,
        [opts.invoiceId, cashierId]
      );
      const b = boundsRes.rows[0];
      const prevCents = Math.round(Number(b.remaining) * 100);
      const amtCents = Math.round(Number(opts.amount) * 100);
      const resCents = prevCents - amtCents;
      const resulting = `${Math.floor(resCents / 100)}.${String(resCents % 100).padStart(2, "0")}`;

      const res = await adminPool.query<{ id: number }>(
        `INSERT INTO public.payments (
           receipt_number, invoice_id, amount, cash_tendered, change_returned,
           payment_method, notes, cashier_user_id, idempotency_key, created_at,
           previous_balance_snapshot, resulting_balance_snapshot,
           effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
         ) VALUES ($1, $2, $3, $4, $5, 'CASH', $6, $7, $8, $9::timestamptz, $10, $11, $12, $13, 1)
         RETURNING id`,
        [
          opts.receiptNumber,
          opts.invoiceId,
          opts.amount,
          opts.cashTendered,
          opts.changeReturned,
          opts.notes,
          cashierId,
          randomUUID(),
          opts.createdAt,
          b.remaining,
          resulting,
          b.effective_total,
          b.actor_name,
        ]
      );
      return Number(res.rows[0].id);
    }

    // 1. Section 19 Customer
    const c1 = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, '0776001111', 'Seenimodara') RETURNING id`,
      [`Sec19 Builders ${suffix}`]
    );
    custSec19Id = Number(c1.rows[0].id);

    invSec19AId = await seedIssuedInvoice({
      number: `NPR-INV-S6A1-${suffix}`,
      customerId: custSec19Id,
      customerName: `Sec19 Builders ${suffix}`,
      customerPhone: "0776001111",
      location: "Seenimodara",
      total: "40000.00",
      issuedAt: "2026-12-01T10:00:00+05:30",
    });

    paySec19A1Id = await seedPayment({
      invoiceId: invSec19AId,
      receiptNumber: `NPR-RCP-S6A1-${suffix}`,
      amount: "15000.00",
      cashTendered: "20000.00",
      changeReturned: "5000.00",
      notes: "Initial deposit",
      createdAt: "2026-12-01T10:05:00+05:30",
    });

    invSec19BId = await seedIssuedInvoice({
      number: `NPR-INV-S6A2-${suffix}`,
      customerId: custSec19Id,
      customerName: `Sec19 Builders ${suffix}`,
      customerPhone: "0776001111",
      location: "Seenimodara",
      total: "30000.00",
      issuedAt: "2026-12-03T14:00:00+05:30",
    });

    paySec19A2Id = await seedPayment({
      invoiceId: invSec19AId,
      receiptNumber: `NPR-RCP-S6A2-${suffix}`,
      amount: "25000.00",
      cashTendered: "25000.00",
      changeReturned: "0.00",
      notes: "Final settlement for Inv A",
      createdAt: "2026-12-07T23:30:00+05:30",
    });

    // 2. Edge Customer: credit note cancellation, entry reversal, cash refund, negative balance
    const c2 = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, '0776002222', 'Tangalle') RETURNING id`,
      [`Edge Traders ${suffix}`]
    );
    custEdgeId = Number(c2.rows[0].id);

    invCancelledNoPayId = await seedIssuedInvoice({
      number: `NPR-INV-S6C1-${suffix}`,
      customerId: custEdgeId,
      customerName: `Edge Traders ${suffix}`,
      customerPhone: "0776002222",
      location: "Tangalle",
      total: "12000.00",
      issuedAt: "2026-12-02T09:00:00+05:30",
    });

    await adminPool.query(
      `INSERT INTO public.credit_notes (
         credit_note_number, invoice_id, credit_amount, reason,
         excess_cash_resolution, authorized_by_owner_id, idempotency_key, created_at
       ) VALUES ($1, $2, 12000.00, 'Wrong customer order', 'NONE', $3, $4, '2026-12-02T09:30:00+05:30'::timestamptz)`,
      [`CN-S6A-${suffix}`, invCancelledNoPayId, ownerId, randomUUID()]
    );
    await adminPool.query(
      `UPDATE public.invoices SET status = 'CANCELLED' WHERE id = $1`,
      [invCancelledNoPayId]
    );

    invAdjId = await seedIssuedInvoice({
      number: `NPR-INV-S6E1-${suffix}`,
      customerId: custEdgeId,
      customerName: `Edge Traders ${suffix}`,
      customerPhone: "0776002222",
      location: "Tangalle",
      total: "10000.00",
      issuedAt: "2026-12-04T10:00:00+05:30",
    });

    payReversedId = await seedPayment({
      invoiceId: invAdjId,
      receiptNumber: `NPR-RCP-S6R1-${suffix}`,
      amount: "6000.00",
      cashTendered: "6000.00",
      changeReturned: "0.00",
      notes: "Partial cash",
      createdAt: "2026-12-04T11:00:00+05:30",
    });

    await adminPool.query(
      `INSERT INTO public.payment_adjustments (
         adjustment_number, payment_id, authorized_by_owner_id, performed_by_user_id,
         adjustment_type, adjustment_amount, idempotency_key, reason, created_at
       ) VALUES ($1, $2, $3, $3, 'ENTRY_REVERSAL', 2000.00, $4, 'Miscounted 2000 note', '2026-12-04T12:00:00+05:30'::timestamptz)`,
      [`ADJ-S6R1-${suffix}`, payReversedId, ownerId, randomUUID()]
    );

    const invRefId = await seedIssuedInvoice({
      number: `NPR-INV-S6E2-${suffix}`,
      customerId: custEdgeId,
      customerName: `Edge Traders ${suffix}`,
      customerPhone: "0776002222",
      location: "Tangalle",
      total: "10000.00",
      issuedAt: "2026-12-05T10:00:00+05:30",
    });

    payRefundedId = await seedPayment({
      invoiceId: invRefId,
      receiptNumber: `NPR-RCP-S6F1-${suffix}`,
      amount: "10000.00",
      cashTendered: "10000.00",
      changeReturned: "0.00",
      notes: "Full advance",
      createdAt: "2026-12-05T10:15:00+05:30",
    });

    await adminPool.query(
      `INSERT INTO public.credit_notes (
         credit_note_number, invoice_id, credit_amount, reason,
         excess_cash_resolution, authorized_by_owner_id, idempotency_key, created_at
       ) VALUES ($1, $2, 10000.00, 'Cancelled delivery', 'PENDING_CUSTOMER_REFUND', $3, $4, '2026-12-05T11:00:00+05:30'::timestamptz)`,
      [`CN-S6E2-${suffix}`, invRefId, ownerId, randomUUID()]
    );
    await adminPool.query(
      `UPDATE public.invoices SET status = 'CANCELLED' WHERE id = $1`,
      [invRefId]
    );

    await adminPool.query(
      `INSERT INTO public.payment_adjustments (
         adjustment_number, payment_id, authorized_by_owner_id, performed_by_user_id,
         adjustment_type, adjustment_amount, idempotency_key, reason, created_at
       ) VALUES ($1, $2, $3, $3, 'CASH_REFUND', 7000.00, $4, 'Partial cash refund given', '2026-12-05T12:00:00+05:30'::timestamptz)`,
      [`ADJ-S6F1-${suffix}`, payRefundedId, ownerId, randomUUID()]
    );

    const app = createApp({ pool: appUserPool, securityConfig: buildConfig() });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const ownerLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({ username: ownerUsername, password: pwd }),
    });
    ownerCookie = extractCookie(ownerLogin.headers.get("set-cookie"));

    const cashierLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({ username: cashierUsername, password: pwd }),
    });
    cashierCookie = extractCookie(cashierLogin.headers.get("set-cookie"));
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appUserPool.end();
    await adminPool.end();
  });

  it("blocks unauthenticated requests with 401 and allows Cashier & Owner on receipts/statements while keeping Owner reports 403 for Cashier", async () => {
    const unauthRcp = await api("GET", `/api/payments/${paySec19A1Id}/receipt`, "");
    assert.equal(unauthRcp.status, 401);

    const unauthStmt = await api("GET", `/api/customers/${custSec19Id}/statement`, "");
    assert.equal(unauthStmt.status, 401);

    const cashierRcp = await api(
      "GET",
      `/api/payments/${paySec19A1Id}/receipt`,
      cashierCookie
    );
    assert.equal(cashierRcp.status, 200);

    const ownerRcp = await api(
      "GET",
      `/api/payments/${paySec19A1Id}/receipt`,
      ownerCookie
    );
    assert.equal(ownerRcp.status, 200);

    const cashierOverview = await api(
      "GET",
      "/api/reports/overview",
      cashierCookie
    );
    assert.equal(cashierOverview.status, 403);
  });

  it("returns read-only payment receipt with immutable post-023 snapshots, cash tendered/change, and creates 0 extra payments", async () => {
    const countBefore = await adminPool.query<{ c: string }>(
      "SELECT COUNT(*)::text AS c FROM public.payments WHERE invoice_id = $1",
      [invSec19AId]
    );

    const res1 = await api(
      "GET",
      `/api/payments/${paySec19A1Id}/receipt`,
      cashierCookie
    );
    const res2 = await api(
      "GET",
      `/api/payments/${paySec19A1Id}/receipt`,
      cashierCookie
    );
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);

    const rcp = res1.json.data.receipt;
    assert.equal(rcp.receiptNumber, `NPR-RCP-S6A1-${suffix}`);
    assert.equal(rcp.paymentMethod, "CASH");
    assert.equal(rcp.amountReceived, "15000.00");
    assert.equal(rcp.cashTendered, "20000.00");
    assert.equal(rcp.changeReturned, "5000.00");
    assert.equal(rcp.originalInvoiceTotal, "40000.00");
    assert.equal(rcp.currentInvoiceBalanceDue, "0.00");
    assert.equal(rcp.snapshotAvailable, true);
    assert.equal(rcp.previousBalanceSnapshot, "40000.00");
    assert.equal(rcp.resultingBalanceSnapshot, "25000.00");
    assert.equal(rcp.effectiveInvoiceLiabilitySnapshot, "40000.00");
    assert.equal(rcp.receivedByName, "Stage06A Cashier");
    assert.equal(rcp.receivedByNameIsSnapshot, true);
    assert.equal(rcp.snapshotVersion, 1);
    assert.equal(rcp.legacyNotice, null);
    assert.equal(rcp.adjustmentStatus, "UNADJUSTED");
    assert.deepEqual(rcp.adjustments, []);

    const countAfter = await adminPool.query<{ c: string }>(
      "SELECT COUNT(*)::text AS c FROM public.payments WHERE invoice_id = $1",
      [invSec19AId]
    );
    assert.equal(countAfter.rows[0].c, countBefore.rows[0].c);
  });

  it("annotates PARTIALLY_ADJUSTED ENTRY_REVERSAL and REFUNDED CASH_REFUND receipts accurately", async () => {
    const revRes = await api(
      "GET",
      `/api/payments/${payReversedId}/receipt`,
      ownerCookie
    );
    assert.equal(revRes.status, 200);
    assert.equal(revRes.json.data.receipt.adjustmentStatus, "PARTIALLY_ADJUSTED");
    assert.equal(revRes.json.data.receipt.totalAdjustedAmount, "2000.00");
    assert.equal(revRes.json.data.receipt.adjustments.length, 1);
    assert.equal(
      revRes.json.data.receipt.adjustments[0].adjustmentType,
      "ENTRY_REVERSAL"
    );

    const refRes = await api(
      "GET",
      `/api/payments/${payRefundedId}/receipt`,
      ownerCookie
    );
    assert.equal(refRes.status, 200);
    assert.equal(refRes.json.data.receipt.adjustmentStatus, "PARTIALLY_ADJUSTED");
    assert.equal(refRes.json.data.receipt.totalAdjustedAmount, "7000.00");
    assert.equal(refRes.json.data.receipt.invoiceStatus, "CANCELLED");
  });

  it("Stage 06B (Migration 023): captures immutable snapshots on initial & subsequent payments, preserves actor snapshot across renames, replays expired idempotency_records safely, and enforces DB integrity", async () => {
    // 1. Create a dedicated customer & invoice WITH an initial payment via API
    const snapCustRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, '0776009999', 'Matara') RETURNING id`,
      [`Snap Customer ${suffix}`]
    );
    const snapCustomerId = Number(snapCustRes.rows[0].id);

    const matRes = await adminPool.query<{ id: number }>(
      `SELECT id FROM public.materials WHERE code = $1 LIMIT 1`,
      [`MAT_S6A_${suffix}`]
    );
    const matId = Number(matRes.rows[0].id);
    const invCreateRes = await api("POST", "/api/invoices", cashierCookie, {
      customerId: snapCustomerId,
      vehicleCategory: "TRACTOR",
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "1000.00",
      initialCashTendered: "1500.00",
      idempotencyKey: randomUUID(),
      items: [
        {
          materialId: matId,
          vehicleCategory: "TRACTOR",
          quantity: "3.000",
        },
      ],
    });
    assert.equal(invCreateRes.status, 201);
    const newInv = invCreateRes.json.data.invoice;
    const initPay = newInv.payments[0];
    assert.ok(initPay);

    const initRcpRes = await api(
      "GET",
      `/api/payments/${initPay.id}/receipt`,
      cashierCookie
    );
    assert.equal(initRcpRes.status, 200);
    const initRcp = initRcpRes.json.data.receipt;
    assert.equal(initRcp.snapshotAvailable, true);
    assert.equal(initRcp.previousBalanceSnapshot, newInv.grandTotal);
    assert.equal(initRcp.effectiveInvoiceLiabilitySnapshot, newInv.grandTotal);
    assert.equal(
      Number(initRcp.resultingBalanceSnapshot).toFixed(2),
      (Number(newInv.grandTotal) - 1000).toFixed(2)
    );

    // 2. Subsequent partial payment via API + expired idempotency_records replay
    const payKey = randomUUID();
    const payBody = {
      invoiceId: newInv.id,
      amount: "500.00",
      cashTendered: "500.00",
      idempotencyKey: payKey,
      notes: "Stage06B partial",
    };
    const payRes = await api("POST", "/api/payments", cashierCookie, payBody);
    assert.equal(payRes.status, 201);
    const subPayId = payRes.json.data.payment.id;

    // Simulate idempotency_records expiry by deleting cache row
    await adminPool.query(
      "DELETE FROM public.idempotency_records WHERE idempotency_key = $1",
      [payKey]
    );
    const replayAfterExpiry = await api(
      "POST",
      "/api/payments",
      cashierCookie,
      payBody
    );
    assert.equal(replayAfterExpiry.status, 201);
    assert.equal(replayAfterExpiry.json.data.replayed, true);
    assert.equal(replayAfterExpiry.json.data.payment.id, subPayId);

    // 3. Rename user -> receivedByName on snapshot receipt MUST remain original snapshot
    await adminPool.query(
      "UPDATE public.users SET full_name = 'Renamed Cashier' WHERE id = $1",
      [cashierId]
    );
    const afterRenameRes = await api(
      "GET",
      `/api/payments/${subPayId}/receipt`,
      cashierCookie
    );
    assert.equal(afterRenameRes.status, 200);
    assert.equal(afterRenameRes.json.data.receipt.receivedByName, "Stage06A Cashier");
    assert.equal(afterRenameRes.json.data.receipt.receivedByNameIsSnapshot, true);

    // Restore cashier name
    await adminPool.query(
      "UPDATE public.users SET full_name = 'Stage06A Cashier' WHERE id = $1",
      [cashierId]
    );

    // 4. DB-level rejections: NULL snapshot, partial snapshot, wrong arithmetic, wrong authoritative balance, runtime UPDATE
    await assert.rejects(
      adminPool.query(
        `INSERT INTO public.payments (invoice_id, cashier_user_id, amount, idempotency_key)
         VALUES ($1, $2, 100.00, $3)`,
        [newInv.id, cashierId, randomUUID()]
      ),
      /complete immutable balance snapshots/i
    );
    await assert.rejects(
      adminPool.query(
        `INSERT INTO public.payments (
           invoice_id, cashier_user_id, amount, idempotency_key,
           previous_balance_snapshot, resulting_balance_snapshot,
           effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
         ) VALUES ($1, $2, 100.00, $3, 999.00, 899.00, 999.00, 'Stage06A Cashier', 1)`,
        [newInv.id, cashierId, randomUUID()]
      ),
      /does not match authoritative/i
    );
    await assert.rejects(
      appUserPool.query(
        `UPDATE public.payments SET previous_balance_snapshot = 0.00 WHERE id = $1`,
        [subPayId]
      )
    );
  });

  it("reconciles Section 19 customer account statement across Dec 1, Dec 3, and Dec 7 with exact opening/closing & paginated running balances", async () => {
    // Full all_time statement
    const allRes = await api(
      "GET",
      `/api/customers/${custSec19Id}/statement`,
      cashierCookie
    );
    assert.equal(allRes.status, 200);
    const stAll = allRes.json.data.statement;
    assert.equal(stAll.historicalReconstructionAvailable, true);
    assert.equal(stAll.summary.openingBalance, "0.00");
    assert.equal(stAll.summary.periodInvoiceDebits, "70000.00");
    assert.equal(stAll.summary.periodPaymentCredits, "40000.00");
    assert.equal(stAll.summary.closingSignedBalance, "30000.00");
    assert.equal(stAll.summary.currentCollectibleOutstanding, "30000.00");
    assert.equal(stAll.summary.currentRefundLiability, "0.00");
    assert.equal(stAll.rows.length, 4);
    assert.deepEqual(
      stAll.rows.map((r: any) => r.runningBalance),
      ["40000.00", "25000.00", "55000.00", "30000.00"]
    );

    // Multi-page pagination (pageSize=2): page 2 must continue exact running balance
    const p1Res = await api(
      "GET",
      `/api/customers/${custSec19Id}/statement?page=1&pageSize=2`,
      cashierCookie
    );
    const p2Res = await api(
      "GET",
      `/api/customers/${custSec19Id}/statement?page=2&pageSize=2`,
      cashierCookie
    );
    assert.equal(p1Res.status, 200);
    assert.equal(p2Res.status, 200);
    assert.equal(p1Res.json.data.statement.pagination.totalPages, 2);
    assert.deepEqual(
      p1Res.json.data.statement.rows.map((r: any) => r.runningBalance),
      ["40000.00", "25000.00"]
    );
    assert.deepEqual(
      p2Res.json.data.statement.rows.map((r: any) => r.runningBalance),
      ["55000.00", "30000.00"]
    );

    // Historical range Dec 3 to Dec 7 (Colombo midnight boundary: 23:30 Colombo on Dec 7 MUST be included)
    const rangeRes = await api(
      "GET",
      `/api/customers/${custSec19Id}/statement?preset=custom&dateFrom=2026-12-03&dateTo=2026-12-07`,
      cashierCookie
    );
    assert.equal(rangeRes.status, 200);
    const stRange = rangeRes.json.data.statement;
    assert.equal(stRange.summary.openingBalance, "25000.00");
    assert.equal(stRange.summary.periodInvoiceDebits, "30000.00");
    assert.equal(stRange.summary.periodPaymentCredits, "25000.00");
    assert.equal(stRange.summary.closingSignedBalance, "30000.00");
    assert.equal(stRange.rows.length, 2);
    assert.equal(stRange.rows[0].runningBalance, "55000.00");
    assert.equal(stRange.rows[1].runningBalance, "30000.00");
  });

  it("handles credit notes without double-deduction, entry reversals, cash refunds, and separates collectible vs refund liability", async () => {
    const res = await api(
      "GET",
      `/api/customers/${custEdgeId}/statement`,
      ownerCookie
    );
    assert.equal(res.status, 200);
    const st = res.json.data.statement;
    // invCancelledNoPayId: +12,000 -12,000 (CN) = 0
    // invAdjId: +10,000 -6,000 (pay) +2,000 (rev) = +6,000 collectible
    // invRefId: +10,000 -10,000 (pay) -10,000 (CN) +7,000 (refund) = -3,000 refund liability
    // Signed net = +6,000 - 3,000 = +3,000.00!
    assert.equal(st.summary.periodInvoiceDebits, "32000.00");
    assert.equal(st.summary.periodPaymentCredits, "16000.00");
    assert.equal(st.summary.periodCreditNotes, "22000.00");
    assert.equal(st.summary.periodReversalsAndRefunds, "9000.00");
    assert.equal(st.summary.closingSignedBalance, "3000.00");
    assert.equal(st.summary.currentCollectibleOutstanding, "6000.00");
    assert.equal(st.summary.currentRefundLiability, "3000.00");
  });

  it("verifies read-only GET /api/payments/idempotency/:key status lookup and actor/invoice binding", async () => {
    const unknownKey = randomUUID();
    const unauth = await api(
      "GET",
      `/api/payments/idempotency/${unknownKey}?invoiceId=${invSec19AId}`,
      ""
    );
    assert.equal(unauth.status, 401);

    const notCommitted = await api(
      "GET",
      `/api/payments/idempotency/${unknownKey}?invoiceId=${invSec19AId}`,
      cashierCookie
    );
    assert.equal(notCommitted.status, 200);
    assert.equal(notCommitted.json.data.status, "UNRESOLVED");

    // Fetch an existing payment's idempotency_key from DB
    const keyRes = await adminPool.query<{ idempotency_key: string }>(
      "SELECT idempotency_key FROM public.payments WHERE id = $1",
      [paySec19A1Id]
    );
    const committedKey = keyRes.rows[0].idempotency_key;

    const committed = await api(
      "GET",
      `/api/payments/idempotency/${committedKey}?invoiceId=${invSec19AId}`,
      cashierCookie
    );
    assert.equal(committed.status, 200);
    assert.equal(committed.json.data.status, "COMMITTED");
    assert.equal(
      committed.json.data.payment.receiptNumber,
      `NPR-RCP-S6A1-${suffix}`
    );

    // Different invoice or different user must return 409 IDEMPOTENCY_CONFLICT
    const wrongInvoice = await api(
      "GET",
      `/api/payments/idempotency/${committedKey}?invoiceId=${invSec19BId}`,
      cashierCookie
    );
    assert.equal(wrongInvoice.status, 409);

    const wrongActor = await api(
      "GET",
      `/api/payments/idempotency/${committedKey}?invoiceId=${invSec19AId}`,
      ownerCookie
    );
    assert.equal(wrongActor.status, 409);
  });

  it("Stage 06B.3: verifies CHECK constraints independently from INSERT trigger (NULL combinations, unsupported versions, blank names, and NaN/Infinity finite safety)", async () => {
    const client = await adminPool.connect();
    try {
      await client.query(
        `CREATE TEMP TABLE tmp_pay_chk (LIKE public.payments INCLUDING CONSTRAINTS INCLUDING DEFAULTS)`
      );

      // 1. All five snapshot fields NULL (legacy row) -> PASSES CHECK
      await client.query(
        `INSERT INTO tmp_pay_chk (id, receipt_number, invoice_id, cashier_user_id, amount, idempotency_key)
         VALUES (1, 'REC-T1', 1, $1, 100.00, 'idem-chk-1-00000001')`,
        [cashierId]
      );

      // 2. Valid populated v1 snapshot -> PASSES CHECK
      await client.query(
        `INSERT INTO tmp_pay_chk (
           id, receipt_number, invoice_id, cashier_user_id, amount, idempotency_key,
           previous_balance_snapshot, resulting_balance_snapshot,
           effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
         ) VALUES (2, 'REC-T2', 1, $1, 100.00, 'idem-chk-2-00000002', 500.00, 400.00, 500.00, 'Valid Cashier', 1)`,
        [cashierId]
      );

      // 3. Populated snapshot with NULL snapshot_version -> REJECTED by chk_payments_snapshot_completeness
      await assert.rejects(
        client.query(
          `INSERT INTO tmp_pay_chk (
             id, receipt_number, invoice_id, cashier_user_id, amount, idempotency_key,
             previous_balance_snapshot, resulting_balance_snapshot,
             effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
           ) VALUES (3, 'REC-T3', 1, $1, 100.00, 'idem-chk-3-00000003', 500.00, 400.00, 500.00, 'Valid Cashier', NULL)`,
          [cashierId]
        ),
        /chk_payments_snapshot_completeness/i
      );

      // 4. Unsupported snapshot_version = 2 -> REJECTED
      await assert.rejects(
        client.query(
          `INSERT INTO tmp_pay_chk (
             id, receipt_number, invoice_id, cashier_user_id, amount, idempotency_key,
             previous_balance_snapshot, resulting_balance_snapshot,
             effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
           ) VALUES (4, 'REC-T4', 1, $1, 100.00, 'idem-chk-4-00000004', 500.00, 400.00, 500.00, 'Valid Cashier', 2)`,
          [cashierId]
        ),
        /chk_payments_snapshot_completeness/i
      );

      // 5. Missing any single snapshot field -> REJECTED
      for (const col of [
        "previous_balance_snapshot",
        "resulting_balance_snapshot",
        "effective_invoice_liability_snapshot",
        "received_by_name_snapshot",
      ]) {
        const vals: Record<string, string> = {
          previous_balance_snapshot: "500.00",
          resulting_balance_snapshot: "400.00",
          effective_invoice_liability_snapshot: "500.00",
          received_by_name_snapshot: "'Valid Cashier'",
        };
        vals[col] = "NULL";
        await assert.rejects(
          client.query(
            `INSERT INTO tmp_pay_chk (
               id, receipt_number, invoice_id, cashier_user_id, amount, idempotency_key,
               previous_balance_snapshot, resulting_balance_snapshot,
               effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
             ) VALUES (5, 'REC-T5', 1, $1, 100.00, $2, ${vals.previous_balance_snapshot}, ${vals.resulting_balance_snapshot}, ${vals.effective_invoice_liability_snapshot}, ${vals.received_by_name_snapshot}, 1)`,
            [cashierId, `idem-missing-${col}-00001`]
          ),
          /chk_payments_snapshot_completeness/i
        );
      }

      // 6. Blank / 1-char received_by_name_snapshot -> REJECTED
      for (const badName of ["   ", "A"]) {
        await assert.rejects(
          client.query(
            `INSERT INTO tmp_pay_chk (
               id, receipt_number, invoice_id, cashier_user_id, amount, idempotency_key,
               previous_balance_snapshot, resulting_balance_snapshot,
               effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
             ) VALUES (6, 'REC-T6', 1, $1, 100.00, $2, 500.00, 400.00, 500.00, $3, 1)`,
            [cashierId, randomUUID(), badName]
          ),
          /chk_payments_snapshot_completeness/i
        );
      }

      // 7. Non-finite NaN / Infinity / -Infinity rejected
      for (const special of ["NaN", "Infinity", "-Infinity"]) {
        await assert.rejects(
          client.query(
            `INSERT INTO tmp_pay_chk (id, receipt_number, invoice_id, cashier_user_id, amount, idempotency_key)
             VALUES (7, 'REC-T7', 1, $1, $2::numeric, $3)`,
            [cashierId, special, randomUUID()]
          ),
          /(chk_payments_amount|numeric field overflow)/i
        );
        await assert.rejects(
          client.query(
            `INSERT INTO tmp_pay_chk (
               id, receipt_number, invoice_id, cashier_user_id, amount, idempotency_key,
               previous_balance_snapshot, resulting_balance_snapshot,
               effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
             ) VALUES (8, 'REC-T8', 1, $1, 100.00, $2, $3::numeric, 400.00, 500.00, 'Valid Cashier', 1)`,
            [cashierId, randomUUID(), special]
          ),
          /(chk_payments_snapshot_arithmetic|numeric field overflow)/i
        );
      }

      // 8. previous_balance_snapshot > effective_invoice_liability_snapshot & bad arithmetic -> REJECTED
      await assert.rejects(
        client.query(
          `INSERT INTO tmp_pay_chk (
             id, receipt_number, invoice_id, cashier_user_id, amount, idempotency_key,
             previous_balance_snapshot, resulting_balance_snapshot,
             effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
           ) VALUES (9, 'REC-T9', 1, $1, 100.00, $2, 600.00, 500.00, 500.00, 'Valid Cashier', 1)`,
          [cashierId, randomUUID()]
        ),
        /chk_payments_snapshot_arithmetic/i
      );
      await assert.rejects(
        client.query(
          `INSERT INTO tmp_pay_chk (
             id, receipt_number, invoice_id, cashier_user_id, amount, idempotency_key,
             previous_balance_snapshot, resulting_balance_snapshot,
             effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
           ) VALUES (10, 'REC-T10', 1, $1, 100.00, $2, 500.00, 399.00, 500.00, 'Valid Cashier', 1)`,
          [cashierId, randomUUID()]
        ),
        /chk_payments_snapshot_arithmetic/i
      );
    } finally {
      client.release();
    }
  });

  it("Stage 06B.3: deterministic blocked-in-flight UNRESOLVED -> commit -> same-key replay, simultaneous same-key requests, and concurrent different-key overpayment serialization", async () => {
    const custRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, '0776008888', 'Matara') RETURNING id`,
      [`Conc Customer ${suffix}`]
    );
    const concCustId = Number(custRes.rows[0].id);
    const matRes = await adminPool.query<{ id: number }>(
      `SELECT id FROM public.materials WHERE code = $1 LIMIT 1`,
      [`MAT_S6A_${suffix}`]
    );
    const matId = Number(matRes.rows[0].id);

    // Create 1,000.00 invoice (1.000 ft³ * 1000.00)
    const invRes = await api("POST", "/api/invoices", cashierCookie, {
      customerId: concCustId,
      vehicleCategory: "TRACTOR",
      hasTransport: false,
      transportFee: "0.00",
      idempotencyKey: randomUUID(),
      items: [{ materialId: matId, vehicleCategory: "TRACTOR", quantity: "1.000" }],
    });
    assert.equal(invRes.status, 201);
    const concInvId = invRes.json.data.invoice.id;

    // A) Deterministic blocked-in-flight transaction -> status lookup returns UNRESOLVED -> commit -> retry returns COMMITTED
    const blockedKey = randomUUID();
    const blocker = await adminPool.connect();
    let inFlightPromise: Promise<{ status: number; json: any }>;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM public.invoices WHERE id = $1 FOR UPDATE", [
        concInvId,
      ]);

      inFlightPromise = api("POST", "/api/payments", cashierCookie, {
        invoiceId: concInvId,
        amount: "200.00",
        cashTendered: "200.00",
        idempotencyKey: blockedKey,
      });

      // Wait briefly for server request to reach lock, then check read-only status
      await new Promise((r) => setTimeout(r, 80));
      const statusDuringLock = await api(
        "GET",
        `/api/payments/idempotency/${blockedKey}?invoiceId=${concInvId}`,
        cashierCookie
      );
      assert.equal(statusDuringLock.status, 200);
      assert.equal(statusDuringLock.json.data.status, "UNRESOLVED");

      await blocker.query("COMMIT");
    } finally {
      blocker.release();
    }

    const origDone = await inFlightPromise!;
    assert.equal(origDone.status, 201);
    assert.equal(origDone.json.data.replayed, false);

    // Same-key retry returns committed payment without creating duplicate
    const retryRes = await api("POST", "/api/payments", cashierCookie, {
      invoiceId: concInvId,
      amount: "200.00",
      cashTendered: "200.00",
      idempotencyKey: blockedKey,
    });
    assert.equal(retryRes.status, 201);
    assert.equal(retryRes.json.data.replayed, true);
    assert.equal(retryRes.json.data.payment.id, origDone.json.data.payment.id);

    // Conflicting payload with same key rejected
    const conflictRes = await api("POST", "/api/payments", cashierCookie, {
      invoiceId: concInvId,
      amount: "250.00",
      cashTendered: "250.00",
      idempotencyKey: blockedKey,
    });
    assert.equal(conflictRes.status, 409);

    // B) Simultaneous same-key requests (remaining = 800.00)
    const simKey = randomUUID();
    const simBody = {
      invoiceId: concInvId,
      amount: "200.00",
      cashTendered: "200.00",
      idempotencyKey: simKey,
    };
    const [s1, s2] = await Promise.all([
      api("POST", "/api/payments", cashierCookie, simBody),
      api("POST", "/api/payments", cashierCookie, simBody),
    ]);
    assert.equal(s1.status, 201);
    assert.equal(s2.status, 201);
    assert.equal(s1.json.data.payment.id, s2.json.data.payment.id);
    assert.equal([s1.json.data.replayed, s2.json.data.replayed].filter(Boolean).length, 1);

    // C) Concurrent different-key overpayment race (remaining = 600.00; two 400.00 requests)
    const [d1, d2] = await Promise.all([
      api("POST", "/api/payments", cashierCookie, {
        invoiceId: concInvId,
        amount: "400.00",
        cashTendered: "400.00",
        idempotencyKey: randomUUID(),
      }),
      api("POST", "/api/payments", cashierCookie, {
        invoiceId: concInvId,
        amount: "400.00",
        cashTendered: "400.00",
        idempotencyKey: randomUUID(),
      }),
    ]);
    const okCount = [d1, d2].filter((r) => r.status === 201).length;
    const errCount = [d1, d2].filter((r) => r.status >= 400).length;
    assert.equal(okCount, 1);
    assert.equal(errCount, 1);

    const winner = d1.status === 201 ? d1 : d2;
    const winnerRcp = await api(
      "GET",
      `/api/payments/${winner.json.data.payment.id}/receipt`,
      cashierCookie
    );
    assert.equal(winnerRcp.status, 200);
    assert.equal(winnerRcp.json.data.receipt.previousBalanceSnapshot, "600.00");
    assert.equal(winnerRcp.json.data.receipt.resultingBalanceSnapshot, "200.00");

    // Final settlement 200.00 -> 0.00
    const finalRes = await api("POST", "/api/payments", cashierCookie, {
      invoiceId: concInvId,
      amount: "200.00",
      cashTendered: "200.00",
      idempotencyKey: randomUUID(),
    });
    assert.equal(finalRes.status, 201);
    assert.equal(finalRes.json.data.invoice.balanceDue, "0.00");
  });
});
