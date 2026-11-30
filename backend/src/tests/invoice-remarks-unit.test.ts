import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { InvoicesService } from "../modules/invoices/invoices.service.js";
import { ConflictError, ValidationError } from "../errors/appError.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("Optional Invoice Remarks — Unit & Migration Tests", () => {
  const CASHIER_USER_ID = "c0000000-0000-0000-0000-000000000001";

  // ===========================================================================
  // 1. MIGRATION 017 SQL STRUCTURE & IMMUTABILITY AUDIT
  // ===========================================================================
  it("verifies migration 017 SQL structure, forward-only header, triggers, and view definition", async () => {
    const migrationPath = path.resolve(
      __dirname,
      "../../../database/migrations/017_invoice_remarks.sql"
    );
    const sql = await readFile(migrationPath, "utf8");

    // Forward-only enforcement
    assert.match(sql, /--\s*Up Migration/i);
    assert.doesNotMatch(sql, /--\s*Down Migration/i);

    // Nullable invoice_remarks column
    assert.match(sql, /ALTER\s+TABLE\s+public\.invoices\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+invoice_remarks\s+TEXT\s+NULL/i);

    // Immutability in enforce_invoice_before_update
    assert.match(sql, /NEW\.invoice_remarks\s+IS\s+DISTINCT\s+FROM\s+OLD\.invoice_remarks/);

    // View definition includes invoice_remarks
    assert.match(sql, /CREATE\s+OR\s+REPLACE\s+VIEW\s+invoice_ledger_view/i);
    assert.match(sql, /i\.invoice_remarks/);
    assert.match(sql, /ALTER\s+VIEW\s+invoice_ledger_view\s+SET\s*\(security_invoker\s*=\s*true\)/i);
  });

  // ===========================================================================
  // 2. INVOICE ISSUANCE WITH REMARKS
  // ===========================================================================
  it("issues invoice with remarks: passes trimmed remarks to draft invoice", async () => {
    let capturedRemarks: string | null = null;

    const mockClient = {
      query: async (sqlText: string, params?: any[]) => {
        if (typeof sqlText === "string" && (sqlText === "BEGIN" || sqlText === "COMMIT")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("pg_advisory_xact_lock")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.idempotency_records")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.customers") && sqlText.includes("id = $1")) {
          return {
            rows: [
              {
                id: 10,
                name: "Kamal Perera",
                phone: "0771234567",
                location: "Galle Road, Matara",
                notes: null,
              },
            ],
          };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.materials m")) {
          return {
            rows: [
              {
                id: 1,
                code: "3/4",
                name: "3/4 Metal",
                unit: "m³",
                current_unit_price: "12500.00",
                is_active: true,
                version: 1,
                updated_at: new Date(),
                vehicle_category: "TRACTOR",
                price_per_ft3: "250.00",
                vehicle_price_version: 1,
              },
            ],
          };
        }
        if (typeof sqlText === "string" && sqlText.includes("INSERT INTO public.invoices")) {
          capturedRemarks = params?.[9]; // $10 is params[9]
          return { rows: [{ id: 201, invoice_number: "NPR-INV-000201" }] };
        }
        if (typeof sqlText === "string" && sqlText.includes("INSERT INTO public.invoice_items")) {
          return { rows: [{ id: 1 }] };
        }
        if (typeof sqlText === "string" && sqlText.includes("UPDATE public.invoices") && sqlText.includes("status = 'ISSUED'")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("INSERT INTO public.idempotency_records")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.invoice_ledger_view")) {
          return {
            rows: [
              {
                invoice_id: 201,
                invoice_number: "NPR-INV-000201",
                customer_id: 10,
                customer_name_snapshot: "Kamal Perera",
                customer_phone_snapshot: "0771234567",
                customer_location_snapshot: "Galle Road, Matara",
                has_transport: false,
                transport_fee: "0.00",
                subtotal: "25000.00",
                original_grand_total: "25000.00",
                effective_grand_total: "25000.00",
                effective_paid: "0.00",
                balance_due: "25000.00",
                payment_status: "UNPAID",
                invoice_status: "ISSUED",
                issued_by_user_id: CASHIER_USER_ID,
                issued_by_name: "Cashier Bandara",
                issued_at: new Date("2026-11-29T10:00:00Z"),
                business_date: "2026-11-29",
                vehicle_category: "TRACTOR",
                unit_snapshot: "ft³",
                invoice_remarks: capturedRemarks,
              },
            ],
          };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.invoice_items WHERE invoice_id = $1")) {
          return {
            rows: [
              {
                id: 1,
                material_id: 1,
                material_name_snapshot: "3/4 Metal",
                quantity: "100.000",
                unit_price: "250.00",
                line_total: "25000.00",
                unit_snapshot: "ft³",
                vehicle_category_snapshot: "TRACTOR",
              },
            ],
          };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.payments WHERE invoice_id = $1")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.payment_adjustments pa")) {
          return { rows: [] };
        }
        return { rows: [] };
      },
      release: () => {},
    };

    const mockPool = { connect: async () => mockClient } as any;
    const service = new InvoicesService(mockPool);

    const testRemarks = "Deliver via Gate 2. Call site supervisor before arrival.";
    const result = await service.issueInvoice(
      {
        customerId: 10,
        vehicleCategory: "TRACTOR",
        items: [{ materialId: 1, quantity: "100.000" }],
        hasTransport: false,
        transportFee: "0.00",
        remarks: `  ${testRemarks}  `,
        idempotencyKey: "idem-remarks-test-0001",
      },
      { userId: CASHIER_USER_ID, ipAddress: "127.0.0.1" }
    );

    assert.equal(capturedRemarks, testRemarks);
    assert.equal(result.invoice.remarks, testRemarks);
    assert.equal(result.replayed, false);
  });

  // ===========================================================================
  // 3. IDEMPOTENCY KEY INCLUDES REMARKS & DETECTS CONFLICTS
  // ===========================================================================
  it("includes remarks in idempotency hash and rejects conflicting remarks on identical key", async () => {
    let capturedHash: string | null = null;
    const idempotencyKey = "idem-remarks-conflict-key-01";

    const mockClient = {
      query: async (sqlText: string, params?: any[]) => {
        if (typeof sqlText === "string" && (sqlText === "BEGIN" || sqlText === "COMMIT")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("pg_advisory_xact_lock")) {
          return { rows: [] };
        }
        // First check idempotency record
        if (typeof sqlText === "string" && sqlText.includes("FROM public.idempotency_records")) {
          if (capturedHash) {
            // Already recorded -> return existing record with original hash
            return {
              rows: [
                {
                  operation_type: "ISSUE_INVOICE",
                  request_hash: capturedHash,
                  actor_user_id: CASHIER_USER_ID,
                  response_status: 201,
                  response_payload: { invoice: { id: 202 } },
                  expires_at: new Date(Date.now() + 86400000),
                },
              ],
            };
          }
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("INSERT INTO public.idempotency_records")) {
          capturedHash = params?.[2]; // request_hash is $3 (index 2)
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.customers") && sqlText.includes("id = $1")) {
          return {
            rows: [
              {
                id: 10,
                name: "Kamal Perera",
                phone: "0771234567",
                location: "Matara",
              },
            ],
          };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.materials m")) {
          return {
            rows: [
              {
                id: 1,
                code: "3/4",
                name: "3/4 Metal",
                unit: "m³",
                current_unit_price: "12500.00",
                is_active: true,
                vehicle_category: "TRACTOR",
                price_per_ft3: "250.00",
                vehicle_price_version: 1,
              },
            ],
          };
        }
        if (typeof sqlText === "string" && sqlText.includes("INSERT INTO public.invoices")) {
          return { rows: [{ id: 202, invoice_number: "NPR-INV-000202" }] };
        }
        if (typeof sqlText === "string" && sqlText.includes("INSERT INTO public.invoice_items")) {
          return { rows: [{ id: 1 }] };
        }
        if (typeof sqlText === "string" && sqlText.includes("UPDATE public.invoices")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.invoice_ledger_view")) {
          return {
            rows: [
              {
                invoice_id: 202,
                invoice_number: "NPR-INV-000202",
                customer_id: 10,
                customer_name_snapshot: "Kamal Perera",
                customer_phone_snapshot: "0771234567",
                customer_location_snapshot: "Matara",
                has_transport: false,
                transport_fee: "0.00",
                subtotal: "25000.00",
                original_grand_total: "25000.00",
                effective_grand_total: "25000.00",
                effective_paid: "0.00",
                balance_due: "25000.00",
                payment_status: "UNPAID",
                invoice_status: "ISSUED",
                issued_by_user_id: CASHIER_USER_ID,
                issued_by_name: "Cashier",
                issued_at: new Date(),
                business_date: "2026-11-29",
                vehicle_category: "TRACTOR",
                unit_snapshot: "ft³",
                invoice_remarks: "First Remarks",
              },
            ],
          };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.invoice_items")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.payments")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.payment_adjustments")) {
          return { rows: [] };
        }
        return { rows: [] };
      },
      release: () => {},
    };

    const mockPool = { connect: async () => mockClient } as any;
    const service = new InvoicesService(mockPool);

    // 1. First issuance with "First Remarks"
    await service.issueInvoice(
      {
        customerId: 10,
        vehicleCategory: "TRACTOR",
        items: [{ materialId: 1, quantity: "100.000" }],
        hasTransport: false,
        transportFee: "0.00",
        remarks: "First Remarks",
        idempotencyKey,
      },
      { userId: CASHIER_USER_ID, ipAddress: "127.0.0.1" }
    );

    assert.ok(capturedHash, "Request hash must be recorded in idempotency");

    // 2. Second issuance with identical idempotencyKey but DIFFERENT remarks: "Conflicting Remarks"
    await assert.rejects(
      async () => {
        await service.issueInvoice(
          {
            customerId: 10,
            vehicleCategory: "TRACTOR",
            items: [{ materialId: 1, quantity: "100.000" }],
            hasTransport: false,
            transportFee: "0.00",
            remarks: "Conflicting Remarks",
            idempotencyKey,
          },
          { userId: CASHIER_USER_ID, ipAddress: "127.0.0.1" }
        );
      },
      (err: any) => {
        assert.equal(err.code, "IDEMPOTENCY_CONFLICT");
        assert.match(err.message, /Idempotency key has already been used for a different request/i);
        return true;
      }
    );
  });

  // ===========================================================================
  // 4. BACKWARD COMPATIBILITY: REQUEST WITHOUT REMARKS
  // ===========================================================================
  it("preserves backward compatibility when remarks are omitted or null", async () => {
    let capturedRemarks: string | null = "non-null-init";

    const mockClient = {
      query: async (sqlText: string, params?: any[]) => {
        if (typeof sqlText === "string" && (sqlText === "BEGIN" || sqlText === "COMMIT")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("pg_advisory_xact_lock")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.idempotency_records")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.customers") && sqlText.includes("id = $1")) {
          return {
            rows: [
              {
                id: 10,
                name: "Kamal Perera",
                phone: "0771234567",
                location: "Matara",
              },
            ],
          };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.materials m")) {
          return {
            rows: [
              {
                id: 1,
                code: "3/4",
                name: "3/4 Metal",
                unit: "m³",
                current_unit_price: "12500.00",
                is_active: true,
                vehicle_category: "TRACTOR",
                price_per_ft3: "250.00",
                vehicle_price_version: 1,
              },
            ],
          };
        }
        if (typeof sqlText === "string" && sqlText.includes("INSERT INTO public.invoices")) {
          capturedRemarks = params?.[9]; // $10
          return { rows: [{ id: 203, invoice_number: "NPR-INV-000203" }] };
        }
        if (typeof sqlText === "string" && sqlText.includes("INSERT INTO public.invoice_items")) {
          return { rows: [{ id: 1 }] };
        }
        if (typeof sqlText === "string" && sqlText.includes("UPDATE public.invoices")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("INSERT INTO public.idempotency_records")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.invoice_ledger_view")) {
          return {
            rows: [
              {
                invoice_id: 203,
                invoice_number: "NPR-INV-000203",
                customer_id: 10,
                customer_name_snapshot: "Kamal Perera",
                customer_phone_snapshot: "0771234567",
                customer_location_snapshot: "Matara",
                has_transport: false,
                transport_fee: "0.00",
                subtotal: "25000.00",
                original_grand_total: "25000.00",
                effective_grand_total: "25000.00",
                effective_paid: "0.00",
                balance_due: "25000.00",
                payment_status: "UNPAID",
                invoice_status: "ISSUED",
                issued_by_user_id: CASHIER_USER_ID,
                issued_by_name: "Cashier",
                issued_at: new Date(),
                business_date: "2026-11-29",
                vehicle_category: "TRACTOR",
                unit_snapshot: "ft³",
                invoice_remarks: null,
              },
            ],
          };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.invoice_items")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.payments")) {
          return { rows: [] };
        }
        if (typeof sqlText === "string" && sqlText.includes("FROM public.payment_adjustments")) {
          return { rows: [] };
        }
        return { rows: [] };
      },
      release: () => {},
    };

    const mockPool = { connect: async () => mockClient } as any;
    const service = new InvoicesService(mockPool);

    // Request without remarks field at all
    const result = await service.issueInvoice(
      {
        customerId: 10,
        vehicleCategory: "TRACTOR",
        items: [{ materialId: 1, quantity: "100.000" }],
        hasTransport: false,
        transportFee: "0.00",
        idempotencyKey: "idem-no-remarks-key-01",
      },
      { userId: CASHIER_USER_ID, ipAddress: "127.0.0.1" }
    );

    assert.equal(capturedRemarks, null);
    assert.equal(result.invoice.remarks, null);
  });
});
