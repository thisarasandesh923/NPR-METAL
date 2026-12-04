import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { hashPassword } from "../modules/auth/password.js";
import { MaterialsService } from "../modules/materials/materials.service.js";
import { runMigrations } from "../scripts/run-migrations.js";
import {
  assertConnectedToApprovedDisposableTestDatabase,
  parseApprovedDisposableTestDatabaseUrl,
  resolvePsqlExecutable,
} from "./helpers/test-db-safety.js";

const { Pool } = pg;

const TEST_DB = parseApprovedDisposableTestDatabaseUrl(
  process.env.TEST_DATABASE_URL
);
const TEST_URL = TEST_DB.url;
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

describe("Fixed Material Pricing (6×9 & Metal Grey) — Real PostgreSQL 17 + npr_app_user Integration Tests", () => {
  const suffix = randomUUID().slice(0, 6).toUpperCase();
  const ownerUsername = `fx_owner_${suffix.toLowerCase()}`;
  const cashierUsername = `fx_cashier_${suffix.toLowerCase()}`;
  const pwd = "FixedPriceTest!2026";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let ownerUserId = "";
  let cashierUserId = "";
  let customerId = 0;

  let mat6x9Id = 0;
  let matMetalGreyId = 0;
  let mat34Id = 0;
  let seededHistoricalInvoiceId = 0;

  before(async () => {
    await assertConnectedToApprovedDisposableTestDatabase(
      adminPool,
      TEST_DB.databaseName
    );

    const hash = await hashPassword(pwd);
    const usersRes = await adminPool.query<{ id: string; role: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Fixed Test Owner', 'OWNER', true),
              ($3, $2, 'Fixed Test Cashier', 'CASHIER', true)
       RETURNING id, role`,
      [ownerUsername, hash, cashierUsername]
    );
    for (const u of usersRes.rows) {
      if (u.role === "OWNER") ownerUserId = u.id;
      if (u.role === "CASHIER") cashierUserId = u.id;
    }

    const custRes = await adminPool.query<{ id: string | number }>(
      `INSERT INTO public.customers (name, phone, location)
       VALUES ('Fixed Pricing Customer', '0775556677', 'Hambantota Site')
       RETURNING id`
    );
    customerId = Number(custRes.rows[0].id);

    // Lookup canonical catalog items migrated by 009 + 015 + 019
    const matRes = await adminPool.query<{ id: number; code: string }>(
      `SELECT id, code FROM public.materials WHERE code IN ('6X9', 'METAL_GREY', '3/4')`
    );
    for (const r of matRes.rows) {
      if (r.code === "6X9") mat6x9Id = r.id;
      if (r.code === "METAL_GREY") matMetalGreyId = r.id;
      if (r.code === "3/4") mat34Id = r.id;
    }
    assert.ok(mat6x9Id > 0, "Canonical 6X9 material must exist");
    assert.ok(matMetalGreyId > 0, "Canonical METAL_GREY material must exist");
    assert.ok(mat34Id > 0, "Canonical 3/4 material must exist");

    // Ensure clean uninitialized 6X9 baseline with valid Tractor/Tipper ft3 prices
    // and uninitialized inactive METAL_GREY with NULL vehicle prices for deterministic testing
    await adminPool.query(
      `UPDATE public.materials
       SET is_active = true,
           fixed_price_initialized = false,
           fixed_price_initialized_by_user_id = NULL,
           fixed_price_initialized_at = NULL
       WHERE id = $1`,
      [mat6x9Id]
    );
    await adminPool.query(
      `UPDATE public.material_vehicle_prices
       SET price_per_ft3 = CASE vehicle_category WHEN 'TRACTOR' THEN 240.00 ELSE 230.00 END
       WHERE material_id = $1`,
      [mat6x9Id]
    );
    await adminPool.query(
      `UPDATE public.materials
       SET is_active = false,
           fixed_price_initialized = false,
           fixed_price_initialized_by_user_id = NULL,
           fixed_price_initialized_at = NULL
       WHERE id = $1`,
      [matMetalGreyId]
    );
    await adminPool.query(
      `UPDATE public.material_vehicle_prices
       SET price_per_ft3 = NULL
       WHERE material_id = $1`,
      [matMetalGreyId]
    );
    await adminPool.query(
      `UPDATE public.material_vehicle_prices
       SET price_per_ft3 = CASE vehicle_category WHEN 'TRACTOR' THEN 250.00 ELSE 240.00 END
       WHERE material_id = $1`,
      [mat34Id]
    );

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

  it("1. Verifies DB state & RLS: 6X9 & METAL_GREY are FIXED, variable items stay VARIABLE, and npr_app_user cannot spoof pricing_type or init", async () => {
    const dbRows = await adminPool.query<{
      code: string;
      pricing_type: string;
      fixed_price_initialized: boolean;
      is_active: boolean;
    }>(
      `SELECT code, pricing_type, fixed_price_initialized, is_active
       FROM public.materials
       WHERE code IN ('6X9', 'METAL_GREY', '3/4', 'DUST', 'ABC')
       ORDER BY code`
    );
    const byCode = new Map(dbRows.rows.map((r) => [r.code, r]));
    assert.equal(byCode.get("6X9")?.pricing_type, "FIXED");
    assert.equal(byCode.get("6X9")?.fixed_price_initialized, false);
    assert.equal(byCode.get("6X9")?.is_active, true);

    assert.equal(byCode.get("METAL_GREY")?.pricing_type, "FIXED");
    assert.equal(byCode.get("METAL_GREY")?.fixed_price_initialized, false);
    assert.equal(byCode.get("METAL_GREY")?.is_active, false);

    assert.equal(byCode.get("3/4")?.pricing_type, "VARIABLE");
    assert.equal(byCode.get("DUST")?.pricing_type, "VARIABLE");
    assert.equal(byCode.get("ABC")?.pricing_type, "VARIABLE");

    // npr_app_user cannot alter pricing_type column
    await assert.rejects(
      () =>
        appUserPool.query(
          "UPDATE public.materials SET pricing_type = 'FIXED' WHERE id = $1",
          [mat34Id]
        ),
      /permission denied/i
    );

    // npr_app_user cannot fake fixed_price_initialized using a CASHIER UUID
    await assert.rejects(
      () =>
        appUserPool.query(
          `UPDATE public.materials
           SET fixed_price_initialized = true,
               fixed_price_initialized_by_user_id = $2,
               fixed_price_initialized_at = NOW()
           WHERE id = $1`,
          [matMetalGreyId, cashierUserId]
        ),
      /violates row-level security policy|Only active OWNER accounts/i
    );

    // npr_app_user cannot insert FIXED material directly
    await assert.rejects(
      () =>
        appUserPool.query(
          `INSERT INTO public.materials (code, name, unit, current_unit_price, is_active, pricing_type)
           VALUES ($1, 'Rogue Fixed', 'm³', 0.00, false, 'FIXED')`,
          [`ROGUE_${suffix}`]
        ),
      /violates row-level security policy|Only active OWNER/i
    );
  });

  it("2. Keeps existing active 6×9 billable pre-confirmation while blocking Cashiers from editing unconfirmed fixed price & blocking Metal Grey billing/activation", async () => {
    // 2a. Cashier CANNOT activate uninitialized Metal Grey
    const mgStatusRes = await fetch(`${baseUrl}/api/materials/${matMetalGreyId}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({ isActive: true, expectedVersion: 1 }),
    });
    assert.equal(mgStatusRes.status, 400);

    // 2b. Cashier CANNOT bill inactive Metal Grey
    const mgBillRes = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        customerId,
        vehicleCategory: "TRACTOR",
        items: [{ materialId: matMetalGreyId, quantity: "5.000" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "0.00",
        idempotencyKey: randomUUID(),
      }),
    });
    assert.equal(mgBillRes.status, 400);

    // 2c. Ongoing sales of existing valid 6X9 work cleanly before Owner confirmation
    const bill6x9Pre = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        customerId,
        vehicleCategory: "TRACTOR",
        items: [{ materialId: mat6x9Id, quantity: "10.000" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "1000.00",
        idempotencyKey: randomUUID(),
      }),
    });
    assert.equal(bill6x9Pre.status, 201);
    const invJson = (await bill6x9Pre.json()) as {
      data: { invoice: { id: number; grandTotal: string; balanceDue: string } };
    };
    assert.equal(invJson.data.invoice.grandTotal, "2400.00");
    assert.equal(invJson.data.invoice.balanceDue, "1400.00");
    seededHistoricalInvoiceId = invJson.data.invoice.id;

    // 2d. Cashier CANNOT modify unconfirmed 6X9 fixed price
    const catRes = await fetch(`${baseUrl}/api/materials?includeInactive=true`, {
      headers: { Cookie: cashierCookie },
    });
    const catJson = (await catRes.json()) as {
      data: { materials: Array<{ id: number; vehiclePrices?: { TRACTOR?: { version: number } } }> };
    };
    const mat6x9 = catJson.data.materials.find((m) => m.id === mat6x9Id)!;

    const cashierEdit6x9 = await fetch(`${baseUrl}/api/materials/${mat6x9Id}/price`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        vehicleCategory: "TRACTOR",
        newPrice: "999.00",
        reason: "Cashier editing before owner confirmation",
        expectedVersion: mat6x9.vehiclePrices?.TRACTOR?.version ?? 1,
      }),
    });
    assert.equal(cashierEdit6x9.status, 403);
  });

  it("3. Owner initializes Metal Grey & confirms 6×9 fixed prices; blocks Cashier initialization, duplicate Metal Grey, and whitespace reasons", async () => {
    // Cashier cannot initialize
    const cashierInitRes = await fetch(
      `${baseUrl}/api/materials/${matMetalGreyId}/initialize-fixed-price`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: cashierCookie,
        },
        body: JSON.stringify({
          tractorPricePerFt3: "310.00",
          tipperPricePerFt3: "295.00",
          reason: "Cashier attempting init",
        }),
      }
    );
    assert.equal(cashierInitRes.status, 403);

    // Owner initializes Metal Grey with explicit activate: true (even if userId spoof sent, session Owner wins)
    const ownerInitMg = await fetch(
      `${baseUrl}/api/materials/${matMetalGreyId}/initialize-fixed-price`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: ownerCookie,
        },
        body: JSON.stringify({
          tractorPricePerFt3: "310.00",
          tipperPricePerFt3: "295.00",
          reason: "Initial standing Metal Grey ft3 prices approved by Owner",
          activate: true,
          userId: cashierUserId,
        }),
      }
    );
    assert.equal(ownerInitMg.status, 200);
    const mgInitJson = (await ownerInitMg.json()) as {
      data: {
        material: {
          pricingType: string;
          fixedPriceInitialized: boolean;
          fixedPriceInitializedByUserId: string;
          isActive: boolean;
          tractorPricePerFt3: string;
          tipperPricePerFt3: string;
        };
      };
    };
    assert.equal(mgInitJson.data.material.pricingType, "FIXED");
    assert.equal(mgInitJson.data.material.fixedPriceInitialized, true);
    assert.equal(mgInitJson.data.material.fixedPriceInitializedByUserId, ownerUserId);
    assert.equal(mgInitJson.data.material.isActive, true);
    assert.equal(mgInitJson.data.material.tractorPricePerFt3, "310.00");
    assert.equal(mgInitJson.data.material.tipperPricePerFt3, "295.00");

    // Owner confirms existing 6X9 fixed prices
    const ownerConfirm6x9 = await fetch(
      `${baseUrl}/api/materials/${mat6x9Id}/initialize-fixed-price`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: ownerCookie,
        },
        body: JSON.stringify({
          tractorPricePerFt3: "240.00",
          tipperPricePerFt3: "230.00",
          reason: "Owner confirmation of standing 6x9 fixed prices",
        }),
      }
    );
    assert.equal(ownerConfirm6x9.status, 200);

    // Duplicate Metal Grey creation via generic Add Material blocked
    const dupMg = await fetch(`${baseUrl}/api/materials`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: "Metal Grey",
        code: "MG_DUP",
        tractorPricePerFt3: "300.00",
        tipperPricePerFt3: "290.00",
      }),
    });
    assert.equal(dupMg.status, 409);
  });

  it("4. Permits Cashier permanent fixed-price editing with reason, preserves independent Tractor/Tipper rates, keeps variable flow intact, and never recalculates historical invoices", async () => {
    const catRes = await fetch(`${baseUrl}/api/materials?includeInactive=true`, {
      headers: { Cookie: ownerCookie },
    });
    const catJson = (await catRes.json()) as {
      data: {
        materials: Array<{
          id: number;
          tractorPricePerFt3: string | null;
          tipperPricePerFt3: string | null;
          vehiclePrices?: {
            TRACTOR?: { version: number };
            TIPPER?: { version: number };
          };
        }>;
      };
    };
    const mg = catJson.data.materials.find((m) => m.id === matMetalGreyId)!;
    const mat6x9 = catJson.data.materials.find((m) => m.id === mat6x9Id)!;
    const mat34 = catJson.data.materials.find((m) => m.id === mat34Id)!;

    // Missing/whitespace reason blocked
    const badReasonRes = await fetch(`${baseUrl}/api/materials/${matMetalGreyId}/price`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        vehicleCategory: "TRACTOR",
        newPrice: "325.00",
        reason: "   ",
        expectedVersion: mg.vehiclePrices!.TRACTOR!.version,
      }),
    });
    assert.equal(badReasonRes.status, 400);

    // Cashier updates Metal Grey TRACTOR price permanently; TIPPER must stay 295.00
    const cashierEditMg = await fetch(`${baseUrl}/api/materials/${matMetalGreyId}/price`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        vehicleCategory: "TRACTOR",
        newPrice: "325.00",
        reason: "Quarry transport surcharge adjustment for Metal Grey Tractor",
        expectedVersion: mg.vehiclePrices!.TRACTOR!.version,
      }),
    });
    assert.equal(cashierEditMg.status, 200);
    const updatedMg = (await cashierEditMg.json()) as {
      data: { material: { tractorPricePerFt3: string; tipperPricePerFt3: string } };
    };
    assert.equal(updatedMg.data.material.tractorPricePerFt3, "325.00");
    assert.equal(updatedMg.data.material.tipperPricePerFt3, "295.00");

    // Stale version conflict rejected (409)
    const staleEditRes = await fetch(`${baseUrl}/api/materials/${matMetalGreyId}/price`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        vehicleCategory: "TRACTOR",
        newPrice: "340.00",
        reason: "Stale concurrency test",
        expectedVersion: mg.vehiclePrices!.TRACTOR!.version,
      }),
    });
    assert.equal(staleEditRes.status, 409);

    // Issue two consecutive Metal Grey TRACTOR invoices -> price persists at 325.00 across both
    for (let i = 0; i < 2; i += 1) {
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
          items: [{ materialId: matMetalGreyId, quantity: "4.000" }],
          hasTransport: false,
          transportFee: "0.00",
          initialPaymentAmount: "0.00",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(invRes.status, 201);
      const j = (await invRes.json()) as {
        data: { invoice: { grandTotal: string; items: Array<{ unitPrice: string }> } };
      };
      assert.equal(j.data.invoice.items[0].unitPrice, "325.00");
      assert.equal(j.data.invoice.grandTotal, "1300.00");
    }

    // Issue Metal Grey TIPPER invoice -> still uses independent 295.00
    const tipperInvRes = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        customerId,
        vehicleCategory: "TIPPER",
        items: [{ materialId: matMetalGreyId, quantity: "4.000" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "0.00",
        idempotencyKey: randomUUID(),
      }),
    });
    assert.equal(tipperInvRes.status, 201);
    const tipperJson = (await tipperInvRes.json()) as {
      data: { invoice: { grandTotal: string; items: Array<{ unitPrice: string }> } };
    };
    assert.equal(tipperJson.data.invoice.items[0].unitPrice, "295.00");
    assert.equal(tipperJson.data.invoice.grandTotal, "1180.00");

    // Update confirmed 6X9 price to 275.00 -> previously issued 6X9 invoice remains 240.00 / 2400.00!
    const edit6x9Res = await fetch(`${baseUrl}/api/materials/${mat6x9Id}/price`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        vehicleCategory: "TRACTOR",
        newPrice: "275.00",
        reason: "Updated standing 6x9 rate after crusher overhaul",
        expectedVersion: mat6x9.vehiclePrices!.TRACTOR!.version,
      }),
    });
    assert.equal(edit6x9Res.status, 200);

    const oldInvDetailRes = await fetch(
      `${baseUrl}/api/invoices/${seededHistoricalInvoiceId}`,
      { headers: { Cookie: ownerCookie } }
    );
    assert.equal(oldInvDetailRes.status, 200);
    const oldInv = (await oldInvDetailRes.json()) as {
      data: {
        invoice: {
          grandTotal: string;
          balanceDue: string;
          items: Array<{ unitPrice: string }>;
        };
      };
    };
    assert.equal(oldInv.data.invoice.items[0].unitPrice, "240.00");
    assert.equal(oldInv.data.invoice.grandTotal, "2400.00");
    assert.equal(oldInv.data.invoice.balanceDue, "1400.00");

    // Variable material (3/4) workflow continues untouched
    const edit34Res = await fetch(`${baseUrl}/api/materials/${mat34Id}/price`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        vehicleCategory: "TRACTOR",
        newPrice: "255.00",
        reason: "Standard variable 3/4 price update check",
        expectedVersion: mat34.vehiclePrices!.TRACTOR!.version,
      }),
    });
    assert.equal(edit34Res.status, 200);

    // Audit visibility remains strictly OWNER-only; single non-duplicate events recorded
    const cashierAuditRes = await fetch(`${baseUrl}/api/materials/activity`, {
      headers: { Cookie: cashierCookie },
    });
    assert.equal(cashierAuditRes.status, 403);

    const ownerAuditRes = await fetch(
      `${baseUrl}/api/materials/activity?materialId=${matMetalGreyId}`,
      { headers: { Cookie: ownerCookie } }
    );
    assert.equal(ownerAuditRes.status, 200);
    const ownerAuditJson = (await ownerAuditRes.json()) as {
      data: { activity: Array<{ action: string; userId: string }> };
    };
    const initEvents = ownerAuditJson.data.activity.filter(
      (a) => a.action === "INITIALIZE_FIXED_MATERIAL_PRICE"
    );
    assert.equal(initEvents.length, 1);
    assert.equal(initEvents[0].userId, ownerUserId);

    // Real PostgreSQL rollback verification when fixed initialization fails mid-transaction
    const rbMatRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.materials (code, name, unit, current_unit_price, is_active, pricing_type, fixed_price_initialized)
       VALUES ($1, 'Rollback Fixed Test', 'm³', 0.00, false, 'FIXED', false)
       RETURNING id`,
      [`RB_FX_${suffix}`]
    );
    const rbMatId = rbMatRes.rows[0].id;
    await adminPool.query(
      `INSERT INTO public.material_vehicle_prices (material_id, vehicle_category, price_per_ft3, version)
       VALUES ($1, 'TRACTOR', NULL, 1), ($1, 'TIPPER', NULL, 1)`,
      [rbMatId]
    );

    const svc = new MaterialsService(appUserPool);
    await assert.rejects(() =>
      svc.initializeFixedMaterial(
        {
          materialId: rbMatId,
          tractorPricePerFt3: "300.00",
          tipperPricePerFt3: "290.00",
          reason: "Mid-transaction rollback verification test",
        },
        {
          userId: "99999999-9999-4999-8999-999999999999",
          role: "OWNER",
          ipAddress: "127.0.0.1",
        }
      )
    );

    const afterRbMat = await adminPool.query<{
      fixed_price_initialized: boolean;
      is_active: boolean;
    }>(
      "SELECT fixed_price_initialized, is_active FROM public.materials WHERE id = $1",
      [rbMatId]
    );
    assert.equal(afterRbMat.rows[0].fixed_price_initialized, false);
    assert.equal(afterRbMat.rows[0].is_active, false);

    const afterRbVp = await adminPool.query<{ price_per_ft3: string | null }>(
      "SELECT price_per_ft3::text AS price_per_ft3 FROM public.material_vehicle_prices WHERE material_id = $1",
      [rbMatId]
    );
    assert.ok(afterRbVp.rows.every((r) => r.price_per_ft3 === null));
  });

  it("5. Verifies trigger immutability on init metadata/pricing_type, preserves inactive 6X9 on confirm, and verifies full Owner price-history audit fields", async () => {
    // Trigger must block overwriting fixed_price_initialized_by_user_id or reverting fixed_price_initialized after init
    const secondOwnerRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Second Owner', 'OWNER', true)
       RETURNING id`,
      [`fx_owner2_${suffix.toLowerCase()}`, await hashPassword(pwd)]
    );
    const secondOwnerId = secondOwnerRes.rows[0].id;

    await assert.rejects(
      () =>
        appUserPool.query(
          `UPDATE public.materials
           SET fixed_price_initialized_by_user_id = $2
           WHERE id = $1`,
          [matMetalGreyId, secondOwnerId]
        ),
      /immutable|cannot be modified after initialization/i
    );

    await assert.rejects(
      () =>
        appUserPool.query(
          `UPDATE public.materials
           SET fixed_price_initialized = false,
               fixed_price_initialized_by_user_id = NULL,
               fixed_price_initialized_at = NULL
           WHERE id = $1`,
          [matMetalGreyId]
        ),
      /cannot be reverted/i
    );

    // Even admin cannot change pricing_type after migration 019 trigger is installed
    await assert.rejects(
      () =>
        adminPool.query(
          "UPDATE public.materials SET pricing_type = 'FIXED' WHERE id = $1",
          [mat34Id]
        ),
      /cannot be changed/i
    );

    // Inactive uninitialized FIXED material stays inactive when confirmed without activate:true
    const inactiveFxRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.materials (code, name, unit, current_unit_price, is_active, pricing_type, fixed_price_initialized)
       VALUES ($1, 'Inactive 6x9 Twin', 'm³', 0.00, false, 'FIXED', false)
       RETURNING id`,
      [`INACT_FX_${suffix}`]
    );
    const inactiveFxId = inactiveFxRes.rows[0].id;
    await adminPool.query(
      `INSERT INTO public.material_vehicle_prices (material_id, vehicle_category, price_per_ft3, version)
       VALUES ($1, 'TRACTOR', 240.00, 1), ($1, 'TIPPER', 230.00, 1)`,
      [inactiveFxId]
    );

    const confirmInactiveRes = await fetch(
      `${baseUrl}/api/materials/${inactiveFxId}/initialize-fixed-price`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: ownerCookie,
        },
        body: JSON.stringify({
          tractorPricePerFt3: "240.00",
          tipperPricePerFt3: "230.00",
          reason: "Confirm prices while keeping material inactive",
        }),
      }
    );
    assert.equal(confirmInactiveRes.status, 200);
    const confirmInactiveJson = (await confirmInactiveRes.json()) as {
      data: { material: { fixedPriceInitialized: boolean; isActive: boolean } };
    };
    assert.equal(confirmInactiveJson.data.material.fixedPriceInitialized, true);
    assert.equal(
      confirmInactiveJson.data.material.isActive,
      false,
      "Previously inactive fixed material must remain inactive unless activate=true is requested"
    );

    // Verify Owner price-history contains authenticated Cashier actor, oldPrice, newPrice, reason, vehicleCategory, timestamp
    const histRes = await fetch(
      `${baseUrl}/api/materials/price-history?materialId=${matMetalGreyId}&vehicleCategory=TRACTOR`,
      { headers: { Cookie: ownerCookie } }
    );
    assert.equal(histRes.status, 200);
    const histJson = (await histRes.json()) as {
      data: {
        history: Array<{
          vehicleCategory: string;
          oldPrice: string | null;
          newPrice: string;
          changedByUserId: string;
          changedByRole: string;
          reason: string;
          createdAt: string;
        }>;
      };
    };
    const cashierEditEntry = histJson.data.history.find(
      (h) => h.changedByUserId === cashierUserId && h.newPrice === "325.00"
    );
    assert.ok(cashierEditEntry, "Owner price-history must contain Cashier Tractor update entry");
    assert.equal(cashierEditEntry.oldPrice, "310.00");
    assert.equal(cashierEditEntry.vehicleCategory, "TRACTOR");
    assert.equal(cashierEditEntry.changedByRole, "CASHIER");
    assert.equal(
      cashierEditEntry.reason,
      "Quarry transport surcharge adjustment for Metal Grey Tractor"
    );
    assert.ok(
      !Number.isNaN(Date.parse(cashierEditEntry.createdAt)),
      "Audit history timestamp must be a valid ISO timestamp"
    );

    // Verify Owner price-history route also blocks Cashier (403)
    const cashierHistRes = await fetch(
      `${baseUrl}/api/materials/price-history`,
      { headers: { Cookie: cashierCookie } }
    );
    assert.equal(cashierHistRes.status, 403);
  });

  it("6. Verifies Migration 020 RLS lifecycle independence (Owner deactivation & DBA role change keep material updates working without loosening init security)", async () => {
    const lifecycleOwnerRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Lifecycle Owner', 'OWNER', true)
       RETURNING id`,
      [`fx_life_owner_${suffix.toLowerCase()}`, await hashPassword(pwd)]
    );
    const lifecycleOwnerId = lifecycleOwnerRes.rows[0].id;
    const lcLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        "X-Forwarded-For": `203.0.113.${Math.floor(Math.random() * 200) + 10}`,
      },
      body: JSON.stringify({ username: `fx_life_owner_${suffix.toLowerCase()}`, password: pwd }),
    });
    assert.equal(lcLogin.status, 200);
    const lcOwnerCookie = extractCookie(lcLogin.headers.get("set-cookie"));

    // Create a FIXED test row initialized by lifecycleOwner
    const fxRowRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.materials (code, name, unit, current_unit_price, is_active, pricing_type, fixed_price_initialized)
       VALUES ($1, 'Lifecycle Fixed Material', 'm³', 0.00, false, 'FIXED', false)
       RETURNING id`,
      [`LF_FX_${suffix}`]
    );
    const fxId = fxRowRes.rows[0].id;
    await adminPool.query(
      `INSERT INTO public.material_vehicle_prices (material_id, vehicle_category, price_per_ft3, version)
       VALUES ($1, 'TRACTOR', NULL, 1), ($1, 'TIPPER', NULL, 1)`,
      [fxId]
    );

    // Unauthorized Cashier initialization remains blocked (403)
    const cashierInitBlocked = await fetch(
      `${baseUrl}/api/materials/${fxId}/initialize-fixed-price`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: cashierCookie,
        },
        body: JSON.stringify({
          tractorPricePerFt3: "310.00",
          tipperPricePerFt3: "295.00",
          reason: "Cashier init must stay blocked",
        }),
      }
    );
    assert.equal(cashierInitBlocked.status, 403);

    // Active Owner initializes fixed prices
    const initOk = await fetch(
      `${baseUrl}/api/materials/${fxId}/initialize-fixed-price`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: lcOwnerCookie,
        },
        body: JSON.stringify({
          tractorPricePerFt3: "310.00",
          tipperPricePerFt3: "295.00",
          reason: "Active owner initializes lifecycle material",
          activate: true,
        }),
      }
    );
    assert.equal(initOk.status, 200);
    const initJson = (await initOk.json()) as {
      data: { material: { version: number; fixedPriceInitializedByUserId: string; fixedPriceInitializedAt: string } };
    };
    const origInitAt = initJson.data.material.fixedPriceInitializedAt;

    // Deactivate historical initializing Owner -> subsequent status toggle & price edit succeed!
    await adminPool.query("UPDATE public.users SET is_active = false WHERE id = $1", [lifecycleOwnerId]);

    const deactAfterOwnerOff = await fetch(`${baseUrl}/api/materials/${fxId}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        isActive: false,
        expectedVersion: initJson.data.material.version,
        reason: "Status toggle after initializer deactivated",
      }),
    });
    assert.equal(deactAfterOwnerOff.status, 200);
    const afterDeactMat = ((await deactAfterOwnerOff.json()) as any).data.material;

    // DBA changes historical initializer's role from OWNER -> CASHIER -> subsequent authorized updates STILL succeed!
    await adminPool.query(
      "UPDATE public.users SET role = 'CASHIER', is_active = true WHERE id = $1",
      [lifecycleOwnerId]
    );

    const reactAfterRoleChange = await fetch(`${baseUrl}/api/materials/${fxId}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        isActive: true,
        expectedVersion: afterDeactMat.version,
        reason: "Status toggle after initializer role changed in SQL",
      }),
    });
    assert.equal(reactAfterRoleChange.status, 200);

    // Re-applying runtime role policies preserves Migration 020 lifecycle safety
    const policyScript = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../database/scripts/apply_runtime_role_policies.sql"
    );
    await assertConnectedToApprovedDisposableTestDatabase(
      adminPool,
      TEST_DB.databaseName
    );
    const psqlExe = resolvePsqlExecutable();
    execFileSync(
      psqlExe,
      [
        "-h", TEST_DB.host,
        "-p", String(TEST_DB.port),
        "-U", TEST_DB.username,
        "-d", TEST_DB.databaseName,
        "-v", "ON_ERROR_STOP=1",
        "-f", policyScript,
      ],
      { stdio: "pipe", shell: false, env: { ...process.env, PGPASSWORD: TEST_DB.password } }
    );

    const postPolicyStatus = await fetch(`${baseUrl}/api/materials/${fxId}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        isActive: false,
        expectedVersion: ((await reactAfterRoleChange.json()) as any).data.material.version,
        reason: "Confirm status toggle still works after reapplying runtime policies",
      }),
    });
    assert.equal(postPolicyStatus.status, 200);

    // Historical initialization metadata remained untouched & immutable
    const checkMeta = await adminPool.query<{
      fixed_price_initialized_by_user_id: string;
      fixed_price_initialized_at: Date;
    }>(
      "SELECT fixed_price_initialized_by_user_id, fixed_price_initialized_at FROM public.materials WHERE id = $1",
      [fxId]
    );
    assert.equal(checkMeta.rows[0].fixed_price_initialized_by_user_id, lifecycleOwnerId);
    assert.equal(checkMeta.rows[0].fixed_price_initialized_at.toISOString(), origInitAt);
  });

  it("7. Verifies bounded migration timeouts (including dry-run), full multi-migration atomic rollback on lock contention, recovery, and post-rollback price freeze", async () => {
    const lockDbName = "npr_lock_test_db";
    const lockDbUrlObj = new URL(TEST_URL);
    lockDbUrlObj.pathname = `/${lockDbName}`;
    const lockDb = parseApprovedDisposableTestDatabaseUrl(
      lockDbUrlObj.toString(),
      { envVarName: "LOCK_TEST_DATABASE_URL" }
    );

    await assertConnectedToApprovedDisposableTestDatabase(
      adminPool,
      TEST_DB.databaseName
    );
    await adminPool.query(`DROP DATABASE IF EXISTS "${lockDb.databaseName}" WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE "${lockDb.databaseName}"`);

    const lockPool = new Pool({ connectionString: lockDb.url, max: 3 });
    try {
      await assertConnectedToApprovedDisposableTestDatabase(
        lockPool,
        lockDb.databaseName
      );

      // Apply 001-017 (main schema baseline) so the failed batch later tests 018 -> 019 -> 020 rollback across multiple pending migrations
      await runMigrations({
        env: { MIGRATION_DATABASE_URL: lockDb.url },
        count: 17,
        verbose: false,
      });

      const applied17 = await lockPool.query<{ name: string }>(
        "SELECT name FROM public.pgmigrations ORDER BY id"
      );
      assert.equal(applied17.rows.length, 17);

      // Dry-run executes with bounded session timeouts and leaves 018-020 unapplied (only 17 applied migrations remain)
      await runMigrations({
        dryRun: true,
        env: {
          MIGRATION_DATABASE_URL: lockDb.url,
          MIGRATION_LOCK_TIMEOUT_MS: "250",
          MIGRATION_STATEMENT_TIMEOUT_MS: "1000",
        },
        verbose: false,
      });
      const postDryRunMigs = await lockPool.query<{ c: string }>(
        "SELECT COUNT(*) AS c FROM public.pgmigrations"
      );
      assert.equal(Number(postDryRunMigs.rows[0].c), 17, "dryRun must not record pending migrations 018-020");

      // Seed representative Owner, Customer, 6X9 selling prices, and historical Invoice financial data at migration 017
      const seededHash = await hashPassword("LockTest!2026");
      const seededOwner = await lockPool.query<{ id: string }>(
        `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
         VALUES ('lock_owner', $1, 'Lock Test Owner', 'OWNER', true)
         RETURNING id`,
        [seededHash]
      );
      const seededCustomer = await lockPool.query<{ id: string }>(
        `INSERT INTO public.customers (name, phone, location)
         VALUES ('Lock Rollback Customer', '0771112233', 'Matara Site')
         RETURNING id`
      );
      const pre6x9 = await lockPool.query<{
        id: number;
        code: string;
        is_active: boolean;
        version: number;
      }>(
        "SELECT id, code, is_active, version FROM public.materials WHERE UPPER(TRIM(code)) = '6X9'"
      );
      assert.equal(pre6x9.rows.length, 1);
      const pre6x9Id = pre6x9.rows[0].id;
      const pre6x9Prices = await lockPool.query<{
        vehicle_category: string;
        price_per_ft3: string | null;
        version: number;
      }>(
        "SELECT vehicle_category, price_per_ft3::text AS price_per_ft3, version FROM public.material_vehicle_prices WHERE material_id = $1 ORDER BY vehicle_category",
        [pre6x9Id]
      );
      const lockSeedClient = await lockPool.connect();
      let seededInvId = "";
      try {
        await lockSeedClient.query("BEGIN");
        const draftInv = await lockSeedClient.query<{ id: string }>(
          `INSERT INTO public.invoices (
             invoice_number, customer_id, customer_name_snapshot, customer_phone_snapshot,
             customer_location_snapshot, status, subtotal, has_transport, transport_fee,
             grand_total, issued_by_user_id, vehicle_category, unit_snapshot
           ) VALUES (
             'INV-LOCK-0001', $1, 'Lock Rollback Customer', '0771112233',
             'Matara Site', 'DRAFT', 0.00, false, 0.00,
             0.00, $2, 'TRACTOR', 'ft³'
           )
           RETURNING id`,
          [Number(seededCustomer.rows[0].id), seededOwner.rows[0].id]
        );
        seededInvId = draftInv.rows[0].id;
        const unitPrice = Number(pre6x9Prices.rows.find((r) => r.vehicle_category === "TRACTOR")?.price_per_ft3 ?? "240.00");
        await lockSeedClient.query(
          `INSERT INTO public.invoice_items (
             invoice_id, material_id, material_name_snapshot, quantity, unit_price, line_total, vehicle_category_snapshot, unit_snapshot
           ) VALUES ($1, $2, '6x9 Metal', 2.000, $3, ROUND(2.000 * $3::numeric, 2), 'TRACTOR', 'ft³')`,
          [seededInvId, pre6x9Id, unitPrice.toFixed(2)]
        );
        await lockSeedClient.query(
          `UPDATE public.invoices
           SET subtotal = ROUND(2.000 * $1::numeric, 2),
               grand_total = ROUND(2.000 * $1::numeric, 2),
               status = 'ISSUED',
               issued_at = NOW()
           WHERE id = $2`,
          [unitPrice.toFixed(2), seededInvId]
        );
        await lockSeedClient.query(
          `INSERT INTO public.payments (invoice_id, cashier_user_id, amount, idempotency_key)
           VALUES ($1, $2, 100.00, $3)`,
          [seededInvId, seededOwner.rows[0].id, randomUUID()]
        );
        await lockSeedClient.query("COMMIT");
      } catch (e) {
        await lockSeedClient.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        lockSeedClient.release();
      }
      const preBalanceSnapshot = await lockPool.query<{
        invoice_id: string;
        effective_grand_total: string;
        effective_paid: string;
        balance_due: string;
      }>(
        "SELECT invoice_id::text, effective_grand_total::text, effective_paid::text, balance_due::text FROM public.invoice_ledger_view WHERE invoice_id = $1",
        [seededInvId]
      );
      assert.equal(preBalanceSnapshot.rows.length, 1);

      // Hold a conflicting ACCESS SHARE lock on public.materials in another connection.
      // Migration 018 (grants/policies on public.materials) succeeds inside the outer transaction, then 019 (ALTER TABLE public.materials) hits lock_timeout -> ENTIRE batch must roll back atomically!
      const blockerClient = await lockPool.connect();
      let blockerInTx = false;
      try {
        await blockerClient.query("BEGIN");
        blockerInTx = true;
        await blockerClient.query("LOCK TABLE public.materials IN ACCESS SHARE MODE");

        let capturedErr: { code?: string; message?: string } | undefined;
        try {
          await runMigrations({
            env: {
              MIGRATION_DATABASE_URL: lockDb.url,
              MIGRATION_LOCK_TIMEOUT_MS: "250",
              MIGRATION_STATEMENT_TIMEOUT_MS: "1000",
            },
            verbose: false,
          });
        } catch (err) {
          capturedErr = err as { code?: string; message?: string };
        }
        assert.ok(capturedErr, "Migration must reject under lock contention");
        assert.equal(capturedErr.code, "55P03", "PostgreSQL must report lock_not_available SQLSTATE 55P03");
        assert.match(String(capturedErr.message), /lock timeout/i);

        // Explicit ROLLBACK releases test lock cleanly
        await blockerClient.query("ROLLBACK");
        blockerInTx = false;
      } finally {
        if (blockerInTx) {
          await blockerClient.query("ROLLBACK").catch(() => {});
        }
        blockerClient.release();
      }

      // Full atomic rollback verification after lock release:
      const postFailMigs = await lockPool.query<{ name: string }>(
        "SELECT name FROM public.pgmigrations ORDER BY id"
      );
      assert.equal(postFailMigs.rows.length, 17, "018, 019, and 020 must ALL roll back atomically");
      assert.equal(
        postFailMigs.rows.some((r) => r.name.startsWith("018_") || r.name.startsWith("019_") || r.name.startsWith("020_")),
        false
      );

      // Zero partial grants or policies from 018
      const insertPrivCheck = await lockPool.query<{ can_insert: boolean }>(
        "SELECT has_table_privilege('npr_app_user', 'public.materials', 'INSERT') AS can_insert"
      );
      assert.equal(insertPrivCheck.rows[0].can_insert, false, "Migration 018 INSERT grant must be rolled back");
      const policy018Check = await lockPool.query<{ policyname: string }>(
        "SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'materials' AND policyname = 'app_materials_insert'"
      );
      assert.equal(policy018Check.rows.length, 0, "Migration 018 app_materials_insert policy must not exist");

      // Zero partial 019 pricing/init columns, constraints, indexes, triggers, or METAL_GREY
      const cols019Check = await lockPool.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'materials'
           AND column_name IN ('pricing_type', 'fixed_price_initialized', 'fixed_price_initialized_by_user_id', 'fixed_price_initialized_at')`
      );
      assert.equal(cols019Check.rows.length, 0, "Zero partial 019 columns may remain after rollback");

      const constraint019Check = await lockPool.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint
         WHERE conrelid = 'public.materials'::regclass
           AND conname IN ('chk_materials_pricing_type', 'chk_materials_fixed_init_consistency')`
      );
      assert.equal(constraint019Check.rows.length, 0, "Zero partial 019 constraints may remain");

      const index019Check = await lockPool.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes
         WHERE schemaname = 'public' AND tablename = 'materials' AND indexname = 'idx_materials_pricing_type'`
      );
      assert.equal(index019Check.rows.length, 0, "Zero partial 019 indexes may remain");

      const trigger019Check = await lockPool.query<{ tgname: string }>(
        `SELECT tgname FROM pg_trigger
         WHERE tgrelid = 'public.materials'::regclass AND tgname = 'trg_materials_fixed_pricing_security' AND NOT tgisinternal`
      );
      assert.equal(trigger019Check.rows.length, 0, "Zero partial 019 triggers may remain");

      const metalGreyCountCheck = await lockPool.query<{ c: string }>(
        "SELECT COUNT(*) AS c FROM public.materials WHERE UPPER(TRIM(code)) = 'METAL_GREY'"
      );
      assert.equal(Number(metalGreyCountCheck.rows[0].c), 0, "Zero METAL_GREY records may exist after rollback");

      // Existing 6X9 material & prices & financial invoice must be identical to pre-failure snapshot
      const postFail6x9 = await lockPool.query<{
        id: number;
        code: string;
        is_active: boolean;
        version: number;
      }>("SELECT id, code, is_active, version FROM public.materials WHERE id = $1", [pre6x9Id]);
      assert.deepEqual(postFail6x9.rows[0], pre6x9.rows[0]);
      const postFail6x9Prices = await lockPool.query<{
        vehicle_category: string;
        price_per_ft3: string | null;
        version: number;
      }>(
        "SELECT vehicle_category, price_per_ft3::text AS price_per_ft3, version FROM public.material_vehicle_prices WHERE material_id = $1 ORDER BY vehicle_category",
        [pre6x9Id]
      );
      assert.deepEqual(postFail6x9Prices.rows, pre6x9Prices.rows);
      const postFailInv = await lockPool.query<{
        invoice_id: string;
        effective_grand_total: string;
        effective_paid: string;
        balance_due: string;
      }>(
        "SELECT invoice_id::text, effective_grand_total::text, effective_paid::text, balance_due::text FROM public.invoice_ledger_view WHERE invoice_id = $1",
        [seededInvId]
      );
      assert.deepEqual(postFailInv.rows[0], preBalanceSnapshot.rows[0]);

      // Retry after lock release -> 018, 019, and 020 succeed cleanly
      await runMigrations({
        env: {
          MIGRATION_DATABASE_URL: lockDb.url,
          MIGRATION_LOCK_TIMEOUT_MS: "2000",
          MIGRATION_STATEMENT_TIMEOUT_MS: "10000",
        },
        verbose: false,
      });

      const afterRetryMigs = await lockPool.query<{ name: string }>(
        "SELECT name FROM public.pgmigrations ORDER BY id"
      );
      assert.equal(afterRetryMigs.rows.length, 20);
      assert.equal(afterRetryMigs.rows[17].name, "018_allow_material_creation");
      assert.equal(afterRetryMigs.rows[18].name, "019_fixed_material_pricing");
      assert.equal(afterRetryMigs.rows[19].name, "020_fixed_pricing_rls_lifecycle");
      const postRetryInv = await lockPool.query<{
        invoice_id: string;
        effective_grand_total: string;
        effective_paid: string;
        balance_due: string;
      }>(
        "SELECT invoice_id::text, effective_grand_total::text, effective_paid::text, balance_due::text FROM public.invoice_ledger_view WHERE invoice_id = $1",
        [seededInvId]
      );
      assert.deepEqual(postRetryInv.rows[0], preBalanceSnapshot.rows[0]);
    } finally {
      await lockPool.end();
      await assertConnectedToApprovedDisposableTestDatabase(
        adminPool,
        TEST_DB.databaseName
      );
      await adminPool.query(`DROP DATABASE IF EXISTS "${lockDb.databaseName}" WITH (FORCE)`);
    }

    // Verify documented emergency post-rollback price freeze procedure:
    // Revoking UPDATE on BOTH material_vehicle_prices AND materials blocks all runtime price/activation mutations while invoicing & cash payments continue!
    await assertConnectedToApprovedDisposableTestDatabase(
      adminPool,
      TEST_DB.databaseName
    );
    await adminPool.query(
      "REVOKE UPDATE ON public.material_vehicle_prices FROM npr_app_user; REVOKE UPDATE ON public.materials FROM npr_app_user;"
    );
    try {
      const cat = ((await (await fetch(`${baseUrl}/api/materials`, { headers: { Cookie: ownerCookie } })).json()) as any).data.materials;
      const mat34 = cat.find((m: any) => m.code === "3/4")!;

      const blockedCashierEdit = await fetch(`${baseUrl}/api/materials/${mat34.id}/price`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: cashierCookie,
        },
        body: JSON.stringify({
          vehicleCategory: "TRACTOR",
          newPrice: "999.00",
          reason: "Should fail while runtime price edits frozen",
          expectedVersion: mat34.vehiclePrices.TRACTOR.version,
        }),
      });
      assert.equal(blockedCashierEdit.status, 500, "Cashier vehicle price edit must fail while frozen");

      const blockedOwnerEdit = await fetch(`${baseUrl}/api/materials/${mat34.id}/price`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: ownerCookie,
        },
        body: JSON.stringify({
          vehicleCategory: "TIPPER",
          newPrice: "888.00",
          isActive: false,
          reason: "Owner combined vehicle price + deactivate must fail while frozen",
          expectedVersion: mat34.vehiclePrices.TIPPER.version,
        }),
      });
      assert.equal(blockedOwnerEdit.status, 500, "Owner combined price + status edit must fail while frozen");

      const blockedLegacyEdit = await fetch(`${baseUrl}/api/materials/${mat34.id}/price`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: ownerCookie,
        },
        body: JSON.stringify({
          newPrice: "5555.00",
          reason: "Legacy path must fail while materials UPDATE is revoked",
          expectedVersion: mat34.version,
        }),
      });
      assert.equal(blockedLegacyEdit.status, 500, "Legacy material price edit must fail while materials UPDATE is revoked");

      const effPrivCheck = await adminPool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.column_privileges
         WHERE table_schema = 'public'
           AND table_name IN ('materials', 'material_vehicle_prices')
           AND grantee IN ('npr_app_user', 'PUBLIC')
           AND privilege_type = 'UPDATE'`
      );
      assert.equal(effPrivCheck.rows.length, 0, "Zero UPDATE column privileges may exist during price freeze");

      // Billing & subsequent payment collection stay 100% functional while price edits are frozen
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
          items: [{ materialId: mat34.id, quantity: "2.000" }],
          hasTransport: false,
          transportFee: "0.00",
          initialPaymentAmount: "100.00",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(invRes.status, 201);
      const invJson = (await invRes.json()) as { data: { invoice: { id: number; grandTotal: string; balanceDue: string } } };
      const payRes = await fetch(`${baseUrl}/api/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: cashierCookie,
        },
        body: JSON.stringify({
          invoiceId: invJson.data.invoice.id,
          amount: "50.00",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(payRes.status, 201);
    } finally {
      execFileSync(
        resolvePsqlExecutable(),
        [
          "-h", TEST_DB.host,
          "-p", String(TEST_DB.port),
          "-U", TEST_DB.username,
          "-d", TEST_DB.databaseName,
          "-v", "ON_ERROR_STOP=1",
          "-f",
          path.resolve(
            path.dirname(fileURLToPath(import.meta.url)),
            "../../../database/scripts/apply_runtime_role_policies.sql"
          ),
        ],
        { stdio: "pipe", shell: false, env: { ...process.env, PGPASSWORD: TEST_DB.password } }
      );
    }
  });
});
