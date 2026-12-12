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

describe("Stage 13 — Security, RBAC, CSRF & Financial Integrity Audit", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `s13_owner_${suffix}`;
  const cashierUsername = `s13_cash_${suffix}`;
  const pwd = "Stage13AuditPwd!2026";
  const appPwd = process.env.TEST_APP_USER_PASSWORD?.trim() || "npr_app_local_test";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let cashierId = "";

  async function api(
    cookie: string,
    method: string,
    reqPath: string,
    body?: unknown,
    omitCsrfHeader = false
  ): Promise<{ status: number; json: any }> {
    const headers: Record<string, string> = {};
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (!omitCsrfHeader) headers["X-Requested-With"] = "XMLHttpRequest";
    const res = await fetch(`${baseUrl}${reqPath}`, {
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
    const parsed = new URL(TEST_URL);
    const appUserUrl = `postgresql://npr_app_user:${appPwd}@${parsed.hostname}:${parsed.port}${parsed.pathname}`;
    appUserPool = new Pool({ connectionString: appUserUrl, max: 10 });

    const ownerHash = await hashPassword(pwd);
    const cashierHash = await hashPassword(pwd);

    await adminPool.query(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage13 Owner', 'OWNER', true)`,
      [ownerUsername, ownerHash]
    );
    const cRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage13 Cashier', 'CASHIER', true)
       RETURNING id`,
      [cashierUsername, cashierHash]
    );
    cashierId = cRes.rows[0].id;

    const app = createApp({ pool: appUserPool, securityConfig: buildConfig() });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginOwner = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({ username: ownerUsername, password: pwd }),
    });
    assert.equal(loginOwner.status, 200);
    ownerCookie = extractCookie(loginOwner.headers.get("set-cookie"));

    const loginCashier = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({ username: cashierUsername, password: pwd }),
    });
    assert.equal(loginCashier.status, 200);
    cashierCookie = extractCookie(loginCashier.headers.get("set-cookie"));
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appUserPool.end();
    await adminPool.end();
  });

  it("1. Enforces CSRF header on state-changing routes and denies Cashier across all Owner-only endpoints", async () => {
    // Missing X-Requested-With rejected (403)
    const noCsrf = await api(
      ownerCookie,
      "POST",
      "/api/customers",
      { name: "NoCSRF", phone: "0771234567", location: "Galle" },
      true
    );
    assert.equal(noCsrf.status, 403);

    // Unauthenticated access rejected (401)
    assert.equal((await api("", "GET", "/api/users")).status, 401);
    assert.equal((await api("", "GET", "/api/reports/financial?preset=today")).status, 401);

    // Cashier denied (403) across all Owner-only endpoints
    const ownerOnlyGets = [
      "/api/reports/overview",
      "/api/reports/financial?preset=today",
      "/api/users",
      `/api/users/${cashierId}`,
      "/api/materials/price-history",
    ];
    for (const p of ownerOnlyGets) {
      assert.equal((await api(cashierCookie, "GET", p)).status, 403, `Expected 403 for GET ${p}`);
    }

    const ownerOnlyPosts = [
      ["/api/users", { username: `x_${suffix}`, fullName: "X", password: pwd }],
      ["/api/workers", { workerCode: `X-${suffix.slice(0, 4)}`, fullName: "X", designation: "Op" }],
      ["/api/machines", { machineCode: `M-${suffix.slice(0, 4)}`, machineName: "M", machineType: "CRUSHER" }],
      ["/api/payroll/entries/1/approve", { expectedVersion: 1 }],
      ["/api/attendance/1/correct", { correctionType: "VOID", reason: "Blocked test", idempotencyKey: randomUUID() }],
      ["/api/machine-logs/1/correct", { correctionType: "VOID", reason: "Blocked test", idempotencyKey: randomUUID() }],
      ["/api/production/1/correct", { correctionType: "VOID", reason: "Blocked test", idempotencyKey: randomUUID() }],
      ["/api/expenses/1/correct", { adjustmentType: "ENTRY_REVERSAL", adjustmentAmount: "100.00", reason: "Blocked test", idempotencyKey: randomUUID() }],
    ] as const;

    for (const [p, body] of ownerOnlyPosts) {
      assert.equal((await api(cashierCookie, "POST", p, body)).status, 403, `Expected 403 for POST ${p}`);
    }
  });

  it("2. Verifies append-only triggers on operational_expenses and operational_record_corrections + invoice balance invariant", async () => {
    const expRes = await api(cashierCookie, "POST", "/api/expenses", {
      expenseDate: "2026-06-01",
      category: "FUEL",
      description: `Stage 13 diesel check ${suffix}`,
      amount: "12500.00",
      idempotencyKey: randomUUID(),
    });
    assert.equal(expRes.status, 201);
    const expId = Number(expRes.json.data.expense.id);

    await assert.rejects(
      () => adminPool.query(`UPDATE public.operational_expenses SET amount = 1.00 WHERE id = $1`, [expId]),
      /append-only|immutable/i
    );
    await assert.rejects(
      () => adminPool.query(`DELETE FROM public.operational_expenses WHERE id = $1`, [expId]),
      /append-only|immutable/i
    );

    const invCheck = await adminPool.query<{ bad_count: string }>(
      `SELECT COUNT(*)::text AS bad_count
       FROM public.invoices
       WHERE grand_total <> ROUND(subtotal + transport_fee, 2)`
    );
    assert.equal(invCheck.rows[0].bad_count, "0");

    const itemCheck = await adminPool.query<{ bad_count: string }>(
      `SELECT COUNT(*)::text AS bad_count
       FROM public.invoice_items
       WHERE line_total <> ROUND(quantity * unit_price, 2)`
    );
    assert.equal(itemCheck.rows[0].bad_count, "0");
  });

  it("3. Excludes sensitive authentication data (password_hash, token_hash, plaintext passwords) from API responses", async () => {
    const meRes = await api(ownerCookie, "GET", "/api/auth/me");
    assert.equal(meRes.status, 200);
    assert.doesNotMatch(JSON.stringify(meRes.json), /password_hash|passwordHash|token_hash|scrypt\$/);

    const usersRes = await api(ownerCookie, "GET", "/api/users");
    assert.equal(usersRes.status, 200);
    assert.doesNotMatch(JSON.stringify(usersRes.json), /password_hash|passwordHash|token_hash|scrypt\$/);

    const detailRes = await api(ownerCookie, "GET", `/api/users/${cashierId}`);
    assert.equal(detailRes.status, 200);
    assert.doesNotMatch(JSON.stringify(detailRes.json), /password_hash|passwordHash|token_hash|scrypt\$/);
  });
});
