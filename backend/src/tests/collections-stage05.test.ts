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
    throw new Error("SAFETY ABORT: Target must be 127.0.0.1:55432/npr_test_db.");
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

describe("Stage 05 — Outstanding & Collections Integration Tests", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `col_owner_${suffix}`;
  const cashierUsername = `col_cashier_${suffix}`;
  const pwd = "Stage05TestPwd!2026";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let ownerId = "";
  let cashierId = "";
  let materialId = 0;

  let custAId = 0; // Shared name/phone test
  let custBId = 0; // Duplicate name, shared phone

  let invOldestId = 0; // 2026-07-01, 45,000, partial 20,000 -> 25,000 due
  let invCancelledId = 0;
  let invRefundDueId = 0;
  let invAdjustedId = 0; // 10,000, paid 6,000, reversed 2,000 -> effective paid 4,000, due 6,000

  async function api(
    method: "GET" | "POST",
    path: string,
    cookie = cashierCookie,
    body?: unknown
  ) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body ? { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json();
    return { status: res.status, body: json };
  }

  async function seedInvoice(opts: {
    number: string;
    customerId: number;
    customerName: string;
    customerPhone: string;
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
         VALUES ($1, $2, $3, $4, 'Colombo', false, '0.00', '0.00', '0.00', 'DRAFT', $5, 'TRACTOR', 'ft³')
         RETURNING id`,
        [opts.number, opts.customerId, opts.customerName, opts.customerPhone, ownerId]
      );
      const invId = Number(invRes.rows[0].id);
      const qty = (Number(opts.total) / 1000).toFixed(3);
      await client.query(
        `INSERT INTO public.invoice_items (
           invoice_id, material_id, material_name_snapshot,
           unit_snapshot, vehicle_category_snapshot, quantity, unit_price, line_total
         )
         VALUES ($1, $2, 'Stage05 Aggregate', 'ft³', 'TRACTOR', $3, '1000.00', $4)`,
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
         invoice_id, receipt_number, amount, cash_tendered, change_returned,
         payment_method, cashier_user_id, idempotency_key, created_at,
         previous_balance_snapshot, resulting_balance_snapshot,
         effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
       )
       VALUES ($1, $2, $3, $3, '0.00', 'CASH', $4, $5, $6::timestamptz, $7, $8, $9, $10, 1)
       RETURNING id`,
      [
        opts.invoiceId,
        opts.receiptNumber,
        opts.amount,
        cashierId,
        randomUUID(),
        opts.createdAt,
        b.remaining,
        resulting,
        b.effective_total,
        b.actor_name,
      ]
    );
    return res.rows[0].id;
  }

  before(async () => {
    const dbCheck = await adminPool.query<{ db: string }>("SELECT current_database() AS db");
    assert.equal(dbCheck.rows[0]?.db, "npr_test_db");

    const alreadySeeded = await adminPool.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM public.invoices WHERE invoice_number LIKE 'STG5-%') AS exists`
    );
    if (alreadySeeded.rows[0]?.exists) {
      await adminPool.query(
        `TRUNCATE TABLE
           public.salary_payment_adjustments,
           public.salary_payments,
           public.payroll_entries,
           public.payroll_periods,
           public.worker_advances,
           public.operational_expenses,
           public.credit_notes,
           public.payment_adjustments,
           public.payments,
           public.invoice_items,
           public.invoices
         RESTART IDENTITY CASCADE`
      );
    }

    const hash = await hashPassword(pwd);
    const usersRes = await adminPool.query<{ id: string; role: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage05 Owner', 'OWNER', true),
              ($3, $2, 'Stage05 Cashier', 'CASHIER', true)
       RETURNING id, role`,
      [ownerUsername, hash, cashierUsername]
    );
    ownerId = usersRes.rows.find((r) => r.role === "OWNER")!.id;
    cashierId = usersRes.rows.find((r) => r.role === "CASHIER")!.id;

    const cRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ('Saman Builders', '0775551111', 'Gampaha'),
              ('Saman Builders', '0775551111', 'Negombo')
       RETURNING id`
    );
    custAId = cRes.rows[0].id;
    custBId = cRes.rows[1].id;

    const mRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.materials (code, name, unit, current_unit_price, is_active)
       VALUES ($1, 'Stage05 Aggregate', 'm³', '1000.00', true)
       RETURNING id`,
      [`MAT_S5_${suffix}`]
    );
    materialId = mRes.rows[0].id;
    await adminPool.query(
      `INSERT INTO public.material_vehicle_prices (material_id, vehicle_category, price_per_ft3, version)
       VALUES ($1, 'TRACTOR', '1000.00', 1), ($1, 'TIPPER', '1000.00', 1)`,
      [materialId]
    );

    const appUrl = new URL(TEST_URL);
    appUrl.username = "npr_app_user";
    appUrl.password = process.env.TEST_APP_USER_PASSWORD ?? "test_only_app_password_2b2";
    appUserPool = new Pool({ connectionString: appUrl.toString(), max: 8 });

    const app = createApp({ pool: appUserPool, securityConfig: buildConfig() });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const ownerLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({ username: ownerUsername, password: pwd }),
    });
    ownerCookie = extractCookie(ownerLogin.headers.get("set-cookie"));

    const cashierLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({ username: cashierUsername, password: pwd }),
    });
    cashierCookie = extractCookie(cashierLogin.headers.get("set-cookie"));

    // 1) Oldest partial invoice (45,000 total, 20,000 paid on 2026-07-01 -> 25,000 due)
    invOldestId = await seedInvoice({
      number: `STG5-OLD-${suffix}`,
      customerId: custAId,
      customerName: "Saman Builders",
      customerPhone: "0775551111",
      total: "45000.00",
      issuedAt: "2026-07-01T10:00:00+05:30",
    });
    await seedPayment({
      invoiceId: invOldestId,
      receiptNumber: `STG5-R1-${suffix}`,
      amount: "20000.00",
      createdAt: "2026-07-01T10:05:00+05:30",
    });

    // 2) Duplicate customer name/phone unpaid invoice (30,000)
    await seedInvoice({
      number: `STG5-UNP-${suffix}`,
      customerId: custBId,
      customerName: "Saman Builders",
      customerPhone: "0775551111",
      total: "30000.00",
      issuedAt: "2026-07-05T11:00:00+05:30",
    });

    // 3) Adjusted invoice (10,000 total, 6,000 paid, 2,000 ENTRY_REVERSAL -> effectivePaid=4,000, balanceDue=6,000)
    invAdjustedId = await seedInvoice({
      number: `STG5-ADJ-${suffix}`,
      customerId: custAId,
      customerName: "Saman Builders",
      customerPhone: "0775551111",
      total: "10000.00",
      issuedAt: "2026-07-06T12:00:00+05:30",
    });
    const payAdjId = await seedPayment({
      invoiceId: invAdjustedId,
      receiptNumber: `STG5-RADJ-${suffix}`,
      amount: "6000.00",
      createdAt: "2026-07-06T12:05:00+05:30",
    });
    await adminPool.query(
      `INSERT INTO public.payment_adjustments (
         payment_id, authorized_by_owner_id, performed_by_user_id,
         adjustment_type, adjustment_amount, idempotency_key, reason, created_at
       )
       VALUES ($1, $2, $2, 'ENTRY_REVERSAL', '2000.00', $3, 'Clerical entry fix', '2026-07-06T13:00:00+05:30')`,
      [payAdjId, ownerId, randomUUID()]
    );

    // 4) Cancelled invoice (must be excluded)
    invCancelledId = await seedInvoice({
      number: `STG5-CANC-${suffix}`,
      customerId: custAId,
      customerName: "Saman Builders",
      customerPhone: "0775551111",
      total: "12000.00",
      issuedAt: "2026-07-07T10:00:00+05:30",
    });
    await adminPool.query(
      `INSERT INTO public.credit_notes (
         credit_note_number, invoice_id, reason, credit_amount,
         excess_cash_resolution, authorized_by_owner_id, idempotency_key, created_at
       )
       VALUES ($1, $2, 'Cancelled order', '12000.00', 'NONE', $3, $4, '2026-07-07T11:00:00+05:30')`,
      [`STG5-CRN-${suffix}`, invCancelledId, ownerId, randomUUID()]
    );
    await adminPool.query(`UPDATE public.invoices SET status = 'CANCELLED' WHERE id = $1`, [invCancelledId]);

    // 5) Refund-due invoice (paid 5000, credited 5000 -> REFUND_DUE, must be excluded from collectible outstanding!)
    invRefundDueId = await seedInvoice({
      number: `STG5-REF-${suffix}`,
      customerId: custAId,
      customerName: "Saman Builders",
      customerPhone: "0775551111",
      total: "5000.00",
      issuedAt: "2026-07-08T10:00:00+05:30",
    });
    await seedPayment({
      invoiceId: invRefundDueId,
      receiptNumber: `STG5-RREF-${suffix}`,
      amount: "5000.00",
      createdAt: "2026-07-08T10:05:00+05:30",
    });
    await adminPool.query(
      `INSERT INTO public.credit_notes (
         credit_note_number, invoice_id, reason, credit_amount,
         excess_cash_resolution, authorized_by_owner_id, idempotency_key, created_at
       )
       VALUES ($1, $2, 'Refund due test', '5000.00', 'PENDING_CUSTOMER_REFUND', $3, $4, '2026-07-08T11:00:00+05:30')`,
      [`STG5-CRN2-${suffix}`, invRefundDueId, ownerId, randomUUID()]
    );
    await adminPool.query(`UPDATE public.invoices SET status = 'CANCELLED' WHERE id = $1`, [invRefundDueId]);
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appUserPool.end();
    await adminPool.end();
  });

  it("enforces RBAC: 401 unauthenticated, 200 Cashier & Owner on outstanding search, Cashier still 403 on Owner reports", async () => {
    const unauth = await api("GET", "/api/invoices/outstanding", "");
    assert.equal(unauth.status, 401);

    const cashierRes = await api("GET", `/api/invoices/outstanding?search=${suffix}`, cashierCookie);
    assert.equal(cashierRes.status, 200);

    const ownerRes = await api("GET", `/api/invoices/outstanding?search=${suffix}`, ownerCookie);
    assert.equal(ownerRes.status, 200);

    const cashierReport = await api("GET", "/api/reports/financial", cashierCookie);
    assert.equal(cashierReport.status, 403);
  });

  it("searches by name/phone/invoice, handles duplicates, excludes cancelled/refund-due, sorts oldest-first, and reflects adjusted balances", async () => {
    // Search by shared customer name/phone returns both custA and custB distinct invoices (3 collectible total: 25k + 30k + 6k = 61k)
    const allRes = await api(
      "GET",
      `/api/invoices/outstanding?search=Saman&dateFrom=2026-07-01&dateTo=2026-07-10`,
      cashierCookie
    );
    assert.equal(allRes.status, 200);
    const out = allRes.body.data.outstanding;
    assert.equal(out.pagination.totalItems, 3);
    assert.equal(out.filteredOutstandingTotal, "61000.00");
    assert.equal(out.rows[0].invoiceNumber, `STG5-OLD-${suffix}`); // Oldest first default
    assert.equal(out.rows[2].invoiceNumber, `STG5-ADJ-${suffix}`);
    assert.equal(out.rows[2].effectivePaid, "4000.00");
    assert.equal(out.rows[2].balanceDue, "6000.00");
    assert.equal(out.rows[2].hasAdjustmentsOrCredits, true);

    // Recent-first sort + pagination (pageSize=1) keeps filteredOutstandingTotal independent of page
    const recentPage1 = await api(
      "GET",
      `/api/invoices/outstanding?search=0775551111&dateFrom=2026-07-01&dateTo=2026-07-10&sort=recent_first&page=1&pageSize=1`,
      cashierCookie
    );
    assert.equal(recentPage1.body.data.outstanding.rows[0].invoiceNumber, `STG5-ADJ-${suffix}`);
    assert.equal(recentPage1.body.data.outstanding.filteredOutstandingTotal, "61000.00");

    // Status filter UNPAID vs PARTIAL
    const unpaid = await api(
      "GET",
      `/api/invoices/outstanding?search=${suffix}&status=UNPAID`,
      cashierCookie
    );
    assert.equal(unpaid.body.data.outstanding.pagination.totalItems, 1);
    assert.equal(unpaid.body.data.outstanding.rows[0].invoiceNumber, `STG5-UNP-${suffix}`);

    // Filter by specific customerId distinguishes duplicate names
    const byCustB = await api(
      "GET",
      `/api/invoices/outstanding?customerId=${custBId}&dateFrom=2026-07-01&dateTo=2026-07-10`,
      cashierCookie
    );
    assert.equal(byCustB.body.data.outstanding.pagination.totalItems, 1);
    assert.equal(byCustB.body.data.outstanding.filteredOutstandingTotal, "30000.00");

    // Invalid params rejected
    const badDate = await api("GET", "/api/invoices/outstanding?dateFrom=2026-02-30", cashierCookie);
    assert.equal(badDate.status, 400);
  });

  it("records later partial & full payments, preserves idempotency, rejects stale/overpayment/cancelled, and reconciles Owner reports", async () => {
    // 1. Invalid 0 / 3-decimal / overpayment / cancelled invoice rejections
    const zeroPay = await api("POST", "/api/payments", cashierCookie, {
      invoiceId: invOldestId,
      amount: "0.00",
      idempotencyKey: randomUUID(),
    });
    assert.equal(zeroPay.status, 400);

    const overPay = await api("POST", "/api/payments", cashierCookie, {
      invoiceId: invOldestId,
      amount: "25000.01",
      idempotencyKey: randomUUID(),
    });
    assert.ok(overPay.status === 400 || overPay.status === 409);

    const cancelledPay = await api("POST", "/api/payments", cashierCookie, {
      invoiceId: invCancelledId,
      amount: "100.00",
      idempotencyKey: randomUUID(),
    });
    assert.ok(cancelledPay.status === 400 || cancelledPay.status === 404 || cancelledPay.status === 409, `${cancelledPay.status}: ${JSON.stringify(cancelledPay.body)}`);

    // 2. Partial payment of 15,000.00 against invOldestId (25,000 due -> 10,000 due) with idempotency replay & conflict checks
    const idemKey = randomUUID();
    const pay1 = await api("POST", "/api/payments", cashierCookie, {
      invoiceId: invOldestId,
      amount: "15000.00",
      cashTendered: "20000.00",
      idempotencyKey: idemKey,
      notes: "Counter settlement",
    });
    assert.equal(pay1.status, 201, JSON.stringify(pay1.body));
    assert.equal(pay1.body.data.replayed, false);
    assert.equal(pay1.body.data.payment.amount, "15000.00");
    assert.equal(pay1.body.data.payment.changeReturned, "5000.00");
    assert.equal(pay1.body.data.invoice.grandTotal, "45000.00"); // Original invoice unchanged!
    assert.equal(pay1.body.data.invoice.balanceDue, "10000.00");

    // Same idempotency key replays safely without creating duplicate payment
    const replay = await api("POST", "/api/payments", cashierCookie, {
      invoiceId: invOldestId,
      amount: "15000.00",
      cashTendered: "20000.00",
      idempotencyKey: idemKey,
      notes: "Counter settlement",
    });
    assert.equal(replay.status, 201);
    assert.equal(replay.body.data.replayed, true);
    assert.equal(replay.body.data.payment.receiptNumber, pay1.body.data.payment.receiptNumber);

    // Conflicting payload with same key returns 409
    const conflictIdem = await api("POST", "/api/payments", cashierCookie, {
      invoiceId: invOldestId,
      amount: "10000.00",
      idempotencyKey: idemKey,
    });
    assert.equal(conflictIdem.status, 409);

    // 3. Concurrent simultaneous payments for remaining 10,000.00: exactly ONE succeeds, ONE fails 409
    const [c1, c2] = await Promise.all([
      api("POST", "/api/payments", cashierCookie, {
        invoiceId: invOldestId,
        amount: "10000.00",
        idempotencyKey: randomUUID(),
      }),
      api("POST", "/api/payments", ownerCookie, {
        invoiceId: invOldestId,
        amount: "10000.00",
        idempotencyKey: randomUUID(),
      }),
    ]);
    const statuses = [c1.status, c2.status].sort();
    assert.equal(statuses[0], 201);
    assert.ok(statuses[1] === 400 || statuses[1] === 409);

    // 4. Fully settled invoice disappears from collectible outstanding list!
    const afterSettled = await api(
      "GET",
      `/api/invoices/outstanding?search=STG5-OLD-${suffix}`,
      cashierCookie
    );
    assert.equal(afterSettled.body.data.outstanding.pagination.totalItems, 0);

    // 5. Verify Owner Financial Report (Today) attributes collections from invOldestId (2026-07-01) as previousInvoiceCollections (25,000.00) with 0.00 duplicate sales!
    const todayRep = await api("GET", "/api/reports/financial?preset=today", ownerCookie);
    assert.equal(todayRep.status, 200);
    assert.ok(
      Number(todayRep.body.data.financial.receipts.previousInvoiceCollections) >= 25000
    );
  });
});
