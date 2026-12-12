import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { SESSION_COOKIE_NAME } from "../modules/auth/cookies.js";
import { hashPassword } from "../modules/auth/password.js";
import { PayrollService } from "../modules/payroll/payroll.service.js";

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
  if (
    parsed.port !== (process.env.NPR_TEST_APPROVED_PORT?.trim() || "55432") ||
    parsed.pathname !== "/npr_test_db"
  ) {
    throw new Error("SAFETY ABORT: Target must match approved local test port /npr_test_db.");
  }
  return testUrl;
}

const TEST_URL = getVerifiedLocalTestUrl();
const adminPool = new Pool({ connectionString: TEST_URL, max: 4 });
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

describe("Stage 08 — Expense Management & Financial Reporting Integration (PG 17 + npr_app_user)", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `exp8_owner_${suffix}`;
  const cashierUsername = `exp8_cashier_${suffix}`;
  const pwd = "Stage08ExpensePwd!2026";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let ownerUserId = "";
  let cashierUserId = "";
  let workerId = 0;
  let customerId = 0;
  let materialId = 0;

  async function api(
    cookie: string,
    method: string,
    path: string,
    body?: unknown
  ): Promise<Response> {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        "X-Requested-With": "XMLHttpRequest",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  before(async () => {
    const parsed = new URL(TEST_URL);
    const appUserUrl = `postgresql://npr_app_user:npr_app_local_test@${parsed.hostname}:${parsed.port}${parsed.pathname}`;
    appUserPool = new Pool({ connectionString: appUserUrl, max: 6 });

    const ownerHash = await hashPassword(pwd);
    const cashierHash = await hashPassword(pwd);

    const oRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage08 Owner', 'OWNER', true)
       RETURNING id`,
      [ownerUsername, ownerHash]
    );
    ownerUserId = oRes.rows[0].id;

    const cRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage08 Cashier', 'CASHIER', true)
       RETURNING id`,
      [cashierUsername, cashierHash]
    );
    cashierUserId = cRes.rows[0].id;

    const wRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.workers (worker_code, full_name, phone, designation, employment_status, created_by_user_id)
       VALUES ($1, $2, '0778080808', 'Crusher Operator', 'ACTIVE', $3)
       RETURNING id`,
      [`W08-${suffix}`, `Worker Stage08 ${suffix}`, ownerUserId]
    );
    workerId = Number(wRes.rows[0].id);

    const custRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, '0771230008', 'Colombo 08')
       RETURNING id`,
      [`Stage08 Customer ${suffix}`]
    );
    customerId = Number(custRes.rows[0].id);

    const matRes = await adminPool.query<{ id: number }>(
      `SELECT id FROM public.materials WHERE is_active = true ORDER BY id ASC LIMIT 1`
    );
    materialId = Number(matRes.rows[0].id);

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

  it("1. Creates valid expenses across all 7 operational categories with exact decimals and audit logs", async () => {
    const categories = [
      { category: "FUEL", amount: "1234.56", desc: "Crusher diesel drum" },
      { category: "DRIVER_TIPS", amount: "500.00", desc: "Tipper driver trip tip" },
      { category: "ELECTRICITY", amount: "15000.00", desc: "CEB workshop bill" },
      { category: "WATER", amount: "850.25", desc: "Water supply bill" },
      { category: "TEA", amount: "200.00", desc: "Morning tea for yard" },
      { category: "LUNCH", amount: "1750.50", desc: "Lunch packets for crew" },
      { category: "OTHER", amount: "0.01", desc: "Minor bolt replacement" },
    ];

    const createdIds: number[] = [];
    for (const [idx, item] of categories.entries()) {
      const cookie = idx % 2 === 0 ? cashierCookie : ownerCookie;
      const res = await api(cookie, "POST", "/api/expenses", {
        expenseDate: "2025-05-10",
        category: item.category,
        description: item.desc,
        amount: item.amount,
        idempotencyKey: `s08-cat-${suffix}-${idx}`,
      });
      assert.equal(res.status, 201, `Expected 201 for ${item.category}`);
      const body = (await res.json()) as {
        data: {
          replayed: boolean;
          expense: {
            id: number;
            expenseNumber: string;
            category: string;
            amount: string;
            recordedByUserId: string;
          };
        };
      };
      assert.equal(body.data.replayed, false);
      assert.match(body.data.expense.expenseNumber, /^NPR-EXP-\d+$/);
      assert.equal(body.data.expense.category, item.category);
      assert.equal(body.data.expense.amount, item.amount);
      assert.equal(
        body.data.expense.recordedByUserId,
        idx % 2 === 0 ? cashierUserId : ownerUserId
      );
      createdIds.push(body.data.expense.id);
    }

    const auditRes = await adminPool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM public.audit_logs
       WHERE action = 'RECORD_EXPENSE'
         AND entity_type = 'OPERATIONAL_EXPENSE'
         AND entity_id = ANY($1::text[])`,
      [createdIds.map(String)]
    );
    assert.equal(Number(auditRes.rows[0].cnt), categories.length);
  });

  it("2. Rejects zero, negative, malformed, excessive-precision, NaN, Infinity, invalid dates, OTHER short descriptions, and payroll-managed categories", async () => {
    const invalidPayloads: Array<{ label: string; body: Record<string, unknown> }> = [
      {
        label: "zero amount",
        body: { expenseDate: "2025-05-11", category: "FUEL", description: "Diesel", amount: "0.00", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
      {
        label: "negative amount",
        body: { expenseDate: "2025-05-11", category: "FUEL", description: "Diesel", amount: "-50.00", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
      {
        label: "excessive precision 3 decimals",
        body: { expenseDate: "2025-05-11", category: "FUEL", description: "Diesel", amount: "100.123", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
      {
        label: "NaN string",
        body: { expenseDate: "2025-05-11", category: "FUEL", description: "Diesel", amount: "NaN", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
      {
        label: "Infinity string",
        body: { expenseDate: "2025-05-11", category: "FUEL", description: "Diesel", amount: "Infinity", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
      {
        label: "out of range",
        body: { expenseDate: "2025-05-11", category: "FUEL", description: "Diesel", amount: "99999999999.00", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
      {
        label: "invalid calendar date 2026-02-30",
        body: { expenseDate: "2026-02-30", category: "FUEL", description: "Diesel", amount: "500.00", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
      {
        label: "OTHER without meaningful description",
        body: { expenseDate: "2025-05-11", category: "OTHER", description: "...", amount: "500.00", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
      {
        label: "SALARY_PAYMENTS bypass attempt",
        body: { expenseDate: "2025-05-11", category: "SALARY_PAYMENTS", description: "Direct salary", amount: "5000.00", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
      {
        label: "SALARY_ADVANCES bypass attempt",
        body: { expenseDate: "2025-05-11", category: "SALARY_ADVANCES", description: "Direct advance", amount: "1000.00", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
      {
        label: "unknown category",
        body: { expenseDate: "2025-05-11", category: "UNLISTED_CAT", description: "Unknown item", amount: "100.00", idempotencyKey: `s08-inv-${randomUUID()}` },
      },
    ];

    for (const tc of invalidPayloads) {
      const res = await api(cashierCookie, "POST", "/api/expenses", tc.body);
      assert.equal(res.status, 400, `Expected 400 for ${tc.label}, got ${res.status}`);
    }
  });

  it("3. Handles sequential retry, conflicting key 409, and concurrent duplicate submission safely", async () => {
    const key = `s08-idem-${suffix}-${randomUUID()}`;
    const payload = {
      expenseDate: "2025-05-12",
      category: "WATER",
      description: "Water tanker delivery",
      amount: "3200.00",
      idempotencyKey: key,
    };

    const [r1, r2] = await Promise.all([
      api(cashierCookie, "POST", "/api/expenses", payload),
      api(cashierCookie, "POST", "/api/expenses", payload),
    ]);
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    const b1 = (await r1.json()) as { data: { expense: { id: number }; replayed: boolean } };
    const b2 = (await r2.json()) as { data: { expense: { id: number }; replayed: boolean } };
    assert.equal(b1.data.expense.id, b2.data.expense.id);
    assert.equal(b1.data.replayed || b2.data.replayed, true);

    const dbCnt = await adminPool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.operational_expenses WHERE idempotency_key = $1`,
      [key]
    );
    assert.equal(Number(dbCnt.rows[0].cnt), 1);

    const conflictRes = await api(cashierCookie, "POST", "/api/expenses", {
      ...payload,
      amount: "9999.00",
    });
    assert.equal(conflictRes.status, 409);
  });

  it("4. Rejects unauthenticated creation, blocks UPDATE/DELETE routes and DB mutations, and rolls back failed transactions", async () => {
    const unauthRes = await api("", "POST", "/api/expenses", {
      expenseDate: "2025-05-12",
      category: "TEA",
      description: "Tea unauth",
      amount: "100.00",
      idempotencyKey: `s08-unauth-${randomUUID()}`,
    });
    assert.equal(unauthRes.status, 401);

    // No PUT/PATCH/DELETE expense routes exist
    const putRes = await api(ownerCookie, "PUT", "/api/expenses/1", { amount: "1.00" });
    assert.equal(putRes.status, 404);
    const delRes = await api(ownerCookie, "DELETE", "/api/expenses/1");
    assert.equal(delRes.status, 404);

    // Database append-only trigger rejects direct UPDATE/DELETE
    const sampleRes = await adminPool.query<{ id: number }>(
      `SELECT id FROM public.operational_expenses LIMIT 1`
    );
    const expId = sampleRes.rows[0].id;
    await assert.rejects(
      adminPool.query(`UPDATE public.operational_expenses SET amount = 1.00 WHERE id = $1`, [expId]),
      /immutable|append-only|cannot update/i
    );
    await assert.rejects(
      adminPool.query(`DELETE FROM public.operational_expenses WHERE id = $1`, [expId]),
      /immutable|append-only|cannot delete/i
    );

    // Transaction rollback test: invalid actor UUID fails audit_log FK and rolls back expense insert
    const rollbackKey = `s08-rb-${suffix}-${randomUUID()}`;
    const svc = new PayrollService(appUserPool);
    await assert.rejects(
      svc.recordExpense(
        {
          expenseDate: "2025-05-12",
          category: "TEA",
          description: "Should roll back",
          amount: "250.00",
          idempotencyKey: rollbackKey,
        },
        {
          userId: randomUUID(),
          username: "ghost",
          role: "CASHIER",
          ipAddress: "127.0.0.1",
        }
      )
    );
    const rbCheck = await adminPool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.operational_expenses WHERE idempotency_key = $1`,
      [rollbackKey]
    );
    assert.equal(Number(rbCheck.rows[0].cnt), 0);
  });

  it("5. Filters expenses by date, category, and search query cleanly", async () => {
    const res = await api(
      cashierCookie,
      "GET",
      "/api/expenses?dateFrom=2025-05-10&dateTo=2025-05-10&category=FUEL&search=diesel"
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      data: { expenses: Array<{ category: string; expenseDate: string; description: string }> };
    };
    assert.ok(body.data.expenses.length >= 1);
    for (const row of body.data.expenses) {
      assert.equal(row.category, "FUEL");
      assert.equal(row.expenseDate, "2025-05-10");
      assert.match(row.description.toLowerCase(), /diesel/);
    }
  });

  it("6. Preserves salary & advance accounting safeguards (no double counting of advances, unpaid liabilities excluded from cash expenses)", async () => {
    const advDate = "2025-06-10";
    const payDate = "2025-06-20";

    const advRes = await api(cashierCookie, "POST", "/api/payroll/advances", {
      workerId,
      advanceDate: advDate,
      amount: "1000.00",
      reason: "Stage08 advance safeguard check",
      idempotencyKey: `s08-adv-${randomUUID()}`,
    });
    assert.equal(advRes.status, 201);

    const perRes = await api(ownerCookie, "POST", "/api/payroll/periods", {
      periodLabel: `June08 ${suffix}`,
      startDate: "2025-06-01",
      endDate: "2025-06-30",
    });
    assert.equal(perRes.status, 201);
    const periodId = ((await perRes.json()) as { data: { period: { id: number } } }).data.period.id;

    const initRes = await api(ownerCookie, "POST", `/api/payroll/periods/${periodId}/initialize`);
    assert.equal(initRes.status, 200);

    const entriesRes = await api(ownerCookie, "GET", `/api/payroll/periods/${periodId}/entries`);
    assert.equal(entriesRes.status, 200);
    const entries = (
      (await entriesRes.json()) as {
        data: { entries: Array<{ id: number; workerId: number; version: number }> };
      }
    ).data.entries;
    const myEntry = entries.find((e) => e.workerId === workerId)!;
    assert.ok(myEntry);

    const editRes = await api(ownerCookie, "PUT", `/api/payroll/entries/${myEntry.id}/salary`, {
      expectedVersion: myEntry.version,
      grossSalary: "4800.00",
      reason: "Stage08 salary entry",
    });
    if (editRes.status !== 200) {
      assert.fail(`Expected 200 from PUT salary, got ${editRes.status}: ${await editRes.text()}`);
    }
    const editedVersion = (
      (await editRes.json()) as { data: { entry: { version: number } } }
    ).data.entry.version;

    const appRes = await api(ownerCookie, "POST", `/api/payroll/entries/${myEntry.id}/approve`, {
      expectedVersion: editedVersion,
    });
    assert.equal(appRes.status, 200);

    // Before salary payment: only advance (1000.00) is cash expense; unpaid approved liability (3800.00) is NOT cash expense
    const beforePayRep = await api(
      ownerCookie,
      "GET",
      `/api/reports/financial?preset=custom&dateFrom=2025-06-01&dateTo=2025-06-30`
    );
    assert.equal(beforePayRep.status, 200);
    const beforeData = (
      (await beforePayRep.json()) as {
        data: {
          financial: {
            expenses: { salaryAdvances: string; salaryPayments: string; totalCashExpenses: string };
          };
        };
      }
    ).data.financial;
    assert.equal(beforeData.expenses.salaryAdvances, "1000.00");
    assert.equal(beforeData.expenses.salaryPayments, "0.00");
    assert.equal(beforeData.expenses.totalCashExpenses, "1000.00");

    // Pay net salary (3800.00) -> total cash expenses = 1000 + 3800 = 4800.00 (advance not double-counted)
    const payRes = await api(cashierCookie, "POST", `/api/payroll/entries/${myEntry.id}/payments`, {
      paymentDate: payDate,
      amount: "3800.00",
      paymentMethod: "CASH",
      idempotencyKey: `s08-salpay-${randomUUID()}`,
    });
    assert.equal(payRes.status, 201);

    const afterPayRep = await api(
      ownerCookie,
      "GET",
      `/api/reports/financial?preset=custom&dateFrom=2025-06-01&dateTo=2025-06-30`
    );
    assert.equal(afterPayRep.status, 200);
    const afterData = (
      (await afterPayRep.json()) as {
        data: {
          financial: {
            expenses: { salaryAdvances: string; salaryPayments: string; totalCashExpenses: string };
          };
        };
      }
    ).data.financial;
    assert.equal(afterData.expenses.salaryAdvances, "1000.00");
    assert.equal(afterData.expenses.salaryPayments, "3800.00");
    assert.equal(afterData.expenses.totalCashExpenses, "4800.00");
  });

  it("7. Verifies Mandatory Reporting Example: 100k cash collections, 27k expenses (10k fuel + 15k electricity + 2k tea), unpaid 50k credit sale excluded -> Net Cash Flow Rs. 73,000.00", async () => {
    const targetDate = "2025-07-15";
    const colomboTs = "2025-07-15T10:30:00+05:30";

    // Seed isolated material + TRACTOR ft³ rate (1000.00) + 100,000.00 paid & 50,000.00 unpaid invoices on 2025-07-15
    const client = await adminPool.connect();
    try {
      await client.query("BEGIN");
      const mRes = await client.query<{ id: number }>(
        `INSERT INTO public.materials (code, name, unit, current_unit_price, is_active, pricing_type)
         VALUES ($1, 'Stage08 Aggregate', 'm³', 1000.00, true, 'VARIABLE')
         RETURNING id`,
        [`S08M-${suffix}`]
      );
      const s08MatId = Number(mRes.rows[0].id);
      await client.query(
        `INSERT INTO public.material_vehicle_prices (
           material_id, vehicle_category, price_per_ft3
         ) VALUES ($1, 'TRACTOR', 1000.00)`,
        [s08MatId]
      );

      const invPaidRes = await client.query<{ id: number }>(
        `INSERT INTO public.invoices (
           invoice_number, customer_id, customer_name_snapshot, customer_phone_snapshot,
           customer_location_snapshot, has_transport, transport_fee, subtotal, grand_total,
           status, issued_by_user_id, vehicle_category, unit_snapshot
         ) VALUES ($1, $2, 'Cash Buyer', '0770000001', 'Colombo', false, 0.00, 0.00, 0.00,
                   'DRAFT', $3, 'TRACTOR', 'ft³')
         RETURNING id`,
        [`INV-S08-P-${suffix}`, customerId, cashierUserId]
      );
      const invPaidId = Number(invPaidRes.rows[0].id);

      await client.query(
        `INSERT INTO public.invoice_items (
           invoice_id, material_id, material_name_snapshot,
           unit_snapshot, vehicle_category_snapshot, quantity, unit_price, line_total
         ) VALUES ($1, $2, 'Stage08 Aggregate', 'ft³', 'TRACTOR', 100.000, 1000.00, 100000.00)`,
        [invPaidId, s08MatId]
      );

      await client.query(
        `UPDATE public.invoices
         SET subtotal = 100000.00, grand_total = 100000.00, status = 'ISSUED', issued_at = $2::timestamptz
         WHERE id = $1`,
        [invPaidId, colomboTs]
      );

      await client.query(
        `INSERT INTO public.payments (
           invoice_id, receipt_number, amount, cash_tendered, change_returned, payment_method,
           cashier_user_id, idempotency_key, created_at,
           previous_balance_snapshot, resulting_balance_snapshot,
           effective_invoice_liability_snapshot, received_by_name_snapshot, snapshot_version
         ) VALUES ($1, $2, 100000.00, 100000.00, 0.00, 'CASH', $3, $4, $5::timestamptz,
                   100000.00, 0.00, 100000.00, 'Stage08 Cashier', 1)`,
        [invPaidId, `RCP-S08-${suffix}`, cashierUserId, `s08-pay-${randomUUID()}`, colomboTs]
      );

      const invCreditRes = await client.query<{ id: number }>(
        `INSERT INTO public.invoices (
           invoice_number, customer_id, customer_name_snapshot, customer_phone_snapshot,
           customer_location_snapshot, has_transport, transport_fee, subtotal, grand_total,
           status, issued_by_user_id, vehicle_category, unit_snapshot
         ) VALUES ($1, $2, 'Credit Buyer', '0770000002', 'Colombo', false, 0.00, 0.00, 0.00,
                   'DRAFT', $3, 'TRACTOR', 'ft³')
         RETURNING id`,
        [`INV-S08-C-${suffix}`, customerId, cashierUserId]
      );
      const invCreditId = Number(invCreditRes.rows[0].id);
      await client.query(
        `INSERT INTO public.invoice_items (
           invoice_id, material_id, material_name_snapshot,
           unit_snapshot, vehicle_category_snapshot, quantity, unit_price, line_total
         ) VALUES ($1, $2, 'Stage08 Aggregate', 'ft³', 'TRACTOR', 50.000, 1000.00, 50000.00)`,
        [invCreditId, s08MatId]
      );
      await client.query(
        `UPDATE public.invoices
         SET subtotal = 50000.00, grand_total = 50000.00, status = 'ISSUED', issued_at = $2::timestamptz
         WHERE id = $1`,
        [invCreditId, colomboTs]
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }

    // Record Fuel 10,000 + Electricity 15,000 + Tea 2,000 via POST /api/expenses
    for (const exp of [
      { category: "FUEL", amount: "10000.00", description: "Crusher fuel 10k" },
      { category: "ELECTRICITY", amount: "15000.00", description: "Electricity 15k" },
      { category: "TEA", amount: "2000.00", description: "Tea 2k" },
    ]) {
      const eRes = await api(cashierCookie, "POST", "/api/expenses", {
        expenseDate: targetDate,
        category: exp.category,
        description: exp.description,
        amount: exp.amount,
        idempotencyKey: `s08-rep-${exp.category}-${randomUUID()}`,
      });
      assert.equal(eRes.status, 201);
    }

    const repRes = await api(
      ownerCookie,
      "GET",
      `/api/reports/financial?preset=specific_date&date=${targetDate}`
    );
    assert.equal(repRes.status, 200);
    const rep = (
      (await repRes.json()) as {
        data: {
          financial: {
            sales: { netSales: string };
            receipts: { netEffectiveReceipts: string };
            expenses: {
              operationalExpenses: string;
              totalCashExpenses: string;
              categories: Array<{ category: string; totalAmount: string }>;
            };
            cashFlow: { netCashFlow: string };
          };
        };
      }
    ).data.financial;

    assert.equal(rep.sales.netSales, "150000.00");
    assert.equal(rep.receipts.netEffectiveReceipts, "100000.00");
    assert.equal(rep.expenses.operationalExpenses, "27000.00");
    assert.equal(rep.expenses.totalCashExpenses, "27000.00");
    assert.equal(rep.cashFlow.netCashFlow, "73000.00");

    const catMap = new Map(rep.expenses.categories.map((c) => [c.category, c.totalAmount]));
    assert.equal(catMap.get("FUEL"), "10000.00");
    assert.equal(catMap.get("ELECTRICITY"), "15000.00");
    assert.equal(catMap.get("TEA"), "2000.00");

    const drillRes = await api(
      ownerCookie,
      "GET",
      `/api/reports/financial/drill-down/expenses?preset=specific_date&date=${targetDate}`
    );
    assert.equal(drillRes.status, 200);
    const drill = (
      (await drillRes.json()) as {
        data: {
          drillDown: {
            totals: { unfilteredTotalCashExpenses: string };
            rows: Array<{ category: string; amount: string }>;
          };
        };
      }
    ).data.drillDown;
    assert.equal(drill.totals.unfilteredTotalCashExpenses, "27000.00");
    assert.equal(drill.rows.length, 3);
  });
});
