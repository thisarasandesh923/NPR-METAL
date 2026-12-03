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
        vehiclePrices: {
          TRACTOR: { vehicleCategory: "TRACTOR", pricePerFt3: "250.00", version: 1, updatedAt: "2026-12-03T00:00:00Z" },
          TIPPER: { vehicleCategory: "TIPPER", pricePerFt3: "240.00", version: 1, updatedAt: "2026-12-03T00:00:00Z" },
        },
      },
      {
        id: 3,
        code: "6X9",
        name: "6×9 (Aggregate)",
        unit: "m³",
        currentUnitPrice: "10250.00",
        isActive: true,
        pricingType: "FIXED",
        fixedPriceInitialized: false,
        fixedPriceInitializedByUserId: null,
        fixedPriceInitializedAt: null,
        version: 1,
        tractorPricePerFt3: "260.00",
        tipperPricePerFt3: "250.00",
        vehiclePrices: {
          TRACTOR: { vehicleCategory: "TRACTOR", pricePerFt3: "260.00", version: 1, updatedAt: "2026-12-03T00:00:00Z" },
          TIPPER: { vehicleCategory: "TIPPER", pricePerFt3: "250.00", version: 1, updatedAt: "2026-12-03T00:00:00Z" },
        },
      },
      {
        id: 12,
        code: "METAL_GREY",
        name: "Metal Grey",
        unit: "m³",
        currentUnitPrice: "0.00",
        isActive: false,
        pricingType: "FIXED",
        fixedPriceInitialized: false,
        fixedPriceInitializedByUserId: null,
        fixedPriceInitializedAt: null,
        version: 1,
        tractorPricePerFt3: null,
        tipperPricePerFt3: null,
        vehiclePrices: {
          TRACTOR: { vehicleCategory: "TRACTOR", pricePerFt3: null, version: 1, updatedAt: "2026-12-03T00:00:00Z" },
          TIPPER: { vehicleCategory: "TIPPER", pricePerFt3: null, version: 1, updatedAt: "2026-12-03T00:00:00Z" },
        },
      },
    ];
  }

  it("1. Shows Fixed vs Variable classifications, lets Owner initialize Metal Grey, and lets Owner/Cashier edit initialized fixed prices with mandatory reason", async () => {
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
                tractorPricePerFt3: capturedInitPayload.tractorPricePerFt3,
                tipperPricePerFt3: capturedInitPayload.tipperPricePerFt3,
                vehiclePrices: {
                  TRACTOR: { vehicleCategory: "TRACTOR", pricePerFt3: capturedInitPayload.tractorPricePerFt3, version: 2, updatedAt: "2026-12-03T06:00:00Z" },
                  TIPPER: { vehicleCategory: "TIPPER", pricePerFt3: capturedInitPayload.tipperPricePerFt3, version: 2, updatedAt: "2026-12-03T06:00:00Z" },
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
        return jsonResponse(200, { success: true, data: { history: [] } });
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
                      newTractorPrice: capturedInitPayload.tractorPricePerFt3,
                      newTipperPrice: capturedInitPayload.tipperPricePerFt3,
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
    assert.match(text, /Fixed Price/);
    assert.match(text, /Pending Owner Confirmation/);
    assert.match(text, /Awaiting Owner Configuration/);

    const initMetalGreyBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === "Initialize Fixed Prices for Metal Grey"
    )!;
    assert.ok(initMetalGreyBtn, "Owner must see Initialize Fixed Prices button for Metal Grey");

    await act(async () => {
      initMetalGreyBtn.click();
    });

    const dialog = container.querySelector("[role='dialog']")!;
    assert.match(dialog.textContent ?? "", /Initialize Fixed Prices — Metal Grey/);

    await setInputValue(dialog.querySelector<HTMLInputElement>("#init-tractor-price")!, "315.00");
    await setInputValue(dialog.querySelector<HTMLInputElement>("#init-tipper-price")!, "300.00");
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
      "Owner approved initial standing Metal Grey rates"
    );
    await act(async () => {
      submitInitBtn.click();
    });
    await flush(50);

    const initBody = capturedInitPayload as {
      tractorPricePerFt3: string;
      tipperPricePerFt3: string;
    } | null;
    assert.equal(initBody?.tractorPricePerFt3, "315.00");
    assert.equal(initBody?.tipperPricePerFt3, "300.00");
    assert.match(container.textContent ?? "", /Fixed Price Initialized/);
    assert.match(container.textContent ?? "", /Initialized/);

    await act(async () => {
      root?.unmount();
      root = null;
    });

    // Cashier session: can edit initialized Metal Grey with notice + mandatory reason,
    // cannot edit unconfirmed 6x9, and cannot access audit history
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
          m.id === 12 ? { ...m, tractorPricePerFt3: capturedPutPayload.newPrice } : m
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

    // Cashier must NOT see edit/confirm button for unconfirmed 6x9
    assert.equal(
      container.querySelector("button[aria-label='Confirm Fixed Prices for 6×9 (Aggregate)']"),
      null
    );
    assert.equal(
      container.querySelector("button[aria-label='Update Tractor Price for 6×9 (Aggregate)']"),
      null
    );
    assert.match(container.textContent ?? "", /Pending Owner Confirmation/);

    // Cashier CAN edit initialized Metal Grey Tractor price
    const editMgTractor = container.querySelector<HTMLButtonElement>(
      "button[aria-label='Update Tractor Price for Metal Grey']"
    )!;
    assert.ok(editMgTractor, "Cashier must see Update Tractor Price for initialized Metal Grey");

    await act(async () => {
      editMgTractor.click();
    });

    const editDialog = container.querySelector("[role='dialog']")!;
    assert.match(
      editDialog.textContent ?? "",
      /This change will update the current selling price for future invoices and will be recorded in the audit history\./
    );

    await setInputValue(editDialog.querySelector<HTMLInputElement>("#price-input")!, "325.00");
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

    assert.equal(capturedPutPayload?.newPrice, "325.00");
    assert.equal(capturedPutPayload?.vehicleCategory, "TRACTOR");
    assert.equal(capturedPutPayload?.reason, "Transport diesel rate increase");
  });

  it("2. Keeps variable materials and billing untouched while showing Fixed Price indicator for active fixed materials in New Invoice", async () => {
    const activeOnly = makeInitialCatalog().filter((m) => m.isActive);

    globalThis.fetch = async (url) => {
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

    await setInputValue(select, "3");
    await flush();
    assert.match(container.textContent ?? "", /Fixed Price/);
    assert.match(container.textContent ?? "", /260\.00/);
  });

  it("3. Keeps previously inactive 6×9 unchecked for activation by default during Owner confirmation", async () => {
    const inactiveCatalog = makeInitialCatalog().map((m) =>
      m.code === "6X9" ? { ...m, isActive: false } : m
    );
    let capturedConfirmBody: any = null;

    globalThis.fetch = async (url, init) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "owner-1", username: "owner", fullName: "Owner", role: "OWNER", isActive: true } },
        });
      }
      if (u.includes("/api/materials/3/initialize-fixed-price") && init?.method === "POST") {
        capturedConfirmBody = JSON.parse(String(init.body));
        return jsonResponse(200, {
          success: true,
          data: {
            material: {
              ...inactiveCatalog[1],
              fixedPriceInitialized: true,
              isActive: Boolean(capturedConfirmBody.activate),
            },
          },
        });
      }
      if (u.includes("/api/materials/price-history")) {
        return jsonResponse(200, { success: true, data: { history: [] } });
      }
      if (u.includes("/api/materials/activity")) {
        return jsonResponse(200, { success: true, data: { activity: [] } });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: inactiveCatalog } });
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

    const confirmBtn = container.querySelector<HTMLButtonElement>(
      "button[aria-label='Confirm Fixed Prices for 6×9 (Aggregate)']"
    )!;
    await act(async () => {
      confirmBtn.click();
    });

    const dialog = container.querySelector("[role='dialog']")!;
    const checkbox = dialog.querySelector<HTMLInputElement>("#init-activate-checkbox")!;
    assert.ok(checkbox, "Activation checkbox should be rendered when confirming an inactive material");
    assert.equal(checkbox.checked, false, "Activation checkbox must default to UNCHECKED for previously inactive 6x9");

    const submitBtn = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm Fixed Prices")
    )!;
    await act(async () => {
      submitBtn.click();
    });
    await flush(50);

    assert.equal(capturedConfirmBody?.activate, false);
  });
});
