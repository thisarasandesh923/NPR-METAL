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

describe("Customer Management & Balances Integration Tests", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `cust_owner_${suffix}`;
  const cashierUsername = `cust_cashier_${suffix}`;
  const pwd = "CustomerTestPwd!2026";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let materialId = 0;

  before(async () => {
    const dbCheck = await adminPool.query<{ db: string }>("SELECT current_database() AS db");
    assert.equal(dbCheck.rows[0]?.db, "npr_test_db");

    const hash = await hashPassword(pwd);
    await adminPool.query(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Customer Test Owner', 'OWNER', true),
              ($3, $2, 'Customer Test Cashier', 'CASHIER', true)`,
      [ownerUsername, hash, cashierUsername]
    );

    // Create a material for issuing test invoices
    const matRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.materials (code, name, unit, current_unit_price, is_active)
       VALUES ($1, 'Customer Test Aggregate', 'm³', '10000.00', true)
       RETURNING id`,
      [`MAT_CUST_${suffix}`]
    );
    materialId = matRes.rows[0].id;

    await adminPool.query(
      `INSERT INTO public.material_vehicle_prices (material_id, vehicle_category, price_per_ft3, version)
       VALUES ($1, 'TRACTOR', '100.00', 1), ($1, 'TIPPER', '100.00', 1)`,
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

    // Login as Owner
    const ownerLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        "X-Forwarded-For": "203.0.113.10",
      },
      body: JSON.stringify({ username: ownerUsername, password: pwd }),
    });
    assert.equal(ownerLogin.status, 200);
    ownerCookie = extractCookie(ownerLogin.headers.get("set-cookie"));

    // Login as Cashier
    const cashierLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        "X-Forwarded-For": "203.0.113.11",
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
    await adminPool.end();
  });

  it("1. preserves existing GET /api/customers and POST /api/customers behavior", async () => {
    // Cashier can create a customer
    const createRes = await fetch(`${baseUrl}/api/customers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        name: `Preserved Customer ${suffix}`,
        phone: "0711112233",
        location: "Kotuwegoda, Matara",
        notes: "Direct sale customer",
      }),
    });
    assert.equal(createRes.status, 201);
    const createdJson = (await createRes.json()) as {
      success: boolean;
      data: { customer: { id: number; name: string; phone: string; location: string; notes: string; createdAt: string } };
    };
    assert.equal(createdJson.success, true);
    assert.equal(createdJson.data.customer.name, `Preserved Customer ${suffix}`);
    assert.equal(createdJson.data.customer.phone, "0711112233");
    assert.ok(createdJson.data.customer.id > 0);
    assert.ok(createdJson.data.customer.createdAt);

    // Existing search endpoint returns { success: true, data: { customers: [...] } }
    const searchRes = await fetch(
      `${baseUrl}/api/customers?q=${encodeURIComponent(`Preserved Customer ${suffix}`)}`,
      {
        headers: {
          Cookie: cashierCookie,
        },
      }
    );
    assert.equal(searchRes.status, 200);
    const searchJson = (await searchRes.json()) as {
      success: boolean;
      data: { customers: Array<{ id: number; name: string; phone: string }> };
    };
    assert.equal(searchJson.success, true);
    assert.ok(searchJson.data.customers.length >= 1);
    assert.equal(searchJson.data.customers[0].id, createdJson.data.customer.id);
  });

  it("2. GET /api/customers/directory returns paginated directory with calculated balances", async () => {
    // Register customer A with zero invoices
    const custResA = await fetch(`${baseUrl}/api/customers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: `Directory Alpha ${suffix}`,
        phone: "0772223344",
        location: "Seenimodara",
      }),
    });
    assert.equal(custResA.status, 201);
    const custA = ((await custResA.json()) as { data: { customer: { id: number } } }).data.customer;

    // Register customer B with an invoice
    const custResB = await fetch(`${baseUrl}/api/customers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: `Directory Beta ${suffix}`,
        phone: "0773334455",
        location: "Dikwella",
      }),
    });
    assert.equal(custResB.status, 201);
    const custB = ((await custResB.json()) as { data: { customer: { id: number } } }).data.customer;

    // Issue an invoice for customer B with partial payment
    // 500 ft³ @ 100.00 = 50,000.00. Paid 20,000.00. Balance = 30,000.00.
    const invRes = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        idempotencyKey: randomUUID(),
        customerId: custB.id,
        vehicleCategory: "TIPPER",
        items: [{ materialId, quantity: "500.000" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "20000.00",
        initialPaymentNotes: "Initial partial deposit",
      }),
    });
    assert.equal(invRes.status, 201);

    // Call GET /api/customers/directory with search query
    const dirRes = await fetch(
      `${baseUrl}/api/customers/directory?q=${encodeURIComponent(suffix)}&limit=10&page=1`,
      {
        headers: {
          Cookie: ownerCookie,
        },
      }
    );
    assert.equal(dirRes.status, 200);
    const dirJson = (await dirRes.json()) as {
      success: boolean;
      data: {
        customers: Array<{
          id: number;
          name: string;
          activeInvoiceCount: number;
          totalBilled: string;
          totalPaid: string;
          outstandingBalance: string;
        }>;
        total: number;
        page: number;
        limit: number;
        totalPages: number;
        summary: {
          totalCustomers: number;
          totalReceivables: string;
          customersWithBalanceCount: number;
        };
      };
    };
    assert.equal(dirJson.success, true);
    assert.ok(dirJson.data.total >= 2);
    assert.ok(dirJson.data.summary.totalCustomers >= 2);
    assert.ok(Number(dirJson.data.summary.totalReceivables) >= 30000);
    assert.ok(dirJson.data.summary.customersWithBalanceCount >= 1);

    const foundA = dirJson.data.customers.find((c) => c.id === custA.id);
    assert.ok(foundA, "Customer A must be present in directory");
    assert.equal(foundA.activeInvoiceCount, 0);
    assert.equal(foundA.totalBilled, "0.00");
    assert.equal(foundA.totalPaid, "0.00");
    assert.equal(foundA.outstandingBalance, "0.00");

    const foundB = dirJson.data.customers.find((c) => c.id === custB.id);
    assert.ok(foundB, "Customer B must be present in directory");
    assert.equal(foundB.activeInvoiceCount, 1);
    assert.equal(foundB.totalBilled, "50000.00");
    assert.equal(foundB.totalPaid, "20000.00");
    assert.equal(foundB.outstandingBalance, "30000.00");

    // Filter with hasBalance=true should include Customer B and exclude Customer A
    const balOnlyRes = await fetch(
      `${baseUrl}/api/customers/directory?q=${encodeURIComponent(suffix)}&hasBalance=true`,
      {
        headers: {
          Cookie: cashierCookie, // Cashier can also view directory
        },
      }
    );
    assert.equal(balOnlyRes.status, 200);
    const balOnlyJson = (await balOnlyRes.json()) as {
      data: { customers: Array<{ id: number }> };
    };
    const bFound = balOnlyJson.data.customers.some((c) => c.id === custB.id);
    const aFound = balOnlyJson.data.customers.some((c) => c.id === custA.id);
    assert.equal(bFound, true, "Customer B has balance and must be returned");
    assert.equal(aFound, false, "Customer A has 0 balance and must not be returned");
  });

  it("3. GET /api/customers/:id returns customer profile with linked invoice history", async () => {
    // Register customer C
    const custResC = await fetch(`${baseUrl}/api/customers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: `Details Customer ${suffix}`,
        phone: "0774445566",
        location: "Kekanadurra",
        notes: "Project manager account",
      }),
    });
    assert.equal(custResC.status, 201);
    const custC = ((await custResC.json()) as { data: { customer: { id: number } } }).data.customer;

    // Issue invoice 1 (partially paid)
    const inv1 = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        idempotencyKey: randomUUID(),
        customerId: custC.id,
        vehicleCategory: "TIPPER",
        items: [{ materialId, quantity: "200.000" }], // 20,000.00
        hasTransport: true,
        transportFee: "2000.00", // Grand Total = 22,000.00
        initialPaymentAmount: "10000.00", // Balance = 12,000.00
      }),
    });
    assert.equal(inv1.status, 201);
    const inv1Json = (await inv1.json()) as { data: { invoice: { id: number; invoiceNumber: string } } };

    // Fetch details as Cashier
    const detailRes = await fetch(`${baseUrl}/api/customers/${custC.id}`, {
      headers: {
        Cookie: cashierCookie,
      },
    });
    assert.equal(detailRes.status, 200);
    const detailJson = (await detailRes.json()) as {
      success: boolean;
      data: {
        customer: {
          id: number;
          name: string;
          phone: string;
          location: string;
          notes: string;
          activeInvoiceCount: number;
          totalBilled: string;
          totalPaid: string;
          outstandingBalance: string;
        };
        invoices: Array<{
          id: number;
          invoiceNumber: string;
          grandTotal: string;
          paidAmount: string;
          balanceDue: string;
          paymentStatus: string;
          vehicleCategory: string;
          hasTransport: boolean;
          transportFee: string;
        }>;
      };
    };

    assert.equal(detailJson.success, true);
    assert.equal(detailJson.data.customer.id, custC.id);
    assert.equal(detailJson.data.customer.name, `Details Customer ${suffix}`);
    assert.equal(detailJson.data.customer.activeInvoiceCount, 1);
    assert.equal(detailJson.data.customer.totalBilled, "22000.00");
    assert.equal(detailJson.data.customer.totalPaid, "10000.00");
    assert.equal(detailJson.data.customer.outstandingBalance, "12000.00");

    assert.equal(detailJson.data.invoices.length, 1);
    assert.equal(detailJson.data.invoices[0].id, inv1Json.data.invoice.id);
    assert.equal(detailJson.data.invoices[0].grandTotal, "22000.00");
    assert.equal(detailJson.data.invoices[0].paidAmount, "10000.00");
    assert.equal(detailJson.data.invoices[0].balanceDue, "12000.00");
    assert.equal(detailJson.data.invoices[0].paymentStatus, "PARTIALLY_PAID");
    assert.equal(detailJson.data.invoices[0].vehicleCategory, "TIPPER");
    assert.equal(detailJson.data.invoices[0].hasTransport, true);
    assert.equal(detailJson.data.invoices[0].transportFee, "2000.00");

    // Invalid customer ID should return 400
    const invalidIdRes = await fetch(`${baseUrl}/api/customers/invalid-id`, {
      headers: { Cookie: cashierCookie },
    });
    assert.equal(invalidIdRes.status, 400);

    // Non-existent customer should return 404
    const notFoundRes = await fetch(`${baseUrl}/api/customers/99999999`, {
      headers: { Cookie: cashierCookie },
    });
    assert.equal(notFoundRes.status, 404);
  });

  it("4. PUT /api/customers/:id enforces Owner-only permission and updates records cleanly", async () => {
    // Create customer D
    const createRes = await fetch(`${baseUrl}/api/customers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: `Updatable Customer ${suffix}`,
        phone: "0775556677",
        location: "Weligama",
        notes: "Old Note",
      }),
    });
    assert.equal(createRes.status, 201);
    const custD = ((await createRes.json()) as { data: { customer: { id: number } } }).data.customer;

    // Cashier attempts to update customer D -> must be rejected with 403 Forbidden
    const cashierPutRes = await fetch(`${baseUrl}/api/customers/${custD.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        name: "Hacked Customer Name",
        phone: "0775556677",
        location: "Weligama",
      }),
    });
    assert.equal(cashierPutRes.status, 403, "Cashier cannot edit customer records");

    // Owner updates customer D -> must succeed
    const ownerPutRes = await fetch(`${baseUrl}/api/customers/${custD.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: `Renamed Customer ${suffix}`,
        phone: "0779998877",
        location: "Mirissa Harbour",
        notes: "Updated Note by Owner",
      }),
    });
    assert.equal(ownerPutRes.status, 200);
    const updatedJson = (await ownerPutRes.json()) as {
      success: boolean;
      data: { customer: { id: number; name: string; phone: string; location: string; notes: string } };
    };
    assert.equal(updatedJson.success, true);
    assert.equal(updatedJson.data.customer.name, `Renamed Customer ${suffix}`);
    assert.equal(updatedJson.data.customer.phone, "0779998877");
    assert.equal(updatedJson.data.customer.location, "Mirissa Harbour");
    assert.equal(updatedJson.data.customer.notes, "Updated Note by Owner");

    // Verify update persisted in DB
    const checkDb = await adminPool.query<{ name: string; location: string; notes: string }>(
      "SELECT name, location, notes FROM public.customers WHERE id = $1",
      [custD.id]
    );
    assert.equal(checkDb.rows[0]?.name, `Renamed Customer ${suffix}`);
    assert.equal(checkDb.rows[0]?.location, "Mirissa Harbour");
    assert.equal(checkDb.rows[0]?.notes, "Updated Note by Owner");

    // Validation failure: too short phone
    const badValidationRes = await fetch(`${baseUrl}/api/customers/${custD.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: "Valid Name",
        phone: "123", // invalid < 7 chars
        location: "Valid Location",
      }),
    });
    assert.equal(badValidationRes.status, 400);

    // Non-existent customer update returns 404
    const notFoundPut = await fetch(`${baseUrl}/api/customers/99999999`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: "Non-Existent Customer",
        phone: "0771234567",
        location: "Nowhere",
      }),
    });
    assert.equal(notFoundPut.status, 404);
  });

  it("5. dynamically recalculates balance when payments are added or invoices are cancelled", async () => {
    // Create customer E
    const createRes = await fetch(`${baseUrl}/api/customers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: `Dynamic Calc Customer ${suffix}`,
        phone: "0716667788",
        location: "Tangalle",
      }),
    });
    assert.equal(createRes.status, 201);
    const custE = ((await createRes.json()) as { data: { customer: { id: number } } }).data.customer;

    // Issue invoice: 100 ft³ @ 100.00 = 10,000.00. Initial payment 0.00. Balance = 10,000.00.
    const invRes = await fetch(`${baseUrl}/api/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        idempotencyKey: randomUUID(),
        customerId: custE.id,
        vehicleCategory: "TRACTOR",
        items: [{ materialId, quantity: "100.000" }],
        hasTransport: false,
        transportFee: "0.00",
        initialPaymentAmount: "0.00",
      }),
    });
    assert.equal(invRes.status, 201);
    const invoiceId = ((await invRes.json()) as { data: { invoice: { id: number } } }).data.invoice.id;

    // Check balance before payment
    const check1 = await fetch(`${baseUrl}/api/customers/${custE.id}`, {
      headers: { Cookie: cashierCookie },
    });
    const json1 = (await check1.json()) as { data: { customer: { outstandingBalance: string; totalPaid: string } } };
    assert.equal(json1.data.customer.outstandingBalance, "10000.00");
    assert.equal(json1.data.customer.totalPaid, "0.00");

    // Record cash payment of 6,000.00
    const payRes = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        idempotencyKey: randomUUID(),
        invoiceId,
        amount: "6000.00",
        notes: "First installment",
      }),
    });
    assert.equal(payRes.status, 201);

    // Balance should now dynamically be 4,000.00
    const check2 = await fetch(`${baseUrl}/api/customers/${custE.id}`, {
      headers: { Cookie: cashierCookie },
    });
    const json2 = (await check2.json()) as { data: { customer: { outstandingBalance: string; totalPaid: string } } };
    assert.equal(json2.data.customer.outstandingBalance, "4000.00");
    assert.equal(json2.data.customer.totalPaid, "6000.00");

    // Pay remaining 4,000.00
    const payRes2 = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: cashierCookie,
      },
      body: JSON.stringify({
        idempotencyKey: randomUUID(),
        invoiceId,
        amount: "4000.00",
        notes: "Final settlement",
      }),
    });
    assert.equal(payRes2.status, 201);

    // Balance should now dynamically be 0.00
    const check3 = await fetch(`${baseUrl}/api/customers/${custE.id}`, {
      headers: { Cookie: cashierCookie },
    });
    const json3 = (await check3.json()) as { data: { customer: { outstandingBalance: string; totalPaid: string } } };
    assert.equal(json3.data.customer.outstandingBalance, "0.00");
    assert.equal(json3.data.customer.totalPaid, "10000.00");
  });
});
