import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { testDom } from "./domSetup.ts";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { MaterialPricesPage } from "../features/materials/MaterialPricesPage.tsx";
import { NewInvoicePage } from "../features/invoices/components/NewInvoicePage.tsx";
import type { MaterialCatalogItem } from "../types/billing.ts";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function flush(ms = 30): Promise<void> {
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

describe("Fixed Material Pricing (6×9 & Metal Grey) — Frontend UI & RBAC Tests", () => {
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

  function makeInitialCatalog(): MaterialCatalogItem[] {
    return [
      {
        id: 1,
        code: "3/4",
        name: "3/4 Metal",
        unit: "m³",
        currentUnitPrice: "12000.00",
        isActive: true,
        pricingType: "VARIABLE",
        fixedPriceInitialized: false,
        fixedPriceInitializedByUserId: null,
        fixedPriceInitializedAt: null,
        version: 1,
        tractorPricePerFt3: "250.00",
        tipperPricePerFt3: "240.00",
        tractorPricePerLoad: null,
        tipperPricePerLoad: null,
        vehiclePrices: {
          TRACTOR: { vehicleCategory: "TRACTOR", pricingUnit: "FT3", pricePerFt3: "250.00", pricePerLoad: null, version: 1, updatedAt: "2026-12-03T00:00:00Z" },
          TIPPER: { vehicleCategory: "TIPPER", pricingUnit: "FT3", pricePerFt3: "240.00", pricePerLoad: null, version: 1, updatedAt: "2026-12-03T00:00:00Z" },
        },
      },
      {
        id: 3,
        code: "6X9",
        name: "6×9 (Aggregate)",
        unit: "m³",
        pricingUnit: "LOAD",
        currentUnitPrice: "10250.00",
        isActive: false,
        pricingType: "FIXED",
        fixedPriceInitialized: false,
        fixedPriceInitializedByUserId: null,
        fixedPriceInitializedAt: null,
        version: 1,
        tractorPricePerFt3: null,
        tipperPricePerFt3: null,
        tractorPricePerLoad: null,
        tipperPricePerLoad: null,
        vehiclePrices: {
          TRACTOR: { vehicleCategory: "TRACTOR", pricingUnit: "LOAD", pricePerFt3: null, pricePerLoad: null, version: 1, updatedAt: "2026-12-03T00:00:00Z" },
          TIPPER: { vehicleCategory: "TIPPER", pricingUnit: "LOAD", pricePerFt3: null, pricePerLoad: null, version: 1, updatedAt: "2026-12-03T00:00:00Z" },
        },
      },
      {
        id: 12,
        code: "METAL_GREY",
        name: "Metal Grey",
        unit: "m³",
        pricingUnit: "LOAD",
        currentUnitPrice: "0.00",
        isActive: false,
        pricingType: "FIXED",
        fixedPriceInitialized: false,
        fixedPriceInitializedByUserId: null,
        fixedPriceInitializedAt: null,
        version: 1,
        tractorPricePerFt3: null,
        tipperPricePerFt3: null,
        tractorPricePerLoad: null,
        tipperPricePerLoad: null,
        vehiclePrices: {
          TRACTOR: { vehicleCategory: "TRACTOR", pricingUnit: "LOAD", pricePerFt3: null, pricePerLoad: null, version: 1, updatedAt: "2026-12-03T00:00:00Z" },
          TIPPER: { vehicleCategory: "TIPPER", pricingUnit: "LOAD", pricePerFt3: null, pricePerLoad: null, version: 1, updatedAt: "2026-12-03T00:00:00Z" },
        },
      },
    ];
  }

  it("1. Shows Fixed Price per Load vs Variable classifications, lets Owner initialize Metal Grey per load, and lets Owner/Cashier edit initialized fixed load prices with mandatory reason", async () => {
    let catalog = makeInitialCatalog();
    let capturedInitPayload: any = null;
    let capturedPutPayload: any = null;

    globalThis.fetch = async (url, init) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "owner-1", username: "owner_nalaka", fullName: "Owner", role: "OWNER", isActive: true } },
        });
      }
      if (u.includes("/api/materials/12/initialize-fixed-price") && init?.method === "POST") {
        capturedInitPayload = JSON.parse(String(init.body));
        catalog = catalog.map((m) =>
          m.id === 12
            ? {
                ...m,
                isActive: true,
                fixedPriceInitialized: true,
                fixedPriceInitializedByUserId: "owner-1",
                fixedPriceInitializedAt: "2026-12-03T06:00:00Z",
                version: 2,
                tractorPricePerLoad: capturedInitPayload.tractorPricePerLoad,
                tipperPricePerLoad: capturedInitPayload.tipperPricePerLoad,
                vehiclePrices: {
                  TRACTOR: { vehicleCategory: "TRACTOR", pricingUnit: "LOAD", pricePerFt3: null, pricePerLoad: capturedInitPayload.tractorPricePerLoad, version: 2, updatedAt: "2026-12-03T06:00:00Z" },
                  TIPPER: { vehicleCategory: "TIPPER", pricingUnit: "LOAD", pricePerFt3: null, pricePerLoad: capturedInitPayload.tipperPricePerLoad, version: 2, updatedAt: "2026-12-03T06:00:00Z" },
                },
              }
            : m
        );
        return jsonResponse(200, {
          success: true,
          data: { material: catalog.find((m) => m.id === 12) },
        });
      }
      if (u.includes("/api/materials/price-history")) {
        return jsonResponse(200, {
          success: true,
          data: {
            history: capturedInitPayload
              ? [
                  {
                    id: 10,
                    materialId: 12,
                    materialCode: "METAL_GREY",
                    materialName: "Metal Grey",
                    vehicleCategory: "TRACTOR",
                    pricingUnit: "LOAD",
                    oldPrice: null,
                    newPrice: capturedInitPayload.tractorPricePerLoad,
                    changedByUserId: "owner-1",
                    changedByUsername: "owner_nalaka",
                    changedByName: "Owner",
                    changedByRole: "OWNER",
                    reason: capturedInitPayload.reason,
                    createdAt: "2026-12-03T06:00:00Z",
                  },
                ]
              : [],
          },
        });
      }
      if (u.includes("/api/materials/activity")) {
        return jsonResponse(200, {
          success: true,
          data: {
            activity: capturedInitPayload
              ? [
                  {
                    id: 1,
                    userId: "owner-1",
                    username: "owner_nalaka",
                    fullName: "Owner",
                    role: "OWNER",
                    action: "INITIALIZE_FIXED_MATERIAL_PRICE",
                    entityType: "MATERIAL",
                    entityId: "12",
                    details: {
                      materialCode: "METAL_GREY",
                      materialName: "Metal Grey",
                      pricingUnit: "LOAD",
                      newTractorPrice: capturedInitPayload.tractorPricePerLoad,
                      newTipperPrice: capturedInitPayload.tipperPricePerLoad,
                      reason: capturedInitPayload.reason,
                    },
                    ipAddress: "127.0.0.1",
                    createdAt: "2026-12-03T06:00:00Z",
                  },
                ]
              : [],
          },
        });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: catalog } });
      }
      return jsonResponse(404, { success: false });
    };

    root = createRoot(container);
    await act(async () => {
      root!.render(
        <AuthProvider>
          <LanguageProvider>
            <MaterialPricesPage />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush();

    const text = container.textContent ?? "";
    assert.match(text, /Variable Price/);
    assert.match(text, /Fixed Price per Load/);
    assert.match(text, /Awaiting Owner Configuration/);

    const initMetalGreyBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === "Initialize Fixed Prices for Metal Grey"
    )!;
    assert.ok(initMetalGreyBtn, "Owner must see Initialize Fixed Prices button for Metal Grey");

    await act(async () => {
      initMetalGreyBtn.click();
    });

    const dialog = container.querySelector("[role='dialog']")!;
    assert.match(dialog.textContent ?? "", /Initialize Fixed Load Prices — Metal Grey/);

    await setInputValue(dialog.querySelector<HTMLInputElement>("#init-tractor-price")!, "18500.00");
    await setInputValue(dialog.querySelector<HTMLInputElement>("#init-tipper-price")!, "36000.00");
    await setInputValue(dialog.querySelector<HTMLTextAreaElement>("#init-fixed-reason")!, "   ");

    const submitInitBtn = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Initialize & Activate")
    )!;
    await act(async () => {
      submitInitBtn.click();
    });
    assert.equal(capturedInitPayload, null, "Whitespace-only reason must be blocked");
    assert.match(dialog.textContent ?? "", /at least 5 characters/i);

    await setInputValue(
      dialog.querySelector<HTMLTextAreaElement>("#init-fixed-reason")!,
      "Owner approved initial standing Metal Grey per-load rates"
    );
    await act(async () => {
      submitInitBtn.click();
    });
    await flush(50);

    const initBody = capturedInitPayload as {
      tractorPricePerLoad: string;
      tipperPricePerLoad: string;
    } | null;
    assert.equal(initBody?.tractorPricePerLoad, "18500.00");
    assert.equal(initBody?.tipperPricePerLoad, "36000.00");
    assert.match(container.textContent ?? "", /Fixed Price Initialized/);
    assert.match(container.textContent ?? "", /\/Load/);

    await act(async () => {
      root?.unmount();
      root = null;
    });

    // Cashier session: can edit initialized Metal Grey with Rs./Load label + mandatory reason,
    // cannot edit unconfigured 6x9, and cannot access audit history
    let cashierCalledAudit = false;
    globalThis.fetch = async (url, init) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "cashier-1", username: "cashier_sarath", fullName: "Cashier", role: "CASHIER", isActive: true } },
        });
      }
      if (u.includes("/api/materials/price-history") || u.includes("/api/materials/activity")) {
        cashierCalledAudit = true;
        return jsonResponse(403, { success: false });
      }
      if (u.includes("/api/materials/12/price") && init?.method === "PUT") {
        capturedPutPayload = JSON.parse(String(init.body));
        catalog = catalog.map((m) =>
          m.id === 12 ? { ...m, tractorPricePerLoad: capturedPutPayload.newLoadPrice ?? capturedPutPayload.newPrice } : m
        );
        return jsonResponse(200, {
          success: true,
          data: { material: catalog.find((m) => m.id === 12) },
        });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: catalog } });
      }
      return jsonResponse(404, { success: false });
    };

    root = createRoot(container);
    await act(async () => {
      root!.render(
        <AuthProvider>
          <LanguageProvider>
            <MaterialPricesPage />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush();

    assert.equal(cashierCalledAudit, false, "Cashier must not call audit APIs");
    assert.doesNotMatch(container.textContent ?? "", /Price Change Audit History/);
    assert.doesNotMatch(container.textContent ?? "", /Material Activity & Audit Log/);

    assert.equal(
      container.querySelector("button[aria-label='Confirm Fixed Prices for 6×9 (Aggregate)']"),
      null
    );
    assert.equal(
      container.querySelector("button[aria-label='Update Tractor Price for 6×9 (Aggregate)']"),
      null
    );

    const editMgTractor = container.querySelector<HTMLButtonElement>(
      "button[aria-label='Update Tractor Price for Metal Grey']"
    )!;
    assert.ok(editMgTractor, "Cashier must see Update Tractor Price for initialized Metal Grey");

    await act(async () => {
      editMgTractor.click();
    });

    const editDialog = container.querySelector("[role='dialog']")!;
    assert.match(editDialog.textContent ?? "", /New Full Load Price \(LKR per Load\)/i);

    await setInputValue(editDialog.querySelector<HTMLInputElement>("#price-input")!, "19500.00");
    await setInputValue(
      editDialog.querySelector<HTMLTextAreaElement>("#price-reason")!,
      "Transport diesel rate increase"
    );

    const saveEditBtn = Array.from(editDialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Price Update")
    )!;
    await act(async () => {
      saveEditBtn.click();
    });
    await flush(50);

    assert.equal(capturedPutPayload?.pricingUnit, "LOAD");
    assert.equal(capturedPutPayload?.newLoadPrice, "19500.00");
    assert.equal(capturedPutPayload?.vehicleCategory, "TRACTOR");
    assert.equal(capturedPutPayload?.reason, "Transport diesel rate increase");
  });

  it("2. Supports variable ft³ billing and mixed variable + fixed per-load billing with Load/ලෝඩ් labels and exact decimal math", async () => {
    const activeCatalog = makeInitialCatalog().map((m) =>
      m.code === "6X9"
        ? {
            ...m,
            isActive: true,
            fixedPriceInitialized: true,
            tractorPricePerLoad: "18500.00",
            tipperPricePerLoad: "36000.00",
            vehiclePrices: {
              TRACTOR: { vehicleCategory: "TRACTOR" as const, pricingUnit: "LOAD" as const, pricePerFt3: null, pricePerLoad: "18500.00", version: 2, updatedAt: "2026-12-03T06:00:00Z" },
              TIPPER: { vehicleCategory: "TIPPER" as const, pricingUnit: "LOAD" as const, pricePerFt3: null, pricePerLoad: "36000.00", version: 2, updatedAt: "2026-12-03T06:00:00Z" },
            },
          }
        : m
    );
    const activeOnly = activeCatalog.filter((m) => m.isActive);
    let capturedInvoicePayload: any = null;

    globalThis.fetch = async (url, init) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "cashier-1", username: "cashier", fullName: "Cashier", role: "CASHIER", isActive: true } },
        });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: activeOnly } });
      }
      if (u.includes("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (u.endsWith("/api/invoice-intents") && init?.method === "POST") {
        capturedInvoicePayload = JSON.parse(String(init.body));
        return jsonResponse(201, {
          success: true,
          data: {
            recovered: false,
            intent: { id: "intent-99", status: "DRAFT", revision: 1, requestHash: "b".repeat(64) },
          },
        });
      }
      if (u.endsWith("/api/invoice-intents/intent-99") && init?.method === "PATCH") {
        return jsonResponse(200, {
          success: true,
          data: { id: "intent-99", status: "READY", revision: 2, requestHash: "b".repeat(64) },
        });
      }
      if (u.endsWith("/api/invoice-intents/intent-99/submit") && init?.method === "POST") {
        return jsonResponse(200, {
          success: true,
          data: {
            replayed: false,
            intent: { id: "intent-99", status: "COMMITTED", revision: 2, requestHash: "b".repeat(64) },
            invoice: {
              id: 99,
              invoiceNumber: "INV-2026-0099",
              customerId: 1,
              customerName: "Site Buyer",
              customerPhone: "0771234567",
              customerLocation: "Kadawatha",
              hasTransport: false,
              transportFee: "0.00",
              subtotal: "6125.00",
              originalGrandTotal: "6125.00",
              effectiveGrandTotal: "6125.00",
              paidAmount: "0.00",
              balanceDue: "6125.00",
              paymentStatus: "UNPAID",
              invoiceStatus: "ISSUED",
              issuedByUserId: "cashier-1",
              issuedByName: "Cashier",
              issuedAt: "2026-12-05T10:00:00Z",
              businessDate: "2026-12-05",
              vehicleCategory: "MIXED",
              unitSnapshot: "MIXED",
              items: [
                { id: 1, materialId: 1, materialName: "3/4 Metal", quantity: "6.000", unitPrice: "250.00", lineTotal: "1500.00", unitSnapshot: "ft³", vehicleCategorySnapshot: "TRACTOR" },
                { id: 2, materialId: 3, materialName: "6×9 (Aggregate)", quantity: "0.25", unitPrice: "36000.00", lineTotal: "9000.00", unitSnapshot: "LOAD", vehicleCategorySnapshot: "TIPPER" },
              ],
              payments: [],
            },
          },
        });
      }
      return jsonResponse(404, { success: false });
    };

    root = createRoot(container);
    await act(async () => {
      root!.render(
        <AuthProvider>
          <LanguageProvider>
            <NewInvoicePage onCancel={() => {}} />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush();

    const select = container.querySelector<HTMLSelectElement>("select")!;
    const opts = Array.from(select.options).map((o) => o.textContent ?? "");
    assert.ok(opts.some((t) => t.includes("6×9")));
    assert.equal(opts.some((t) => t.includes("Metal Grey")), false, "Unconfigured Metal Grey must not appear in billing");

    // Fill customer
    await setInputValue(container.querySelector<HTMLInputElement>('input[name="customerName"]')!, "Site Buyer");
    await setInputValue(container.querySelector<HTMLInputElement>('input[name="customerPhone"]')!, "0771234567");
    await setInputValue(container.querySelector<HTMLInputElement>('input[name="customerLocation"]')!, "Kadawatha");

    // Set row 1 (3/4 Metal variable) quantity 6.000
    await setInputValue(container.querySelector<HTMLInputElement>("input[data-item-quantity='1']")!, "6.000");

    // Add row 2 and select 6X9 fixed per-load with TIPPER vehicle
    const addBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add Another Material")
    )!;
    await act(async () => {
      addBtn.click();
    });
    const matSelect2 = container.querySelector<HTMLSelectElement>(
      "select[aria-label='Material item 2']"
    )!;
    await setInputValue(matSelect2, "3");
    await flush();

    assert.match(container.textContent ?? "", /Fixed Price per Load/);
    assert.match(container.textContent ?? "", /18,500\.00/);
    assert.match(container.textContent ?? "", /\/ Load/);

    // Switch ONLY row 2 to TIPPER -> row 2 becomes Rs. 36,000.00 while row 1 stays TRACTOR (Rs. 250.00)
    const vehSelect2 = container.querySelector<HTMLSelectElement>(
      "select[aria-label='Vehicle category for item 2']"
    )!;
    await setInputValue(vehSelect2, "TIPPER");
    await flush();
    assert.match(container.textContent ?? "", /36,000\.00/);

    // Invalid >2 decimals on fixed load blocks submit
    const qty2Input = container.querySelector<HTMLInputElement>("input[data-item-quantity='2']")!;
    await setInputValue(qty2Input, "0.125");
    const submitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Issue & Save Invoice")
    )!;
    await act(async () => {
      submitBtn.click();
    });
    assert.equal(capturedInvoicePayload, null);
    assert.match(container.textContent ?? "", /max 2 decimal places/i);

    // Valid fractional load 0.25 -> Rs. 9,000.00; mixed subtotal Rs. 10,500.00 (1,500.00 + 9,000.00)
    await setInputValue(qty2Input, "0.25");
    await flush();
    assert.match(container.textContent ?? "", /9,000\.00/);
    assert.match(container.textContent ?? "", /10,500\.00/);

    await act(async () => {
      submitBtn.click();
    });
    await flush(50);

    const invReq = capturedInvoicePayload as {
      vehicleCategory?: string;
      items: Array<{ pricingUnit: string; quantity: string; vehicleCategory: string }>;
    } | null;
    assert.equal(invReq?.vehicleCategory, undefined);
    assert.equal(invReq?.items[0].pricingUnit, "FT3");
    assert.equal(invReq?.items[0].vehicleCategory, "TRACTOR");
    assert.equal(invReq?.items[1].pricingUnit, "LOAD");
    assert.equal(invReq?.items[1].vehicleCategory, "TIPPER");
    assert.equal(invReq?.items[1].quantity, "0.25");
  });

  it("3. Renders mixed ft³ and Load units cleanly on InvoiceDetailPage, A5 print, and Thermal 80mm receipt", async () => {
    const { InvoiceDetailPage } = await import("../features/invoices/components/InvoiceDetailPage.tsx");
    const sampleInvoice = {
      id: 99,
      invoiceNumber: "INV-2026-0099",
      customerId: 1,
      customerName: "Site Buyer",
      customerPhone: "0771234567",
      customerLocation: "Kadawatha",
      hasTransport: false,
      transportFee: "0.00",
      subtotal: "6125.00",
      grandTotal: "6125.00",
      originalGrandTotal: "6125.00",
      effectiveGrandTotal: "6125.00",
      paidAmount: "0.00",
      balanceDue: "6125.00",
      paymentStatus: "UNPAID" as const,
      invoiceStatus: "ISSUED" as const,
      issuedByUserId: "cashier-1",
      issuedByName: "Cashier",
      issuedAt: "2026-12-05T10:00:00Z",
      businessDate: "2026-12-05",
      vehicleCategory: "TRACTOR" as const,
      unitSnapshot: "MIXED",
      items: [
        { id: 1, materialId: 1, materialName: "3/4 Metal", quantity: "6.000", unitPrice: "250.00", lineTotal: "1500.00", unitSnapshot: "ft³" },
        { id: 2, materialId: 3, materialName: "6×9 (Aggregate)", quantity: "0.25", unitPrice: "18500.00", lineTotal: "4625.00", unitSnapshot: "LOAD" },
      ],
      payments: [],
    };

    globalThis.fetch = async (url) => {
      if (url.toString().includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "cashier-1", username: "cashier", fullName: "Cashier", role: "CASHIER", isActive: true } },
        });
      }
      return jsonResponse(404, { success: false });
    };

    root = createRoot(container);
    await act(async () => {
      root!.render(
        <AuthProvider>
          <LanguageProvider>
            <InvoiceDetailPage initialInvoice={sampleInvoice} userRole="CASHIER" onBack={() => {}} />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush();

    const text = container.textContent ?? "";
    assert.match(text, /6\.000 ft³/);
    assert.match(text, /0\.25 Load/);
    assert.match(text, /18,500\.00\/Load/);
    assert.doesNotMatch(text, /Rs\.\/MIXED/);
  });
});
