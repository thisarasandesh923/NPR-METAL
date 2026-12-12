import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { hashPassword } from "../modules/auth/password.js";
import { MaterialsService } from "../modules/materials/materials.service.js";

const { Pool } = pg;

/**
 * STRICT FAIL-CLOSED SAFETY GUARD
 * Ensures this integration suite can ONLY execute against the isolated local
 * disposable test PostgreSQL container (127.0.0.1:55432 / npr_test_db).
 * Never loads backend/.env and never reads process.env.DATABASE_URL.
 */
function getVerifiedLocalTestUrl(): string {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error(
      "SAFETY ABORT: TEST_DATABASE_URL is not set. This suite refuses to run without an explicit local test URL."
    );
  }
  if (testUrl.toLowerCase().includes("supabase")) {
    throw new Error("SAFETY ABORT: TEST_DATABASE_URL references Supabase.");
  }
  const parsed = new URL(testUrl);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error(`SAFETY ABORT: Host "${parsed.hostname}" must be local.`);
  }
  if (parsed.port !== (process.env.NPR_TEST_APPROVED_PORT?.trim() || "55432") || parsed.pathname !== "/npr_test_db") {
    throw new Error(
      "SAFETY ABORT: Target must be 127.0.0.1:55432/npr_test_db."
    );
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
    loginRateLimitMaxFailures: 20,
    loginRateLimitWindowMs: 15 * 60 * 1000,
  };
}

describe("Add New Material (POST /api/materials) — Real PostgreSQL 17 + npr_app_user Integration Tests", () => {
  const suffix = randomUUID().slice(0, 6).toUpperCase();
  const ownerUsername = `mat_owner_${suffix.toLowerCase()}`;
  const cashierUsername = `mat_cashier_${suffix.toLowerCase()}`;
  const pwd = "MatCreateTestPwd!2026";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let ownerUserId = "";
  let cashierUserId = "";
  let customerId = 0;

  before(async () => {
    const dbCheck = await adminPool.query<{ db: string }>(
      "SELECT current_database() AS db"
    );
    assert.equal(dbCheck.rows[0]?.db, "npr_test_db");

    const hash = await hashPassword(pwd);
    const usersRes = await adminPool.query<{ id: string; role: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Material Test Owner', 'OWNER', true),
              ($3, $2, 'Material Test Cashier', 'CASHIER', true)
       RETURNING id, role`,
      [ownerUsername, hash, cashierUsername]
    );
    for (const u of usersRes.rows) {
      if (u.role === "OWNER") ownerUserId = u.id;
      if (u.role === "CASHIER") cashierUserId = u.id;
    }

    const custRes = await adminPool.query<{ id: string | number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ('Mat Test Customer', '0772223344', 'Matara Yard')
       RETURNING id`
    );
    customerId = Number(custRes.rows[0].id);

    // Connect application strictly as restricted runtime role npr_app_user (NOBYPASSRLS)
    const appUrl = new URL(TEST_URL);
    appUrl.username = "npr_app_user";
    appUrl.password =
      process.env.TEST_APP_USER_PASSWORD ?? "test_only_app_password_2b2";
    appUserPool = new Pool({ connectionString: appUrl.toString(), max: 8 });

    const app = createApp({ pool: appUserPool, securityConfig: buildConfig() });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const ownerLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        "X-Forwarded-For": `203.0.113.${Math.floor(Math.random() * 200) + 10}`,
      },
      body: JSON.stringify({ username: ownerUsername, password: pwd }),
    });
    assert.equal(ownerLogin.status, 200);
    ownerCookie = extractCookie(ownerLogin.headers.get("set-cookie"));

    const cashierLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        "X-Forwarded-For": `203.0.113.${Math.floor(Math.random() * 200) + 10}`,
      },
      body: JSON.stringify({ username: cashierUsername, password: pwd }),
    });
    assert.equal(cashierLogin.status, 200);
    cashierCookie = extractCookie(cashierLogin.headers.get("set-cookie"));
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (appUserPool) {
      await appUserPool.end();
    }
    if (adminPool) {
      await adminPool.end();
    }
  });

  it("1. Rejects unauthenticated (401), allows CASHIER POST /api/materials with session actor, and keeps audit routes OWNER-only", async () => {
    const unauthCode = `UNAUTH_${suffix}`;
    const cashierCode = `CASH_${suffix}`;

    const unauthRes = await fetch(`${baseUrl}/api/materials`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({
        name: "Unauthorized Metal",
        code: unauthCode,
        tractorPricePerFt3: "210.00",
        tipperPricePerFt3: "200.00",
      }),
    });
    assert.equal(unauthRes.status, 401);

    const dbUnauthCheck = await adminPool.query<{ cnt: string }>(
      "SELECT COUNT(*) AS cnt FROM public.materials WHERE code = $1",
      [unauthCode]
    );
    assert.equal(dbUnauthCheck.rows[0].cnt, "0");

    // Cashier creates a new material; server ignores spoofed userId and binds session user
    const cashierRes = await fetch(`${baseUrl}/api/materials`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        userId: ownerUserId,
        name: `Cashier Created Metal ${suffix}`,
        code: cashierCode,
        tractorPricePerFt3: "210.00",
        tipperPricePerFt3: "200.00",
      }),
    });
    assert.equal(cashierRes.status, 201);
    const cashierCreated = (await cashierRes.json()) as {
      data: { material: { id: number; version: number; isActive: boolean } };
    };
    const cashierMatId = cashierCreated.data.material.id;

    // Cashier can soft deactivate and reactivate via PATCH /api/materials/:id/status
    const deactRes = await fetch(`${baseUrl}/api/materials/${cashierMatId}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        isActive: false,
        expectedVersion: cashierCreated.data.material.version,
        reason: "Temporary crusher maintenance pause",
      }),
    });
    assert.equal(deactRes.status, 200);
    const deactJson = (await deactRes.json()) as {
      data: { material: { isActive: boolean; version: number } };
    };
    assert.equal(deactJson.data.material.isActive, false);

    // Cashier MUST NOT access price-history or material activity audit endpoints
    const cashierHistRes = await fetch(`${baseUrl}/api/materials/price-history`, {
      headers: { Cookie: cashierCookie },
    });
    assert.equal(cashierHistRes.status, 403);

    const cashierActivityRes = await fetch(`${baseUrl}/api/materials/activity`, {
      headers: { Cookie: cashierCookie },
    });
    assert.equal(cashierActivityRes.status, 403);

    // Verify audit_logs attributed CREATE_MATERIAL and DEACTIVATE_MATERIAL to cashierUserId
    const auditRes = await adminPool.query<{ action: string; user_id: string }>(
      `SELECT action, user_id
       FROM public.audit_logs
       WHERE entity_type = 'MATERIAL' AND entity_id = $1
       ORDER BY id ASC`,
      [String(cashierMatId)]
    );
    assert.deepEqual(
      auditRes.rows.map((r) => ({ action: r.action, userId: r.user_id })),
      [
        { action: "CREATE_MATERIAL", userId: cashierUserId },
        { action: "DEACTIVATE_MATERIAL", userId: cashierUserId },
      ]
    );

    // Owner CAN inspect both activity & price history via API
    const ownerActivityRes = await fetch(
      `${baseUrl}/api/materials/activity?materialId=${cashierMatId}`,
      { headers: { Cookie: ownerCookie } }
    );
    assert.equal(ownerActivityRes.status, 200);
    const ownerActivityJson = (await ownerActivityRes.json()) as {
      data: { activity: Array<{ action: string; userId: string }> };
    };
    assert.ok(
      ownerActivityJson.data.activity.some(
        (a) => a.action === "DEACTIVATE_MATERIAL" && a.userId === cashierUserId
      )
    );
  });

  it("2. OWNER creates a valid material via npr_app_user: inserts materials, TRACTOR & TIPPER prices, price history, and audit_logs", async () => {
    const code = `INT_${suffix}`;
    const res = await fetch(`${baseUrl}/api/materials`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: `Integration Metal ${suffix}`,
        code: `  ${code.toLowerCase()} `,
        tractorPricePerFt3: "225.50",
        tipperPricePerFt3: "215.00",
      }),
    });

    assert.equal(res.status, 201);
    const json = (await res.json()) as {
      success: boolean;
      data: {
        material: {
          id: number;
          code: string;
          name: string;
          unit: string;
          currentUnitPrice: string;
          isActive: boolean;
          tractorPricePerFt3: string;
          tipperPricePerFt3: string;
        };
      };
    };
    const mat = json.data.material;
    assert.equal(json.success, true);
    assert.equal(mat.code, code);
    assert.equal(mat.unit, "m³");
    assert.equal(mat.currentUnitPrice, "0.00");
    assert.equal(mat.isActive, true);
    assert.equal(mat.tractorPricePerFt3, "225.50");
    assert.equal(mat.tipperPricePerFt3, "215.00");

    // Verify TRACTOR and TIPPER price rows in PostgreSQL
    const vpRes = await adminPool.query<{
      vehicle_category: string;
      price_per_ft3: string;
      version: number;
    }>(
      `SELECT vehicle_category, price_per_ft3::text AS price_per_ft3, version
       FROM public.material_vehicle_prices
       WHERE material_id = $1
       ORDER BY vehicle_category ASC`,
      [mat.id]
    );
    assert.equal(vpRes.rows.length, 2);
    assert.deepEqual(vpRes.rows, [
      { vehicle_category: "TIPPER", price_per_ft3: "215.00", version: 1 },
      { vehicle_category: "TRACTOR", price_per_ft3: "225.50", version: 1 },
    ]);

    // Verify audit history rows in material_vehicle_price_history
    const histRes = await adminPool.query<{
      vehicle_category: string;
      old_price_per_ft3: string | null;
      new_price_per_ft3: string;
      old_version: number | null;
      new_version: number;
      changed_by_user_id: string;
    }>(
      `SELECT vehicle_category, old_price_per_ft3::text AS old_price_per_ft3,
              new_price_per_ft3::text AS new_price_per_ft3, old_version, new_version,
              changed_by_user_id
       FROM public.material_vehicle_price_history
       WHERE material_id = $1
       ORDER BY vehicle_category ASC`,
      [mat.id]
    );
    assert.equal(histRes.rows.length, 2);
    assert.equal(histRes.rows[0].old_price_per_ft3, null);
    assert.equal(histRes.rows[0].new_price_per_ft3, "215.00");
    assert.equal(histRes.rows[0].changed_by_user_id, ownerUserId);
    assert.equal(histRes.rows[1].new_price_per_ft3, "225.50");

    // Verify audit_logs row
    const auditRes = await adminPool.query<{ action: string; user_id: string }>(
      `SELECT action, user_id
       FROM public.audit_logs
       WHERE entity_type = 'MATERIAL' AND entity_id = $1`,
      [String(mat.id)]
    );
    assert.equal(auditRes.rows.length, 1);
    assert.equal(auditRes.rows[0].action, "CREATE_MATERIAL");
    assert.equal(auditRes.rows[0].user_id, ownerUserId);

    // Verify newly created material is immediately visible in GET /api/materials & billable
    const listRes = await fetch(`${baseUrl}/api/materials`, {
      headers: { Cookie: cashierCookie },
    });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      data: { materials: Array<{ id: number; tractorPricePerFt3: string | null }> };
    };
    const found = listJson.data.materials.find((m) => m.id === mat.id);
    assert.ok(found, "New material must appear in active catalog");
    assert.equal(found.tractorPricePerFt3, "225.50");

    const invRes = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        customerId,
        vehicleCategory: "TRACTOR",
        items: [{ materialId: mat.id, quantity: "10.000" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "0.00",
        idempotencyKey: randomUUID(),
      }),
    });
    assert.equal(invRes.status, 201);
    const invJson = (await invRes.json()) as {
      data: { invoice: { grandTotal: string } };
    };
    assert.equal(invJson.data.invoice.grandTotal, "2255.00");
  });

  it("3. Rejects duplicate material codes (409) and invalid/negative prices (400)", async () => {
    const code = `INT_${suffix}`;

    const dupRes = await fetch(`${baseUrl}/api/materials`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: "Duplicate Code Metal",
        code: code.toLowerCase(),
        tractorPricePerFt3: "300.00",
        tipperPricePerFt3: "290.00",
      }),
    });
    assert.equal(dupRes.status, 409);

    const negRes = await fetch(`${baseUrl}/api/materials`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: "Negative Price Metal",
        code: `NEG_${suffix}`,
        tractorPricePerFt3: "-10.00",
        tipperPricePerFt3: "200.00",
      }),
    });
    assert.equal(negRes.status, 400);
  });

  it("4. Real PostgreSQL transaction rolls back completely when a downstream insert fails", async () => {
    const rollbackCode = `RB_${suffix}`;
    const service = new MaterialsService(appUserPool);

    // Non-existent user UUID fails RLS / trigger / FK on material_vehicle_price_history
    // AFTER materials and material_vehicle_prices have inserted inside the same TX.
    await assert.rejects(() =>
      service.createMaterial(
        {
          name: "Rollback Real DB Material",
          code: rollbackCode,
          tractorPricePerFt3: "180.00",
          tipperPricePerFt3: "170.00",
        },
        {
          userId: "99999999-9999-4999-8999-999999999999",
          role: "OWNER",
          ipAddress: "127.0.0.1",
        }
      )
    );

    const matCount = await adminPool.query<{ cnt: string }>(
      "SELECT COUNT(*) AS cnt FROM public.materials WHERE code = $1",
      [rollbackCode]
    );
    assert.equal(
      matCount.rows[0].cnt,
      "0",
      "Rolled-back material must NOT be committed to public.materials"
    );

    const vpCount = await adminPool.query<{ cnt: string }>(
      `SELECT COUNT(*) AS cnt
       FROM public.material_vehicle_prices mvp
       JOIN public.materials m ON m.id = mvp.material_id
       WHERE m.code = $1`,
      [rollbackCode]
    );
    assert.equal(vpCount.rows[0].cnt, "0");
  });
});
