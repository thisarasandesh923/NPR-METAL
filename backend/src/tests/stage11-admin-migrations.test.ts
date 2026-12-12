import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { hashPassword } from "../modules/auth/password.js";
import { validateMigrationsDirectory } from "../scripts/check-migrations.js";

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

describe("Stage 11 — Offline Migration Checker & Owner/Cashier Administration", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `s11_owner_${suffix}`;
  const existingCashierUsername = `s11_cash_${suffix}`;
  const pwd = "Stage11AdminPwd!2026";
  const appPwd = process.env.TEST_APP_USER_PASSWORD?.trim() || "npr_app_local_test";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let existingCashierCookie = "";
  let ownerUserId = "";
  let existingCashierId = "";
  let tempMigRoot = "";

  async function api(
    cookie: string,
    method: string,
    reqPath: string,
    body?: unknown
  ): Promise<{ status: number; json: any; headers: Headers }> {
    const res = await fetch(`${baseUrl}${reqPath}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        "X-Requested-With": "XMLHttpRequest",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  }

  before(async () => {
    const parsed = new URL(TEST_URL);
    const appUserUrl = `postgresql://npr_app_user:${appPwd}@${parsed.hostname}:${parsed.port}${parsed.pathname}`;
    appUserPool = new Pool({ connectionString: appUserUrl, max: 10 });

    const ownerHash = await hashPassword(pwd);
    const cashierHash = await hashPassword(pwd);

    const oRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage11 Owner', 'OWNER', true)
       RETURNING id`,
      [ownerUsername, ownerHash]
    );
    ownerUserId = oRes.rows[0].id;

    const cRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage11 Existing Cashier', 'CASHIER', true)
       RETURNING id`,
      [existingCashierUsername, cashierHash]
    );
    existingCashierId = cRes.rows[0].id;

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
      username: existingCashierUsername,
      password: pwd,
    });
    assert.equal(loginCashier.status, 200);
    existingCashierCookie = extractCookie(loginCashier.headers.get("set-cookie"));

    tempMigRoot = await mkdtemp(path.join(os.tmpdir(), "npr-migs-s11-"));
  });

  after(async () => {
    if (tempMigRoot) {
      await rm(tempMigRoot, { recursive: true, force: true }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appUserPool.end();
    await adminPool.end();
  });

  it("1. Offline migration checker: validates real repo migrations, accepts schema-qualified SQL, and rejects invalid migrations", async () => {
    // Real repo migrations (001-029)
    const repoSummary = await validateMigrationsDirectory();
    assert.equal(repoSummary.files.length, 29);
    assert.ok(repoSummary.tableCount >= 34);

    // Positive schema-qualified + UNLOGGED + SQL comment test
    const posDir = await mkdtemp(path.join(tempMigRoot, "pos-"));
    await writeFile(
      path.join(posDir, "001_schema_qualified.sql"),
      `-- Up Migration
CREATE TABLE public.alpha_tbl (id INT PRIMARY KEY);
CREATE UNLOGGED TABLE public.beta_tbl (id INT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.gamma_tbl (id INT PRIMARY KEY);
CREATE UNIQUE INDEX public.idx_alpha_id ON public.alpha_tbl (id);
-- Comment mentioning CREATE TABLE public.alpha_tbl must not fail
`,
      "utf8"
    );
    const posSummary = await validateMigrationsDirectory(posDir);
    assert.equal(posSummary.tableCount, 3);
    assert.equal(posSummary.indexCount, 1);

    // Negative: missing -- Up Migration
    const negNoUp = await mkdtemp(path.join(tempMigRoot, "noup-"));
    await writeFile(path.join(negNoUp, "001_bad.sql"), "CREATE TABLE foo (id INT);", "utf8");
    await assert.rejects(() => validateMigrationsDirectory(negNoUp), /missing "-- Up Migration"/i);

    // Negative: -- Down Migration present
    const negDown = await mkdtemp(path.join(tempMigRoot, "down-"));
    await writeFile(
      path.join(negDown, "001_bad.sql"),
      "-- Up Migration\nCREATE TABLE foo (id INT);\n-- Down Migration\nDROP TABLE foo;\n",
      "utf8"
    );
    await assert.rejects(() => validateMigrationsDirectory(negDown), /-- Down Migration/i);

    // Negative: duplicate table across schema-qualified vs unqualified
    const negDupTbl = await mkdtemp(path.join(tempMigRoot, "duptbl-"));
    await writeFile(
      path.join(negDupTbl, "001_first.sql"),
      "-- Up Migration\nCREATE TABLE public.dup_tbl (id INT);\n",
      "utf8"
    );
    await writeFile(
      path.join(negDupTbl, "002_second.sql"),
      "-- Up Migration\nCREATE TABLE dup_tbl (id INT);\n",
      "utf8"
    );
    await assert.rejects(
      () => validateMigrationsDirectory(negDupTbl),
      /Duplicate table definition "dup_tbl"/i
    );

    // Negative: duplicate index
    const negDupIdx = await mkdtemp(path.join(tempMigRoot, "dupidx-"));
    await writeFile(
      path.join(negDupIdx, "001_idx.sql"),
      "-- Up Migration\nCREATE INDEX public.idx_one ON t(a);\nCREATE UNIQUE INDEX idx_one ON t(b);\n",
      "utf8"
    );
    await assert.rejects(
      () => validateMigrationsDirectory(negDupIdx),
      /Duplicate index definition "idx_one"/i
    );

    // Negative: non-sequential prefix
    const negSeq = await mkdtemp(path.join(tempMigRoot, "seq-"));
    await writeFile(path.join(negSeq, "002_skip.sql"), "-- Up Migration\n", "utf8");
    await assert.rejects(() => validateMigrationsDirectory(negSeq), /Non-sequential migration prefix/i);
  });

  it("2. Owner cashier creation, duplicate/validation rejection, RBAC, role escalation block, and profile audit", async () => {
    const uname = `cashier_${suffix}`;
    const cPwd = "StrongCashier!2026";

    // Cashier denied all /api/users endpoints
    assert.equal((await api(existingCashierCookie, "GET", "/api/users")).status, 403);
    assert.equal(
      (
        await api(existingCashierCookie, "POST", "/api/users", {
          username: `blocked_${suffix}`,
          fullName: "Blocked",
          password: cPwd,
        })
      ).status,
      403
    );

    // Role escalation attempt via API rejected (400 strict schema)
    const escRes = await api(ownerCookie, "POST", "/api/users", {
      username: `esc_${suffix}`,
      fullName: "Escalated Owner",
      password: cPwd,
      role: "OWNER",
    });
    assert.equal(escRes.status, 400);

    // Direct SQL role escalation via npr_app_user blocked by least-privilege table grants
    await assert.rejects(
      () =>
        appUserPool.query(
          `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
           VALUES ($1, $2, 'SQL Escalated', 'OWNER', true)`,
          [`sql_esc_${suffix}`, "scrypt$fake"]
        ),
      /permission denied for table users|row-level security policy/i
    );

    // Direct function call with non-OWNER actor blocked by SECURITY DEFINER guard (42501)
    await assert.rejects(
      () =>
        appUserPool.query(
          `SELECT * FROM public.create_cashier_account($1, $2, $3, 'Fn Blocked', true)`,
          [existingCashierId, `fn_esc_${suffix}`, "scrypt$fake"]
        ),
      /Only an active OWNER can create cashier accounts/i
    );

    // Weak password rejected
    const weakRes = await api(ownerCookie, "POST", "/api/users", {
      username: uname,
      fullName: "Nimal Cashier",
      password: "weak",
    });
    assert.equal(weakRes.status, 400);

    // Owner creates valid cashier
    const createRes = await api(ownerCookie, "POST", "/api/users", {
      username: uname,
      fullName: "Nimal Cashier",
      password: cPwd,
    });
    assert.equal(createRes.status, 201);
    const createdUser = createRes.json.data.user;
    assert.equal(createdUser.username, uname);
    assert.equal(createdUser.role, "CASHIER");
    assert.equal(createdUser.isActive, true);
    assert.equal(createdUser.password_hash, undefined);
    assert.equal(createdUser.passwordHash, undefined);
    assert.doesNotMatch(JSON.stringify(createRes.json), /scrypt\$|StrongCashier!2026/);

    // Duplicate username (case-insensitive) rejected 409
    const dupRes = await api(ownerCookie, "POST", "/api/users", {
      username: uname.toUpperCase(),
      fullName: "Duplicate Cashier",
      password: cPwd,
    });
    assert.equal(dupRes.status, 409);

    // Cannot modify Owner account via /api/users/:id
    const ownerModRes = await api(ownerCookie, "PUT", `/api/users/${ownerUserId}`, {
      fullName: "Tampered Owner",
    });
    assert.equal(ownerModRes.status, 403);

    // Update cashier profile + audit verification
    const updRes = await api(ownerCookie, "PUT", `/api/users/${createdUser.id}`, {
      fullName: "Nimal K. Cashier",
      reason: "Added middle initial",
    });
    assert.equal(updRes.status, 200);
    assert.equal(updRes.json.data.user.fullName, "Nimal K. Cashier");

    const detailRes = await api(ownerCookie, "GET", `/api/users/${createdUser.id}`);
    assert.equal(detailRes.status, 200);
    const auditActions = detailRes.json.data.history.map((h: any) => h.action);
    assert.ok(auditActions.includes("CASHIER_CREATED"));
    assert.ok(auditActions.includes("CASHIER_UPDATED"));
    assert.doesNotMatch(JSON.stringify(detailRes.json), /scrypt\$|StrongCashier!2026/);
  });

  it("3. Deactivation revokes sessions, reactivation does not restore old sessions, and password reset invalidates sessions", async () => {
    const uname = `sess_cash_${suffix}`;
    const initPwd = "InitCashier!2026";
    const newPwd = "ResetCashier!2026";

    const createRes = await api(ownerCookie, "POST", "/api/users", {
      username: uname,
      fullName: "Session Cashier",
      password: initPwd,
    });
    assert.equal(createRes.status, 201);
    const cashierId = createRes.json.data.user.id;

    // Cashier logs in -> obtains session1Cookie
    const login1 = await api("", "POST", "/api/auth/login", {
      username: uname,
      password: initPwd,
    });
    assert.equal(login1.status, 200);
    const session1Cookie = extractCookie(login1.headers.get("set-cookie"));

    // Owner deactivates cashier -> revokes session1
    const deactRes = await api(ownerCookie, "POST", `/api/users/${cashierId}/status`, {
      isActive: false,
      reason: "Cashier on leave",
    });
    assert.equal(deactRes.status, 200);
    assert.equal(deactRes.json.data.user.isActive, false);
    assert.ok(deactRes.json.data.revokedSessionCount >= 1);

    // Existing session1 immediately blocked (401)
    assert.equal((await api(session1Cookie, "GET", "/api/auth/me")).status, 401);

    // Subsequent login while inactive blocked (401)
    assert.equal(
      (await api("", "POST", "/api/auth/login", { username: uname, password: initPwd })).status,
      401
    );

    // Reactivate cashier -> old session1 MUST remain dead (401)
    const reactRes = await api(ownerCookie, "POST", `/api/users/${cashierId}/status`, {
      isActive: true,
      reason: "Cashier returned to duty",
    });
    assert.equal(reactRes.status, 200);
    assert.equal(reactRes.json.data.user.isActive, true);
    assert.equal((await api(session1Cookie, "GET", "/api/auth/me")).status, 401);

    // Fresh login succeeds -> session2Cookie
    const login2 = await api("", "POST", "/api/auth/login", {
      username: uname,
      password: initPwd,
    });
    assert.equal(login2.status, 200);
    const session2Cookie = extractCookie(login2.headers.get("set-cookie"));

    // Owner resets cashier password -> revokes session2, blocks old password, allows new password
    const resetRes = await api(ownerCookie, "POST", `/api/users/${cashierId}/reset-password`, {
      newPassword: newPwd,
      reason: "Cashier forgot password",
    });
    assert.equal(resetRes.status, 200);
    assert.ok(resetRes.json.data.revokedSessionCount >= 1);
    assert.doesNotMatch(JSON.stringify(resetRes.json), /ResetCashier!2026|scrypt\$/);

    assert.equal((await api(session2Cookie, "GET", "/api/auth/me")).status, 401);
    assert.equal(
      (await api("", "POST", "/api/auth/login", { username: uname, password: initPwd })).status,
      401
    );
    const login3 = await api("", "POST", "/api/auth/login", {
      username: uname,
      password: newPwd,
    });
    assert.equal(login3.status, 200);
  });

  it("4. Deactivating a cashier preserves historical financial attribution and Option B inactive-cashier recovery", async () => {
    const custRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ($1, '0779112233', 'Matara')
       RETURNING id`,
      [`S11 Cust ${suffix}`]
    );
    const customerId = Number(custRes.rows[0].id);

    const matInsert = await adminPool.query<{ id: number }>(
      `INSERT INTO public.materials (code, name, unit, current_unit_price, pricing_type, is_active)
       VALUES ($1, $2, 'm³', 500.00, 'VARIABLE', true)
       RETURNING id`,
      [`S11-${suffix.slice(0, 6)}`, `S11 Variable ${suffix}`]
    );
    const matId = Number(matInsert.rows[0].id);
    const unitPrice = "500.00";
    await adminPool.query(
      `INSERT INTO public.material_vehicle_prices (material_id, vehicle_category, price_per_ft3)
       VALUES ($1, 'TRACTOR', 500.00)
       ON CONFLICT (material_id, vehicle_category) DO UPDATE SET price_per_ft3 = EXCLUDED.price_per_ft3`,
      [matId]
    );

    // Create a cashier, issue a READY invoice intent with initial payment, then deactivate the cashier
    const uname = `optb_cash_${suffix}`;
    const cPwd = "OptionBCashier!2026";
    const cCreate = await api(ownerCookie, "POST", "/api/users", {
      username: uname,
      fullName: "Option B Inactive Cashier",
      password: cPwd,
    });
    assert.equal(cCreate.status, 201);
    const cashierId = cCreate.json.data.user.id;

    const cLogin = await api("", "POST", "/api/auth/login", {
      username: uname,
      password: cPwd,
    });
    const cCookie = extractCookie(cLogin.headers.get("set-cookie"));

    const draft = await api(cCookie, "POST", "/api/invoice-intents", {
      clientIntentKey: randomUUID(),
      customerMode: "EXISTING",
      customerId,
      hasTransport: false,
      transportFee: "0.00",
      items: [{ materialId: matId, vehicleCategory: "TRACTOR", quantity: "2.000" }],
      initialPaymentAmount: unitPrice,
      initialCashTendered: unitPrice,
    });
    assert.equal(draft.status, 201);

    const ready = await api(cCookie, "PATCH", `/api/invoice-intents/${draft.json.data.intent.id}`, {
      expectedRevision: draft.json.data.intent.revision,
      confirmReady: true,
    });
    assert.equal(ready.status, 200);
    const readyIntent = ready.json.data;

    // Deactivate cashier before final submission
    const deact = await api(ownerCookie, "POST", `/api/users/${cashierId}/status`, {
      isActive: false,
      reason: "Cashier resigned mid-shift",
    });
    assert.equal(deact.status, 200);

    // Owner completes Option B recovery referencing the INACTIVE original cashier without reactivating them
    const recoverRes = await api(
      ownerCookie,
      "POST",
      `/api/invoice-intents/${readyIntent.id}/submit`,
      {
        requestHash: readyIntent.requestHash,
        cashReceiverUserId: cashierId,
        receiverConfirmationReason: "Confirmed cash was left in drawer by resigned cashier",
      }
    );
    assert.equal(recoverRes.status, 200);
    const invoice = recoverRes.json.data.invoice;
    assert.equal(invoice.issuedByUserId, ownerUserId);
    assert.equal(invoice.payments[0].cashierUserId, cashierId);

    // Cashier remains INACTIVE
    const afterDetail = await api(ownerCookie, "GET", `/api/users/${cashierId}`);
    assert.equal(afterDetail.json.data.user.isActive, false);
  });
});
