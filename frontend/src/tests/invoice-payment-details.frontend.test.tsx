import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { testDom } from "./domSetup.ts";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { InvoiceDetailPage } from "../features/invoices/components/InvoiceDetailPage.tsx";
import type { InvoiceDetail } from "../types/billing.ts";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function flush(ms = 25): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildBaseInvoice(overrides?: Partial<InvoiceDetail>): InvoiceDetail {
  return {
    id: 501,
    invoiceNumber: "NPR-INV-000501",
    customerId: 12,
    customerName: "Ruwan Silva",
    customerPhone: "0775551234",
    customerLocation: "Tangalle",
    hasTransport: false,
    transportFee: "0.00",
    subtotal: "8500.00",
    grandTotal: "8500.00",
    effectiveGrandTotal: "8500.00",
    paidAmount: "8500.00",
    balanceDue: "0.00",
    paymentStatus: "PAID",
    invoiceStatus: "ISSUED",
    issuedByUserId: "c0000000-0000-0000-0000-000000000001",
    issuedByName: "Cashier Bandara",
    issuedAt: "2026-12-01T05:30:00.000Z",
    businessDate: "2026-12-01",
    vehicleCategory: "TRACTOR",
    unitSnapshot: "ft³",
    items: [
      {
        id: 1,
        materialId: 1,
        materialName: "3/4 Metal",
        quantity: "34.000",
        unitPrice: "250.00",
        lineTotal: "8500.00",
        unitSnapshot: "ft³",
        vehicleCategorySnapshot: "TRACTOR",
      },
    ],
    payments: [
      {
        id: 101,
        receiptNumber: "NPR-REC-000501",
        invoiceId: 501,
        cashierUserId: "c0000000-0000-0000-0000-000000000001",
        cashierName: "Cashier Bandara",
        amount: "8500.00",
        cashTendered: "10000.00",
        changeReturned: "1500.00",
        paymentMethod: "CASH",
        notes: "Paid at counter",
        createdAt: "2026-12-01T05:30:00.000Z",
      },
    ],
    ...overrides,
  };
}

describe("Invoice Detail Payment Ledger — Cash Tendered & Change Returned Regression Tests", () => {
  let container: HTMLElement;
  let root: Root | null = null;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    testDom.window.document.body.innerHTML = "<div id='root'></div>";
    container = testDom.window.document.getElementById("root")!;
    originalFetch = globalThis.fetch;
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem("npr_preferred_language", "en");

    globalThis.fetch = async (url) => {
      if (url.toString().includes("/api/auth/me")) {
        return jsonResponse(401, { success: false, error: "Unauthenticated" });
      }
      return jsonResponse(404, { success: false, error: "Not Found" });
    };
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    globalThis.fetch = originalFetch;
  });

  async function renderDetail(invoice: InvoiceDetail, userRole?: "OWNER" | "CASHIER") {
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <AuthProvider>
          <LanguageProvider>
            <InvoiceDetailPage
              initialInvoice={invoice}
              userRole={userRole}
              onBack={() => {}}
            />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush();
  }

  it("1. Displays Payment Applied (Rs. 8,500), Cash Tendered (Rs. 10,000), and Change Returned (Rs. 1,500) for CASHIER without affecting invoice totals", async () => {
    const invoice = buildBaseInvoice();
    await renderDetail(invoice, "CASHIER");

    const receiptCard = container.querySelector(
      "[data-testid='payment-receipt-NPR-REC-000501']"
    );
    assert.ok(receiptCard, "Payment receipt entry must be rendered");

    const receiptText = receiptCard.textContent ?? "";
    assert.match(receiptText, /NPR-REC-000501/);
    assert.match(receiptText, /Cashier Bandara/);
    assert.match(receiptText, /Paid at counter/);
    assert.match(receiptText, /Payment Applied/);
    assert.match(receiptText, /Rs\.\s*8,500\.00/);
    assert.match(receiptText, /Cash Tendered\s*\/\s*ලැබුණු මුදල/);
    assert.match(receiptText, /Rs\.\s*10,000\.00/);
    assert.match(receiptText, /Change Returned\s*\/\s*ඉතිරි මුදල/);
    assert.match(receiptText, /Rs\.\s*1,500\.00/);

    // Cashier must not see Owner-only Reverse Entry button
    assert.doesNotMatch(receiptText, /Reverse Entry/);

    // Summary aside remains strictly derived from applied payment & grand total
    const summaryText = container.querySelector("aside")?.textContent ?? "";
    assert.match(summaryText, /Rs\.\s*8,500\.00/);
    assert.doesNotMatch(summaryText, /10,000\.00/);
    assert.doesNotMatch(summaryText, /1,500\.00/);
  });

  it("2. Displays cash breakdown to OWNER and preserves Reverse Entry button", async () => {
    const invoice = buildBaseInvoice();
    await renderDetail(invoice, "OWNER");

    const receiptCard = container.querySelector(
      "[data-testid='payment-receipt-NPR-REC-000501']"
    );
    assert.ok(receiptCard, "Payment receipt entry must be rendered for OWNER");

    const receiptText = receiptCard.textContent ?? "";
    assert.match(receiptText, /Payment Applied/);
    assert.match(receiptText, /Rs\.\s*8,500\.00/);
    assert.match(receiptText, /Cash Tendered\s*\/\s*ලැබුණු මුදල/);
    assert.match(receiptText, /Rs\.\s*10,000\.00/);
    assert.match(receiptText, /Change Returned\s*\/\s*ඉතිරි මුදල/);
    assert.match(receiptText, /Rs\.\s*1,500\.00/);

    const reverseBtn = Array.from(receiptCard.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Reverse Entry")
    );
    assert.ok(reverseBtn, "OWNER must still see Reverse Entry button on the receipt");
  });

  it("3. Supports multiple partial payments and shows cash tendered & change returned separately per receipt", async () => {
    const invoice = buildBaseInvoice({
      subtotal: "15000.00",
      grandTotal: "15000.00",
      effectiveGrandTotal: "15000.00",
      paidAmount: "12000.00",
      balanceDue: "3000.00",
      paymentStatus: "PARTIALLY_PAID",
      payments: [
        {
          id: 201,
          receiptNumber: "NPR-REC-000601",
          invoiceId: 501,
          cashierUserId: "c1",
          cashierName: "Cashier One",
          amount: "4500.00",
          cashTendered: "5000.00",
          changeReturned: "500.00",
          paymentMethod: "CASH",
          notes: "First partial payment",
          createdAt: "2026-12-01T05:30:00.000Z",
        },
        {
          id: 202,
          receiptNumber: "NPR-REC-000602",
          invoiceId: 501,
          cashierUserId: "c2",
          cashierName: "Cashier Two",
          amount: "7500.00",
          cashTendered: "8000.00",
          changeReturned: "500.00",
          paymentMethod: "CASH",
          notes: "Second partial payment",
          createdAt: "2026-12-01T07:15:00.000Z",
        },
      ],
    });

    await renderDetail(invoice, "OWNER");

    const firstReceipt = container.querySelector(
      "[data-testid='payment-receipt-NPR-REC-000601']"
    );
    const secondReceipt = container.querySelector(
      "[data-testid='payment-receipt-NPR-REC-000602']"
    );
    assert.ok(firstReceipt && secondReceipt, "Both partial receipts must render");

    const firstText = firstReceipt.textContent ?? "";
    assert.match(firstText, /Rs\.\s*4,500\.00/);
    assert.match(firstText, /Rs\.\s*5,000\.00/);
    assert.match(firstText, /Rs\.\s*500\.00/);

    const secondText = secondReceipt.textContent ?? "";
    assert.match(secondText, /Rs\.\s*7,500\.00/);
    assert.match(secondText, /Rs\.\s*8,000\.00/);
    assert.match(secondText, /Rs\.\s*500\.00/);
  });

  it("4. Gracefully hides Cash Tendered and Change Returned for legacy payments where values are null", async () => {
    const invoice = buildBaseInvoice({
      payments: [
        {
          id: 99,
          receiptNumber: "NPR-REC-000099",
          invoiceId: 501,
          cashierUserId: "c1",
          cashierName: "Legacy Cashier",
          amount: "8500.00",
          cashTendered: null,
          changeReturned: null,
          paymentMethod: "CASH",
          notes: null,
          createdAt: "2026-10-01T05:30:00.000Z",
        },
      ],
    });

    await renderDetail(invoice, "CASHIER");

    const legacyReceipt = container.querySelector(
      "[data-testid='payment-receipt-NPR-REC-000099']"
    );
    assert.ok(legacyReceipt, "Legacy receipt must render");

    const text = legacyReceipt.textContent ?? "";
    assert.match(text, /Payment Applied/);
    assert.match(text, /Rs\.\s*8,500\.00/);
    assert.doesNotMatch(text, /Cash Tendered/);
    assert.doesNotMatch(text, /ලැබුණු මුදල/);
    assert.doesNotMatch(text, /Change Returned/);
    assert.doesNotMatch(text, /ඉතිරි මුදල/);
  });
});
