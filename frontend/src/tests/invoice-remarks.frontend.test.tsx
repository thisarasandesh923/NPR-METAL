import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { testDom } from "./domSetup.ts";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { NewInvoicePage } from "../features/invoices/components/NewInvoicePage.tsx";
import { InvoiceDetailPage } from "../features/invoices/components/InvoiceDetailPage.tsx";
import { InvoicePrintThermal80 } from "../features/invoices/components/InvoicePrintThermal80.tsx";
import { InvoicePrintA5 } from "../features/invoices/components/InvoicePrintA5.tsx";
import type { InvoiceDetail, MaterialCatalogItem } from "../types/billing.ts";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function flush(ms = 35): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function setInputValue(
  input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string
): Promise<void> {
  await act(async () => {
    const prototype = Object.getPrototypeOf(input);
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (setter) {
      setter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
}

const mockMaterials: MaterialCatalogItem[] = [
  {
    id: 1,
    code: "3/4",
    name: "3/4 Metal",
    unit: "m³",
    currentUnitPrice: "12500.00",
    isActive: true,
    tractorPricePerFt3: "250.00",
    tipperPricePerFt3: "240.00",
  },
];

const baseInvoice: InvoiceDetail = {
  id: 101,
  invoiceNumber: "NPR-INV-000101",
  customerId: 5,
  customerName: "Sunil Shantha",
  customerPhone: "0771234567",
  customerLocation: "Dikwella",
  hasTransport: true,
  transportFee: "5000.00",
  subtotal: "25000.00",
  grandTotal: "30000.00",
  effectiveGrandTotal: "30000.00",
  paidAmount: "30000.00",
  balanceDue: "0.00",
  paymentStatus: "PAID",
  invoiceStatus: "ISSUED",
  issuedByUserId: "c0000000-0000-0000-0000-000000000001",
  issuedByName: "Cashier",
  issuedAt: "2026-11-29T10:00:00.000Z",
  businessDate: "2026-11-29",
  vehicleCategory: "TRACTOR",
  unitSnapshot: "ft³",
  remarks: "Deliver before noon via Gate 2",
  items: [
    {
      id: 1,
      materialId: 1,
      materialName: "3/4 Metal",
      quantity: "100.000",
      unitPrice: "250.00",
      lineTotal: "25000.00",
      unitSnapshot: "ft³",
      vehicleCategorySnapshot: "TRACTOR",
    },
  ],
  payments: [
    {
      id: 1,
      receiptNumber: "REC-000001",
      invoiceId: 101,
      cashierUserId: "c0000000-0000-0000-0000-000000000001",
      cashierName: "Cashier",
      amount: "30000.00",
      cashTendered: "30000.00",
      changeReturned: "0.00",
      paymentMethod: "CASH",
      notes: null,
      createdAt: "2026-11-29T10:00:00.000Z",
    },
  ],
};

describe("Optional Invoice Remarks — Frontend Tests", () => {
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

  function renderWithProviders(element: React.ReactElement) {
    return (
      <AuthProvider>
        <LanguageProvider>
          {element}
        </LanguageProvider>
      </AuthProvider>
    );
  }

  // 1. NEW INVOICE PAGE RENDERS REMARKS FIELD
  it("1. New Invoice: renders optional multiline field Remarks / විශේෂ සටහන්", async () => {
    globalThis.fetch = async (url) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "c0000000-0000-0000-0000-000000000001",
              username: "cashier1",
              fullName: "Cashier Bandara",
              role: "CASHIER",
              isActive: true,
            },
          },
        });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: mockMaterials } });
      }
      if (u.includes("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      return jsonResponse(404, { success: false, error: "Not Found" });
    };

    await act(async () => {
      root = createRoot(container);
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();

    const textarea = container.querySelector<HTMLTextAreaElement>(
      "textarea[name='invoiceRemarks']"
    );
    assert.ok(textarea, "Must render invoiceRemarks textarea");
    assert.match(
      container.textContent || "",
      /Remarks\s*\/\s*විශේෂ\s*සටහන්/,
      "Must show bilingual Remarks / විශේෂ සටහන් label"
    );
  });

  // 2. SUBMITS REMARKS IN PAYLOAD
  it("2. New Invoice: captures remarks and includes them in issueInvoice payload", async () => {
    let capturedPayload: any = null;

    globalThis.fetch = async (url, init) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "c0000000-0000-0000-0000-000000000001",
              username: "cashier1",
              fullName: "Cashier Bandara",
              role: "CASHIER",
              isActive: true,
            },
          },
        });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: mockMaterials } });
      }
      if (u.includes("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (u.endsWith("/api/invoice-intents") && init?.method === "POST") {
        capturedPayload = JSON.parse(init.body as string);
        return jsonResponse(201, {
          success: true,
          data: {
            recovered: false,
            intent: { id: "intent-rem", status: "DRAFT", revision: 1, requestHash: "c".repeat(64) },
          },
        });
      }
      if (u.endsWith("/api/invoice-intents/intent-rem") && init?.method === "PATCH") {
        return jsonResponse(200, {
          success: true,
          data: { id: "intent-rem", status: "READY", revision: 2, requestHash: "c".repeat(64) },
        });
      }
      if (u.endsWith("/api/invoice-intents/intent-rem/submit") && init?.method === "POST") {
        return jsonResponse(200, {
          success: true,
          data: {
            replayed: false,
            intent: { id: "intent-rem", status: "COMMITTED", revision: 2, requestHash: "c".repeat(64) },
            invoice: {
              ...baseInvoice,
              remarks: capturedPayload.remarks,
            },
          },
        });
      }
      return jsonResponse(404, { success: false, error: "Not Found" });
    };

    await act(async () => {
      root = createRoot(container);
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();

    // Fill customer draft
    const nameInput = container.querySelector<HTMLInputElement>("input[name='customerName']")!;
    const phoneInput = container.querySelector<HTMLInputElement>("input[name='customerPhone']")!;
    const locInput = container.querySelector<HTMLInputElement>("input[name='customerLocation']")!;

    await setInputValue(nameInput, "Nimal Bandara");
    await setInputValue(phoneInput, "0779876543");
    await setInputValue(locInput, "Kudawella Harbor");

    // Enter remarks
    const textarea = container.querySelector<HTMLTextAreaElement>("textarea[name='invoiceRemarks']")!;
    await setInputValue(textarea, "Unload near pier 3. Call 0779876543 on arrival.");

    // Click Save and Issue
    const submitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Issue & Save") || b.textContent?.includes("බිල්පත සුරකින්න")
    );
    assert.ok(submitBtn, "Must have submit button");

    await act(async () => {
      submitBtn.click();
    });
    await flush(50);

    assert.ok(capturedPayload, "Invoice POST request must have been made");
    assert.equal(capturedPayload.remarks, "Unload near pier 3. Call 0779876543 on arrival.");
    assert.equal(capturedPayload.customer?.name, "Nimal Bandara");
  });

  // 3. FINANCIAL INTEGRITY: REMARKS DO NOT AFFECT TOTALS
  it("3. Financial Safety: remarks do not alter subtotal, grand total, or balance", async () => {
    globalThis.fetch = async (url) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "c0000000-0000-0000-0000-000000000001",
              username: "cashier1",
              fullName: "Cashier Bandara",
              role: "CASHIER",
              isActive: true,
            },
          },
        });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: mockMaterials } });
      }
      if (u.includes("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      return jsonResponse(404, { success: false });
    };

    await act(async () => {
      root = createRoot(container);
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();

    // With 1 item of 1.000 ft³ @ Rs. 250.00
    const summaryCardBefore = container.querySelector("aside")?.textContent || "";
    assert.match(summaryCardBefore, /250\.00/);

    // Enter long remarks
    const textarea = container.querySelector<HTMLTextAreaElement>("textarea[name='invoiceRemarks']")!;
    await setInputValue(textarea, "Special instruction with numbers: Rs. 99,999.00 and 500 items.");
    await flush();

    const summaryCardAfter = container.querySelector("aside")?.textContent || "";
    // Subtotal must strictly remain 250.00 and not be tainted by remarks text
    assert.match(summaryCardAfter, /250\.00/);
    assert.doesNotMatch(summaryCardAfter, /99,999/);
  });

  // 4. INVOICE DETAIL RENDERS SAVED REMARKS
  it("4. Invoice Detail: renders saved remarks when present, and omits when null", async () => {
    globalThis.fetch = async (url) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "c0000000-0000-0000-0000-000000000001",
              username: "cashier1",
              fullName: "Cashier Bandara",
              role: "CASHIER",
              isActive: true,
            },
          },
        });
      }
      return jsonResponse(404, { success: false });
    };

    await act(async () => {
      root = createRoot(container);
      root.render(
        renderWithProviders(
          <InvoiceDetailPage
            initialInvoice={baseInvoice}
            onBack={() => {}}
          />
        )
      );
    });
    await flush();

    assert.match(
      container.textContent || "",
      /Deliver before noon via Gate 2/,
      "Must render saved invoice remarks in Invoice Detail"
    );
    assert.match(
      container.textContent || "",
      /Remarks\s*\/\s*විශේෂ\s*සටහන්:/,
      "Must show bilingual remarks label in Invoice Detail"
    );

    // Test invoice with NULL remarks
    await act(async () => {
      root?.unmount();
      root = null;
    });

    const invoiceWithoutRemarks: InvoiceDetail = {
      ...baseInvoice,
      remarks: null,
    };

    await act(async () => {
      root = createRoot(container);
      root.render(
        renderWithProviders(
          <InvoiceDetailPage
            initialInvoice={invoiceWithoutRemarks}
            onBack={() => {}}
          />
        )
      );
    });
    await flush();

    assert.doesNotMatch(
      container.textContent || "",
      /Deliver before noon via Gate 2/,
      "Must not render remarks when null"
    );
  });

  // 5. 80MM THERMAL RECEIPT PRINTS REMARKS WITH WORD WRAP
  it("5. 80mm Thermal Receipt: prints remarks only when not empty, wraps long text, and preserves bilingual styling", async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(
        <InvoicePrintThermal80 invoice={baseInvoice} />
      );
    });
    await flush();

    assert.match(
      container.textContent || "",
      /Remarks\s*\/\s*විශේෂ\s*සටහන්:/,
      "Thermal receipt must include bilingual Remarks label"
    );
    assert.match(
      container.textContent || "",
      /Deliver before noon via Gate 2/,
      "Thermal receipt must print the remarks content"
    );

    // Check wrapping classes on the remarks content element
    const remarksEl = Array.from(container.querySelectorAll("div")).find((d) =>
      d.textContent?.trim() === "Deliver before noon via Gate 2"
    );
    assert.ok(remarksEl, "Must locate remarks text element");
    assert.ok(
      remarksEl.className.includes("break-words") && remarksEl.className.includes("whitespace-pre-wrap"),
      "Must include break-words and whitespace-pre-wrap for thermal printer formatting"
    );

    // Test with empty remarks
    const invoiceEmptyRemarks: InvoiceDetail = {
      ...baseInvoice,
      remarks: "   ",
    };
    await act(async () => {
      root?.render(
        <InvoicePrintThermal80 invoice={invoiceEmptyRemarks} />
      );
    });
    await flush();

    assert.doesNotMatch(
      container.textContent || "",
      /Remarks\s*\/\s*විශේෂ\s*සටහන්:/,
      "Thermal receipt must NOT print remarks section when empty or whitespace"
    );
  });

  // 6. A5 INVOICE PRINTS REMARKS
  it("6. A5 Invoice: prints remarks only when not empty and preserves layout", async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(
        <InvoicePrintA5 invoice={baseInvoice} />
      );
    });
    await flush();

    assert.match(
      container.textContent || "",
      /Remarks\s*\/\s*විශේෂ\s*සටහන්:/,
      "A5 invoice must include bilingual Remarks label"
    );
    assert.match(
      container.textContent || "",
      /Deliver before noon via Gate 2/,
      "A5 invoice must print the remarks content"
    );

    // Test with null remarks
    const invoiceNullRemarks: InvoiceDetail = {
      ...baseInvoice,
      remarks: null,
    };
    await act(async () => {
      root?.render(
        <InvoicePrintA5 invoice={invoiceNullRemarks} />
      );
    });
    await flush();

    assert.doesNotMatch(
      container.textContent || "",
      /Remarks\s*\/\s*විශේෂ\s*සටහන්:/,
      "A5 invoice must NOT print remarks section when null"
    );
  });
});
