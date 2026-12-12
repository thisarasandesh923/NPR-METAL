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

const initialMaterials: MaterialCatalogItem[] = [
  {
    id: 1,
    code: "3/4",
    name: "3/4 Metal",
    unit: "m³",
    currentUnitPrice: "0.00",
    isActive: true,
    version: 1,
    tractorPricePerFt3: "250.00",
    tipperPricePerFt3: "240.00",
    vehiclePrices: {
      TRACTOR: { vehicleCategory: "TRACTOR", pricePerFt3: "250.00", version: 1, updatedAt: "2026-12-02T00:00:00Z" },
      TIPPER: { vehicleCategory: "TIPPER", pricePerFt3: "240.00", version: 1, updatedAt: "2026-12-02T00:00:00Z" },
    },
  },
];

describe("Add New Material Feature — Frontend UI & Billing Integration Tests", () => {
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

  it("1. Shows '+ Add New Material' & status toggle buttons to both OWNER and CASHIER while keeping audit logs OWNER-only", async () => {
    // 1a. OWNER session
    globalThis.fetch = async (url) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "owner-1", username: "owner", fullName: "Owner", role: "OWNER", isActive: true } },
        });
      }
      if (u.includes("/api/materials/price-history")) {
        return jsonResponse(200, { success: true, data: { history: [] } });
      }
      if (u.includes("/api/materials/activity")) {
        return jsonResponse(200, { success: true, data: { activity: [] } });
      }
      if (u.includes("/api/materials/activity")) {
        return jsonResponse(200, { success: true, data: { activity: [] } });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: initialMaterials } });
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

    const ownerAddBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add New Material")
    );
    assert.ok(ownerAddBtn, "OWNER must see '+ Add New Material' button");
    assert.match(container.textContent ?? "", /Material Activity & Audit Log/);

    await act(async () => {
      root?.unmount();
      root = null;
    });

    // 1b. CASHIER session
    let cashierCalledAuditApi = false;
    globalThis.fetch = async (url) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "cashier-1", username: "cashier", fullName: "Cashier", role: "CASHIER", isActive: true } },
        });
      }
      if (u.includes("/api/materials/price-history") || u.includes("/api/materials/activity")) {
        cashierCalledAuditApi = true;
        return jsonResponse(403, { success: false });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: initialMaterials } });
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

    const cashierAddBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add New Material")
    );
    assert.ok(cashierAddBtn, "CASHIER must see '+ Add New Material' button");
    const cashierDeactivateBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Deactivate"
    );
    assert.ok(cashierDeactivateBtn, "CASHIER must see Deactivate button");
    assert.equal(cashierCalledAuditApi, false, "CASHIER must not request Owner-only audit APIs");
    assert.doesNotMatch(container.textContent ?? "", /Price Change Audit History/);
    assert.doesNotMatch(container.textContent ?? "", /Material Activity & Audit Log/);
  });

  it("2. Validates modal inputs, disables Save button while saving, handles 409 conflict, and refreshes catalog on success", async () => {
    let materials = [...initialMaterials];
    let postCallCount = 0;
    let resolvePendingPost: ((resp: Response) => void) | null = null;

    globalThis.fetch = async (url, init) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "owner-1", username: "owner", fullName: "Owner", role: "OWNER", isActive: true } },
        });
      }
      if (u.includes("/api/materials/price-history")) {
        return jsonResponse(200, { success: true, data: { history: [] } });
      }
      if (u.includes("/api/materials/activity")) {
        return jsonResponse(200, { success: true, data: { activity: [] } });
      }
      if (u.includes("/api/materials") && init?.method === "POST") {
        postCallCount += 1;
        const body = JSON.parse(String(init.body));
        if (body.code === "3/4") {
          return jsonResponse(409, {
            success: false,
            error: { code: "DUPLICATE_MATERIAL_CODE", message: 'Material code "3/4" already exists.' },
          });
        }
        return new Promise<Response>((resolve) => {
          resolvePendingPost = (resp) => {
            const created: MaterialCatalogItem = {
              id: 12,
              code: body.code,
              name: body.name,
              unit: "m³",
              currentUnitPrice: "0.00",
              isActive: true,
              version: 1,
              tractorPricePerFt3: "215.50",
              tipperPricePerFt3: "205.00",
              vehiclePrices: {
                TRACTOR: { vehicleCategory: "TRACTOR", pricePerFt3: "215.50", version: 1, updatedAt: "2026-12-02T08:00:00Z" },
                TIPPER: { vehicleCategory: "TIPPER", pricePerFt3: "205.00", version: 1, updatedAt: "2026-12-02T08:00:00Z" },
              },
            };
            materials = [...materials, created];
            resolve(resp);
          };
        });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials } });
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

    // Open Add New Material modal
    const addBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add New Material")
    )!;
    await act(async () => {
      addBtn.click();
    });

    const dialog = container.querySelector("[role='dialog']");
    assert.ok(dialog, "Add New Material modal must open");

    const nameInput = dialog.querySelector<HTMLInputElement>("input[name='materialName']")!;
    const codeInput = dialog.querySelector<HTMLInputElement>("input[name='materialCode']")!;
    const tractorInput = dialog.querySelector<HTMLInputElement>("input[name='tractorPricePerFt3']")!;
    const tipperInput = dialog.querySelector<HTMLInputElement>("input[name='tipperPricePerFt3']")!;
    const saveBtn = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Material")
    )!;

    // 2a. Client-side validation: negative price blocked without calling POST
    await setInputValue(nameInput, "3/8 Metal");
    await setInputValue(codeInput, "3/8");
    await setInputValue(tractorInput, "-50");
    await setInputValue(tipperInput, "200.00");

    await act(async () => {
      saveBtn.click();
    });
    assert.equal(postCallCount, 0, "Invalid negative price must be blocked client-side");
    assert.match(dialog.textContent ?? "", /valid positive amount|greater than Rs\. 0\.00/i);

    // 2b. Server 409 duplicate code displayed clearly inside modal
    await setInputValue(codeInput, "3/4");
    await setInputValue(tractorInput, "215.50");
    await act(async () => {
      saveBtn.click();
    });
    await flush();
    assert.equal(postCallCount, 1);
    assert.match(dialog.textContent ?? "", /already exists/i);

    // 2c. Valid creation: Save button disabled while in-flight, then catalog refreshes
    await setInputValue(codeInput, "3/8_fine");
    await act(async () => {
      saveBtn.click();
    });
    assert.equal(saveBtn.disabled, true, "Save Material button must be disabled while submitting");
    assert.match(saveBtn.textContent ?? "", /Saving/i);

    await act(async () => {
      resolvePendingPost!(
        jsonResponse(201, {
          success: true,
          data: {
            material: {
              id: 12,
              code: "3/8_FINE",
              name: "3/8 Metal",
              unit: "m³",
              currentUnitPrice: "0.00",
              isActive: true,
              version: 1,
              tractorPricePerFt3: "215.50",
              tipperPricePerFt3: "205.00",
              vehiclePrices: {
                TRACTOR: { vehicleCategory: "TRACTOR", pricePerFt3: "215.50", version: 1, updatedAt: "2026-12-02T08:00:00Z" },
                TIPPER: { vehicleCategory: "TIPPER", pricePerFt3: "205.00", version: 1, updatedAt: "2026-12-02T08:00:00Z" },
              },
            },
          },
        })
      );
      await flush(50);
    });

    assert.equal(container.querySelector("[role='dialog']"), null, "Modal must close after success");
    assert.match(container.textContent ?? "", /Added new material "3\/8 Metal" \(3\/8_FINE\)/);
    assert.match(container.textContent ?? "", /Rs\.\s*215\.50/);
    assert.match(container.textContent ?? "", /Rs\.\s*205\.00/);
  });

  it("3. Newly created material appears in New Invoice selector and uses its Tractor/Tipper ft³ price", async () => {
    const catalogWithNewMaterial: MaterialCatalogItem[] = [
      ...initialMaterials,
      {
        id: 12,
        code: "3/8_FINE",
        name: "3/8 Metal",
        unit: "m³",
        currentUnitPrice: "0.00",
        isActive: true,
        version: 1,
        tractorPricePerFt3: "215.50",
        tipperPricePerFt3: "205.00",
        vehiclePrices: {
          TRACTOR: { vehicleCategory: "TRACTOR", pricePerFt3: "215.50", version: 1, updatedAt: "2026-12-02T08:00:00Z" },
          TIPPER: { vehicleCategory: "TIPPER", pricePerFt3: "205.00", version: 1, updatedAt: "2026-12-02T08:00:00Z" },
        },
      },
    ];

    globalThis.fetch = async (url) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "owner-1", username: "owner", fullName: "Owner", role: "OWNER", isActive: true } },
        });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: catalogWithNewMaterial } });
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
            <NewInvoicePage onCancel={() => { }} />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush();

    const materialSelect = container.querySelector<HTMLSelectElement>(
      "select[aria-label='Material item 1']"
    )!;
    assert.ok(materialSelect, "Material selector must render on New Invoice page");

    const options = Array.from(materialSelect.options).map((o) => o.textContent ?? "");
    assert.ok(
      options.some((opt) => opt.includes("3/8 Metal")),
      "Newly created material must appear in New Invoice selector"
    );

    // Select the newly created material (id = 12)
    await setInputValue(materialSelect, "12");
    await flush();

    // Default TRACTOR price Rs. 215.50
    assert.match(container.textContent ?? "", /215\.50/);

    // Switch row 1 vehicle to TIPPER -> price switches to Rs. 205.00
    const vehicleSelect = container.querySelector<HTMLSelectElement>(
      "select[aria-label='Vehicle category for item 1']"
    )!;
    await setInputValue(vehicleSelect, "TIPPER");
    await flush();
    assert.match(container.textContent ?? "", /205\.00/);
  });

  it("4. Allows CASHIER to soft deactivate & reactivate a material and lets OWNER view activity audit log", async () => {
    let materials: MaterialCatalogItem[] = [
      {
        ...initialMaterials[0],
      },
    ];
    let capturedPatchBody: { isActive: boolean; expectedVersion: number; reason?: string } | null = null;

    globalThis.fetch = async (url, init) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "cashier-1", username: "cashier", fullName: "Cashier", role: "CASHIER", isActive: true } },
        });
      }
      if (u.includes("/api/materials/1/status") && init?.method === "PATCH") {
        const parsed = JSON.parse(String(init.body)) as {
          isActive: boolean;
          expectedVersion: number;
          reason?: string;
        };
        capturedPatchBody = parsed;
        materials = [
          {
            ...materials[0]!,
            isActive: parsed.isActive,
            version: (materials[0]?.version ?? 1) + 1,
          },
        ];
        return jsonResponse(200, { success: true, data: { material: materials[0] } });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials } });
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

    // Cashier clicks Deactivate on 3/4 Metal
    const deactivateBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Deactivate"
    )!;
    assert.ok(deactivateBtn, "CASHIER must see Deactivate button for active material");

    await act(async () => {
      deactivateBtn.click();
    });

    const statusDialog = container.querySelector("[role='dialog']")!;
    assert.match(statusDialog.textContent ?? "", /Deactivate Material — 3\/4 Metal/);

    const reasonBox = statusDialog.querySelector<HTMLTextAreaElement>("#status-reason")!;
    await setInputValue(reasonBox, "Quarrying equipment inspection");

    const confirmDeactBtn = Array.from(statusDialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm Deactivate")
    )!;
    await act(async () => {
      confirmDeactBtn.click();
    });
    await flush();

    assert.deepEqual(capturedPatchBody, {
      isActive: false,
      expectedVersion: 1,
      reason: "Quarrying equipment inspection",
    });
    assert.match(container.textContent ?? "", /Deactivated "3\/4 Metal"/);
    assert.match(container.textContent ?? "", /Inactive/);

    // Cashier can also reactivate the inactive material
    const activateBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Activate"
    )!;
    assert.ok(activateBtn, "CASHIER must see Activate button for inactive material");

    await act(async () => {
      activateBtn.click();
    });
    const actDialog = container.querySelector("[role='dialog']")!;
    const confirmActBtn = Array.from(actDialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm Activate")
    )!;
    await act(async () => {
      confirmActBtn.click();
    });
    await flush();

    const reactivateBody = capturedPatchBody as { isActive: boolean; expectedVersion: number } | null;
    assert.equal(reactivateBody?.isActive, true);
    assert.equal(reactivateBody?.expectedVersion, 2);
    assert.match(container.textContent ?? "", /Activated "3\/4 Metal"/);

    // Unmount & verify OWNER sees Material Activity & Audit Log entries
    await act(async () => {
      root?.unmount();
      root = null;
    });

    globalThis.fetch = async (url) => {
      const u = url.toString();
      if (u.includes("/api/auth/me")) {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "owner-1", username: "owner", fullName: "Owner", role: "OWNER", isActive: true } },
        });
      }
      if (u.includes("/api/materials/price-history")) {
        return jsonResponse(200, { success: true, data: { history: [] } });
      }
      if (u.includes("/api/materials/activity")) {
        return jsonResponse(200, {
          success: true,
          data: {
            activity: [
              {
                id: 901,
                userId: "cashier-1",
                username: "cashier_sarath",
                fullName: "Sarath Bandara",
                role: "CASHIER",
                action: "DEACTIVATE_MATERIAL",
                entityType: "MATERIAL",
                entityId: "1",
                details: {
                  materialCode: "3/4",
                  materialName: "3/4 Metal",
                  reason: "Quarrying equipment inspection",
                },
                ipAddress: "127.0.0.1",
                createdAt: "2026-12-02T10:00:00Z",
              },
            ],
          },
        });
      }
      if (u.includes("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials } });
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

    const ownerText = container.textContent ?? "";
    assert.match(ownerText, /Material Activity & Audit Log/);
    assert.match(ownerText, /Material Deactivated/);
    assert.match(ownerText, /cashier_sarath/);
    assert.match(ownerText, /Quarrying equipment inspection/);
  });
});
