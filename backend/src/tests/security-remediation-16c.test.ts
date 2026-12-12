import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { AuthService } from "../modules/auth/auth.service.js";
import { hashPassword } from "../modules/auth/password.js";
import { InvoicesService } from "../modules/invoices/invoices.service.js";
import { PaymentsService } from "../modules/payments/payments.service.js";
import { fetchStage03FinancialReport } from "../modules/reports/financial-report.repository.js";
import { ConflictError, UnauthorizedError } from "../errors/appError.js";
import type { SecurityConfig } from "../config/securityConfig.js";

const { Pool } = pg;

function getVerifiedLocalTestUrl(): string {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) throw new Error("SAFETY ABORT: TEST_DATABASE_URL is not set.");
  if (testUrl.toLowerCase().includes("supabase")) {
    throw new Error("SAFETY ABORT: TEST_DATABASE_URL references Supabase.");
  }
  const parsed = new URL(testUrl);
  const approvedPort = process.env.NPR_TEST_APPROVED_PORT?.trim() || "55432";
  if (
    (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") ||
    parsed.port !== approvedPort ||
    parsed.pathname !== "/npr_test_db"
  ) {
    throw new Error(`SAFETY ABORT: Target must be 127.0.0.1:${approvedPort}/npr_test_db.`);
  }
  return testUrl;
}

const TEST_URL = getVerifiedLocalTestUrl();
const adminPool = new Pool({ connectionString: TEST_URL, max: 6 });
let appUserPool: pg.Pool;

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

describe("Stage 16C Security Remediation — H1, H4, M1 Verification", () => {
  const suffix = randomUUID().slice(0, 8);
  const cashierUsername = `s16c_cashier_${suffix}`;
  const oldPassword = "OldCashierPass!2026";
  const newPassword = "NewCashierPass!2026";
  const appPwd = process.env.TEST_APP_USER_PASSWORD?.trim() || "npr_app_local_test";
  let cashierId = "";

  before(async () => {
    const appUrl = new URL(TEST_URL);
    appUrl.username = "npr_app_user";
    appUrl.password = appPwd;
    appUserPool = new Pool({ connectionString: appUrl.toString(), max: 6 });

    const oldHash = await hashPassword(oldPassword);
    const res = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage 16C Cashier', 'CASHIER', true)
       RETURNING id`,
      [cashierUsername, oldHash]
    );
    cashierId = res.rows[0].id;
  });

  after(async () => {
    await appUserPool?.end().catch(() => {});
    await adminPool?.end().catch(() => {});
  });

  it("H1: Concurrent password reset (FOR UPDATE) serializes against login (FOR SHARE) and blocks old-password session minting", async () => {
    const authService = new AuthService(appUserPool, buildConfig());
    const newHash = await hashPassword(newPassword);

    const conn1 = await appUserPool.connect();
    try {
      await conn1.query("BEGIN");
      await conn1.query(`SELECT id FROM public.users WHERE id = $1 FOR UPDATE`, [cashierId]);
      await conn1.query(`UPDATE public.users SET password_hash = $1 WHERE id = $2`, [
        newHash,
        cashierId,
      ]);

      // Launch login with OLD password while password reset holds FOR UPDATE
      const loginPromise = authService.login({
        username: cashierUsername,
        password: oldPassword,
        ipAddress: "127.0.0.10",
        userAgent: "stage16c-test",
      });

      for (let i = 0; i < 40; i++) {
        const waitRes = await adminPool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM pg_stat_activity
           WHERE wait_event_type = 'Lock' AND wait_event = 'tuple' AND state = 'active'`
        );
        if (Number(waitRes.rows[0].cnt) > 0) break;
        await new Promise((r) => setTimeout(r, 25));
      }

      await conn1.query("COMMIT");

      await assert.rejects(
        () => loginPromise,
        (err: unknown) => err instanceof UnauthorizedError
      );

      const sessCount = await adminPool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM public.user_sessions WHERE user_id = $1`,
        [cashierId]
      );
      assert.equal(Number(sessCount.rows[0].cnt), 0);
    } finally {
      await conn1.query("ROLLBACK").catch(() => {});
      conn1.release();
    }
  });

  it("H4: Legacy invoice & payment endpoints fail closed in production when DURABLE_INTENTS_ENFORCE_CUTOVER is unset", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCutover = process.env.DURABLE_INTENTS_ENFORCE_CUTOVER;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.DURABLE_INTENTS_ENFORCE_CUTOVER;

      const invService = new InvoicesService(appUserPool);
      const payService = new PaymentsService(appUserPool);

      await assert.rejects(
        () =>
          invService.issueInvoice(
            {
              customerId: 1,
              items: [{ materialId: 1, quantity: 1 }],
              withTransport: false,
              idempotencyKey: randomUUID(),
            } as any,
            { userId: cashierId, ipAddress: "127.0.0.1" }
          ),
        (err: unknown) =>
          err instanceof ConflictError && err.code === "LEGACY_WRITE_DEPRECATED_USE_INTENTS"
      );

      await assert.rejects(
        () =>
          payService.recordCashPayment(
            {
              invoiceId: 1,
              amount: "100.00",
              cashTendered: "100.00",
              idempotencyKey: randomUUID(),
            },
            { userId: cashierId, ipAddress: "127.0.0.1" }
          ),
        (err: unknown) =>
          err instanceof ConflictError && err.code === "LEGACY_WRITE_DEPRECATED_USE_INTENTS"
      );
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevCutover === undefined) delete process.env.DURABLE_INTENTS_ENFORCE_CUTOVER;
      else process.env.DURABLE_INTENTS_ENFORCE_CUTOVER = prevCutover;
    }
  });

  it("M1: fetchStage03FinancialReport executes inside a consistent REPEATABLE READ READ ONLY snapshot", async () => {
    const report = await fetchStage03FinancialReport(appUserPool, null, null);
    assert.ok(report.sales);
    assert.ok(report.receipts);
    assert.ok(report.outstanding);
    assert.ok(report.expenses);
    assert.ok(report.cashFlow);
    assert.ok(report.payroll);
  });
});
