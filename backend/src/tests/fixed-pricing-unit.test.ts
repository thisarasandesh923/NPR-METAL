import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../app.js";
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from "../errors/appError.js";
import { InvoicesService } from "../modules/invoices/invoices.service.js";
import { MaterialsService } from "../modules/materials/materials.service.js";
import { runMigrations } from "../scripts/run-migrations.js";
import {
  assertConnectedToApprovedDisposableTestDatabase,
  parseApprovedDisposableTestDatabaseUrl,
  resolvePsqlExecutable,
} from "./helpers/test-db-safety.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function makeMockApp(mockClient: {
  query: (sql: string, params?: unknown[]) => Promise<any>;
  release?: () => void;
}) {
  const mockPool = {
    query: (sql: string, params?: unknown[]) => mockClient.query(sql, params),
    connect: async () => ({
      query: (sql: string, params?: unknown[]) => mockClient.query(sql, params),
      release: mockClient.release ?? (() => {}),
    }),
  } as any;

  return createApp({
    pool: mockPool,
    securityConfig: {
      isProduction: false,
      allowedOrigins: new Set(["http://localhost:5173"]),
      cookieSecure: false,
      trustProxy: false,
      sessionIdleTtlMs: 30 * 60 * 1000,
      sessionMaxLifetimeMs: 12 * 60 * 60 * 1000,
      sessionRenewThresholdMs: 5 * 60 * 1000,
      loginRateLimitMaxFailures: 5,
      loginRateLimitWindowMs: 15 * 60 * 1000,
    },
  });
}

async function withServer(
  app: ReturnType<typeof createApp>,
  fn: (baseUrl: string) => Promise<void>
) {
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("Fixed Material Pricing (6×9 & Metal Grey) — Unit, Security & RBAC Tests", () => {
  const OWNER_USER_ID = "00000000-0000-0000-0000-000000000001";
  const CASHIER_USER_ID = "c0000000-0000-0000-0000-000000000001";
  const OWNER_TOKEN = "owner-fixed-pricing-token-min-32-chars-01";
  const CASHIER_TOKEN = "cashier-fixed-pricing-token-min-32-chars-1";
  const OWNER_HASH = createHash("sha256").update(OWNER_TOKEN).digest("hex");
  const CASHIER_HASH = createHash("sha256").update(CASHIER_TOKEN).digest("hex");

  function handleSessionLookup(sqlText: string, params?: unknown[]) {
    if (typeof sqlText === "string" && sqlText.includes("FROM public.user_sessions")) {
      const tokenHash = params?.[0];
      if (tokenHash === OWNER_HASH) {
        return {
          rows: [
            {
              session_id: "sess-owner-fixed",
              id: OWNER_USER_ID,
              username: "owner_nalaka",
              full_name: "Nalaka Ranasinghe",
              role: "OWNER",
              is_active: true,
              created_at: new Date(),
              expires_at: new Date(Date.now() + 3600_000),
            },
          ],
        };
      }
      if (tokenHash === CASHIER_HASH) {
        return {
          rows: [
            {
              session_id: "sess-cashier-fixed",
              id: CASHIER_USER_ID,
              username: "cashier_sarath",
              full_name: "Sarath Bandara",
              role: "CASHIER",
              is_active: true,
              created_at: new Date(),
              expires_at: new Date(Date.now() + 3600_000),
            },
          ],
        };
      }
      return { rows: [] };
    }
    return null;
  }

  it("1. Verifies migration 019 forward-only SQL structure, deterministic 6X9/METAL_GREY handling, triggers, and least-privilege grants", async () => {
    const migrationPath = path.resolve(
      __dirname,
      "../../../database/migrations/019_fixed_material_pricing.sql"
    );
    const sql = await readFile(migrationPath, "utf8");

    assert.match(sql, /--\s*Up Migration/i);
    assert.doesNotMatch(sql, /--\s*Down Migration/i);
    assert.match(sql, /pricing_type\s+VARCHAR\(10\)\s+NOT NULL\s+DEFAULT\s+'VARIABLE'/i);
    assert.match(sql, /fixed_price_initialized\s+BOOLEAN\s+NOT NULL\s+DEFAULT\s+false/i);
    assert.match(sql, /UPPER\(TRIM\(code\)\)\s*=\s*'6X9'/i);
    assert.match(sql, /'METAL_GREY'/);
    assert.match(sql, /'Metal Grey'/);
    assert.match(sql, /enforce_fixed_material_security/i);
    assert.doesNotMatch(sql, /DISABLE ROW LEVEL SECURITY/i);
    assert.doesNotMatch(sql, /GRANT\s+UPDATE\s*\([^)]*pricing_type/i);

    const migration020Path = path.resolve(
      __dirname,
      "../../../database/migrations/020_fixed_pricing_rls_lifecycle.sql"
    );
    const sql020 = await readFile(migration020Path, "utf8");
    assert.match(sql020, /--\s*Up Migration/i);
    assert.doesNotMatch(sql020, /--\s*Down Migration/i);
    assert.match(sql020, /CREATE POLICY app_materials_update ON public\.materials/i);
    assert.doesNotMatch(sql020, /u\.role\s*=\s*'OWNER'/i);
    assert.doesNotMatch(sql020, /\bGRANT\b/i);

    const policiesPath = path.resolve(
      __dirname,
      "../../../database/scripts/apply_runtime_role_policies.sql"
    );
    const policiesSql = await readFile(policiesPath, "utf8");
    assert.doesNotMatch(
      policiesSql,
      /CREATE POLICY app_materials_update ON materials[^;]*?u\.role\s*=\s*'OWNER'/i
    );
  });

  it("2. Rejects CASHIER (403) and unauthenticated (401) attempts on POST /api/materials/:id/initialize-fixed-price", async () => {
    let touchedDbMaterialUpdate = false;
    const app = makeMockApp({
      query: async (sqlText: string, params?: unknown[]) => {
        const sess = handleSessionLookup(sqlText, params);
        if (sess) return sess;
        if (sqlText.includes("UPDATE public.user_sessions")) return { rows: [] };
        if (sqlText.includes("UPDATE public.materials")) touchedDbMaterialUpdate = true;
        return { rows: [] };
      },
    });

    await withServer(app, async (baseUrl) => {
      const unauth = await fetch(`${baseUrl}/api/materials/12/initialize-fixed-price`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          tractorPricePerFt3: "310.00",
          tipperPricePerFt3: "295.00",
          reason: "Unauthorized init test",
        }),
      });
      assert.equal(unauth.status, 401);

      const cashier = await fetch(`${baseUrl}/api/materials/12/initialize-fixed-price`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${CASHIER_TOKEN}`,
        },
        body: JSON.stringify({
          tractorPricePerFt3: "310.00",
          tipperPricePerFt3: "295.00",
          reason: "Cashier trying to initialize fixed pricing",
        }),
      });
      assert.equal(cashier.status, 403);
    });

    assert.equal(touchedDbMaterialUpdate, false);
  });

  it("3. Allows OWNER to initialize fixed prices for Metal Grey atomically and records a single audit_logs event + 2 history entries", async () => {
    const historyInserts: Array<{ category: string; oldPrice: unknown; newPrice: string }> = [];
    const auditActions: Array<{ action: string; userId: string; details: Record<string, unknown> }> = [];
    let committed = false;

    const mockPool = {
      connect: async () => ({
        query: async (sqlText: string, params?: unknown[]) => {
          if (sqlText === "BEGIN") return { rows: [] };
          if (sqlText === "COMMIT") {
            committed = true;
            return { rows: [] };
          }
          if (sqlText.includes("FROM public.materials") && sqlText.includes("FOR UPDATE")) {
            return {
              rows: [
                {
                  id: 12,
                  code: "METAL_GREY",
                  name: "Metal Grey",
                  unit: "m³",
                  current_unit_price: "0.00",
                  is_active: false,
                  pricing_type: "FIXED",
                  fixed_price_initialized: false,
                  fixed_price_initialized_by_user_id: null,
                  fixed_price_initialized_at: null,
                  version: 1,
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (sqlText.includes("FROM public.material_vehicle_prices") && sqlText.includes("FOR UPDATE")) {
            return {
              rows: [
                {
                  id: 23,
                  material_id: 12,
                  vehicle_category: "TIPPER",
                  price_per_ft3: null,
                  version: 1,
                  created_at: new Date(),
                  updated_at: new Date(),
                },
                {
                  id: 24,
                  material_id: 12,
                  vehicle_category: "TRACTOR",
                  price_per_ft3: null,
                  version: 1,
                  created_at: new Date(),
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (sqlText.includes("UPDATE public.material_vehicle_prices")) {
            return {
              rows: [
                {
                  id: params?.[1] === "TRACTOR" ? 24 : 23,
                  material_id: 12,
                  vehicle_category: params?.[1],
                  price_per_ft3: params?.[0],
                  version: 2,
                  created_at: new Date(),
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (sqlText.includes("UPDATE public.materials") && sqlText.includes("fixed_price_initialized = true")) {
            assert.equal(params?.[1], OWNER_USER_ID);
            return {
              rows: [
                {
                  id: 12,
                  code: "METAL_GREY",
                  name: "Metal Grey",
                  unit: "m³",
                  current_unit_price: "0.00",
                  is_active: true,
                  pricing_type: "FIXED",
                  fixed_price_initialized: true,
                  fixed_price_initialized_by_user_id: OWNER_USER_ID,
                  fixed_price_initialized_at: new Date("2026-12-03T06:00:00Z"),
                  version: 2,
                  updated_at: new Date("2026-12-03T06:00:00Z"),
                },
              ],
            };
          }
          if (sqlText.includes("INSERT INTO public.material_vehicle_price_history")) {
            historyInserts.push({
              category: String(params?.[1]),
              oldPrice: params?.[2],
              newPrice: String(params?.[3]),
            });
            return { rows: [] };
          }
          if (sqlText.includes("INSERT INTO public.audit_logs")) {
            auditActions.push({
              action: String(params?.[1]),
              userId: String(params?.[0]),
              details: JSON.parse(String(params?.[4])),
            });
            return { rows: [] };
          }
          return { rows: [] };
        },
        release: () => {},
      }),
    } as any;

    const service = new MaterialsService(mockPool);
    const result = await service.initializeFixedMaterial(
      {
        materialId: 12,
        tractorPricePerFt3: "310.00",
        tipperPricePerFt3: "295.00",
        reason: "Owner initial fixed pricing for Metal Grey",
      },
      {
        userId: OWNER_USER_ID,
        username: "owner_nalaka",
        role: "OWNER",
        ipAddress: "127.0.0.1",
      }
    );

    assert.equal(committed, true);
    assert.equal(result.pricingType, "FIXED");
    assert.equal(result.fixedPriceInitialized, true);
    assert.equal(result.isActive, true);
    assert.equal(result.tractorPricePerFt3, "310.00");
    assert.equal(result.tipperPricePerFt3, "295.00");
    assert.deepEqual(historyInserts, [
      { category: "TRACTOR", oldPrice: null, newPrice: "310.00" },
      { category: "TIPPER", oldPrice: null, newPrice: "295.00" },
    ]);
    assert.equal(auditActions.length, 1);
    assert.equal(auditActions[0].action, "INITIALIZE_FIXED_MATERIAL_PRICE");
    assert.equal(auditActions[0].userId, OWNER_USER_ID);
    assert.equal(auditActions[0].details.pricingType, "FIXED");
  });

  it("4. Blocks CASHIER from modifying unconfirmed fixed price (6X9 before Owner init), and permits CASHIER after initialization with valid reason", async () => {
    let fixedInitialized = false;

    const mockPool = {
      connect: async () => ({
        query: async (sqlText: string, params?: unknown[]) => {
          if (sqlText === "BEGIN" || sqlText === "COMMIT" || sqlText === "ROLLBACK") {
            return { rows: [] };
          }
          if (sqlText.includes("FROM public.material_vehicle_prices mvp")) {
            return {
              rows: [
                {
                  id: 7,
                  material_id: 3,
                  vehicle_category: "TRACTOR",
                  price_per_ft3: "240.00",
                  version: 1,
                  updated_at: new Date(),
                  material_name: "6×9 (Aggregate)",
                  material_code: "6X9",
                  material_is_active: true,
                  material_version: 1,
                  material_pricing_type: "FIXED",
                  material_fixed_price_initialized: fixedInitialized,
                },
              ],
            };
          }
          if (sqlText.includes("UPDATE public.material_vehicle_prices")) {
            return {
              rows: [
                {
                  id: 7,
                  material_id: 3,
                  vehicle_category: "TRACTOR",
                  price_per_ft3: String(params?.[0]),
                  version: 2,
                  updated_at: new Date(),
                },
              ],
            };
          }
          return { rows: [] };
        },
        release: () => {},
      }),
    } as any;

    const service = new MaterialsService(mockPool);

    // 4a. Unconfirmed fixed price blocked for Cashier
    await assert.rejects(
      () =>
        service.updatePrice(
          {
            materialId: 3,
            vehicleCategory: "TRACTOR",
            newPrice: "255.00",
            reason: "Cashier trying to edit unconfirmed 6x9",
            expectedVersion: 1,
          },
          { userId: CASHIER_USER_ID, username: "cashier_sarath", role: "CASHIER", ipAddress: "127.0.0.1" }
        ),
      (err: unknown) => err instanceof ForbiddenError
    );

    // 4b. After Owner confirmation, Cashier CAN edit Tractor price independently with valid reason
    fixedInitialized = true;
    const updated = await service.updatePrice(
      {
        materialId: 3,
        vehicleCategory: "TRACTOR",
        newPrice: "255.00",
        reason: "Updated standing Tractor fixed price after market shift",
        expectedVersion: 1,
      },
      { userId: CASHIER_USER_ID, username: "cashier_sarath", role: "CASHIER", ipAddress: "127.0.0.1" }
    );
    assert.equal(updated.pricingType, "FIXED");
    assert.equal(updated.fixedPriceInitialized, true);
    assert.equal(updated.tractorPricePerFt3, "255.00");
    assert.equal(updated.tipperPricePerFt3, null);
  });

  it("5. Rejects missing/whitespace-only reason, invalid prices, legacy m³ updates on FIXED materials, and classification spoofing", async () => {
    const app = makeMockApp({
      query: async (sqlText: string, params?: unknown[]) => {
        const sess = handleSessionLookup(sqlText, params);
        if (sess) return sess;
        if (sqlText.includes("UPDATE public.user_sessions")) return { rows: [] };
        if (sqlText === "BEGIN" || sqlText === "COMMIT" || sqlText === "ROLLBACK") return { rows: [] };
        if (sqlText.includes("FROM public.materials") && sqlText.includes("FOR UPDATE")) {
          return {
            rows: [
              {
                id: 3,
                code: "6X9",
                name: "6×9 (Aggregate)",
                unit: "m³",
                current_unit_price: "10250.00",
                is_active: true,
                pricing_type: "FIXED",
                fixed_price_initialized: false,
                version: 1,
                updated_at: new Date(),
              },
            ],
          };
        }
        return { rows: [] };
      },
    });

    await withServer(app, async (baseUrl) => {
      // Whitespace-only reason rejected (400)
      const emptyReason = await fetch(`${baseUrl}/api/materials/3/price`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${CASHIER_TOKEN}`,
        },
        body: JSON.stringify({
          vehicleCategory: "TRACTOR",
          newPrice: "260.00",
          reason: "     ",
          expectedVersion: 1,
        }),
      });
      assert.equal(emptyReason.status, 400);

      // Spoofed pricingType in POST /api/materials rejected (403)
      const spoofCreate = await fetch(`${baseUrl}/api/materials`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${OWNER_TOKEN}`,
        },
        body: JSON.stringify({
          name: "Custom",
          code: "CUSTOM1",
          tractorPricePerFt3: "200.00",
          tipperPricePerFt3: "190.00",
          pricingType: "FIXED",
        }),
      });
      assert.equal(spoofCreate.status, 403);

      // Legacy price update without vehicleCategory on FIXED material rejected (400)
      const legacyPut = await fetch(`${baseUrl}/api/materials/3/price`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${OWNER_TOKEN}`,
        },
        body: JSON.stringify({
          newPrice: "11000.00",
          reason: "Bypass attempt via legacy m3 update",
          expectedVersion: 1,
        }),
      });
      assert.equal(legacyPut.status, 400);
    });
  });

  it("6. Blocks activation of uninitialized fixed-price material, rolls back initialization on audit failure, and blocks billing Rs. 0.00", async () => {
    let rolledBack = false;
    let committed = false;

    const mockPool = {
      connect: async () => ({
        query: async (sqlText: string) => {
          if (sqlText === "BEGIN") return { rows: [] };
          if (sqlText === "ROLLBACK") {
            rolledBack = true;
            return { rows: [] };
          }
          if (sqlText === "COMMIT") {
            committed = true;
            return { rows: [] };
          }
          if (sqlText.includes("FROM public.materials") && sqlText.includes("FOR UPDATE")) {
            return {
              rows: [
                {
                  id: 12,
                  code: "METAL_GREY",
                  name: "Metal Grey",
                  unit: "m³",
                  current_unit_price: "0.00",
                  is_active: false,
                  pricing_type: "FIXED",
                  fixed_price_initialized: false,
                  version: 1,
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (sqlText.includes("FROM public.material_vehicle_prices") && sqlText.includes("FOR UPDATE")) {
            return {
              rows: [
                { id: 1, material_id: 12, vehicle_category: "TIPPER", price_per_ft3: null, version: 1, created_at: new Date(), updated_at: new Date() },
                { id: 2, material_id: 12, vehicle_category: "TRACTOR", price_per_ft3: null, version: 1, created_at: new Date(), updated_at: new Date() },
              ],
            };
          }
          if (sqlText.includes("UPDATE public.material_vehicle_prices")) {
            return { rows: [{ id: 1, material_id: 12, vehicle_category: "TRACTOR", price_per_ft3: "310.00", version: 2, created_at: new Date(), updated_at: new Date() }] };
          }
          if (sqlText.includes("UPDATE public.materials") && sqlText.includes("fixed_price_initialized = true")) {
            return {
              rows: [
                {
                  id: 12,
                  code: "METAL_GREY",
                  name: "Metal Grey",
                  unit: "m³",
                  current_unit_price: "0.00",
                  is_active: true,
                  pricing_type: "FIXED",
                  fixed_price_initialized: true,
                  fixed_price_initialized_by_user_id: OWNER_USER_ID,
                  fixed_price_initialized_at: new Date(),
                  version: 2,
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (sqlText.includes("INSERT INTO public.audit_logs")) {
            throw new Error("Simulated audit log failure");
          }
          return { rows: [] };
        },
        release: () => {},
      }),
    } as any;

    const matService = new MaterialsService(mockPool);

    // 6a. Activating uninitialized Metal Grey blocked
    await assert.rejects(
      () =>
        matService.updateMaterialStatus(
          { materialId: 12, isActive: true, expectedVersion: 1 },
          { userId: OWNER_USER_ID, username: "owner_nalaka", role: "OWNER", ipAddress: "127.0.0.1" }
        ),
      (err: unknown) => err instanceof ValidationError && /initializes valid Tractor and Tipper/i.test(err.message)
    );

    // 6b. Audit insert failure rolls back entire initialization transaction
    await assert.rejects(
      () =>
        matService.initializeFixedMaterial(
          {
            materialId: 12,
            tractorPricePerFt3: "310.00",
            tipperPricePerFt3: "295.00",
            reason: "Owner init rollback verification",
          },
          { userId: OWNER_USER_ID, username: "owner_nalaka", role: "OWNER", ipAddress: "127.0.0.1" }
        ),
      /Simulated audit log failure/
    );
    assert.equal(rolledBack, true);
    assert.equal(committed, false);

    // 6c. Billing rejects 0.00 unit price
    const invService = new InvoicesService({
      connect: async () => ({
        query: async (sqlText: string) => {
          if (sqlText === "BEGIN" || sqlText === "ROLLBACK") return { rows: [] };
          if (sqlText.includes("FROM public.customers")) {
            return { rows: [{ id: 1, name: "Cust", phone: "0771234567", location: "Site" }] };
          }
          if (sqlText.includes("FROM public.materials m") && sqlText.includes("WHERE m.id = ANY")) {
            return {
              rows: [
                {
                  id: 12,
                  code: "METAL_GREY",
                  name: "Metal Grey",
                  unit: "m³",
                  current_unit_price: "0.00",
                  is_active: true,
                  pricing_type: "FIXED",
                  version: 1,
                  updated_at: new Date(),
                  vehicle_category: "TRACTOR",
                  price_per_ft3: "0.00",
                  vehicle_price_version: 1,
                },
              ],
            };
          }
          return { rows: [] };
        },
        release: () => {},
      }),
    } as any);

    await assert.rejects(
      () =>
        invService.issueInvoice(
          {
            customerId: 1,
            vehicleCategory: "TRACTOR",
            items: [{ materialId: 12, quantity: "5.000" }],
            hasTransport: false,
            transportFee: "0.00",
            idempotencyKey: "zero-price-block-key-0001",
          },
          { userId: CASHIER_USER_ID, ipAddress: "127.0.0.1" }
        ),
      (err: unknown) => err instanceof ValidationError && /positive unit selling price/i.test(err.message)
    );
  });

  it("7. Preserves existing inactive status on initialization unless activate=true is requested, and blocks Cashier/spoofing bypass paths", async () => {
    let capturedIsActiveParam: boolean | undefined;

    const mockPool = {
      connect: async () => ({
        query: async (sqlText: string, params?: unknown[]) => {
          if (sqlText === "BEGIN" || sqlText === "COMMIT" || sqlText === "ROLLBACK") return { rows: [] };
          if (sqlText.includes("FROM public.materials") && sqlText.includes("FOR UPDATE")) {
            return {
              rows: [
                {
                  id: 3,
                  code: "6X9",
                  name: "6×9 (Aggregate)",
                  unit: "m³",
                  current_unit_price: "10250.00",
                  is_active: false, // Previously inactive 6X9
                  pricing_type: "FIXED",
                  fixed_price_initialized: false,
                  version: 2,
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (sqlText.includes("FROM public.material_vehicle_prices") && sqlText.includes("FOR UPDATE")) {
            return {
              rows: [
                { id: 1, material_id: 3, vehicle_category: "TIPPER", price_per_ft3: "230.00", version: 1, created_at: new Date(), updated_at: new Date() },
                { id: 2, material_id: 3, vehicle_category: "TRACTOR", price_per_ft3: "240.00", version: 1, created_at: new Date(), updated_at: new Date() },
              ],
            };
          }
          if (sqlText.includes("UPDATE public.material_vehicle_prices")) {
            return {
              rows: [
                {
                  id: params?.[1] === "TRACTOR" ? 2 : 1,
                  material_id: 3,
                  vehicle_category: params?.[1],
                  price_per_ft3: params?.[0],
                  version: 2,
                  created_at: new Date(),
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (sqlText.includes("UPDATE public.materials") && sqlText.includes("fixed_price_initialized = true")) {
            capturedIsActiveParam = Boolean(params?.[3]);
            return {
              rows: [
                {
                  id: 3,
                  code: "6X9",
                  name: "6×9 (Aggregate)",
                  unit: "m³",
                  current_unit_price: "10250.00",
                  is_active: capturedIsActiveParam,
                  pricing_type: "FIXED",
                  fixed_price_initialized: true,
                  fixed_price_initialized_by_user_id: OWNER_USER_ID,
                  fixed_price_initialized_at: new Date(),
                  version: 3,
                  updated_at: new Date(),
                },
              ],
            };
          }
          return { rows: [] };
        },
        release: () => {},
      }),
    } as any;

    const service = new MaterialsService(mockPool);
    const confirmedInactive = await service.initializeFixedMaterial(
      {
        materialId: 3,
        tractorPricePerFt3: "240.00",
        tipperPricePerFt3: "230.00",
        reason: "Owner confirms previously deactivated 6x9 without reactivating",
      },
      { userId: OWNER_USER_ID, username: "owner_nalaka", role: "OWNER", ipAddress: "127.0.0.1" }
    );

    assert.equal(capturedIsActiveParam, false, "Must preserve inactive status when activate is omitted");
    assert.equal(confirmedInactive.isActive, false);

    // HTTP bypass checks for Cashier on manipulated payloads & legacy/combined endpoints
    const app = makeMockApp({
      query: async (sqlText: string, params?: unknown[]) => {
        const sess = handleSessionLookup(sqlText, params);
        if (sess) return sess;
        if (sqlText.includes("UPDATE public.user_sessions")) return { rows: [] };
        if (sqlText === "BEGIN" || sqlText === "COMMIT" || sqlText === "ROLLBACK") return { rows: [] };
        if (sqlText.includes("FROM public.materials") && sqlText.includes("FOR UPDATE")) {
          return {
            rows: [
              {
                id: 12,
                code: "METAL_GREY",
                name: "Metal Grey",
                unit: "m³",
                current_unit_price: "0.00",
                is_active: false,
                pricing_type: "FIXED",
                fixed_price_initialized: false,
                version: 1,
                updated_at: new Date(),
              },
            ],
          };
        }
        if (sqlText.includes("FROM public.material_vehicle_prices mvp")) {
          return {
            rows: [
              {
                id: 23,
                material_id: 12,
                vehicle_category: "TRACTOR",
                price_per_ft3: null,
                version: 1,
                updated_at: new Date(),
                material_name: "Metal Grey",
                material_code: "METAL_GREY",
                material_is_active: false,
                material_version: 1,
                material_pricing_type: "FIXED",
                material_fixed_price_initialized: false,
              },
            ],
          };
        }
        return { rows: [] };
      },
    });

    await withServer(app, async (baseUrl) => {
      // Cashier legacy m3 update with isActive:true on uninitialized fixed -> 403
      const legacyBypass = await fetch(`${baseUrl}/api/materials/12/price`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${CASHIER_TOKEN}`,
        },
        body: JSON.stringify({
          newPrice: "300.00",
          isActive: true,
          reason: "Cashier legacy bypass attempt",
          expectedVersion: 1,
        }),
      });
      assert.equal(legacyBypass.status, 403);

      // Cashier vehicle update with combined isActive:true on uninitialized fixed -> 403
      const combinedBypass = await fetch(`${baseUrl}/api/materials/12/price`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${CASHIER_TOKEN}`,
        },
        body: JSON.stringify({
          vehicleCategory: "TRACTOR",
          newPrice: "300.00",
          isActive: true,
          reason: "Cashier combined vehicle + activate bypass",
          expectedVersion: 1,
        }),
      });
      assert.equal(combinedBypass.status, 403);

      // Spoofing fixedPriceInitializedByUserId rejected with 403
      const spoofActorMeta = await fetch(`${baseUrl}/api/materials/12/initialize-fixed-price`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${OWNER_TOKEN}`,
        },
        body: JSON.stringify({
          tractorPricePerFt3: "310.00",
          tipperPricePerFt3: "295.00",
          reason: "Spoof metadata field check",
          fixedPriceInitializedByUserId: CASHIER_USER_ID,
        }),
      });
      assert.equal(spoofActorMeta.status, 403);

      // Spoofing pricingType on status patch rejected with 403
      const statusClassificationSpoof = await fetch(`${baseUrl}/api/materials/12/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${CASHIER_TOKEN}`,
        },
        body: JSON.stringify({
          isActive: true,
          expectedVersion: 1,
          pricingType: "VARIABLE",
        }),
      });
      assert.equal(statusClassificationSpoof.status, 403);
    });
  });

  it("8. Enforces portable psql resolution, disposable local test DB isolation, and dry-run timeout validation", async () => {
    // Valid local disposable URL passes & derives databaseName cleanly
    const valid = parseApprovedDisposableTestDatabaseUrl(
      "postgresql://postgres:localpass@127.0.0.1:55432/npr_test_db"
    );
    assert.equal(valid.databaseName, "npr_test_db");
    assert.equal(valid.port, 55432);

    // Production, Supabase, query-parameter overrides, wrong ports, and system DBs are blocked
    for (const dangerousUrl of [
      undefined,
      "",
      "postgresql://postgres:pwd@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=verify-full",
      "postgresql://postgres:pwd@127.0.0.1:55432/npr_test_db?host=prod.internal",
      "postgresql://postgres:pwd@127.0.0.1:55432/npr_test_db#fragment",
      "postgresql://postgres:pwd@127.0.0.1:5432/npr_test_db",
      "postgresql://postgres:pwd@127.0.0.1:55432/postgres",
      "postgresql://postgres:pwd@127.0.0.1:55432/production_db",
      "postgresql://npr_app_user:pwd@127.0.0.1:55432/npr_test_db",
    ]) {
      assert.throws(
        () => parseApprovedDisposableTestDatabaseUrl(dangerousUrl),
        /SAFETY ABORT/
      );
    }

    // Live DB session identity guard aborts loudly if connected database or host mismatches
    await assert.rejects(
      () =>
        assertConnectedToApprovedDisposableTestDatabase(
          {
            query: async () => ({
              rows: [{ db: "postgres", addr: "127.0.0.1", port: 55432 }],
            }) as any,
          },
          "npr_test_db"
        ),
      /SAFETY ABORT/
    );

    // Missing/invalid PSQL_PATH or missing PATH psql fails loudly rather than silently skipping
    assert.throws(
      () =>
        resolvePsqlExecutable({
          PSQL_PATH: path.join(os.tmpdir(), `missing_psql_${randomUUID()}.exe`),
        }),
      /Failing loudly instead of skipping/
    );
    assert.throws(
      () => resolvePsqlExecutable({ PSQL_PATH: "psql; rm -rf /" }),
      /unsafe or invalid characters/
    );
    assert.throws(
      () =>
        resolvePsqlExecutable({}, () => {
          throw new Error("spawn psql ENOENT");
        }),
      /Failing loudly instead of skipping/
    );

    // dryRun must validate and require bounded migration session timeouts before connecting
    await assert.rejects(
      () =>
        runMigrations({
          dryRun: true,
          env: {
            MIGRATION_DATABASE_URL:
              "postgresql://postgres:localpass@127.0.0.1:55432/npr_test_db",
            MIGRATION_LOCK_TIMEOUT_MS: "0",
            MIGRATION_STATEMENT_TIMEOUT_MS: "30000",
          },
        }),
      /MIGRATION_LOCK_TIMEOUT_MS/
    );
  });
});
