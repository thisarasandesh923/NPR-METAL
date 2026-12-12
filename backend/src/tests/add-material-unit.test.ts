import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../app.js";
import { ConflictError, ForbiddenError, ValidationError } from "../errors/appError.js";
import { MaterialsService } from "../modules/materials/materials.service.js";
import { InvoicesService } from "../modules/invoices/invoices.service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function makeMockApp(mockClient: { query: (sql: string, params?: unknown[]) => Promise<any>; release?: () => void }) {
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

describe("Add New Material Feature — Backend Unit, Security & Integration Tests", () => {
  const OWNER_USER_ID = "00000000-0000-0000-0000-000000000001";
  const CASHIER_USER_ID = "c0000000-0000-0000-0000-000000000001";
  const OWNER_TOKEN = "owner-session-token-32-chars-min-000001";
  const CASHIER_TOKEN = "cashier-session-token-32-chars-min-001";
  const OWNER_HASH = createHash("sha256").update(OWNER_TOKEN).digest("hex");
  const CASHIER_HASH = createHash("sha256").update(CASHIER_TOKEN).digest("hex");

  function handleSessionLookup(sqlText: string, params?: unknown[]) {
    if (typeof sqlText === "string" && sqlText.includes("FROM public.user_sessions")) {
      const tokenHash = params?.[0];
      if (tokenHash === OWNER_HASH) {
        return {
          rows: [
            {
              session_id: "sess-owner",
              id: OWNER_USER_ID,
              username: "owner_npr",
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
              session_id: "sess-cashier",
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

  // 1. MIGRATION 018 SQL AUDIT
  it("verifies migration 018 SQL structure for npr_app_user INSERT & sequence grants", async () => {
    const migrationPath = path.resolve(
      __dirname,
      "../../../database/migrations/018_allow_material_creation.sql"
    );
    const sql = await readFile(migrationPath, "utf8");

    assert.match(sql, /--\s*Up Migration/i);
    assert.doesNotMatch(sql, /--\s*Down Migration/i);
    assert.match(sql, /GRANT\s+USAGE,\s*SELECT\s+ON\s+SEQUENCE\s+public\.materials_id_seq\s+TO\s+npr_app_user/i);
    assert.match(sql, /GRANT\s+INSERT\s+ON\s+public\.materials\s+TO\s+npr_app_user/i);
    assert.match(sql, /CREATE\s+POLICY\s+app_materials_insert\s+ON\s+public\.materials\s+FOR\s+INSERT\s+TO\s+npr_app_user/i);
  });

  // 2. RBAC: UNAUTHENTICATED REJECTED ON POST /api/materials & AUDIT ROUTES STRICTLY OWNER-ONLY
  it("rejects unauthenticated requests (401), allows OWNER & CASHIER on POST /api/materials, and keeps audit routes OWNER-only", async () => {
    let insertedByUserIds: string[] = [];

    const app = makeMockApp({
      query: async (sqlText: string, params?: unknown[]) => {
        const sess = handleSessionLookup(sqlText, params);
        if (sess) return sess;
        if (sqlText.includes("UPDATE public.user_sessions")) return { rows: [] };
        if (sqlText === "BEGIN" || sqlText === "COMMIT" || sqlText === "ROLLBACK") {
          return { rows: [] };
        }
        if (sqlText.includes("FROM public.materials") && sqlText.includes("UPPER(TRIM(code))")) {
          return { rows: [] };
        }
        if (sqlText.includes("INSERT INTO public.materials")) {
          return {
            rows: [
              {
                id: 18,
                code: String(params?.[0]),
                name: String(params?.[1]),
                unit: "m³",
                current_unit_price: "0.00",
                is_active: true,
                version: 1,
                updated_at: new Date("2026-12-02T09:00:00Z"),
              },
            ],
          };
        }
        if (sqlText.includes("INSERT INTO public.material_vehicle_prices")) {
          return {
            rows: [
              {
                id: 80,
                material_id: 18,
                vehicle_category: String(params?.[1]),
                price_per_ft3: String(params?.[2]),
                version: 1,
                created_at: new Date(),
                updated_at: new Date(),
              },
            ],
          };
        }
        if (sqlText.includes("INSERT INTO public.audit_logs")) {
          insertedByUserIds.push(String(params?.[0]));
          return { rows: [] };
        }
        return { rows: [] };
      },
    });

    await withServer(app, async (baseUrl) => {
      const unauthRes = await fetch(`${baseUrl}/api/materials`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          name: "3/8 Metal",
          code: "3/8",
          tractorPricePerFt3: "210.00",
          tipperPricePerFt3: "200.00",
        }),
      });
      assert.equal(unauthRes.status, 401);

      // Cashier CAN create a material and actor ID comes strictly from session
      const cashierRes = await fetch(`${baseUrl}/api/materials`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${CASHIER_TOKEN}`,
        },
        body: JSON.stringify({
          userId: OWNER_USER_ID, // Spoofed body userId must be ignored
          name: "3/8 Metal",
          code: "3/8",
          tractorPricePerFt3: "210.00",
          tipperPricePerFt3: "200.00",
        }),
      });
      assert.equal(cashierRes.status, 201);

      // Cashier is blocked from viewing material price history and activity audit logs
      const cashierHistRes = await fetch(`${baseUrl}/api/materials/price-history`, {
        headers: { Cookie: `npr_session=${CASHIER_TOKEN}` },
      });
      assert.equal(cashierHistRes.status, 403);

      const cashierActivityRes = await fetch(`${baseUrl}/api/materials/activity`, {
        headers: { Cookie: `npr_session=${CASHIER_TOKEN}` },
      });
      assert.equal(cashierActivityRes.status, 403);

      // Owner CAN view activity audit logs
      const ownerActivityRes = await fetch(`${baseUrl}/api/materials/activity`, {
        headers: { Cookie: `npr_session=${OWNER_TOKEN}` },
      });
      assert.equal(ownerActivityRes.status, 200);
    });

    assert.deepEqual(insertedByUserIds, [CASHIER_USER_ID]);
  });

  // 2b. SOFT ACTIVATE / DEACTIVATE ENDPOINT (OWNER & CASHIER) + AUDIT LOG
  it("allows OWNER and CASHIER to soft activate/deactivate materials via PATCH /api/materials/:id/status with audit logging", async () => {
    let currentIsActive = true;
    let currentVersion = 1;
    const auditActions: Array<{ action: string; userId: string }> = [];

    const app = makeMockApp({
      query: async (sqlText: string, params?: unknown[]) => {
        const sess = handleSessionLookup(sqlText, params);
        if (sess) return sess;
        if (sqlText.includes("UPDATE public.user_sessions")) return { rows: [] };
        if (sqlText === "BEGIN" || sqlText === "COMMIT" || sqlText === "ROLLBACK") {
          return { rows: [] };
        }
        if (sqlText.includes("FROM public.materials") && sqlText.includes("FOR UPDATE")) {
          return {
            rows: [
              {
                id: 5,
                code: "DUST",
                name: "Dust",
                unit: "m³",
                current_unit_price: "0.00",
                is_active: currentIsActive,
                version: currentVersion,
                updated_at: new Date(),
              },
            ],
          };
        }
        if (sqlText.includes("UPDATE public.materials") && sqlText.includes("SET is_active")) {
          currentIsActive = Boolean(params?.[0]);
          currentVersion += 1;
          return {
            rows: [
              {
                id: 5,
                code: "DUST",
                name: "Dust",
                unit: "m³",
                current_unit_price: "0.00",
                is_active: currentIsActive,
                version: currentVersion,
                updated_at: new Date(),
              },
            ],
          };
        }
        if (sqlText.includes("INSERT INTO public.audit_logs")) {
          auditActions.push({
            action: String(params?.[1]),
            userId: String(params?.[0]),
          });
          return { rows: [] };
        }
        return { rows: [] };
      },
    });

    await withServer(app, async (baseUrl) => {
      // Cashier deactivates material 5
      const deactRes = await fetch(`${baseUrl}/api/materials/5/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${CASHIER_TOKEN}`,
        },
        body: JSON.stringify({
          isActive: false,
          expectedVersion: 1,
          reason: "Stock depleted at quarry",
        }),
      });
      assert.equal(deactRes.status, 200);
      const deactJson = (await deactRes.json()) as {
        data: { material: { isActive: boolean; version: number } };
      };
      assert.equal(deactJson.data.material.isActive, false);
      assert.equal(deactJson.data.material.version, 2);

      // Owner reactivates material 5
      const actRes = await fetch(`${baseUrl}/api/materials/5/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${OWNER_TOKEN}`,
        },
        body: JSON.stringify({
          isActive: true,
          expectedVersion: 2,
          reason: "Crusher dust production resumed",
        }),
      });
      assert.equal(actRes.status, 200);
      const actJson = (await actRes.json()) as {
        data: { material: { isActive: boolean; version: number } };
      };
      assert.equal(actJson.data.material.isActive, true);
      assert.equal(actJson.data.material.version, 3);
    });

    assert.deepEqual(auditActions, [
      { action: "DEACTIVATE_MATERIAL", userId: CASHIER_USER_ID },
      { action: "ACTIVATE_MATERIAL", userId: OWNER_USER_ID },
    ]);
  });

  // 3. OWNER CAN CREATE VALID MATERIAL + CREATES TRACTOR & TIPPER PRICES + AUDIT LOGS IN 1 TX
  it("allows OWNER to create a valid material with TRACTOR & TIPPER ft³ prices, history, and audit log in a single transaction", async () => {
    const queries: string[] = [];
    const insertedVehicleRows: Array<{ category: string; price: string }> = [];
    const insertedHistoryRows: Array<{ category: string; newPrice: string; oldPrice: unknown }> = [];
    let insertedAuditAction: string | null = null;
    let committed = false;

    const app = makeMockApp({
      query: async (sqlText: string, params?: unknown[]) => {
        queries.push(sqlText);
        const sess = handleSessionLookup(sqlText, params);
        if (sess) return sess;
        if (sqlText.includes("UPDATE public.user_sessions")) return { rows: [] };
        if (sqlText === "BEGIN") return { rows: [] };
        if (sqlText === "COMMIT") {
          committed = true;
          return { rows: [] };
        }
        if (sqlText.includes("FROM public.materials") && sqlText.includes("UPPER(TRIM(code))")) {
          return { rows: [] };
        }
        if (sqlText.includes("INSERT INTO public.materials")) {
          assert.equal(params?.[0], "3/8_FINE"); // normalized uppercase
          assert.equal(params?.[1], "3/8 Fine Metal");
          assert.equal(params?.[2], true);
          return {
            rows: [
              {
                id: 12,
                code: "3/8_FINE",
                name: "3/8 Fine Metal",
                unit: "m³",
                current_unit_price: "0.00",
                is_active: true,
                version: 1,
                updated_at: new Date("2026-12-02T08:00:00Z"),
              },
            ],
          };
        }
        if (sqlText.includes("INSERT INTO public.material_vehicle_prices")) {
          const category = String(params?.[1]);
          const price = String(params?.[2]);
          insertedVehicleRows.push({ category, price });
          return {
            rows: [
              {
                id: insertedVehicleRows.length + 50,
                material_id: 12,
                vehicle_category: category,
                price_per_ft3: price,
                version: 1,
                created_at: new Date("2026-12-02T08:00:00Z"),
                updated_at: new Date("2026-12-02T08:00:00Z"),
              },
            ],
          };
        }
        if (sqlText.includes("INSERT INTO public.material_vehicle_price_history")) {
          insertedHistoryRows.push({
            category: String(params?.[1]),
            oldPrice: params?.[2],
            newPrice: String(params?.[3]),
          });
          return { rows: [] };
        }
        if (sqlText.includes("INSERT INTO public.audit_logs")) {
          insertedAuditAction = String(params?.[1]);
          return { rows: [] };
        }
        return { rows: [] };
      },
    });

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/materials`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `npr_session=${OWNER_TOKEN}`,
        },
        body: JSON.stringify({
          name: "  3/8 Fine Metal  ",
          code: "  3/8_fine ",
          tractorPricePerFt3: "215.50",
          tipperPricePerFt3: 205,
        }),
      });

      assert.equal(res.status, 201);
      const body = (await res.json()) as {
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
            vehiclePrices: {
              TRACTOR: { pricePerFt3: string; version: number };
              TIPPER: { pricePerFt3: string; version: number };
            };
          };
        };
      };

      assert.equal(body.success, true);
      assert.equal(body.data.material.id, 12);
      assert.equal(body.data.material.code, "3/8_FINE");
      assert.equal(body.data.material.name, "3/8 Fine Metal");
      assert.equal(body.data.material.unit, "m³");
      assert.equal(body.data.material.currentUnitPrice, "0.00");
      assert.equal(body.data.material.isActive, true);
      assert.equal(body.data.material.tractorPricePerFt3, "215.50");
      assert.equal(body.data.material.tipperPricePerFt3, "205.00");
      assert.equal(body.data.material.vehiclePrices.TRACTOR.version, 1);
      assert.equal(body.data.material.vehiclePrices.TIPPER.version, 1);
    });

    assert.equal(committed, true);
    assert.deepEqual(insertedVehicleRows, [
      { category: "TRACTOR", price: "215.50" },
      { category: "TIPPER", price: "205.00" },
    ]);
    assert.deepEqual(insertedHistoryRows, [
      { category: "TRACTOR", oldPrice: null, newPrice: "215.50" },
      { category: "TIPPER", oldPrice: null, newPrice: "205.00" },
    ]);
    assert.equal(insertedAuditAction, "CREATE_MATERIAL");
  });

  // 4. REJECTS DUPLICATE MATERIAL CODES (BOTH APP-LEVEL CHECK & DB 23505 CONSTRAINT)
  it("rejects duplicate material code via application check and DB unique violation (409 Conflict)", async () => {
    // 4a. App-level duplicate detection
    const mockAppDuplicatePool = {
      connect: async () => ({
        query: async (sqlText: string) => {
          if (sqlText === "BEGIN" || sqlText === "ROLLBACK") return { rows: [] };
          if (sqlText.includes("UPPER(TRIM(code))")) {
            return {
              rows: [
                {
                  id: 1,
                  code: "3/4",
                  name: "3/4 Metal",
                  unit: "m³",
                  current_unit_price: "0.00",
                  is_active: true,
                  version: 1,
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

    const serviceAppDup = new MaterialsService(mockAppDuplicatePool);
    await assert.rejects(
      () =>
        serviceAppDup.createMaterial(
          {
            name: "Duplicate Metal",
            code: "3/4",
            tractorPricePerFt3: "250.00",
            tipperPricePerFt3: "240.00",
          },
          { userId: OWNER_USER_ID, role: "OWNER", ipAddress: "127.0.0.1" }
        ),
      (err: unknown) => {
        assert.ok(err instanceof ConflictError);
        assert.equal(err.statusCode, 409);
        assert.equal(err.code, "DUPLICATE_MATERIAL_CODE");
        return true;
      }
    );

    // 4b. Database unique constraint race condition (SQLSTATE 23505)
    let rolledBack = false;
    const mockDbConstraintPool = {
      connect: async () => ({
        query: async (sqlText: string) => {
          if (sqlText === "BEGIN") return { rows: [] };
          if (sqlText === "ROLLBACK") {
            rolledBack = true;
            return { rows: [] };
          }
          if (sqlText.includes("UPPER(TRIM(code))")) return { rows: [] };
          if (sqlText.includes("INSERT INTO public.materials")) {
            const pgErr = new Error("duplicate key value violates unique constraint") as Error & { code: string };
            pgErr.code = "23505";
            throw pgErr;
          }
          return { rows: [] };
        },
        release: () => {},
      }),
    } as any;

    const serviceDbDup = new MaterialsService(mockDbConstraintPool);
    await assert.rejects(
      () =>
        serviceDbDup.createMaterial(
          {
            name: "Race Metal",
            code: "RACE",
            tractorPricePerFt3: "250.00",
            tipperPricePerFt3: "240.00",
          },
          { userId: OWNER_USER_ID, role: "OWNER", ipAddress: "127.0.0.1" }
        ),
      (err: unknown) => {
        assert.ok(err instanceof ConflictError);
        assert.equal(err.statusCode, 409);
        return true;
      }
    );
    assert.equal(rolledBack, true);
  });

  // 5. REJECTS INVALID, ZERO, NEGATIVE, OR MALFORMED PRICES AND PAYLOADS
  it("rejects negative, zero, >2 decimal, and malformed prices or inputs", async () => {
    const mockService = new MaterialsService({
      connect: async () => {
        throw new Error("Should not acquire DB connection on validation failure");
      },
    } as any);

    const invalidCases = [
      { name: "Bad", code: "BAD1", tractorPricePerFt3: "-10.00", tipperPricePerFt3: "100.00" },
      { name: "Bad", code: "BAD2", tractorPricePerFt3: "0.00", tipperPricePerFt3: "100.00" },
      { name: "Bad", code: "BAD3", tractorPricePerFt3: "100.00", tipperPricePerFt3: "0" },
      { name: "Bad", code: "BAD4", tractorPricePerFt3: "100.123", tipperPricePerFt3: "100.00" },
      { name: "Bad", code: "BAD5", tractorPricePerFt3: "abc", tipperPricePerFt3: "100.00" },
      { name: "   ", code: "BAD6", tractorPricePerFt3: "100.00", tipperPricePerFt3: "100.00" },
      { name: "Bad", code: "   ", tractorPricePerFt3: "100.00", tipperPricePerFt3: "100.00" },
      { name: "Bad", code: "CODE_OVER_20_CHARACTERS_LONG", tractorPricePerFt3: "100.00", tipperPricePerFt3: "100.00" },
    ];

    for (const c of invalidCases) {
      await assert.rejects(
        () => mockService.createMaterial(c, { userId: OWNER_USER_ID, role: "OWNER", ipAddress: "127.0.0.1" }),
        (err: unknown) => err instanceof ValidationError
      );
    }

    await assert.rejects(
      () =>
        mockService.createMaterial(
          {
            name: "Good",
            code: "GOOD",
            tractorPricePerFt3: "100.00",
            tipperPricePerFt3: "100.00",
          },
          { userId: CASHIER_USER_ID, role: "GUEST", ipAddress: "127.0.0.1" }
        ),
      (err: unknown) => err instanceof ForbiddenError
    );

    await assert.rejects(
      () =>
        mockService.createMaterial(
          {
            name: "Good",
            code: "GOOD",
            tractorPricePerFt3: "100.00",
            tipperPricePerFt3: "100.00",
          },
          { userId: OWNER_USER_ID, ipAddress: "127.0.0.1" }
        ),
      (err: unknown) => err instanceof ForbiddenError
    );
  });

  // 6. TRANSACTION ROLLBACK IF ANY INSERT FAILS
  it("rolls back the entire transaction if inserting TIPPER price fails after material & TRACTOR inserts", async () => {
    let rolledBack = false;
    let committed = false;

    const failingPool = {
      connect: async () => ({
        query: async (sqlText: string, params?: unknown[]) => {
          if (sqlText === "BEGIN") return { rows: [] };
          if (sqlText === "ROLLBACK") {
            rolledBack = true;
            return { rows: [] };
          }
          if (sqlText === "COMMIT") {
            committed = true;
            return { rows: [] };
          }
          if (sqlText.includes("UPPER(TRIM(code))")) return { rows: [] };
          if (sqlText.includes("INSERT INTO public.materials")) {
            return {
              rows: [
                {
                  id: 99,
                  code: "ROLL",
                  name: "Rollback Test",
                  unit: "m³",
                  current_unit_price: "0.00",
                  is_active: true,
                  version: 1,
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (sqlText.includes("INSERT INTO public.material_vehicle_prices")) {
            if (params?.[1] === "TRACTOR") {
              return {
                rows: [
                  {
                    id: 1,
                    material_id: 99,
                    vehicle_category: "TRACTOR",
                    price_per_ft3: "150.00",
                    version: 1,
                    created_at: new Date(),
                    updated_at: new Date(),
                  },
                ],
              };
            }
            throw new Error("Simulated TIPPER insert failure");
          }
          return { rows: [] };
        },
        release: () => {},
      }),
    } as any;

    const service = new MaterialsService(failingPool);
    await assert.rejects(
      () =>
        service.createMaterial(
          {
            name: "Rollback Test",
            code: "ROLL",
            tractorPricePerFt3: "150.00",
            tipperPricePerFt3: "145.00",
          },
          { userId: OWNER_USER_ID, role: "OWNER", ipAddress: "127.0.0.1" }
        ),
      /Simulated TIPPER insert failure/
    );

    assert.equal(rolledBack, true, "Transaction must roll back on mid-transaction failure");
    assert.equal(committed, false, "Transaction must NOT commit on failure");
  });

  // 7. BILLING INTEGRATION: CREATED MATERIAL APPEARS IN CATALOG AND CAN BE BILLED WITH VEHICLE-SPECIFIC FT³ PRICE
  it("created material appears in catalog and bills using vehicle-specific ft³ prices", async () => {
    const newMatId = 15;
    const mockClient = {
      query: async (sqlText: string, params?: unknown[]) => {
        if (sqlText === "BEGIN" || sqlText === "COMMIT") return { rows: [] };
        if (sqlText.includes("pg_advisory_xact_lock")) return { rows: [] };
        if (sqlText.includes("FROM public.idempotency_records")) return { rows: [] };
        if (sqlText.includes("FROM public.customers") && sqlText.includes("id = $1")) {
          return {
            rows: [{ id: 10, name: "Kamal Perera", phone: "0771234567", location: "Matara" }],
          };
        }
        if (sqlText.includes("FROM public.materials m") && sqlText.includes("WHERE m.id = ANY")) {
          const cat = params?.[1];
          return {
            rows: [
              {
                id: newMatId,
                code: "3/8_FINE",
                name: "3/8 Fine Metal",
                unit: "m³",
                current_unit_price: "0.00",
                is_active: true,
                version: 1,
                updated_at: new Date(),
                vehicle_category: cat,
                price_per_ft3: cat === "TIPPER" ? "205.00" : "215.50",
                vehicle_price_version: 1,
              },
            ],
          };
        }
        if (sqlText.includes("FROM public.materials m") && sqlText.includes("json_agg")) {
          return {
            rows: [
              {
                id: newMatId,
                code: "3/8_FINE",
                name: "3/8 Fine Metal",
                unit: "m³",
                current_unit_price: "0.00",
                is_active: true,
                version: 1,
                updated_at: new Date(),
                vehicle_prices: [
                  { vehicleCategory: "TRACTOR", pricePerFt3: "215.50", version: 1, updatedAt: new Date().toISOString() },
                  { vehicleCategory: "TIPPER", pricePerFt3: "205.00", version: 1, updatedAt: new Date().toISOString() },
                ],
              },
            ],
          };
        }
        if (sqlText.includes("INSERT INTO public.invoices")) {
          return { rows: [{ id: 301, invoice_number: "NPR-INV-000301" }] };
        }
        if (sqlText.includes("INSERT INTO public.invoice_items")) {
          assert.equal(params?.[3], "100.000");
          assert.equal(params?.[4], "205.00"); // TIPPER price, never legacy 0.00 m³ price
          assert.equal(params?.[5], "20500.00");
          return { rows: [] };
        }
        if (sqlText.includes("UPDATE public.invoices")) return { rows: [] };
        if (sqlText.includes("INSERT INTO public.idempotency_records")) return { rows: [] };
        if (sqlText.includes("FROM public.invoice_ledger_view")) {
          return {
            rows: [
              {
                invoice_id: 301,
                invoice_number: "NPR-INV-000301",
                customer_id: 10,
                customer_name_snapshot: "Kamal Perera",
                customer_phone_snapshot: "0771234567",
                customer_location_snapshot: "Matara",
                has_transport: false,
                transport_fee: "0.00",
                subtotal: "20500.00",
                original_grand_total: "20500.00",
                effective_grand_total: "20500.00",
                effective_paid: "0.00",
                balance_due: "20500.00",
                payment_status: "UNPAID",
                invoice_status: "ISSUED",
                issued_by_user_id: CASHIER_USER_ID,
                issued_by_name: "Sarath",
                issued_at: new Date(),
                business_date: "2026-12-02",
                vehicle_category: "TIPPER",
                unit_snapshot: "ft³",
                invoice_remarks: null,
              },
            ],
          };
        }
        if (sqlText.includes("FROM public.invoice_items")) {
          return {
            rows: [
              {
                id: 1,
                material_id: newMatId,
                material_name_snapshot: "3/8 Fine Metal",
                quantity: "100.000",
                unit_price: "205.00",
                line_total: "20500.00",
                unit_snapshot: "ft³",
                vehicle_category_snapshot: "TIPPER",
              },
            ],
          };
        }
        return { rows: [] };
      },
      release: () => {},
    };

    const mockPool = {
      query: mockClient.query,
      connect: async () => mockClient,
    } as any;

    const materialsService = new MaterialsService(mockPool);
    const catalog = await materialsService.getActiveMaterials();
    assert.equal(catalog.length, 1);
    assert.equal(catalog[0].code, "3/8_FINE");
    assert.equal(catalog[0].tipperPricePerFt3, "205.00");

    const invoicesService = new InvoicesService(mockPool);
    const issued = await invoicesService.issueInvoice(
      {
        customerId: 10,
        vehicleCategory: "TIPPER",
        items: [{ materialId: newMatId, quantity: "100.000" }],
        hasTransport: false,
        transportFee: "0.00",
        idempotencyKey: "idem-new-mat-bill-0001",
      },
      { userId: CASHIER_USER_ID, ipAddress: "127.0.0.1" }
    );
    assert.equal(issued.invoice.subtotal, "20500.00");
    assert.equal(issued.invoice.items[0].unitPrice, "205.00");
  });
});
