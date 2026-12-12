import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import os from "node:os";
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
  createOwnedDisposableTestDatabase,
  createOwnedDisposableTestRole,
  dropOwnedDisposableTestDatabase,
  dropOwnedDisposableTestRole,
  parseApprovedDisposableTestDatabaseUrl,
  PRODUCTION_RESTORE_REHEARSAL_DB_NAME,
  resolvePostgresToolExecutable,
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

    // Ensure clean fail-closed uninitialized 6X9 baseline (legacy ft3 prices preserved, price_per_load NULL, inactive)
    // and uninitialized inactive METAL_GREY with NULL vehicle prices for deterministic testing
    await adminPool.query(
      `UPDATE public.materials
       SET is_active = false,
           fixed_price_initialized = false,
           fixed_price_initialized_by_user_id = NULL,
           fixed_price_initialized_at = NULL
       WHERE id IN ($1, $2)`,
      [mat6x9Id, matMetalGreyId]
    );
    await adminPool.query(
      `UPDATE public.material_vehicle_prices
       SET price_per_load = NULL
       WHERE material_id IN ($1, $2)`,
      [mat6x9Id, matMetalGreyId]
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
    assert.equal(byCode.get("6X9")?.is_active, false);

    assert.equal(byCode.get("METAL_GREY")?.pricing_type, "FIXED");
    assert.equal(byCode.get("METAL_GREY")?.fixed_price_initialized, false);
    assert.equal(byCode.get("METAL_GREY")?.is_active, false);

    assert.equal(byCode.get("3/4")?.pricing_type, "VARIABLE");
    assert.equal(byCode.get("DUST")?.pricing_type, "VARIABLE");
    assert.equal(byCode.get("ABC")?.pricing_type, "VARIABLE");

    // Verify price_per_load is NULL on uninitialized 6X9 and METAL_GREY (never copied from price_per_ft3)
    const loadPricesPre = await adminPool.query<{ code: string; vehicle_category: string; price_per_load: string | null }>(
      `SELECT m.code, mvp.vehicle_category, mvp.price_per_load::text
       FROM public.materials m
       JOIN public.material_vehicle_prices mvp ON mvp.material_id = m.id
       WHERE m.code IN ('6X9', 'METAL_GREY')`
    );
    assert.equal(loadPricesPre.rows.length, 4);
    assert.ok(loadPricesPre.rows.every((r) => r.price_per_load === null));

    // Variable material cannot store price_per_load (basis guard trigger)
    await assert.rejects(
      () =>
        appUserPool.query(
          "UPDATE public.material_vehicle_prices SET price_per_load = 100.00 WHERE material_id = $1 AND vehicle_category = 'TRACTOR'",
          [mat34Id]
        ),
      /Variable materials cannot store per-load prices/i
    );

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

  it("2. Fail-closed: blocks uninitialized 6×9 and Metal Grey activation/billing and blocks Cashiers from editing uninitialized fixed load prices", async () => {
    // 2a. Owner CANNOT activate uninitialized Metal Grey or uninitialized 6X9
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

    // 2b. Cashier CANNOT bill uninitialized inactive Metal Grey or 6X9 (even with legacy or LOAD unit)
    for (const matId of [matMetalGreyId, mat6x9Id]) {
      const blockedBill = await fetch(`${baseUrl}/api/invoices`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: cashierCookie,
        },
        body: JSON.stringify({
          customerId,
          vehicleCategory: "TRACTOR",
          items: [{ materialId: matId, quantity: "1.00", pricingUnit: "LOAD" }],
          hasTransport: false,
          transportFee: "0.00",
          initialPaymentAmount: "0.00",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(blockedBill.status, 400);
    }

    // 2c. Cashier CANNOT modify uninitialized 6X9 fixed price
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
        pricingUnit: "LOAD",
        newLoadPrice: "18000.00",
        reason: "Cashier editing before owner initialization",
        expectedVersion: mat6x9.vehiclePrices?.TRACTOR?.version ?? 1,
      }),
    });
    assert.equal(cashierEdit6x9.status, 403);
  });

  it("3. Owner initializes Metal Grey & 6×9 fixed full-load prices; blocks Cashier init, legacy ft3 init fields, duplicate Metal Grey, and whitespace reasons", async () => {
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
          tractorPricePerLoad: "18500.00",
          tipperPricePerLoad: "36000.00",
          reason: "Cashier attempting init",
        }),
      }
    );
    assert.equal(cashierInitRes.status, 403);

    // Rejects legacy ft3 initialization fields
    const legacyInitRes = await fetch(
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
          reason: "Legacy ft3 payload rejected",
        }),
      }
    );
    assert.equal(legacyInitRes.status, 400);

    // Owner initializes Metal Grey full-load rates with explicit activate: true (even if userId spoof sent, session Owner wins)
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
          tractorPricePerLoad: "18500.00",
          tipperPricePerLoad: "36000.00",
          reason: "Initial standing Metal Grey per-load prices approved by Owner",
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
          pricingUnit: string;
          fixedPriceInitialized: boolean;
          fixedPriceInitializedByUserId: string;
          isActive: boolean;
          tractorPricePerLoad: string | null;
          tipperPricePerLoad: string | null;
          tractorPricePerFt3: string | null;
          tipperPricePerFt3: string | null;
        };
      };
    };
    assert.equal(mgInitJson.data.material.pricingType, "FIXED");
    assert.equal(mgInitJson.data.material.pricingUnit, "LOAD");
    assert.equal(mgInitJson.data.material.fixedPriceInitialized, true);
    assert.equal(mgInitJson.data.material.fixedPriceInitializedByUserId, ownerUserId);
    assert.equal(mgInitJson.data.material.isActive, true);
    assert.equal(mgInitJson.data.material.tractorPricePerLoad, "18500.00");
    assert.equal(mgInitJson.data.material.tipperPricePerLoad, "36000.00");
    assert.equal(mgInitJson.data.material.tractorPricePerFt3, null);
    assert.equal(mgInitJson.data.material.tipperPricePerFt3, null);

    // Owner initializes 6X9 full-load rates and activates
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
          tractorPricePerLoad: "18000.00",
          tipperPricePerLoad: "34000.00",
          activate: true,
          reason: "Owner initialization of standing 6x9 fixed full-load prices",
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

  it("4. Permits Cashier permanent fixed per-load price editing with reason, preserves independent Tractor/Tipper rates, keeps variable flow intact, and never recalculates historical invoices", async () => {
    const catRes = await fetch(`${baseUrl}/api/materials?includeInactive=true`, {
      headers: { Cookie: ownerCookie },
    });
    const catJson = (await catRes.json()) as {
      data: {
        materials: Array<{
          id: number;
          tractorPricePerLoad: string | null;
          tipperPricePerLoad: string | null;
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

    // Issue baseline 6X9 TRACTOR 1.00-load invoice at 18000.00 before subsequent rate update
    const hist6x9Res = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        customerId,
        vehicleCategory: "TRACTOR",
        items: [{ materialId: mat6x9Id, quantity: "1.00", pricingUnit: "LOAD" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "5000.00",
        idempotencyKey: randomUUID(),
      }),
    });
    assert.equal(hist6x9Res.status, 201);
    const hist6x9Json = (await hist6x9Res.json()) as {
      data: { invoice: { id: number; grandTotal: string; balanceDue: string } };
    };
    assert.equal(hist6x9Json.data.invoice.grandTotal, "18000.00");
    assert.equal(hist6x9Json.data.invoice.balanceDue, "13000.00");
    seededHistoricalInvoiceId = hist6x9Json.data.invoice.id;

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
        pricingUnit: "LOAD",
        newLoadPrice: "19500.00",
        reason: "   ",
        expectedVersion: mg.vehiclePrices!.TRACTOR!.version,
      }),
    });
    assert.equal(badReasonRes.status, 400);

    // Legacy price edit on FIXED material without pricingUnit: "LOAD" is rejected (400)
    const legacyEditRejected = await fetch(`${baseUrl}/api/materials/${matMetalGreyId}/price`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        vehicleCategory: "TRACTOR",
        newPrice: "19500.00",
        reason: "Missing explicit LOAD pricingUnit should fail",
        expectedVersion: mg.vehiclePrices!.TRACTOR!.version,
      }),
    });
    assert.equal(legacyEditRejected.status, 400);

    // Cashier updates Metal Grey TRACTOR full-load price permanently; TIPPER must stay 36000.00
    const cashierEditMg = await fetch(`${baseUrl}/api/materials/${matMetalGreyId}/price`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        vehicleCategory: "TRACTOR",
        pricingUnit: "LOAD",
        newLoadPrice: "19500.00",
        reason: "Quarry transport surcharge adjustment for Metal Grey Tractor",
        expectedVersion: mg.vehiclePrices!.TRACTOR!.version,
      }),
    });
    assert.equal(cashierEditMg.status, 200);
    const updatedMg = (await cashierEditMg.json()) as {
      data: { material: { tractorPricePerLoad: string; tipperPricePerLoad: string } };
    };
    assert.equal(updatedMg.data.material.tractorPricePerLoad, "19500.00");
    assert.equal(updatedMg.data.material.tipperPricePerLoad, "36000.00");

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
        pricingUnit: "LOAD",
        newLoadPrice: "20000.00",
        reason: "Stale concurrency test",
        expectedVersion: mg.vehiclePrices!.TRACTOR!.version,
      }),
    });
    assert.equal(staleEditRes.status, 409);

    // Issue two consecutive Metal Grey TRACTOR invoices (0.25 and 1.50 loads) -> price persists at 19500.00/Load
    for (const [qty, expectedTotal] of [
      ["0.25", "4875.00"],
      ["1.50", "29250.00"],
    ]) {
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
          items: [{ materialId: matMetalGreyId, quantity: qty, pricingUnit: "LOAD" }],
          hasTransport: false,
          transportFee: "0.00",
          initialPaymentAmount: "0.00",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(invRes.status, 201);
      const j = (await invRes.json()) as {
        data: { invoice: { grandTotal: string; unitSnapshot: string; items: Array<{ unitPrice: string; quantity: string; unitSnapshot: string }> } };
      };
      assert.equal(j.data.invoice.unitSnapshot, "LOAD");
      assert.equal(j.data.invoice.items[0].unitSnapshot, "LOAD");
      assert.equal(j.data.invoice.items[0].quantity, qty);
      assert.equal(j.data.invoice.items[0].unitPrice, "19500.00");
      assert.equal(j.data.invoice.grandTotal, expectedTotal);
    }

    // Issue Metal Grey TIPPER invoice -> still uses independent 36000.00/Load (0.50 load = 18000.00)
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
        items: [{ materialId: matMetalGreyId, quantity: "0.50", pricingUnit: "LOAD" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "0.00",
        idempotencyKey: randomUUID(),
      }),
    });
    assert.equal(tipperInvRes.status, 201);
    const tipperJson = (await tipperInvRes.json()) as {
      data: { invoice: { grandTotal: string; items: Array<{ unitPrice: string; unitSnapshot: string }> } };
    };
    assert.equal(tipperJson.data.invoice.items[0].unitPrice, "36000.00");
    assert.equal(tipperJson.data.invoice.items[0].unitSnapshot, "LOAD");
    assert.equal(tipperJson.data.invoice.grandTotal, "18000.00");

    // Update initialized 6X9 load price to 19000.00 -> previously issued 6X9 invoice remains 18000.00 / 18000.00!
    const edit6x9Res = await fetch(`${baseUrl}/api/materials/${mat6x9Id}/price`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        vehicleCategory: "TRACTOR",
        pricingUnit: "LOAD",
        newLoadPrice: "19000.00",
        reason: "Updated standing 6x9 per-load rate after crusher overhaul",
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
          items: Array<{ unitPrice: string; unitSnapshot: string }>;
        };
      };
    };
    assert.equal(oldInv.data.invoice.items[0].unitPrice, "18000.00");
    assert.equal(oldInv.data.invoice.items[0].unitSnapshot, "LOAD");
    assert.equal(oldInv.data.invoice.grandTotal, "18000.00");
    assert.equal(oldInv.data.invoice.balanceDue, "13000.00");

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
          tractorPricePerLoad: "18000.00",
          tipperPricePerLoad: "34000.00",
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

    const afterRbVp = await adminPool.query<{ price_per_load: string | null }>(
      "SELECT price_per_load::text AS price_per_load FROM public.material_vehicle_prices WHERE material_id = $1",
      [rbMatId]
    );
    assert.ok(afterRbVp.rows.every((r) => r.price_per_load === null));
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
          tractorPricePerLoad: "18000.00",
          tipperPricePerLoad: "34000.00",
          reason: "Initialize prices while keeping material inactive",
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

    // Verify Owner price-history contains authenticated Cashier actor, oldPrice, newPrice, pricingUnit=LOAD, reason, vehicleCategory, timestamp
    const histRes = await fetch(
      `${baseUrl}/api/materials/price-history?materialId=${matMetalGreyId}&vehicleCategory=TRACTOR`,
      { headers: { Cookie: ownerCookie } }
    );
    assert.equal(histRes.status, 200);
    const histJson = (await histRes.json()) as {
      data: {
        history: Array<{
          vehicleCategory: string;
          pricingUnit: string;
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
      (h) => h.changedByUserId === cashierUserId && h.newPrice === "19500.00"
    );
    assert.ok(cashierEditEntry, "Owner price-history must contain Cashier Tractor load update entry");
    assert.equal(cashierEditEntry.pricingUnit, "LOAD");
    assert.equal(cashierEditEntry.oldPrice, "18500.00");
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
          tractorPricePerLoad: "18500.00",
          tipperPricePerLoad: "36000.00",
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
          tractorPricePerLoad: "18500.00",
          tipperPricePerLoad: "36000.00",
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
    const ownedDbNames = new Set<string>();
    const lockDbName = `npr_lock_test_${randomUUID().slice(0, 8).toLowerCase()}`;
    const lockDbUrlObj = new URL(TEST_URL);
    lockDbUrlObj.pathname = `/${lockDbName}`;
    const lockDb = parseApprovedDisposableTestDatabaseUrl(
      lockDbUrlObj.toString(),
      { envVarName: "LOCK_TEST_DATABASE_URL" }
    );

    await createOwnedDisposableTestDatabase(
      adminPool,
      lockDb.databaseName,
      TEST_DB.databaseName,
      ownedDbNames
    );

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

      // Retry after lock release -> 018, 019, 020, and 021 succeed cleanly
      await runMigrations({
        env: {
          MIGRATION_DATABASE_URL: lockDb.url,
          MIGRATION_LOCK_TIMEOUT_MS: "2000",
          MIGRATION_STATEMENT_TIMEOUT_MS: "10000",
        },
        verbose: false,
      });

      const expectedMigrationNames = fs
        .readdirSync(
          path.resolve(
            path.dirname(fileURLToPath(import.meta.url)),
            "../../../database/migrations"
          )
        )
        .filter((f) => f.endsWith(".sql"))
        .sort()
        .map((f) => f.replace(/\.sql$/, ""));

      const afterRetryMigs = await lockPool.query<{ name: string }>(
        "SELECT name FROM public.pgmigrations ORDER BY id"
      );
      assert.equal(afterRetryMigs.rows.length, expectedMigrationNames.length);
      assert.deepEqual(
        afterRetryMigs.rows.map((r) => r.name),
        expectedMigrationNames
      );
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
      await dropOwnedDisposableTestDatabase(
        adminPool,
        lockDb.databaseName,
        TEST_DB.databaseName,
        ownedDbNames
      );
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

  it("8. Verifies 016 -> 021 upgrade, 5-migration atomic rollback, historical remarks, 6X9 reset & rates preservation, and NULL variable catalog preservation", async () => {
    const ownedDbNames = new Set<string>();
    const upgDbName = `npr_upgrade016_test_${randomUUID().slice(0, 8).toLowerCase()}`;
    const upgDbUrlObj = new URL(TEST_URL);
    upgDbUrlObj.pathname = `/${upgDbName}`;
    const upgDb = parseApprovedDisposableTestDatabaseUrl(
      upgDbUrlObj.toString(),
      { envVarName: "UPGRADE016_TEST_DATABASE_URL" }
    );

    await createOwnedDisposableTestDatabase(
      adminPool,
      upgDb.databaseName,
      TEST_DB.databaseName,
      ownedDbNames
    );

    const upgPool = new Pool({ connectionString: upgDb.url, max: 4 });
    const appPassword =
      process.env.TEST_APP_USER_PASSWORD || "test_only_app_password_2b2";
    const upgAppUrlObj = new URL(upgDb.url);
    upgAppUrlObj.username = "npr_app_user";
    upgAppUrlObj.password = appPassword;
    let upgAppPool: pg.Pool | null = null;
    let upgServer: Server | null = null;

    try {
      await assertConnectedToApprovedDisposableTestDatabase(
        upgPool,
        upgDb.databaseName
      );

      // Apply exact observed production baseline: 001-016
      await runMigrations({
        env: { MIGRATION_DATABASE_URL: upgDb.url },
        count: 16,
        verbose: false,
      });

      const applied16 = await upgPool.query<{ name: string }>(
        "SELECT name FROM public.pgmigrations ORDER BY id"
      );
      assert.equal(applied16.rows.length, 16);
      assert.equal(applied16.rows[15].name, "016_cash_change");

      // Configure representative production-like 016 catalog & synthetic financial baseline:
      // 6X9 id=3 active (123.07 / 90.00); 2X2 NULL/NULL, SUBBASE TRACTOR=NULL, QUARRY_MUCK TRACTOR=NULL
      const hash = await hashPassword(pwd);
      const uRes = await upgPool.query<{ id: string; role: string }>(
        `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
         VALUES ($1, $2, 'Upgrade Test Owner', 'OWNER', true),
                ($3, $2, 'Upgrade Test Cashier', 'CASHIER', true)
         RETURNING id, role`,
        [`upg_owner_${suffix.toLowerCase()}`, hash, `upg_cashier_${suffix.toLowerCase()}`]
      );
      const upgOwnerId = uRes.rows.find((r) => r.role === "OWNER")!.id;
      const upgCashierId = uRes.rows.find((r) => r.role === "CASHIER")!.id;

      await upgPool.query("UPDATE public.materials SET is_active = true");
      await upgPool.query(
        `UPDATE public.materials
         SET current_unit_price = 9000.00, is_active = true
         WHERE UPPER(TRIM(code)) = '6X9'`
      );
      const pre6x9 = await upgPool.query<{ id: number; code: string; is_active: boolean; version: number }>(
        "SELECT id, code, is_active, version FROM public.materials WHERE UPPER(TRIM(code)) = '6X9'"
      );
      assert.equal(pre6x9.rows.length, 1);
      const id6x9 = pre6x9.rows[0].id;
      await upgPool.query(
        `UPDATE public.material_vehicle_prices
         SET price_per_ft3 = CASE vehicle_category WHEN 'TRACTOR' THEN 123.07 ELSE 90.00 END
         WHERE material_id = $1`,
        [id6x9]
      );
      // Populate positive baseline vehicle prices across catalog first, then set NULL vehicle prices
      // matching observed production catalog (2X2 NULL/NULL, SUBBASE TRACTOR=NULL, QUARRY_MUCK TRACTOR=NULL)
      await upgPool.query(
        `UPDATE public.material_vehicle_prices mvp
         SET price_per_ft3 = CASE mvp.vehicle_category WHEN 'TRACTOR' THEN 200.00 ELSE 190.00 END
         FROM public.materials m
         WHERE mvp.material_id = m.id
           AND UPPER(TRIM(m.code)) <> '6X9'`
      );
      await upgPool.query(
        `UPDATE public.material_vehicle_prices mvp
         SET price_per_ft3 = NULL
         FROM public.materials m
         WHERE mvp.material_id = m.id
           AND (
             m.code = '2X2'
             OR (m.code IN ('SUBBASE', 'QUARRY_MUCK') AND mvp.vehicle_category = 'TRACTOR')
           )`
      );

      const custRes = await upgPool.query<{ id: string }>(
        `INSERT INTO public.customers (name, phone, location)
         VALUES ('Upgrade 016 Customer', '0772223344', 'Polonnaruwa Site')
         RETURNING id`
      );
      const upgCustomerId = Number(custRes.rows[0].id);

      // Seed synthetic 016 invoice, items, payment, worker advance, expense, and audit record
      const seedTx = await upgPool.connect();
      let histInvId = "";
      try {
        await seedTx.query("BEGIN");
        const invRow = await seedTx.query<{ id: string }>(
          `INSERT INTO public.invoices (
             invoice_number, customer_id, customer_name_snapshot, customer_phone_snapshot,
             customer_location_snapshot, status, subtotal, has_transport, transport_fee,
             grand_total, issued_by_user_id, vehicle_category, unit_snapshot
           ) VALUES (
             'NPR-INV-016-SYNTH', $1, 'Upgrade 016 Customer', '0772223344',
             'Polonnaruwa Site', 'DRAFT', 0.00, false, 0.00,
             0.00, $2, 'TRACTOR', 'ft³'
           )
           RETURNING id`,
          [upgCustomerId, upgCashierId]
        );
        histInvId = invRow.rows[0].id;
        await seedTx.query(
          `INSERT INTO public.invoice_items (
             invoice_id, material_id, material_name_snapshot, quantity, unit_price, line_total, vehicle_category_snapshot, unit_snapshot
           ) VALUES ($1, $2, '6×9 (Aggregate)', 2.000, 123.07, ROUND(2.000 * 123.07, 2), 'TRACTOR', 'ft³')`,
          [histInvId, id6x9]
        );
        await seedTx.query(
          `UPDATE public.invoices
           SET subtotal = 246.14, grand_total = 246.14, status = 'ISSUED', issued_at = NOW()
           WHERE id = $1`,
          [histInvId]
        );
        await seedTx.query(
          `INSERT INTO public.payments (invoice_id, cashier_user_id, amount, idempotency_key)
           VALUES ($1, $2, 100.00, $3)`,
          [histInvId, upgCashierId, randomUUID()]
        );
        await seedTx.query("COMMIT");
      } catch (e) {
        await seedTx.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        seedTx.release();
      }

      const wRes = await upgPool.query<{ id: string }>(
        `INSERT INTO public.workers (worker_code, full_name, designation, created_by_user_id)
         VALUES ('W-UPG-1', 'Upgrade Synthetic Worker', 'Operator', $1) RETURNING id`,
        [upgOwnerId]
      );
      await upgPool.query(
        `INSERT INTO public.worker_advances (worker_id, advance_date, amount, reason, authorized_by_owner_id, idempotency_key)
         VALUES ($1, CURRENT_DATE, 14500.00, 'Synthetic 016 pre-upgrade advance', $2, $3)`,
        [Number(wRes.rows[0].id), upgOwnerId, randomUUID()]
      );
      await upgPool.query(
        `INSERT INTO public.operational_expenses (expense_date, category, description, amount, recorded_by_owner_id, idempotency_key)
         VALUES (CURRENT_DATE, 'DIESEL', 'Synthetic 016 fuel bill', 87535.00, $1, $2)`,
        [upgOwnerId, randomUUID()]
      );
      await upgPool.query(
        `INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
         VALUES ($1, 'LOGIN_SUCCESS', 'USER', $2, '{"synthetic":true}'::jsonb, '127.0.0.1')`,
        [upgOwnerId, upgOwnerId]
      );

      // Snapshot pre-017 financial & catalog state
      const snapLedgerPre = await upgPool.query(
        "SELECT invoice_id::text, invoice_number, effective_grand_total::text, effective_paid::text, balance_due::text FROM public.invoice_ledger_view WHERE invoice_id = $1",
        [histInvId]
      );
      const snap6x9Pre = await upgPool.query(
        "SELECT m.id, m.is_active, m.version, mvp.vehicle_category, mvp.price_per_ft3::text FROM public.materials m JOIN public.material_vehicle_prices mvp ON mvp.material_id=m.id WHERE m.id=$1 ORDER BY mvp.vehicle_category",
        [id6x9]
      );
      const snapNullsPre = await upgPool.query(
        `SELECT m.code, mvp.vehicle_category, mvp.price_per_ft3::text
         FROM public.materials m
         JOIN public.material_vehicle_prices mvp ON mvp.material_id = m.id
         WHERE mvp.price_per_ft3 IS NULL
         ORDER BY m.code, mvp.vehicle_category`
      );
      assert.equal(snapNullsPre.rows.length, 4);
      const snapTotalsPre = await upgPool.query(`
        SELECT
          (SELECT COUNT(*)::text FROM public.customers) AS customers_cnt,
          (SELECT COALESCE(SUM(amount), 0)::text FROM public.worker_advances) AS advances_sum,
          (SELECT COALESCE(SUM(amount), 0)::text FROM public.operational_expenses) AS expenses_sum,
          (SELECT COUNT(*)::text FROM public.audit_logs) AS audit_cnt
      `);

      // R01 Doc compatibility proof: Step 5 production snapshot SQL must execute cleanly on 016 baseline and populate all 40 reconciliation fields
      const step5PreRes = await upgPool.query<{ snap: Record<string, unknown> }>(`
        SELECT json_build_object(
          'publicTables', (SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public'),
          'appliedMigrations', (SELECT COUNT(*) FROM public.pgmigrations),
          'latestMigration', (SELECT name FROM public.pgmigrations ORDER BY id DESC LIMIT 1),
          'issuedInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'ISSUED'),
          'draftInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'DRAFT'),
          'cancelledInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'CANCELLED'),
          'issuedGrandTotalSum', (SELECT COALESCE(SUM(grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoices WHERE status = 'ISSUED'),
          'cancelledGrandTotalSum', (SELECT COALESCE(SUM(grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoices WHERE status = 'CANCELLED'),
          'ledgerIssuedCount', (SELECT COUNT(*) FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'effectiveGrandTotal', (SELECT COALESCE(SUM(effective_grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'totalCredited', (SELECT COALESCE(SUM(total_credited), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'effectivePaid', (SELECT COALESCE(SUM(effective_paid), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'balanceDue', (SELECT COALESCE(SUM(balance_due), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'refundDueToCustomer', (SELECT COALESCE(SUM(refund_due_to_customer), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'paymentsCount', (SELECT COUNT(*) FROM public.payments),
          'paymentsSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.payments),
          'paymentAdjustmentsCount', (SELECT COUNT(*) FROM public.payment_adjustments),
          'paymentAdjustmentsSum', (SELECT COALESCE(SUM(adjustment_amount), 0.00)::NUMERIC(12,2)::text FROM public.payment_adjustments),
          'creditNotesCount', (SELECT COUNT(*) FROM public.credit_notes),
          'creditNotesSum', (SELECT COALESCE(SUM(credit_amount), 0.00)::NUMERIC(12,2)::text FROM public.credit_notes),
          'customersCount', (SELECT COUNT(*) FROM public.customers),
          'payrollPeriodsCount', (SELECT COUNT(*) FROM public.payroll_periods),
          'payrollEntriesCount', (SELECT COUNT(*) FROM public.payroll_entries),
          'payrollGrossPaySum', (SELECT COALESCE(SUM(gross_pay), 0.00)::NUMERIC(12,2)::text FROM public.payroll_entries),
          'payrollNetPayableSum', (SELECT COALESCE(SUM(net_payable), 0.00)::NUMERIC(12,2)::text FROM public.payroll_entries),
          'salaryPaymentsCount', (SELECT COUNT(*) FROM public.salary_payments),
          'salaryPaymentsSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.salary_payments),
          'salaryAdjustmentsCount', (SELECT COUNT(*) FROM public.salary_payment_adjustments),
          'salaryAdjustmentsDeltaSum', (SELECT COALESCE(SUM(adjustment_delta), 0.00)::NUMERIC(12,2)::text FROM public.salary_payment_adjustments),
          'workerAdvancesCount', (SELECT COUNT(*) FROM public.worker_advances),
          'workerAdvancesSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.worker_advances),
          'operationalExpensesCount', (SELECT COUNT(*) FROM public.operational_expenses),
          'operationalExpensesSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.operational_expenses),
          'materialsCount', (SELECT COUNT(*) FROM public.materials),
          'activeMaterialsCount', (SELECT COUNT(*) FROM public.materials WHERE is_active = true),
          'inactiveMaterialsCount', (SELECT COUNT(*) FROM public.materials WHERE is_active = false),
          'canonical6x9', (
            SELECT json_agg(json_build_object(
              'id', m.id, 'code', m.code, 'isActive', m.is_active, 'version', m.version,
              'currentUnitPrice', m.current_unit_price::NUMERIC(12,2)::text,
              'vehicleCategory', mvp.vehicle_category, 'pricePerFt3', mvp.price_per_ft3::NUMERIC(12,2)::text
            ) ORDER BY mvp.vehicle_category)
            FROM public.materials m
            LEFT JOIN public.material_vehicle_prices mvp ON mvp.material_id = m.id
            WHERE UPPER(TRIM(m.code)) = '6X9'
          ),
          'materialPriceHistoryCount', (SELECT COUNT(*) FROM public.material_price_history),
          'materialVehiclePriceHistoryCount', (SELECT COUNT(*) FROM public.material_vehicle_price_history),
          'auditLogsCount', (SELECT COUNT(*) FROM public.audit_logs)
        ) AS snap
      `);
      const snap016 = step5PreRes.rows[0].snap;
      assert.equal(Object.keys(snap016).length, 40);
      assert.equal(snap016.latestMigration, "016_cash_change");
      assert.equal(snap016.appliedMigrations, 16);
      assert.equal(snap016.issuedGrandTotalSum, "246.14");
      assert.equal(snap016.paymentsSum, "100.00");
      assert.equal((snap016.canonical6x9 as unknown[]).length, 2);

      // Simulate failure across ALL 4 pending migrations (017 -> 018 -> 019 -> 020):
      // Locking public.materials lets 017 (ALTER invoices) & 018 (GRANT materials) execute inside the TX, then 019 (ALTER materials) hits lock_timeout -> ENTIRE 4-migration batch must roll back!
      const blocker = await upgPool.connect();
      let blockerTx = false;
      try {
        await blocker.query("BEGIN");
        blockerTx = true;
        await blocker.query("LOCK TABLE public.materials IN ACCESS SHARE MODE");

        let err4: { code?: string } | undefined;
        try {
          await runMigrations({
            env: {
              MIGRATION_DATABASE_URL: upgDb.url,
              MIGRATION_LOCK_TIMEOUT_MS: "250",
              MIGRATION_STATEMENT_TIMEOUT_MS: "1000",
            },
            verbose: false,
          });
        } catch (e) {
          err4 = e as { code?: string };
        }
        assert.equal(err4?.code, "55P03");
        await blocker.query("ROLLBACK");
        blockerTx = false;
      } finally {
        if (blockerTx) await blocker.query("ROLLBACK").catch(() => {});
        blocker.release();
      }

      // Assert ZERO partial 017-020 artifacts
      const postFail4Migs = await upgPool.query<{ name: string }>(
        "SELECT name FROM public.pgmigrations ORDER BY id"
      );
      assert.equal(postFail4Migs.rows.length, 16);
      const invRemarksColPostFail = await upgPool.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='invoices' AND column_name='invoice_remarks'"
      );
      assert.equal(invRemarksColPostFail.rows.length, 0, "017 invoice_remarks must roll back cleanly across the 4-migration batch");
      const pricingTypeColPostFail = await upgPool.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='materials' AND column_name='pricing_type'"
      );
      assert.equal(pricingTypeColPostFail.rows.length, 0);

      // Recovery: apply 017 -> 018 -> 019 -> 020 cleanly
      await runMigrations({
        env: {
          MIGRATION_DATABASE_URL: upgDb.url,
          MIGRATION_LOCK_TIMEOUT_MS: "2000",
          MIGRATION_STATEMENT_TIMEOUT_MS: "15000",
        },
        verbose: false,
      });
      execFileSync(
        resolvePsqlExecutable(),
        [
          "-h", upgDb.host,
          "-p", String(upgDb.port),
          "-U", upgDb.username,
          "-d", upgDb.databaseName,
          "-v", "ON_ERROR_STOP=1",
          "-f", path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../database/scripts/apply_runtime_role_policies.sql"),
        ],
        { stdio: "pipe", shell: false, env: { ...process.env, PGPASSWORD: upgDb.password } }
      );

      const expectedMigrationNames = fs
        .readdirSync(
          path.resolve(
            path.dirname(fileURLToPath(import.meta.url)),
            "../../../database/migrations"
          )
        )
        .filter((f) => f.endsWith(".sql"))
        .sort()
        .map((f) => f.replace(/\.sql$/, ""));

      const postUpgMigs = await upgPool.query<{ name: string }>(
        "SELECT name FROM public.pgmigrations ORDER BY id"
      );
      assert.equal(postUpgMigs.rows.length, expectedMigrationNames.length);
      assert.deepEqual(
        postUpgMigs.rows.slice(16).map((r) => r.name),
        expectedMigrationNames.slice(16)
      );

      // Historical 016 invoice keeps invoice_remarks = NULL & identical totals
      const postLedger = await upgPool.query<{
        invoice_id: string;
        invoice_number: string;
        effective_grand_total: string;
        effective_paid: string;
        balance_due: string;
        invoice_remarks: string | null;
      }>(
        "SELECT invoice_id::text, invoice_number, effective_grand_total::text, effective_paid::text, balance_due::text, invoice_remarks FROM public.invoice_ledger_view WHERE invoice_id = $1",
        [histInvId]
      );
      assert.equal(postLedger.rows[0].invoice_remarks, null);
      assert.deepEqual(
        {
          invoice_id: postLedger.rows[0].invoice_id,
          invoice_number: postLedger.rows[0].invoice_number,
          effective_grand_total: postLedger.rows[0].effective_grand_total,
          effective_paid: postLedger.rows[0].effective_paid,
          balance_due: postLedger.rows[0].balance_due,
        },
        snapLedgerPre.rows[0]
      );

      // 6X9 preserves historical id, current_unit_price, and price_per_ft3; 021 fail-closed resets is_active=false, fixed_price_initialized=false, price_per_load=NULL
      const post6x9 = await upgPool.query(
        "SELECT m.id, m.is_active, m.version, mvp.vehicle_category, mvp.price_per_ft3::text, mvp.price_per_load::text FROM public.materials m JOIN public.material_vehicle_prices mvp ON mvp.material_id=m.id WHERE m.id=$1 ORDER BY mvp.vehicle_category",
        [id6x9]
      );
      assert.equal(post6x9.rows.length, 2);
      assert.deepEqual(
        post6x9.rows.map((r: any) => ({ vehicle_category: r.vehicle_category, price_per_ft3: r.price_per_ft3, price_per_load: r.price_per_load })),
        snap6x9Pre.rows.map((r: any) => ({ vehicle_category: r.vehicle_category, price_per_ft3: r.price_per_ft3, price_per_load: null }))
      );
      const post6x9Fixed = await upgPool.query<{ pricing_type: string; fixed_price_initialized: boolean; is_active: boolean }>(
        "SELECT pricing_type, fixed_price_initialized, is_active FROM public.materials WHERE id = $1",
        [id6x9]
      );
      assert.equal(post6x9Fixed.rows[0].pricing_type, "FIXED");
      assert.equal(post6x9Fixed.rows[0].fixed_price_initialized, false);
      assert.equal(post6x9Fixed.rows[0].is_active, false);

      const postNullsVar = await upgPool.query<{ code: string; vehicle_category: string; price_per_ft3: string | null; pricing_type: string }>(
        `SELECT m.code, mvp.vehicle_category, mvp.price_per_ft3::text, m.pricing_type
         FROM public.materials m
         JOIN public.material_vehicle_prices mvp ON mvp.material_id = m.id
         WHERE mvp.price_per_ft3 IS NULL AND m.code <> 'METAL_GREY'
         ORDER BY m.code, mvp.vehicle_category`
      );
      assert.deepEqual(
        postNullsVar.rows.map((r) => ({ code: r.code, vehicle_category: r.vehicle_category, price_per_ft3: r.price_per_ft3 })),
        snapNullsPre.rows
      );
      assert.ok(postNullsVar.rows.every((r) => r.pricing_type === "VARIABLE"));

      const snapTotalsPost = await upgPool.query(`
        SELECT
          (SELECT COUNT(*)::text FROM public.customers) AS customers_cnt,
          (SELECT COALESCE(SUM(amount), 0)::text FROM public.worker_advances) AS advances_sum,
          (SELECT COALESCE(SUM(amount), 0)::text FROM public.operational_expenses) AS expenses_sum,
          (SELECT COUNT(*)::text FROM public.audit_logs) AS audit_cnt
      `);
      assert.deepEqual(snapTotalsPost.rows[0], snapTotalsPre.rows[0]);

      // App compatibility against 016 -> 021 upgraded DB with npr_app_user
      upgAppPool = new Pool({ connectionString: upgAppUrlObj.toString(), max: 4 });
      const upgApp = createApp({ pool: upgAppPool, securityConfig: buildConfig() });
      upgServer = await new Promise<Server>((resolve) => {
        const s = upgApp.listen(0, "127.0.0.1", () => resolve(s));
      });
      const upgBase = `http://127.0.0.1:${(upgServer.address() as AddressInfo).port}`;
      const cLogin = await fetch(`${upgBase}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", "X-Forwarded-For": "198.51.100.77" },
        body: JSON.stringify({ username: `upg_cashier_${suffix.toLowerCase()}`, password: pwd }),
      });
      assert.equal(cLogin.status, 200);
      const upgCashierCookie = extractCookie(cLogin.headers.get("set-cookie"));

      const oLogin = await fetch(`${upgBase}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", "X-Forwarded-For": "198.51.100.78" },
        body: JSON.stringify({ username: `upg_owner_${suffix.toLowerCase()}`, password: pwd }),
      });
      assert.equal(oLogin.status, 200);
      const upgOwnerCookie = extractCookie(oLogin.headers.get("set-cookie"));

      // Uninitialized fail-closed 6X9 must reject invoicing until Owner configures full-load prices
      const blocked6x9Pre = await fetch(`${upgBase}/api/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: upgCashierCookie },
        body: JSON.stringify({
          customerId: upgCustomerId,
          vehicleCategory: "TRACTOR",
          items: [{ materialId: id6x9, quantity: "1.00", pricingUnit: "LOAD" }],
          hasTransport: false,
          transportFee: "0.00",
          initialPaymentAmount: "0.00",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(blocked6x9Pre.status, 400);

      // Owner initializes 6X9 load prices on upgraded DB, then invoicing with 017 remarks succeeds
      const upgInit6x9 = await fetch(`${upgBase}/api/materials/${id6x9}/initialize-fixed-price`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: upgOwnerCookie },
        body: JSON.stringify({
          tractorPricePerLoad: "18000.00",
          tipperPricePerLoad: "34000.00",
          activate: true,
          reason: "Owner sets 6x9 per-load prices post 016->021 upgrade",
        }),
      });
      assert.equal(upgInit6x9.status, 200);

      const upgInvRes = await fetch(`${upgBase}/api/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: upgCashierCookie },
        body: JSON.stringify({
          customerId: upgCustomerId,
          vehicleCategory: "TRACTOR",
          items: [{ materialId: id6x9, quantity: "0.25", pricingUnit: "LOAD" }],
          hasTransport: false,
          transportFee: "0.00",
          initialPaymentAmount: "50.00",
          invoiceRemarks: "Post 016->021 upgrade remark check",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(upgInvRes.status, 201);
      const upgInvJson = (await upgInvRes.json()) as any;
      assert.equal(upgInvJson.data.invoice.grandTotal, "4500.00");
      assert.equal(upgInvJson.data.invoice.unitSnapshot, "LOAD");
      assert.equal(upgInvJson.data.invoice.invoiceRemarks, "Post 016->021 upgrade remark check");

      // NULL TRACTOR price on SUBBASE rejects cleanly without crashing
      const subbaseMat = (await upgPool.query<{ id: number }>("SELECT id FROM public.materials WHERE code = 'SUBBASE'")).rows[0];
      const nullVehInv = await fetch(`${upgBase}/api/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: upgCashierCookie },
        body: JSON.stringify({
          customerId: upgCustomerId,
          vehicleCategory: "TRACTOR",
          items: [{ materialId: subbaseMat.id, quantity: "1.000" }],
          hasTransport: false,
          transportFee: "0.00",
          initialPaymentAmount: "0.00",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(nullVehInv.status, 400);
    } finally {
      if (upgServer) await new Promise<void>((r) => upgServer!.close(() => r()));
      if (upgAppPool) await upgAppPool.end();
      await upgPool.end();
      await dropOwnedDisposableTestDatabase(
        adminPool,
        upgDb.databaseName,
        TEST_DB.databaseName,
        ownedDbNames
      );
    }
  });

  it("9. Verifies backup/restore scripts on synthetic PG17 data: strict rehearsal separation, ACLs, libpq override guards, manifest integrity, atomic rollback, and financial reconciliation", async () => {
    if (process.platform !== "win32") {
      throw new Error("Backup/restore PowerShell verification requires Windows PowerShell in this environment.");
    }

    const ownedDbNames = new Set<string>();
    const ownedRoles = new Set<string>();

    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
    const backupScript = path.join(repoRoot, "scripts/database/backup-supabase.ps1");
    const restoreScript = path.join(repoRoot, "scripts/database/restore-rehearsal.ps1");

    const psqlExe = resolvePostgresToolExecutable("psql", "PSQL_PATH");
    const pgDumpExe = resolvePostgresToolExecutable("pg_dump", "PG_DUMP_PATH");
    const pgRestoreExe = resolvePostgresToolExecutable("pg_restore", "PG_RESTORE_PATH");

    const extBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), "npr_synth_backups_"));
    const tampeDir = fs.mkdtempSync(path.join(os.tmpdir(), "npr_synth_tamper_"));
    const specialRole = `synth_bak_role_${randomUUID().slice(0, 8).toLowerCase()}`;
    const rawSpecialPwd = "Syn$h!@p#&2026";
    const encodedSpecialPwd = encodeURIComponent(rawSpecialPwd);
    const synthRehearsalDbName = `npr_synth_rehearsal_${randomUUID().slice(0, 8).toLowerCase()}`;
    const badAtomicSrcDbName = `npr_synth_rehearsal_${randomUUID().slice(0, 8).toLowerCase()}`;
    const badAtomicDstDbName = `npr_synth_rehearsal_${randomUUID().slice(0, 8).toLowerCase()}`;

    await createOwnedDisposableTestRole(
      adminPool,
      specialRole,
      rawSpecialPwd,
      TEST_DB.databaseName,
      ownedRoles
    );

    const backupUrlObj = new URL(TEST_URL);
    backupUrlObj.username = specialRole;
    backupUrlObj.password = encodedSpecialPwd;
    const backupUrlWithSpecialChars = backupUrlObj.toString();

    const synthRehearsalUrlObj = new URL(TEST_URL);
    synthRehearsalUrlObj.pathname = `/${synthRehearsalDbName}`;
    const synthRehearsalUrl = synthRehearsalUrlObj.toString();

    const prodRehearsalUrlObj = new URL(TEST_URL);
    prodRehearsalUrlObj.pathname = `/${PRODUCTION_RESTORE_REHEARSAL_DB_NAME}`;
    const prodRehearsalUrl = prodRehearsalUrlObj.toString();

    const repoUnsafeOut = path.join(repoRoot, "backups");
    const repoSubdirJunction = path.join(os.tmpdir(), `npr_junc_${randomUUID().slice(0, 8)}`);
    const preexistingDbName = `npr_synth_rehearsal_${randomUUID().slice(0, 8).toLowerCase()}`;
    const preexistingRole = `synth_bak_role_${randomUUID().slice(0, 8).toLowerCase()}`;
    let createdPreexistingDbFixture = false;
    let createdPreexistingRoleFixture = false;

    try {
      // R02 Real PostgreSQL 17 regression: pre-existing unowned DB & role remain untouched after creation attempts & refused drops
      await assertConnectedToApprovedDisposableTestDatabase(
        adminPool,
        TEST_DB.databaseName
      );
      await adminPool.query(`CREATE DATABASE "${preexistingDbName}"`);
      createdPreexistingDbFixture = true;
      const preExistDbUrlObj = new URL(TEST_URL);
      preExistDbUrlObj.pathname = `/${preexistingDbName}`;
      const preExistPool = new Pool({ connectionString: preExistDbUrlObj.toString(), max: 2 });
      try {
        await preExistPool.query("CREATE TABLE public.sentinel (v TEXT NOT NULL)");
        await preExistPool.query("INSERT INTO public.sentinel (v) VALUES ('must_survive')");
      } finally {
        await preExistPool.end();
      }
      await adminPool.query(`CREATE ROLE "${preexistingRole}" NOLOGIN`);
      createdPreexistingRoleFixture = true;

      await assert.rejects(
        () =>
          createOwnedDisposableTestDatabase(
            adminPool,
            preexistingDbName,
            TEST_DB.databaseName,
            ownedDbNames
          ),
        /already exists/
      );
      assert.equal(ownedDbNames.has(preexistingDbName), false);
      await assert.rejects(
        () =>
          dropOwnedDisposableTestDatabase(
            adminPool,
            preexistingDbName,
            TEST_DB.databaseName,
            ownedDbNames
          ),
        /not owned by this test execution/
      );
      const verifySentinelPool = new Pool({ connectionString: preExistDbUrlObj.toString(), max: 2 });
      try {
        const survRes = await verifySentinelPool.query<{ v: string }>("SELECT v FROM public.sentinel");
        assert.equal(survRes.rows[0]?.v, "must_survive");
      } finally {
        await verifySentinelPool.end();
      }

      await assert.rejects(
        () =>
          createOwnedDisposableTestRole(
            adminPool,
            preexistingRole,
            rawSpecialPwd,
            TEST_DB.databaseName,
            ownedRoles
          ),
        /already exists/
      );
      assert.equal(ownedRoles.has(preexistingRole), false);
      await assert.rejects(
        () =>
          dropOwnedDisposableTestRole(
            adminPool,
            preexistingRole,
            TEST_DB.databaseName,
            ownedRoles
          ),
        /not owned by this test execution/
      );
      const roleCheckRes = await adminPool.query<{ rolcanlogin: boolean }>(
        "SELECT rolcanlogin FROM pg_roles WHERE rolname = $1",
        [preexistingRole]
      );
      assert.equal(roleCheckRes.rows.length, 1);
      assert.equal(roleCheckRes.rows[0].rolcanlogin, false);

      // F08 Isolation proofs: automated helpers permanently refuse production rehearsal DB and unowned DBs
      assert.throws(
        () => parseApprovedDisposableTestDatabaseUrl(prodRehearsalUrl),
        /SAFETY ABORT/
      );
      await assert.rejects(
        () =>
          dropOwnedDisposableTestDatabase(
            adminPool,
            PRODUCTION_RESTORE_REHEARSAL_DB_NAME,
            TEST_DB.databaseName,
            ownedDbNames
          ),
        /SAFETY ABORT/
      );
      await assert.rejects(
        () =>
          dropOwnedDisposableTestDatabase(
            adminPool,
            "npr_lock_test_db",
            TEST_DB.databaseName,
            ownedDbNames
          ),
        /not owned by this test execution/
      );

      // F01 Backup repository & junction/symlink bypass rejections
      assert.throws(() => {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", backupScript,
            "-DatabaseUrl", backupUrlWithSpecialChars,
            "-OutputDir", repoUnsafeOut,
            "-PgDumpPath", pgDumpExe,
            "-PgRestorePath", pgRestoreExe,
          ],
          { stdio: "pipe", shell: false }
        );
      });

      const repoDocsPath = path.join(repoRoot, "docs");
      execFileSync("cmd.exe", ["/c", "mklink", "/J", repoSubdirJunction, repoDocsPath], { stdio: "pipe" });
      assert.throws(() => {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", backupScript,
            "-DatabaseUrl", backupUrlWithSpecialChars,
            "-OutputDir", repoSubdirJunction,
            "-PgDumpPath", pgDumpExe,
            "-PgRestorePath", pgRestoreExe,
          ],
          { stdio: "pipe", shell: false }
        );
      });

      // F01 Permission failure handling: failing icacls aborts loudly with zero partial archive/manifest left
      const failIcaclsDir = fs.mkdtempSync(path.join(os.tmpdir(), "npr_fail_acl_out_"));
      const failIcaclsCmd = path.join(tampeDir, "fail_icacls.cmd");
      fs.writeFileSync(failIcaclsCmd, "@echo off\r\nexit /b 5\r\n", "ascii");
      try {
        assert.throws(() => {
          execFileSync(
            "powershell.exe",
            [
              "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", backupScript,
              "-DatabaseUrl", backupUrlWithSpecialChars,
              "-OutputDir", failIcaclsDir,
              "-PgDumpPath", pgDumpExe,
              "-PgRestorePath", pgRestoreExe,
              "-IcaclsPath", failIcaclsCmd,
            ],
            { stdio: "pipe", shell: false }
          );
        });
        assert.equal(fs.readdirSync(failIcaclsDir).length, 0, "Failing ACL protection must leave 0 backup files");
      } finally {
        fs.rmSync(failIcaclsDir, { recursive: true, force: true });
      }

      // Inherited libpq override rejection on backup-supabase.ps1
      for (const badEnv of [
        { PGHOSTADDR: "127.0.0.1" },
        { PGSERVICE: "prod_service" },
        { PGSERVICEFILE: "C:\\temp\\pg_service.conf" },
        { PGOPTIONS: "-c default_transaction_read_only=off" },
      ]) {
        assert.throws(() => {
          execFileSync(
            "powershell.exe",
            [
              "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", backupScript,
              "-DatabaseUrl", backupUrlWithSpecialChars,
              "-OutputDir", extBackupDir,
              "-PgDumpPath", pgDumpExe,
              "-PgRestorePath", pgRestoreExe,
            ],
            { stdio: "pipe", shell: false, env: { ...process.env, ...badEnv } }
          );
        });
      }

      // Positive: backup synthetic TEST_DB cleanly under Windows PowerShell 5.1 StrictMode
      const backupStdout = execFileSync(
        "powershell.exe",
        [
          "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", backupScript,
          "-DatabaseUrl", backupUrlWithSpecialChars,
          "-OutputDir", extBackupDir,
          "-PgDumpPath", pgDumpExe,
          "-PgRestorePath", pgRestoreExe,
        ],
        { stdio: "pipe", shell: false, encoding: "utf8" }
      );
      assert.doesNotMatch(backupStdout, new RegExp(rawSpecialPwd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.doesNotMatch(backupStdout, new RegExp(encodedSpecialPwd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(backupStdout, /NOT encrypted/i);

      const files = fs.readdirSync(extBackupDir);
      const dumpFileName = files.find((f) => f.endsWith(".dump"));
      const manifestFileName = files.find((f) => f.endsWith(".dump.sha256.json"));
      assert.ok(dumpFileName && manifestFileName);
      const dumpFilePath = path.join(extBackupDir, dumpFileName);
      const manifestFilePath = path.join(extBackupDir, manifestFileName);
      const manifestData = JSON.parse(fs.readFileSync(manifestFilePath, "utf8")) as {
        archiveFileName: string;
        sha256: string;
        sizeBytes: number;
        tocEntryCount: number;
        compressionNote: string;
      };
      assert.equal(manifestData.archiveFileName, dumpFileName);
      assert.ok(manifestData.sizeBytes > 0 && manifestData.tocEntryCount > 0);
      assert.match(manifestData.sha256, /^[0-9a-f]{64}$/);
      assert.match(manifestData.compressionNote, /NOT encrypted/i);

      // Verify restrictive ACL actually applied by icacls under PS 5.1 StrictMode (no Everyone or Users)
      const dumpAclText = execFileSync("icacls.exe", [dumpFilePath], { encoding: "utf8" });
      assert.doesNotMatch(dumpAclText, /\b(Everyone|BUILTIN\\Users|Authenticated Users)\b/i);

      // F04 Mandatory manifest guards: missing, malformed JSON, empty sha256, checksum mismatch, size mismatch
      const missingManifestDump = path.join(tampeDir, dumpFileName);
      fs.copyFileSync(dumpFilePath, missingManifestDump);
      await createOwnedDisposableTestDatabase(
        adminPool,
        synthRehearsalDbName,
        TEST_DB.databaseName,
        ownedDbNames
      );

      // 1. Missing manifest rejected before restore
      assert.throws(() => {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
            "-DumpFilePath", missingManifestDump,
            "-TargetDatabaseUrl", synthRehearsalUrl,
            "-RehearsalScope", "SyntheticTest",
            "-PsqlPath", psqlExe,
            "-PgRestorePath", pgRestoreExe,
          ],
          { stdio: "pipe", shell: false }
        );
      });

      // 2. Malformed JSON manifest rejected
      const tamperManifest = `${missingManifestDump}.sha256.json`;
      fs.writeFileSync(tamperManifest, "{ malformed json", "utf8");
      assert.throws(() => {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
            "-DumpFilePath", missingManifestDump,
            "-TargetDatabaseUrl", synthRehearsalUrl,
            "-RehearsalScope", "SyntheticTest",
            "-PsqlPath", psqlExe,
            "-PgRestorePath", pgRestoreExe,
          ],
          { stdio: "pipe", shell: false }
        );
      });

      // 3. Checksum mismatch rejected
      fs.writeFileSync(
        tamperManifest,
        JSON.stringify({ ...manifestData, sha256: "0".repeat(64) }),
        "utf8"
      );
      assert.throws(() => {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
            "-DumpFilePath", missingManifestDump,
            "-TargetDatabaseUrl", synthRehearsalUrl,
            "-RehearsalScope", "SyntheticTest",
            "-PsqlPath", psqlExe,
            "-PgRestorePath", pgRestoreExe,
          ],
          { stdio: "pipe", shell: false }
        );
      });

      // 4. Archive size mismatch rejected
      fs.writeFileSync(
        tamperManifest,
        JSON.stringify({ ...manifestData, sizeBytes: manifestData.sizeBytes + 1 }),
        "utf8"
      );
      assert.throws(() => {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
            "-DumpFilePath", missingManifestDump,
            "-TargetDatabaseUrl", synthRehearsalUrl,
            "-RehearsalScope", "SyntheticTest",
            "-PsqlPath", psqlExe,
            "-PgRestorePath", pgRestoreExe,
          ],
          { stdio: "pipe", shell: false }
        );
      });

      // 5. Manifest missing required tocEntryCount rejected before connecting or restoring (R01)
      const { tocEntryCount: _omittedToc, ...manifestWithoutToc } = manifestData;
      fs.writeFileSync(tamperManifest, JSON.stringify(manifestWithoutToc), "utf8");
      assert.throws(
        () => {
          execFileSync(
            "powershell.exe",
            [
              "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
              "-DumpFilePath", missingManifestDump,
              "-TargetDatabaseUrl", synthRehearsalUrl,
              "-RehearsalScope", "SyntheticTest",
              "-PsqlPath", psqlExe,
              "-PgRestorePath", pgRestoreExe,
            ],
            { stdio: "pipe", shell: false }
          );
        },
        (err: unknown) => {
          const detail = err && typeof err === "object" && "stderr" in err ? String((err as { stderr?: Buffer | string }).stderr ?? "") : String(err);
          assert.match(detail, /tocEntryCount/i);
          return true;
        }
      );

      // F05 + F08 Wrong DB, scope mismatch, inherited libpq override, remote/query override rejections
      for (const badArgs of [
        ["-TargetDatabaseUrl", prodRehearsalUrl, "-RehearsalScope", "SyntheticTest"],
        ["-TargetDatabaseUrl", synthRehearsalUrl, "-RehearsalScope", "ProductionRehearsal"],
        ["-TargetDatabaseUrl", "postgresql://postgres:pwd@aws-0-ap-south-1.pooler.supabase.com:5432/postgres", "-RehearsalScope", "SyntheticTest"],
        ["-TargetDatabaseUrl", `${synthRehearsalUrl}?host=remote.example.com`, "-RehearsalScope", "SyntheticTest"],
        ["-TargetDatabaseUrl", TEST_URL, "-RehearsalScope", "SyntheticTest"],
      ]) {
        assert.throws(() => {
          execFileSync(
            "powershell.exe",
            [
              "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
              "-DumpFilePath", dumpFilePath,
              ...badArgs,
              "-PsqlPath", psqlExe,
              "-PgRestorePath", pgRestoreExe,
            ],
            { stdio: "pipe", shell: false }
          );
        });
      }

      assert.throws(() => {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
            "-DumpFilePath", dumpFilePath,
            "-TargetDatabaseUrl", synthRehearsalUrl,
            "-RehearsalScope", "SyntheticTest",
            "-PsqlPath", psqlExe,
            "-PgRestorePath", pgRestoreExe,
          ],
          { stdio: "pipe", shell: false, env: { ...process.env, PGHOSTADDR: "127.0.0.1" } }
        );
      });

      // F07 Non-empty destination rejection including non-table schema objects (SEQUENCE with 0 tables)
      const seqOnlyPool = new Pool({ connectionString: synthRehearsalUrl, max: 2 });
      try {
        await seqOnlyPool.query("CREATE SEQUENCE public.non_empty_guard_seq");
      } finally {
        await seqOnlyPool.end();
      }
      assert.throws(() => {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
            "-DumpFilePath", dumpFilePath,
            "-TargetDatabaseUrl", synthRehearsalUrl,
            "-RehearsalScope", "SyntheticTest",
            "-PsqlPath", psqlExe,
            "-PgRestorePath", pgRestoreExe,
          ],
          { stdio: "pipe", shell: false }
        );
      });

      // F07 Atomic single-transaction restore failure behavior (0 tables remain on mid-restore error)
      await createOwnedDisposableTestDatabase(
        adminPool,
        badAtomicSrcDbName,
        TEST_DB.databaseName,
        ownedDbNames
      );
      await createOwnedDisposableTestDatabase(
        adminPool,
        badAtomicDstDbName,
        TEST_DB.databaseName,
        ownedDbNames
      );
      const badSrcUrlObj = new URL(TEST_URL);
      badSrcUrlObj.pathname = `/${badAtomicSrcDbName}`;
      const badDstUrlObj = new URL(TEST_URL);
      badDstUrlObj.pathname = `/${badAtomicDstDbName}`;
      const badSrcPool = new Pool({ connectionString: badSrcUrlObj.toString(), max: 2 });
      try {
        await badSrcPool.query("CREATE TABLE public.ok_before_fail (id INT NOT NULL)");
        await badSrcPool.query("INSERT INTO public.ok_before_fail VALUES (2)");
        await badSrcPool.query(
          "CREATE MATERIALIZED VIEW public.mv_divide_zero AS SELECT 1 / (id - 1) AS x FROM public.ok_before_fail"
        );
        await badSrcPool.query("INSERT INTO public.ok_before_fail VALUES (1)");
      } finally {
        await badSrcPool.end();
      }
      const badBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), "npr_bad_atomic_"));
      try {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", backupScript,
            "-DatabaseUrl", badSrcUrlObj.toString(),
            "-OutputDir", badBackupDir,
            "-PgDumpPath", pgDumpExe,
            "-PgRestorePath", pgRestoreExe,
          ],
          { stdio: "pipe", shell: false }
        );
        const badDumpPath = path.join(
          badBackupDir,
          fs.readdirSync(badBackupDir).find((f) => f.endsWith(".dump"))!
        );
        assert.throws(
          () => {
            execFileSync(
              "powershell.exe",
              [
                "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
                "-DumpFilePath", badDumpPath,
                "-TargetDatabaseUrl", badDstUrlObj.toString(),
                "-RehearsalScope", "SyntheticTest",
                "-PsqlPath", psqlExe,
                "-PgRestorePath", pgRestoreExe,
              ],
              { stdio: "pipe", shell: false }
            );
          },
          (err: unknown) => {
            const detail =
              err && typeof err === "object" && "stderr" in err
                ? String((err as { stderr?: Buffer | string }).stderr ?? "")
                : String(err);
            assert.match(detail, /single-transaction rolled back atomically|division by zero/i);
            return true;
          }
        );
        const badDstPool = new Pool({ connectionString: badDstUrlObj.toString(), max: 2 });
        try {
          const leftOverTables = await badDstPool.query<{ c: string }>(
            "SELECT COUNT(*)::text AS c FROM pg_tables WHERE schemaname = 'public'"
          );
          assert.equal(Number(leftOverTables.rows[0].c), 0, "--single-transaction must leave 0 tables after mid-restore error");
        } finally {
          await badDstPool.end();
        }
      } finally {
        fs.rmSync(badBackupDir, { recursive: true, force: true });
      }

      // Build authoritative source snapshot from adminPool covering all financial domains (F06)
      const srcSnapshotRes = await adminPool.query<{ snap: any }>(`
        SELECT json_build_object(
          'publicTables', (SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public'),
          'appliedMigrations', (SELECT COUNT(*) FROM public.pgmigrations),
          'latestMigration', (SELECT name FROM public.pgmigrations ORDER BY id DESC LIMIT 1),
          'issuedInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'ISSUED'),
          'draftInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'DRAFT'),
          'cancelledInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'CANCELLED'),
          'issuedGrandTotalSum', (SELECT COALESCE(SUM(grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoices WHERE status = 'ISSUED'),
          'cancelledGrandTotalSum', (SELECT COALESCE(SUM(grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoices WHERE status = 'CANCELLED'),
          'ledgerIssuedCount', (SELECT COUNT(*) FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'effectiveGrandTotal', (SELECT COALESCE(SUM(effective_grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'totalCredited', (SELECT COALESCE(SUM(total_credited), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'effectivePaid', (SELECT COALESCE(SUM(effective_paid), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'balanceDue', (SELECT COALESCE(SUM(balance_due), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'refundDueToCustomer', (SELECT COALESCE(SUM(refund_due_to_customer), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
          'paymentsCount', (SELECT COUNT(*) FROM public.payments),
          'paymentsSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.payments),
          'paymentAdjustmentsCount', (SELECT COUNT(*) FROM public.payment_adjustments),
          'paymentAdjustmentsSum', (SELECT COALESCE(SUM(adjustment_amount), 0.00)::NUMERIC(12,2)::text FROM public.payment_adjustments),
          'creditNotesCount', (SELECT COUNT(*) FROM public.credit_notes),
          'creditNotesSum', (SELECT COALESCE(SUM(credit_amount), 0.00)::NUMERIC(12,2)::text FROM public.credit_notes),
          'customersCount', (SELECT COUNT(*) FROM public.customers),
          'payrollPeriodsCount', (SELECT COUNT(*) FROM public.payroll_periods),
          'payrollEntriesCount', (SELECT COUNT(*) FROM public.payroll_entries),
          'payrollGrossPaySum', (SELECT COALESCE(SUM(gross_pay), 0.00)::NUMERIC(12,2)::text FROM public.payroll_entries),
          'payrollNetPayableSum', (SELECT COALESCE(SUM(net_payable), 0.00)::NUMERIC(12,2)::text FROM public.payroll_entries),
          'salaryPaymentsCount', (SELECT COUNT(*) FROM public.salary_payments),
          'salaryPaymentsSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.salary_payments),
          'salaryAdjustmentsCount', (SELECT COUNT(*) FROM public.salary_payment_adjustments),
          'salaryAdjustmentsDeltaSum', (SELECT COALESCE(SUM(adjustment_delta), 0.00)::NUMERIC(12,2)::text FROM public.salary_payment_adjustments),
          'workerAdvancesCount', (SELECT COUNT(*) FROM public.worker_advances),
          'workerAdvancesSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.worker_advances),
          'operationalExpensesCount', (SELECT COUNT(*) FROM public.operational_expenses),
          'operationalExpensesSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.operational_expenses),
          'materialsCount', (SELECT COUNT(*) FROM public.materials),
          'activeMaterialsCount', (SELECT COUNT(*) FROM public.materials WHERE is_active = true),
          'inactiveMaterialsCount', (SELECT COUNT(*) FROM public.materials WHERE is_active = false),
          'canonical6x9', (
            SELECT json_agg(json_build_object(
              'id', m.id, 'code', m.code, 'isActive', m.is_active, 'version', m.version,
              'currentUnitPrice', m.current_unit_price::NUMERIC(12,2)::text,
              'vehicleCategory', mvp.vehicle_category, 'pricePerFt3', mvp.price_per_ft3::NUMERIC(12,2)::text
            ) ORDER BY mvp.vehicle_category)
            FROM public.materials m
            LEFT JOIN public.material_vehicle_prices mvp ON mvp.material_id = m.id
            WHERE UPPER(TRIM(m.code)) = '6X9'
          ),
          'materialPriceHistoryCount', (SELECT COUNT(*) FROM public.material_price_history),
          'materialVehiclePriceHistoryCount', (SELECT COUNT(*) FROM public.material_vehicle_price_history),
          'auditLogsCount', (SELECT COUNT(*) FROM public.audit_logs)
        ) AS snap
      `);
      const validSnap = srcSnapshotRes.rows[0].snap;
      const validSnapPath = path.join(tampeDir, "expected_snapshot.json");
      const mismatchedSnapPath = path.join(tampeDir, "mismatched_snapshot.json");
      fs.writeFileSync(validSnapPath, JSON.stringify(validSnap, null, 2), "utf8");
      fs.writeFileSync(
        mismatchedSnapPath,
        JSON.stringify({ ...validSnap, paymentsSum: "999999.99" }, null, 2),
        "utf8"
      );

      // R01 Snapshot validation & ProductionRehearsal enforcement before DB connection/restore
      // 1) ProductionRehearsal without -ExpectedSnapshotPath must abort loudly pre-connection
      assert.throws(
        () => {
          execFileSync(
            "powershell.exe",
            [
              "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
              "-DumpFilePath", dumpFilePath,
              "-TargetDatabaseUrl", prodRehearsalUrl,
              "-RehearsalScope", "ProductionRehearsal",
              "-PsqlPath", psqlExe,
              "-PgRestorePath", pgRestoreExe,
            ],
            { stdio: "pipe", shell: false }
          );
        },
        (err: unknown) => {
          const detail = err && typeof err === "object" && "stderr" in err ? String((err as { stderr?: Buffer | string }).stderr ?? "") : String(err);
          assert.match(detail, /requires a complete verified -ExpectedSnapshotPath/i);
          return true;
        }
      );

      // 2) Missing, empty, empty-object, malformed, incomplete, wrongly typed, and extra-key snapshots must NEVER reach restore or VERIFIED_EXACT_MATCH
      await assert.rejects(
        () =>
          createOwnedDisposableTestDatabase(
            adminPool,
            synthRehearsalDbName,
            TEST_DB.databaseName,
            ownedDbNames
          ),
        /already registered as owned/
      );
      await dropOwnedDisposableTestDatabase(
        adminPool,
        synthRehearsalDbName,
        TEST_DB.databaseName,
        ownedDbNames
      );
      await createOwnedDisposableTestDatabase(
        adminPool,
        synthRehearsalDbName,
        TEST_DB.databaseName,
        ownedDbNames
      );

      const { paymentsSum: _dropPaySum, ...snapMissingPaymentsSum } = validSnap;
      const { canonical6x9: _drop6x9, ...snapMissing6x9 } = validSnap;
      const badSnapshots: Array<{ name: string; content: string }> = [
        { name: "empty_file.json", content: "   " },
        { name: "empty_obj.json", content: "{}" },
        { name: "malformed.json", content: "{ bad json" },
        { name: "array_root.json", content: "[]" },
        { name: "missing_paymentsSum.json", content: JSON.stringify(snapMissingPaymentsSum) },
        { name: "missing_canonical6x9.json", content: JSON.stringify(snapMissing6x9) },
        { name: "wrong_type_money.json", content: JSON.stringify({ ...validSnap, paymentsSum: 100 }) },
        { name: "wrong_type_count.json", content: JSON.stringify({ ...validSnap, paymentsCount: String(validSnap.paymentsCount) }) },
        { name: "empty_latest_migration.json", content: JSON.stringify({ ...validSnap, latestMigration: "" }) },
        { name: "empty_canonical6x9.json", content: JSON.stringify({ ...validSnap, canonical6x9: [] }) },
        { name: "extra_unexpected_key.json", content: JSON.stringify({ ...validSnap, extraUnexpectedMetric: 1 }) },
      ];
      for (const badSnap of badSnapshots) {
        const badSnapPath = path.join(tampeDir, badSnap.name);
        fs.writeFileSync(badSnapPath, badSnap.content, "utf8");
        assert.throws(() => {
          execFileSync(
            "powershell.exe",
            [
              "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
              "-DumpFilePath", dumpFilePath,
              "-TargetDatabaseUrl", synthRehearsalUrl,
              "-RehearsalScope", "SyntheticTest",
              "-ExpectedSnapshotPath", badSnapPath,
              "-PsqlPath", psqlExe,
              "-PgRestorePath", pgRestoreExe,
            ],
            { stdio: "pipe", shell: false }
          );
        }, `Expected snapshot failure for ${badSnap.name}`);
      }

      // 3) SyntheticTest without -ExpectedSnapshotPath never claims VERIFIED_EXACT_MATCH
      const unverifiedOut = execFileSync(
        "powershell.exe",
        [
          "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
          "-DumpFilePath", dumpFilePath,
          "-TargetDatabaseUrl", synthRehearsalUrl,
          "-RehearsalScope", "SyntheticTest",
          "-PsqlPath", psqlExe,
          "-PgRestorePath", pgRestoreExe,
        ],
        { stdio: "pipe", shell: false, encoding: "utf8" }
      );
      assert.match(unverifiedOut, /financialReconciliation=UNVERIFIED_NO_EXPECTED_SNAPSHOT/);
      assert.doesNotMatch(unverifiedOut, /VERIFIED_EXACT_MATCH/);

      // F06 Financial reconciliation mismatch detection -> restore-rehearsal.ps1 rejects mismatched snapshot
      await dropOwnedDisposableTestDatabase(
        adminPool,
        synthRehearsalDbName,
        TEST_DB.databaseName,
        ownedDbNames
      );
      await createOwnedDisposableTestDatabase(
        adminPool,
        synthRehearsalDbName,
        TEST_DB.databaseName,
        ownedDbNames
      );
      assert.throws(() => {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
            "-DumpFilePath", dumpFilePath,
            "-TargetDatabaseUrl", synthRehearsalUrl,
            "-RehearsalScope", "SyntheticTest",
            "-ExpectedSnapshotPath", mismatchedSnapPath,
            "-PsqlPath", psqlExe,
            "-PgRestorePath", pgRestoreExe,
          ],
          { stdio: "pipe", shell: false }
        );
      });

      // Positive: explicitly drop & recreate clean empty synthetic rehearsal DB & verify VERIFIED_EXACT_MATCH across all 40 financial/schema fields
      await dropOwnedDisposableTestDatabase(
        adminPool,
        synthRehearsalDbName,
        TEST_DB.databaseName,
        ownedDbNames
      );
      await createOwnedDisposableTestDatabase(
        adminPool,
        synthRehearsalDbName,
        TEST_DB.databaseName,
        ownedDbNames
      );
      const restoreOut = execFileSync(
        "powershell.exe",
        [
          "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", restoreScript,
          "-DumpFilePath", dumpFilePath,
          "-TargetDatabaseUrl", synthRehearsalUrl,
          "-RehearsalScope", "SyntheticTest",
          "-ExpectedSnapshotPath", validSnapPath,
          "-PsqlPath", psqlExe,
          "-PgRestorePath", pgRestoreExe,
        ],
        { stdio: "pipe", shell: false, encoding: "utf8" }
      );
      assert.match(restoreOut, /financialReconciliation=VERIFIED_EXACT_MATCH/);
      assert.match(restoreOut, /"archiveRestored":\s*true/);
    } finally {
      if (createdPreexistingDbFixture || createdPreexistingRoleFixture) {
        try {
          await assertConnectedToApprovedDisposableTestDatabase(
            adminPool,
            TEST_DB.databaseName
          );
          if (createdPreexistingDbFixture) {
            await adminPool.query(`DROP DATABASE "${preexistingDbName}" WITH (FORCE)`);
            createdPreexistingDbFixture = false;
          }
          if (createdPreexistingRoleFixture) {
            await adminPool.query(`DROP ROLE "${preexistingRole}"`);
            createdPreexistingRoleFixture = false;
          }
        } catch {
          // best-effort cleanup strictly for fixtures created by this execution
        }
      }
      if (fs.existsSync(repoSubdirJunction)) {
        try {
          execFileSync("cmd.exe", ["/c", "rmdir", repoSubdirJunction], { stdio: "pipe" });
        } catch {
          // best effort unlink
        }
      }
      for (const dbToDrop of [...ownedDbNames]) {
        await dropOwnedDisposableTestDatabase(
          adminPool,
          dbToDrop,
          TEST_DB.databaseName,
          ownedDbNames
        );
      }
      for (const roleToDrop of [...ownedRoles]) {
        await dropOwnedDisposableTestRole(
          adminPool,
          roleToDrop,
          TEST_DB.databaseName,
          ownedRoles
        );
      }
      fs.rmSync(extBackupDir, { recursive: true, force: true });
      fs.rmSync(tampeDir, { recursive: true, force: true });
    }
  });

  it("10. End-to-end per-load & mixed-invoice DB triggers, exact rounding, boundaries, anti-tampering, idempotency, concurrency, and 020->021 dev upgrade reset", async () => {
    // 10a. Rejects legacy request without pricingUnit on initialized FIXED material & client price/unit tampering
    const noUnitRes = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: cashierCookie },
      body: JSON.stringify({
        customerId,
        vehicleCategory: "TRACTOR",
        items: [{ materialId: mat6x9Id, quantity: "1.00" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "0.00",
        idempotencyKey: randomUUID(),
      }),
    });
    assert.equal(noUnitRes.status, 400);

    const tamperRes = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: cashierCookie },
      body: JSON.stringify({
        customerId,
        vehicleCategory: "TRACTOR",
        items: [{ materialId: mat6x9Id, quantity: "1.00", pricingUnit: "LOAD", unitPrice: "1.00" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "0.00",
        idempotencyKey: randomUUID(),
      }),
    });
    assert.equal(tamperRes.status, 400);

    // 10b. Boundary values: 0.01, 0.25, 100.00 succeed; 0.00, 0.005, 1.125, 100.01 fail (400)
    for (const [goodQty, expectedTotal] of [
      ["0.01", "190.00"],
      ["100.00", "1900000.00"],
    ]) {
      const okRes = await fetch(`${baseUrl}/api/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: cashierCookie },
        body: JSON.stringify({
          customerId,
          vehicleCategory: "TRACTOR",
          items: [{ materialId: mat6x9Id, quantity: goodQty, pricingUnit: "LOAD" }],
          hasTransport: false,
          transportFee: "0.00",
          initialPaymentAmount: "0.00",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(okRes.status, 201);
      const okJson = (await okRes.json()) as { data: { invoice: { grandTotal: string } } };
      assert.equal(okJson.data.invoice.grandTotal, expectedTotal);
    }

    for (const badQty of ["0.00", "0.005", "1.125", "100.01"]) {
      const badRes = await fetch(`${baseUrl}/api/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: cashierCookie },
        body: JSON.stringify({
          customerId,
          vehicleCategory: "TRACTOR",
          items: [{ materialId: mat6x9Id, quantity: badQty, pricingUnit: "LOAD" }],
          hasTransport: false,
          transportFee: "0.00",
          initialPaymentAmount: "0.00",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(badRes.status, 400);
    }

    // 10c. Mixed invoice (3/4 VARIABLE ft3 + 6X9 FIXED LOAD + METAL_GREY FIXED LOAD) with transport & idempotency replay
    const mixedKey = randomUUID();
    const mixedBody = {
      customerId,
      vehicleCategory: "TRACTOR",
      items: [
        { materialId: mat34Id, quantity: "10.000", pricingUnit: "FT3" },
        { materialId: mat6x9Id, quantity: "0.25", pricingUnit: "LOAD" },
        { materialId: matMetalGreyId, quantity: "1.50", pricingUnit: "LOAD" },
      ],
      hasTransport: true,
      transportFee: "2500.00",
      initialPaymentAmount: "10000.00",
      idempotencyKey: mixedKey,
    };
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: cashierCookie },
        body: JSON.stringify(mixedBody),
      }),
      fetch(`${baseUrl}/api/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: cashierCookie },
        body: JSON.stringify(mixedBody),
      }),
    ]);
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    const m1 = (await r1.json()) as any;
    const m2 = (await r2.json()) as any;
    assert.equal(m1.data.invoice.id, m2.data.invoice.id);
    assert.equal(m1.data.invoice.unitSnapshot, "MIXED");
    // 10 * 255.00 (2550) + 0.25 * 19000.00 (4750) + 1.50 * 19500.00 (29250) = 36550.00 + 2500.00 = 39050.00
    assert.equal(m1.data.invoice.subtotal, "36550.00");
    assert.equal(m1.data.invoice.grandTotal, "39050.00");
    assert.equal(m1.data.invoice.balanceDue, "29050.00");
    assert.equal(m1.data.invoice.items[0].unitSnapshot, "ft³");
    assert.equal(m1.data.invoice.items[1].unitSnapshot, "LOAD");
    assert.equal(m1.data.invoice.items[1].quantity, "0.25");
    assert.equal(m1.data.invoice.items[2].unitSnapshot, "LOAD");
    assert.equal(m1.data.invoice.items[2].quantity, "1.50");

    // 10d. Direct SQL trigger trg_invoice_items_pricing_integrity blocks spoofed unit_price & 3-decimal LOAD
    const trgClient = await adminPool.connect();
    try {
      await trgClient.query("BEGIN");
      const draftRes = await trgClient.query<{ id: number }>(
        `INSERT INTO public.invoices (
           invoice_number, customer_id, customer_name_snapshot, customer_phone_snapshot,
           customer_location_snapshot, status, subtotal, has_transport, transport_fee,
           grand_total, issued_by_user_id, vehicle_category, unit_snapshot
         ) VALUES ($1, $2, 'Trigger Guard', '0771112233', 'Site', 'DRAFT', 0.00, false, 0.00, 0.00, $3, 'TRACTOR', 'LOAD')
         RETURNING id`,
        [`INV-TRG-${suffix.slice(0, 6)}`, customerId, ownerUserId]
      );
      const trgInvId = draftRes.rows[0].id;
      await trgClient.query("SAVEPOINT sp_price_spoof");
      await assert.rejects(
        () =>
          trgClient.query(
            `INSERT INTO public.invoice_items (invoice_id, material_id, material_name_snapshot, quantity, unit_price, line_total, unit_snapshot, vehicle_category_snapshot)
             VALUES ($1, $2, '6x9', 1.00, 1.00, 1.00, 'LOAD', 'TRACTOR')`,
            [trgInvId, mat6x9Id]
          ),
        /does not match authoritative load price/i
      );
      await trgClient.query("ROLLBACK TO SAVEPOINT sp_price_spoof");

      await trgClient.query("SAVEPOINT sp_qty_scale");
      await assert.rejects(
        () =>
          trgClient.query(
            `INSERT INTO public.invoice_items (invoice_id, material_id, material_name_snapshot, quantity, unit_price, line_total, unit_snapshot, vehicle_category_snapshot)
             VALUES ($1, $2, '6x9', 1.125, 19000.00, 21375.00, 'LOAD', 'TRACTOR')`,
            [trgInvId, mat6x9Id]
          ),
        /more than 2 decimal places/i
      );
      await trgClient.query("ROLLBACK TO SAVEPOINT sp_qty_scale");
      await trgClient.query("ROLLBACK");
    } finally {
      trgClient.release();
    }

    // 10e. Verify 020 -> 021 upgrade on pre-initialized dev/staging DB resets 6X9 & METAL_GREY fail-closed while preserving historical invoices & ft3 rates
    const ownedDbs20 = new Set<string>();
    const devDbUrlObj = new URL(TEST_URL);
    devDbUrlObj.pathname = `/npr_synth_rehearsal_${randomUUID().slice(0, 8).toLowerCase()}`;
    const devDb = parseApprovedDisposableTestDatabaseUrl(devDbUrlObj.toString());
    await createOwnedDisposableTestDatabase(
      adminPool,
      devDb.databaseName,
      TEST_DB.databaseName,
      ownedDbs20
    );
    const devPool = new Pool({ connectionString: devDb.url });
    try {
      await runMigrations({
        env: { MIGRATION_DATABASE_URL: devDb.url },
        count: 20,
        verbose: false,
      });
      const oRes = await devPool.query<{ id: string }>(
        "INSERT INTO public.users (username, password_hash, full_name, role, is_active) VALUES ('dev_owner', $1, 'Dev Owner', 'OWNER', true) RETURNING id",
        [await hashPassword(pwd)]
      );
      const oId = oRes.rows[0].id;
      const cRes = await devPool.query<{ id: number }>(
        "INSERT INTO public.customers (name, phone, location) VALUES ('Dev Cust', '0770001111', 'Galle') RETURNING id"
      );
      const mIds = await devPool.query<{ id: number; code: string }>("SELECT id, code FROM public.materials WHERE code IN ('6X9', 'METAL_GREY')");
      const dev6x9 = mIds.rows.find((r) => r.code === "6X9")!.id;
      const devMg = mIds.rows.find((r) => r.code === "METAL_GREY")!.id;
      // Simulate dev DB where both 6X9 and METAL_GREY were previously initialized with ft3 rates + historical invoice
      await devPool.query(
        "UPDATE public.material_vehicle_prices SET price_per_ft3 = 250.00 WHERE material_id IN ($1, $2)",
        [dev6x9, devMg]
      );
      await devPool.query(
        `UPDATE public.materials
         SET fixed_price_initialized = true,
             fixed_price_initialized_by_user_id = $1,
             fixed_price_initialized_at = NOW(),
             is_active = true
         WHERE id IN ($2, $3)`,
        [oId, dev6x9, devMg]
      );
      let devInvId = 0;
      const devClient = await devPool.connect();
      try {
        await devClient.query("BEGIN");
        const devInvRes = await devClient.query<{ id: number }>(
          `INSERT INTO public.invoices (invoice_number, customer_id, customer_name_snapshot, customer_phone_snapshot, customer_location_snapshot, status, subtotal, has_transport, transport_fee, grand_total, issued_by_user_id, vehicle_category, unit_snapshot)
           VALUES ('INV-DEV-020', $1, 'Dev Cust', '0770001111', 'Galle', 'DRAFT', 0.00, false, 0.00, 0.00, $2, 'TRACTOR', 'ft³') RETURNING id`,
          [cRes.rows[0].id, oId]
        );
        devInvId = devInvRes.rows[0].id;
        await devClient.query(
          "INSERT INTO public.invoice_items (invoice_id, material_id, material_name_snapshot, quantity, unit_price, line_total, vehicle_category_snapshot, unit_snapshot) VALUES ($1, $2, 'Metal Grey', 2.000, 250.00, 500.00, 'TRACTOR', 'ft³')",
          [devInvId, devMg]
        );
        await devClient.query("UPDATE public.invoices SET subtotal = 500.00, grand_total = 500.00, status = 'ISSUED', issued_at = NOW() WHERE id = $1", [devInvId]);
        await devClient.query("COMMIT");
      } catch (e) {
        await devClient.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        devClient.release();
      }

      // Apply 021 upgrade
      await runMigrations({ env: { MIGRATION_DATABASE_URL: devDb.url, MIGRATION_LOCK_TIMEOUT_MS: "2000", MIGRATION_STATEMENT_TIMEOUT_MS: "15000" }, verbose: false });

      const afterMats = await devPool.query<{ code: string; is_active: boolean; fixed_price_initialized: boolean; fixed_price_initialized_by_user_id: string | null }>(
        "SELECT code, is_active, fixed_price_initialized, fixed_price_initialized_by_user_id FROM public.materials WHERE code IN ('6X9', 'METAL_GREY') ORDER BY code"
      );
      assert.deepEqual(afterMats.rows, [
        { code: "6X9", is_active: false, fixed_price_initialized: false, fixed_price_initialized_by_user_id: null },
        { code: "METAL_GREY", is_active: false, fixed_price_initialized: false, fixed_price_initialized_by_user_id: null },
      ]);
      const afterVp = await devPool.query<{ price_per_ft3: string; price_per_load: string | null }>(
        "SELECT price_per_ft3::text, price_per_load::text FROM public.material_vehicle_prices WHERE material_id IN ($1, $2)",
        [dev6x9, devMg]
      );
      assert.ok(afterVp.rows.every((r) => r.price_per_ft3 === "250.00" && r.price_per_load === null));
      const histItem = await devPool.query<{ unit_price: string; line_total: string; unit_snapshot: string }>(
        "SELECT unit_price::text, line_total::text, unit_snapshot FROM public.invoice_items WHERE invoice_id = $1",
        [devInvId]
      );
      assert.deepEqual(histItem.rows[0], { unit_price: "250.00", line_total: "500.00", unit_snapshot: "ft³" });
    } finally {
      await devPool.end();
      await dropOwnedDisposableTestDatabase(adminPool, devDb.databaseName, TEST_DB.databaseName, ownedDbs20);
    }
  });

  it("11. Migration 022 per-item vehicle category: MIXED TRACTOR/TIPPER billing, duplicate materials, API/DB tamper blocks, FOR SHARE locking, and 021->022 upgrade preservation", async () => {
    // Resolve current authoritative rates directly from DB
    const ratesRes = await adminPool.query<{
      material_id: number;
      code: string;
      vehicle_category: "TRACTOR" | "TIPPER";
      price_per_ft3: string | null;
      price_per_load: string | null;
    }>(
      `SELECT m.id AS material_id, m.code, mvp.vehicle_category, mvp.price_per_ft3::text, mvp.price_per_load::text
       FROM public.materials m
       JOIN public.material_vehicle_prices mvp ON mvp.material_id = m.id
       WHERE m.id = ANY($1::int[])`,
      [[mat34Id, mat6x9Id, matMetalGreyId]]
    );
    const getLoadRate = (matId: number, veh: "TRACTOR" | "TIPPER") =>
      Number(ratesRes.rows.find((r) => r.material_id === matId && r.vehicle_category === veh)!.price_per_load!);
    const getFt3Rate = (matId: number, veh: "TRACTOR" | "TIPPER") =>
      Number(ratesRes.rows.find((r) => r.material_id === matId && r.vehicle_category === veh)!.price_per_ft3!);

    const r6x9Tractor = getLoadRate(mat6x9Id, "TRACTOR");
    const r6x9Tipper = getLoadRate(mat6x9Id, "TIPPER");
    const r34Tipper = getFt3Rate(mat34Id, "TIPPER");
    const rMgTractor = getLoadRate(matMetalGreyId, "TRACTOR");

    const expectedSubtotalCents =
      BigInt(Math.round(r6x9Tractor * 100)) * 1n +
      BigInt(Math.round(r34Tipper * 100)) * 50n +
      (BigInt(Math.round(rMgTractor * 100)) * 50n) / 100n +
      BigInt(Math.round(r6x9Tipper * 100)) * 2n;
    const expectedGrandTotal = (Number(expectedSubtotalCents + 150000n) / 100).toFixed(2);

    // 11a. Mixed vehicle + mixed unit + duplicate material across TRACTOR & TIPPER
    const mixedVehKey = randomUUID();
    const mixedVehBody = {
      customerId,
      items: [
        { materialId: mat6x9Id, vehicleCategory: "TRACTOR", pricingUnit: "LOAD", quantity: "1.00" },
        { materialId: mat34Id, vehicleCategory: "TIPPER", pricingUnit: "FT3", quantity: "50.000" },
        { materialId: matMetalGreyId, vehicleCategory: "TRACTOR", pricingUnit: "LOAD", quantity: "0.50" },
        { materialId: mat6x9Id, vehicleCategory: "TIPPER", pricingUnit: "LOAD", quantity: "2.00" },
      ],
      hasTransport: true,
      transportFee: "1500.00",
      initialPaymentAmount: "5000.00",
      invoiceRemarks: "Mixed vehicle 022 E2E test",
      idempotencyKey: mixedVehKey,
    };

    const resMixed = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: cashierCookie },
      body: JSON.stringify(mixedVehBody),
    });
    assert.equal(resMixed.status, 201);
    const mixedJson = (await resMixed.json()) as any;
    assert.equal(mixedJson.data.replayed, false);
    assert.equal(mixedJson.data.invoice.vehicleCategory, "MIXED");
    assert.equal(mixedJson.data.invoice.unitSnapshot, "MIXED");
    assert.equal(mixedJson.data.invoice.grandTotal, expectedGrandTotal);
    assert.equal(mixedJson.data.invoice.items.length, 4);
    assert.deepEqual(
      mixedJson.data.invoice.items.map((it: any) => ({
        materialId: it.materialId,
        vehicleCategorySnapshot: it.vehicleCategorySnapshot,
        unitSnapshot: it.unitSnapshot,
      })),
      [
        { materialId: mat6x9Id, vehicleCategorySnapshot: "TRACTOR", unitSnapshot: "LOAD" },
        { materialId: mat34Id, vehicleCategorySnapshot: "TIPPER", unitSnapshot: "ft³" },
        { materialId: matMetalGreyId, vehicleCategorySnapshot: "TRACTOR", unitSnapshot: "LOAD" },
        { materialId: mat6x9Id, vehicleCategorySnapshot: "TIPPER", unitSnapshot: "LOAD" },
      ]
    );

    // 11b. Idempotency replay & conflict on per-item vehicle change
    const resReplay = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: cashierCookie },
      body: JSON.stringify(mixedVehBody),
    });
    assert.equal(resReplay.status, 201);
    const replayJson = (await resReplay.json()) as any;
    assert.equal(replayJson.data.replayed, true);
    assert.equal(replayJson.data.invoice.id, mixedJson.data.invoice.id);

    const resIdemConflict = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: cashierCookie },
      body: JSON.stringify({
        ...mixedVehBody,
        items: [
          { materialId: mat6x9Id, vehicleCategory: "TIPPER", pricingUnit: "LOAD", quantity: "1.00" },
          ...mixedVehBody.items.slice(1),
        ],
      }),
    });
    assert.equal(resIdemConflict.status, 409);

    // 11c. Negative API validation checks (400): conflicting header/item, missing category, 'MIXED' item, spoofed snapshot
    const negativePayloads = [
      {
        customerId,
        vehicleCategory: "TRACTOR",
        items: [{ materialId: mat34Id, vehicleCategory: "TIPPER", pricingUnit: "FT3", quantity: "10.000" }],
        hasTransport: false,
        transportFee: "0.00",
        idempotencyKey: randomUUID(),
      },
      {
        customerId,
        items: [{ materialId: mat34Id, pricingUnit: "FT3", quantity: "10.000" }],
        hasTransport: false,
        transportFee: "0.00",
        idempotencyKey: randomUUID(),
      },
      {
        customerId,
        items: [{ materialId: mat34Id, vehicleCategory: "MIXED", pricingUnit: "FT3", quantity: "10.000" }],
        hasTransport: false,
        transportFee: "0.00",
        idempotencyKey: randomUUID(),
      },
      {
        customerId,
        items: [{ materialId: mat34Id, vehicleCategory: "TRACTOR", vehicleCategorySnapshot: "TIPPER", quantity: "10.000" }],
        hasTransport: false,
        transportFee: "0.00",
        idempotencyKey: randomUUID(),
      },
    ];
    for (const badBody of negativePayloads) {
      const badRes = await fetch(`${baseUrl}/api/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: cashierCookie },
        body: JSON.stringify(badBody),
      });
      assert.equal(badRes.status, 400);
    }

    // 11d. Direct DB trigger enforcement & least-privilege verification under appUserPool & adminPool
    const trigClient = await appUserPool.connect();
    try {
      await trigClient.query("BEGIN");
      const draftMixedRes = await trigClient.query<{ id: number }>(
        `INSERT INTO public.invoices (
           invoice_number, customer_id, customer_name_snapshot, customer_phone_snapshot,
           customer_location_snapshot, status, subtotal, has_transport, transport_fee,
           grand_total, issued_by_user_id, vehicle_category, unit_snapshot
         ) VALUES ($1, $2, 'Mix Guard', '0779990000', 'Galle', 'DRAFT', 0.00, false, 0.00, 0.00, $3, 'MIXED', 'ft³')
         RETURNING id`,
        [`INV-MGD-${suffix.slice(0, 6)}`, customerId, ownerUserId]
      );
      const draftMixedId = draftMixedRes.rows[0].id;

      // Reject 'MIXED' on invoice_items
      await trigClient.query("SAVEPOINT sp_item_mixed");
      await assert.rejects(
        () =>
          trigClient.query(
            `INSERT INTO public.invoice_items (invoice_id, material_id, material_name_snapshot, quantity, unit_price, line_total, unit_snapshot, vehicle_category_snapshot)
             VALUES ($1, $2, '3/4 Metal', 1.000, $3, $3, 'ft³', 'MIXED')`,
            [draftMixedId, mat34Id, r34Tipper.toFixed(2)]
          )
      );
      await trigClient.query("ROLLBACK TO SAVEPOINT sp_item_mixed");

      // Reject NULL vehicle_category_snapshot on ft³ item
      await trigClient.query("SAVEPOINT sp_item_null_veh");
      await assert.rejects(
        () =>
          trigClient.query(
            `INSERT INTO public.invoice_items (invoice_id, material_id, material_name_snapshot, quantity, unit_price, line_total, unit_snapshot, vehicle_category_snapshot)
             VALUES ($1, $2, '3/4 Metal', 1.000, $3, $3, 'ft³', NULL)`,
            [draftMixedId, mat34Id, r34Tipper.toFixed(2)]
          ),
        /vehicle_category_snapshot/i
      );
      await trigClient.query("ROLLBACK TO SAVEPOINT sp_item_null_veh");

      // Reject variable ft³ unit_price tampering inside DB trigger
      await trigClient.query("SAVEPOINT sp_ft3_tamper");
      await assert.rejects(
        () =>
          trigClient.query(
            `INSERT INTO public.invoice_items (invoice_id, material_id, material_name_snapshot, quantity, unit_price, line_total, unit_snapshot, vehicle_category_snapshot)
             VALUES ($1, $2, '3/4 Metal', 1.000, 1.00, 1.00, 'ft³', 'TIPPER')`,
            [draftMixedId, mat34Id]
          ),
        /does not match authoritative ft³ price/i
      );
      await trigClient.query("ROLLBACK TO SAVEPOINT sp_ft3_tamper");

      // Reject finalizing MIXED header with only TRACTOR items
      await trigClient.query("SAVEPOINT sp_mixed_mismatch");
      await trigClient.query(
        `INSERT INTO public.invoice_items (invoice_id, material_id, material_name_snapshot, quantity, unit_price, line_total, unit_snapshot, vehicle_category_snapshot)
         VALUES ($1, $2, '6x9', 1.00, $3, $3, 'LOAD', 'TRACTOR')`,
        [draftMixedId, mat6x9Id, r6x9Tractor.toFixed(2)]
      );
      await assert.rejects(
        () =>
          trigClient.query(
            "UPDATE public.invoices SET subtotal = $1, grand_total = $1, status = 'ISSUED' WHERE id = $2",
            [r6x9Tractor.toFixed(2), draftMixedId]
          ),
        /requires both TRACTOR and TIPPER/i
      );
      await trigClient.query("ROLLBACK TO SAVEPOINT sp_mixed_mismatch");

      await trigClient.query("ROLLBACK");
    } finally {
      trigClient.release();
    }

    // Least privilege: npr_app_user must NOT have EXECUTE on 022 trigger functions
    const execCheck = await adminPool.query<{ fn: string; has_exec: boolean }>(
      `SELECT fn,
              has_function_privilege('npr_app_user', fn, 'EXECUTE') AS has_exec
       FROM unnest(ARRAY[
         'public.enforce_invoice_item_pricing_integrity()',
         'public.enforce_invoice_before_update()',
         'public.verify_invoice_finalized_on_commit()'
       ]) AS fn`
    );
    assert.ok(execCheck.rows.every((r) => r.has_exec === false));

    // 11e. Rehearse 021 -> 022 upgrade on disposable DB preserving existing 021 LOAD/ft3/m3 invoices + rates, then billing MIXED
    const ownedDbs21 = new Set<string>();
    const db21UrlObj = new URL(TEST_URL);
    db21UrlObj.pathname = `/npr_synth_rehearsal_${randomUUID().slice(0, 8).toLowerCase()}`;
    const db21 = parseApprovedDisposableTestDatabaseUrl(db21UrlObj.toString());
    await createOwnedDisposableTestDatabase(adminPool, db21.databaseName, TEST_DB.databaseName, ownedDbs21);
    const pool21 = new Pool({ connectionString: db21.url, max: 4 });
    let appPool21: InstanceType<typeof Pool> | null = null;
    let server21: Server | null = null;
    try {
      await runMigrations({ env: { MIGRATION_DATABASE_URL: db21.url }, count: 21, verbose: false });
      execFileSync(
        resolvePsqlExecutable(),
        [
          "-h", db21.host, "-p", String(db21.port), "-U", db21.username, "-d", db21.databaseName,
          "-v", "ON_ERROR_STOP=1",
          "-f", path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../database/scripts/apply_runtime_role_policies.sql"),
        ],
        { stdio: "pipe", shell: false, env: { ...process.env, PGPASSWORD: db21.password } }
      );

      const uOwner = (
        await pool21.query<{ id: string }>(
          "INSERT INTO public.users (username, password_hash, full_name, role, is_active) VALUES ('o21', $1, 'Owner 21', 'OWNER', true) RETURNING id",
          [await hashPassword(pwd)]
        )
      ).rows[0].id;
      const uCashier = (
        await pool21.query<{ id: string }>(
          "INSERT INTO public.users (username, password_hash, full_name, role, is_active) VALUES ('c21', $1, 'Cashier 21', 'CASHIER', true) RETURNING id",
          [await hashPassword(pwd)]
        )
      ).rows[0].id;
      const c21 = Number(
        (
          await pool21.query<{ id: string | number }>(
            "INSERT INTO public.customers (name, phone, location) VALUES ('Client 21', '0774445566', 'Weligama') RETURNING id"
          )
        ).rows[0].id
      );

      const m21Rows = (await pool21.query<{ id: number; code: string }>("SELECT id, code FROM public.materials WHERE code IN ('6X9', '3/4')")).rows;
      const m21_6x9 = Number(m21Rows.find((r) => r.code === "6X9")!.id);
      const m21_34 = Number(m21Rows.find((r) => r.code === "3/4")!.id);

      await pool21.query(
        `UPDATE public.material_vehicle_prices
         SET price_per_load = CASE vehicle_category WHEN 'TRACTOR' THEN 18500.00 ELSE 35000.00 END
         WHERE material_id = $1`,
        [m21_6x9]
      );
      await pool21.query(
        "UPDATE public.materials SET fixed_price_initialized = true, fixed_price_initialized_by_user_id = $1, fixed_price_initialized_at = NOW(), is_active = true WHERE id = $2",
        [uOwner, m21_6x9]
      );
      await pool21.query(
        `UPDATE public.material_vehicle_prices
         SET price_per_ft3 = CASE vehicle_category WHEN 'TRACTOR' THEN 245.00 ELSE 235.00 END
         WHERE material_id = $1`,
        [m21_34]
      );

      // Seed existing 021 LOAD invoice + payment + legacy m3 invoice
      const tx21 = await pool21.connect();
      let preInvId = 0;
      try {
        await tx21.query("BEGIN");
        preInvId = (
          await tx21.query<{ id: number }>(
            `INSERT INTO public.invoices (invoice_number, customer_id, customer_name_snapshot, customer_phone_snapshot, customer_location_snapshot, status, subtotal, has_transport, transport_fee, grand_total, issued_by_user_id, vehicle_category, unit_snapshot)
             VALUES ('INV-PRE022-01', $1, 'Client 21', '0774445566', 'Weligama', 'DRAFT', 0.00, false, 0.00, 0.00, $2, 'TRACTOR', 'LOAD') RETURNING id`,
            [c21, uCashier]
          )
        ).rows[0].id;
        await tx21.query(
          "INSERT INTO public.invoice_items (invoice_id, material_id, material_name_snapshot, quantity, unit_price, line_total, unit_snapshot, vehicle_category_snapshot) VALUES ($1, $2, '6×9 (Aggregate)', 1.00, 18500.00, 18500.00, 'LOAD', 'TRACTOR')",
          [preInvId, m21_6x9]
        );
        await tx21.query("UPDATE public.invoices SET subtotal = 18500.00, grand_total = 18500.00, status = 'ISSUED', issued_at = NOW() WHERE id = $1", [preInvId]);
        await tx21.query("INSERT INTO public.payments (invoice_id, cashier_user_id, amount, idempotency_key) VALUES ($1, $2, 5000.00, $3)", [preInvId, uCashier, randomUUID()]);
        await tx21.query("COMMIT");
      } catch (e) {
        await tx21.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        tx21.release();
      }

      // Apply 022 cleanly
      await runMigrations({ env: { MIGRATION_DATABASE_URL: db21.url }, verbose: false });

      const preLedgerAfter = await pool21.query<{ effective_grand_total: string; effective_paid: string; balance_due: string; vehicle_category: string }>(
        "SELECT effective_grand_total::text, effective_paid::text, balance_due::text, vehicle_category FROM public.invoice_ledger_view WHERE invoice_id = $1",
        [preInvId]
      );
      assert.deepEqual(preLedgerAfter.rows[0], {
        effective_grand_total: "18500.00",
        effective_paid: "5000.00",
        balance_due: "13500.00",
        vehicle_category: "TRACTOR",
      });

      const app21UrlObj = new URL(db21.url);
      app21UrlObj.username = "npr_app_user";
      app21UrlObj.password = process.env.TEST_APP_USER_PASSWORD ?? "test_only_app_password_2b2";
      appPool21 = new Pool({ connectionString: app21UrlObj.toString(), max: 4 });
      const app21 = createApp({ pool: appPool21, securityConfig: buildConfig() });
      server21 = await new Promise<Server>((resolve) => {
        const s = app21.listen(0, "127.0.0.1", () => resolve(s));
      });
      const base21 = `http://127.0.0.1:${(server21.address() as AddressInfo).port}`;
      const l21 = await fetch(`${base21}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", "X-Forwarded-For": "198.51.100.88" },
        body: JSON.stringify({ username: "c21", password: pwd }),
      });
      assert.equal(l21.status, 200);
      const c21Cookie = extractCookie(l21.headers.get("set-cookie"));

      const post022Mixed = await fetch(`${base21}/api/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Cookie: c21Cookie },
        body: JSON.stringify({
          customerId: c21,
          items: [
            { materialId: m21_6x9, vehicleCategory: "TRACTOR", pricingUnit: "LOAD", quantity: "1.00" },
            { materialId: m21_34, vehicleCategory: "TIPPER", pricingUnit: "FT3", quantity: "10.000" },
          ],
          hasTransport: false,
          transportFee: "0.00",
          initialPaymentAmount: "0.00",
          idempotencyKey: randomUUID(),
        }),
      });
      assert.equal(post022Mixed.status, 201);
      const post022Json = (await post022Mixed.json()) as any;
      assert.equal(post022Json.data.invoice.vehicleCategory, "MIXED");
      assert.equal(post022Json.data.invoice.unitSnapshot, "MIXED");
      assert.equal(post022Json.data.invoice.grandTotal, "20850.00");
    } finally {
      if (server21) await new Promise<void>((r) => server21!.close(() => r()));
      if (appPool21) await appPool21.end();
      await pool21.end();
      await dropOwnedDisposableTestDatabase(adminPool, db21.databaseName, TEST_DB.databaseName, ownedDbs21);
    }
  });
});
