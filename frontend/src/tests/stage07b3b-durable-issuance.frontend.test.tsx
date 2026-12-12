import "./domSetup.ts";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import {
  fetchRecentCommittedInvoiceIntents,
  fetchUnresolvedInvoiceIntents,
} from "../api/billing.ts";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { NewInvoicePage } from "../features/invoices/components/NewInvoicePage.tsx";
import { CollectCustomerPaymentModal } from "../features/collections/CollectCustomerPaymentModal.tsx";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderWithProviders(node: React.ReactNode) {
  return (
    <AuthProvider>
      <LanguageProvider>{node}</LanguageProvider>
    </AuthProvider>
  );
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 25));
  });
}

describe("Stage 07B.3B — Durable Invoice Issuance & Option B Frontend Regressions", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.sessionStorage.clear();
    window.localStorage.removeItem("npr_preferred_language");
  });

  it("1. Failed durable /api/invoice-intents (404 / 500) NEVER falls back to legacy POST /api/invoices and preserves clientIntentKey across refresh", async () => {
    let legacyInvoiceCalls = 0;
    const seenClientKeys: string[] = [];
    let failMode: "404" | "500" | "OK" = "404";

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, {
          success: true,
          data: {
            materials: [
              {
                id: 1,
                code: "3/4",
                name: "3/4 Metal",
                unit: "m³",
                currentUnitPrice: "5000.00",
                isActive: true,
                pricingType: "VARIABLE",
                fixedPriceInitialized: false,
                version: 1,
                vehiclePrices: {
                  TRACTOR: { vehicleCategory: "TRACTOR", pricingUnit: "FT3", pricePerFt3: "250.00", pricePerLoad: null, version: 1, updatedAt: new Date().toISOString() },
                  TIPPER: { vehicleCategory: "TIPPER", pricingUnit: "FT3", pricePerFt3: "240.00", pricePerLoad: null, version: 1, updatedAt: new Date().toISOString() },
                },
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoices" && init?.method === "POST") {
        legacyInvoiceCalls++;
        return jsonResponse(201, { success: true, data: {} });
      }
      if (url === "/api/invoice-intents" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        seenClientKeys.push(body.clientIntentKey);
        if (failMode === "404") {
          return jsonResponse(404, { success: false, error: { message: "Not Found" } });
        }
        if (failMode === "500") {
          return jsonResponse(500, { success: false, error: { message: "Server error" } });
        }
        return jsonResponse(201, {
          success: true,
          data: {
            recovered: true,
            intent: { id: "int-rec-1", status: "DRAFT", revision: 1, requestHash: "f".repeat(64) },
          },
        });
      }
      if (url === "/api/invoice-intents/int-rec-1" && init?.method === "PATCH") {
        return jsonResponse(200, {
          success: true,
          data: { id: "int-rec-1", status: "READY", revision: 2, requestHash: "f".repeat(64) },
        });
      }
      if (url === "/api/invoice-intents/int-rec-1/submit" && init?.method === "POST") {
        return jsonResponse(200, {
          success: true,
          data: {
            replayed: false,
            intent: { id: "int-rec-1", status: "COMMITTED", revision: 2, requestHash: "f".repeat(64) },
            invoice: {
              id: 77,
              invoiceNumber: "NPR-INV-000077",
              customerId: 1,
              customerName: "Walkin Builder",
              customerPhone: "0771112222",
              customerLocation: "Colombo",
              hasTransport: false,
              transportFee: "0.00",
              subtotal: "250.00",
              grandTotal: "250.00",
              effectiveGrandTotal: "250.00",
              paidAmount: "0.00",
              balanceDue: "250.00",
              paymentStatus: "UNPAID",
              invoiceStatus: "ISSUED",
              issuedByUserId: "cashier-1",
              issuedByName: "Cashier User",
              issuedAt: new Date().toISOString(),
              businessDate: "2026-12-08",
              items: [],
              payments: [],
            },
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    // Fill new customer fields
    const nameInput = container.querySelector<HTMLInputElement>("input[name='customerName']")!;
    const phoneInput = container.querySelector<HTMLInputElement>("input[name='customerPhone']")!;
    const locInput = container.querySelector<HTMLInputElement>("input[name='customerLocation']")!;
    const setVal = (el: HTMLInputElement, val: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    await act(async () => {
      setVal(nameInput, "Walkin Builder");
      setVal(phoneInput, "0771112222");
      setVal(locInput, "Colombo");
      const qty1 = container.querySelector<HTMLInputElement>("input[data-item-quantity='1']");
      if (qty1 && !qty1.value) setVal(qty1, "1.000");
    });

    const submitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      /issue & save|save|issue|generate/i.test(b.textContent ?? "") || (b.textContent ?? "").includes("බිල්පත සුරකින්න")
    )!;
    assert.ok(submitBtn, "Submit button must render on NewInvoicePage");

    // 1. Fail with 404 -> MUST NOT call legacy /api/invoices
    await act(async () => {
      submitBtn.click();
    });
    await flush();
    assert.equal(legacyInvoiceCalls, 0, "404 on /api/invoice-intents MUST NOT call legacy POST /api/invoices");

    // 2. Fail with 500 -> MUST NOT call legacy /api/invoices
    failMode = "500";
    await act(async () => {
      submitBtn.click();
    });
    await flush();
    assert.equal(legacyInvoiceCalls, 0, "500 on /api/invoice-intents MUST NOT call legacy POST /api/invoices");

    // 3. Simulate browser refresh (remount component) -> recovers exact same clientIntentKey from sessionStorage
    failMode = "OK";
    await act(async () => {
      root.unmount();
    });
    const root2 = createRoot(container);
    await act(async () => {
      root2.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    assert.equal(
      window.sessionStorage.getItem("npr.activeInvoiceClientIntentKey"),
      seenClientKeys[0],
      "Browser refresh must preserve original clientIntentKey in sessionStorage"
    );

    const name2 = container.querySelector<HTMLInputElement>("input[name='customerName']")!;
    const phone2 = container.querySelector<HTMLInputElement>("input[name='customerPhone']")!;
    const loc2 = container.querySelector<HTMLInputElement>("input[name='customerLocation']")!;
    await act(async () => {
      setVal(name2, "Walkin Builder");
      setVal(phone2, "0771112222");
      setVal(loc2, "Colombo");
      const qty2 = container.querySelector<HTMLInputElement>("input[data-item-quantity='1']");
      if (qty2 && !qty2.value) setVal(qty2, "1.000");
    });
    const submitBtn2 = Array.from(container.querySelectorAll("button")).find((b) =>
      /issue & save|save|issue|generate/i.test(b.textContent ?? "") || (b.textContent ?? "").includes("බිල්පත සුරකින්න")
    )!;
    await act(async () => {
      submitBtn2.click();
    });
    await flush();

    assert.equal(legacyInvoiceCalls, 0);
    assert.equal(seenClientKeys.length, 3);
    assert.equal(seenClientKeys[0], seenClientKeys[1]);

    await act(async () => {
      root2.unmount();
    });
    container.remove();
  });

  it("2. Option B Owner recovery UI requires explicit cash receiver selection and confirmation reason before submit", async () => {
    let submittedBody: Record<string, unknown> | null = null;
    const otherCashierReadyIntent = {
      id: "pi-other-1",
      clientIntentKey: "pi-other-key-00000001",
      customerId: 5,
      createdByUserId: "cashier-other",
      allocationMode: "SINGLE",
      paymentAmount: "5000.00",
      cashTendered: "5000.00",
      plannedAllocations: [{ invoiceId: 10, amount: "5000.00", expectedBalanceDue: "5000.00" }],
      initialRequestHash: "a".repeat(64),
      requestHash: "b".repeat(64),
      revision: 2,
      status: "READY",
      readyAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      isExpired: false,
      isAgedReady: false,
      needsOwnerReview: false,
      committedBatchId: null,
      committedAt: null,
      cancelledByUserId: null,
      cancelledAt: null,
      cancellationReason: null,
      cashReconciliationDecision: null,
      supersededByIntentId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "owner-1", username: "owner", fullName: "Owner User", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url === "/api/customers/5") {
        return jsonResponse(200, {
          success: true,
          data: {
            customer: { id: 5, name: "Recovery Buyer", phone: "0775556666", location: "Galle", outstandingBalance: "5000.00" },
            summary: { totalBilled: "5000.00", totalPaid: "0.00", totalOutstanding: "5000.00", invoiceCount: 1 },
            invoices: [],
          },
        });
      }
      if (url.startsWith("/api/invoices/outstanding")) {
        return jsonResponse(200, {
          success: true,
          data: {
            outstanding: {
              rows: [
                { invoiceId: 10, invoiceNumber: "NPR-INV-000010", issuedAt: new Date().toISOString(), effectiveGrandTotal: "5000.00", balanceDue: "5000.00", paidAmount: "0.00", paymentStatus: "UNPAID" },
              ],
              total: 1,
              page: 1,
              pageSize: 50,
            },
          },
        });
      }
      if (url.startsWith("/api/payment-intents/unresolved")) {
        return jsonResponse(200, {
          success: true,
          data: {
            intents: [otherCashierReadyIntent],
            otherCashierReadyWarning: { hasOtherCashierReadyIntent: true, count: 1, oldestReadyAt: otherCashierReadyIntent.readyAt },
          },
        });
      }
      if (url.startsWith("/api/payment-intents/recent-committed")) {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/payment-intents/pi-other-1" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, {
          success: true,
          data: otherCashierReadyIntent,
        });
      }
      if (url === "/api/payment-intents/pi-other-1/submit" && init?.method === "POST") {
        submittedBody = JSON.parse(String(init.body));
        return jsonResponse(200, {
          success: true,
          data: {
            replayed: false,
            intent: { ...otherCashierReadyIntent, status: "COMMITTED" },
            receipt: { collectionBatchId: 1, collectionNumber: "NPR-COL-000001" },
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        renderWithProviders(
          <CollectCustomerPaymentModal customerId={5} onClose={() => {}} onSuccess={() => {}} />
        )
      );
    });
    await flush();
    await flush();
    await flush();

    // Open the READY intent via Check Status button (handleCheckStatus opens READY confirmation view)
    const checkStatusBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      /check payment status/i.test(b.textContent ?? "")
    );
    assert.ok(checkStatusBtn, "Check Payment Status button must render for unresolved READY intent");
    await act(async () => {
      checkStatusBtn.click();
    });
    await flush();
    await flush();

    // Attempt submit while Owner receiver choice is UNKNOWN -> must NOT call /submit
    const submitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      /confirm & collect|collect payment|submit|ගෙවීම තහවුරු/i.test(b.textContent ?? "")
    );
    assert.ok(submitBtn, "Submit button must render in READY confirmation view");
    await act(async () => {
      submitBtn.click();
    });
    await flush();
    assert.equal(submittedBody, null, "Submit must be blocked while receiver is UNKNOWN");

    // Select Original Cashier and enter reason
    const radios = container.querySelectorAll<HTMLInputElement>("input[name='ownerReceiverChoice']");
    assert.ok(radios.length > 0, "Owner receiver choice radio buttons must render");
    await act(async () => {
      radios[0].click();
    });
    const reasonInput = Array.from(container.querySelectorAll<HTMLInputElement>("input[type='text']")).find((el) =>
      /cashier drawer/i.test(el.placeholder ?? "")
    )!;
    assert.ok(reasonInput, "Receiver confirmation reason input must render");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(reasonInput, "Verified cash drawer count with original cashier");
      reasonInput.dispatchEvent(new Event("input", { bubbles: true }));
      reasonInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      submitBtn.click();
    });
    await flush();
    assert.ok(submittedBody, "Submit must succeed after selecting receiver and entering reason");
    assert.equal((submittedBody as Record<string, unknown>).cashReceiverUserId, "cashier-other");

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("3. Network error and STALE_PRICE 409 preserve clientIntentKey, refresh materials, never fall back to legacy, and discovery APIs work", async () => {
    let legacyInvoiceCalls = 0;
    let materialsFetchCount = 0;
    const seenClientKeys: string[] = [];
    let mode: "NETWORK_ERR" | "STALE_PRICE" | "OK" = "NETWORK_ERR";

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        materialsFetchCount++;
        return jsonResponse(200, {
          success: true,
          data: {
            materials: [
              {
                id: 1,
                code: "3/4",
                name: "3/4 Metal",
                unit: "m³",
                currentUnitPrice: "5000.00",
                isActive: true,
                pricingType: "VARIABLE",
                fixedPriceInitialized: false,
                version: materialsFetchCount,
                vehiclePrices: {
                  TRACTOR: { vehicleCategory: "TRACTOR", pricingUnit: "FT3", pricePerFt3: materialsFetchCount > 1 ? "260.00" : "250.00", pricePerLoad: null, version: materialsFetchCount, updatedAt: new Date().toISOString() },
                  TIPPER: { vehicleCategory: "TIPPER", pricingUnit: "FT3", pricePerFt3: "240.00", pricePerLoad: null, version: 1, updatedAt: new Date().toISOString() },
                },
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoices" && init?.method === "POST") {
        legacyInvoiceCalls++;
        return jsonResponse(201, { success: true, data: {} });
      }
      if (url === "/api/invoice-intents" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        seenClientKeys.push(body.clientIntentKey);
        if (mode === "NETWORK_ERR") {
          throw new TypeError("Failed to fetch");
        }
        return jsonResponse(201, {
          success: true,
          data: {
            recovered: false,
            intent: { id: "int-net-1", status: "DRAFT", revision: 1, requestHash: "c".repeat(64) },
          },
        });
      }
      if (url === "/api/invoice-intents/int-net-1" && init?.method === "PATCH") {
        return jsonResponse(200, {
          success: true,
          data: { id: "int-net-1", status: "READY", revision: 2, requestHash: "c".repeat(64) },
        });
      }
      if (url === "/api/invoice-intents/int-net-1/submit" && init?.method === "POST") {
        if (mode === "STALE_PRICE") {
          return jsonResponse(409, {
            success: false,
            error: { code: "STALE_PRICE", message: "Material price changed" },
          });
        }
        return jsonResponse(200, {
          success: true,
          data: {
            replayed: false,
            intent: { id: "int-net-1", status: "COMMITTED", revision: 2, requestHash: "c".repeat(64) },
            invoice: {
              id: 88,
              invoiceNumber: "NPR-INV-000088",
              customerId: 1,
              customerName: "Walkin Builder",
              customerPhone: "0771112222",
              customerLocation: "Colombo",
              hasTransport: false,
              transportFee: "0.00",
              subtotal: "260.00",
              grandTotal: "260.00",
              effectiveGrandTotal: "260.00",
              paidAmount: "0.00",
              balanceDue: "260.00",
              paymentStatus: "UNPAID",
              invoiceStatus: "ISSUED",
              issuedByUserId: "cashier-1",
              issuedByName: "Cashier User",
              issuedAt: new Date().toISOString(),
              businessDate: "2026-12-08",
              items: [],
              payments: [],
            },
          },
        });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [{ id: "int-net-1", status: "READY" }],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, {
          success: true,
          data: [{ id: "int-net-1", status: "COMMITTED", committedInvoiceId: 88 }],
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    const setVal = (el: HTMLInputElement, val: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    await act(async () => {
      setVal(container.querySelector<HTMLInputElement>("input[name='customerName']")!, "Walkin Builder");
      setVal(container.querySelector<HTMLInputElement>("input[name='customerPhone']")!, "0771112222");
      setVal(container.querySelector<HTMLInputElement>("input[name='customerLocation']")!, "Colombo");
      const qty1 = container.querySelector<HTMLInputElement>("input[data-item-quantity='1']");
      if (qty1 && !qty1.value) setVal(qty1, "1.000");
    });

    const submitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      /issue & save|save|issue|generate/i.test(b.textContent ?? "") || (b.textContent ?? "").includes("බිල්පත සුරකින්න")
    )!;
    assert.ok(submitBtn);

    // 3a. Network error preserves clientIntentKey & never calls legacy
    await act(async () => {
      submitBtn.click();
    });
    await flush();
    assert.equal(legacyInvoiceCalls, 0);
    assert.equal(seenClientKeys.length, 1);
    assert.equal(window.sessionStorage.getItem("npr.activeInvoiceClientIntentKey"), seenClientKeys[0]);

    // 3b. STALE_PRICE triggers material refresh & preserves clientIntentKey
    mode = "STALE_PRICE";
    const beforeRefreshCount = materialsFetchCount;
    await act(async () => {
      submitBtn.click();
    });
    await flush();
    assert.equal(legacyInvoiceCalls, 0);
    assert.equal(seenClientKeys[1], seenClientKeys[0]);
    assert.ok(materialsFetchCount > beforeRefreshCount, "STALE_PRICE must trigger materials refresh");
    assert.equal(window.sessionStorage.getItem("npr.activeInvoiceClientIntentKey"), seenClientKeys[0]);

    // 3c. Cross-device server discovery APIs work independently of sessionStorage
    const unresolved = await fetchUnresolvedInvoiceIntents();
    assert.equal(unresolved.length, 1);
    assert.equal(unresolved[0].id, "int-net-1");
    const recent = await fetchRecentCommittedInvoiceIntents();
    assert.equal(recent.length, 1);
    assert.equal(recent[0].committedInvoiceId, 88);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("4. Empty sessionStorage discovers server DRAFT intent and renders it in recovery panel", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [
            {
              id: "intent-draft-4",
              clientIntentKey: "ck-draft-4",
              revision: 2,
              status: "DRAFT",
              grandTotal: "15000.00",
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
            },
          ],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    assert.ok(container.textContent?.includes("Intent #intent-draft-4"));
    assert.ok(container.textContent?.includes("Resume Draft"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("5. Resuming DRAFT populates form and saving updates existing intent via PUT without creating duplicate POST", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    let postIntentCount = 0;
    let putIntentUrl = "";
    let putBody: Record<string, unknown> | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, {
          success: true,
          data: {
            materials: [
              {
                id: 1,
                code: "3/4",
                name: "3/4 Metal",
                unit: "m³",
                currentUnitPrice: "5000.00",
                isActive: true,
                pricingType: "VARIABLE",
                fixedPriceInitialized: false,
                version: 1,
                vehiclePrices: {
                  TRACTOR: { vehicleCategory: "TRACTOR", pricingUnit: "FT3", pricePerFt3: "250.00", pricePerLoad: null, version: 1, updatedAt: new Date().toISOString() },
                },
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [
            {
              id: "intent-draft-5",
              clientIntentKey: "ck-draft-5",
              revision: 1,
              status: "DRAFT",
              initialRequestHash: "hash-5",
              grandTotal: "2500.00",
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
            },
          ],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/intent-draft-5" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, {
          success: true,
          data: {
            id: "intent-draft-5",
            clientIntentKey: "ck-draft-5",
            revision: 1,
            status: "DRAFT",
            customerId: null,
            initialRequestHash: "hash-5",
            newCustomerPayload: {
              name: "Resumed Builder",
              phone: "0779998888",
              location: "Galle",
            },
            initialCashTendered: "500.00",
            issuancePayload: {
              hasTransport: true,
              transportFee: "200.00",
              remarks: "Resumed draft note",
              items: [
                {
                  materialId: 1,
                  quantity: "10.000",
                  vehicleCategory: "TRACTOR",
                },
              ],
            },
          },
        });
      }
      if (url === "/api/invoice-intents" && init?.method === "POST") {
        postIntentCount++;
        return jsonResponse(201, { success: true, data: {} });
      }
      if (url === "/api/invoice-intents/intent-draft-5" && init?.method === "PATCH") {
        putIntentUrl = url;
        putBody = JSON.parse(String(init.body));
        return jsonResponse(200, {
          success: true,
          data: {
            id: "intent-draft-5",
            clientIntentKey: "ck-draft-5",
            revision: 2,
            status: "READY",
          },
        });
      }
      if (url === "/api/invoice-intents/intent-draft-5/submit" && init?.method === "POST") {
        return jsonResponse(200, {
          success: true,
          data: {
            id: "intent-draft-5",
            status: "COMMITTED",
            committedInvoiceId: 505,
            invoice: {
              id: 505,
              invoiceNumber: "INV-505",
              customerId: 1,
              customerNameSnapshot: "Resumed Builder",
              customerPhoneSnapshot: "0779998888",
              deliveryLocationSnapshot: "Galle",
              subtotal: "2500.00",
              transportFee: "200.00",
              grandTotal: "2700.00",
              effectiveGrandTotal: "2700.00",
              paidAmount: "500.00",
              balanceDue: "2200.00",
              paymentStatus: "PARTIAL",
              invoiceStatus: "ISSUED",
              issuedByUserId: "cashier-1",
              issuedByName: "Cashier User",
              issuedAt: new Date().toISOString(),
              businessDate: "2026-12-08",
              items: [],
              payments: [],
            },
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    const resumeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Resume Draft")
    )!;
    assert.ok(resumeBtn);
    await act(async () => { resumeBtn.click(); });
    await flush();

    const nameInput = container.querySelector<HTMLInputElement>("input[name='customerName']")!;
    assert.equal(nameInput.value, "Resumed Builder");
    assert.equal(window.sessionStorage.getItem("npr.activeInvoiceClientIntentKey"), "ck-draft-5");

    const submitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      /issue & save|save & issue|save invoice|generate invoice/i.test(b.textContent ?? "")
    )!;
    assert.ok(submitBtn, "Submit button must exist");
    assert.equal(submitBtn.disabled, false, `Submit button disabled; alerts=${container.querySelector("[role='alert']")?.textContent ?? ""}`);
    await act(async () => { submitBtn.click(); });
    await flush();
    await flush();

    assert.equal(postIntentCount, 0, "Resumed DRAFT must NOT POST a new intent");
    assert.equal(putIntentUrl, "/api/invoice-intents/intent-draft-5", `Expected PUT; alerts=${container.querySelector("[role='alert']")?.textContent ?? ""}; btn=${submitBtn.textContent}`);
    assert.equal(putBody?.["expectedRevision"], 1);

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("6. Empty sessionStorage discovers server READY intent and shows Check Invoice Status", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    let postIntentCount = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents" && init?.method === "POST") {
        postIntentCount++;
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [{ id: "intent-ready-6", status: "READY", grandTotal: "9000.00" }],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    assert.equal(postIntentCount, 0);
    assert.ok(container.textContent?.includes("Intent #intent-ready-6"));
    assert.ok(container.textContent?.includes("Check Invoice Status"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("7. Inspecting READY intent fetches authoritative status and confirms issuance without mutating payload", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    let putCount = 0;
    let submitCalled = false;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [{ id: "intent-ready-7", status: "READY", grandTotal: "12000.00" }],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/intent-ready-7" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, {
          success: true,
          data: {
            id: "intent-ready-7",
            status: "READY",
            grandTotal: "12000.00",
            initialPaymentAmount: "2000.00",
            createdBy: "cashier-1",
          },
        });
      }
      if (init?.method === "PATCH") {
        putCount++;
      }
      if (url === "/api/invoice-intents/intent-ready-7/submit" && init?.method === "POST") {
        submitCalled = true;
        return jsonResponse(200, {
          success: true,
          data: {
            id: "intent-ready-7",
            status: "COMMITTED",
            committedInvoiceId: 707,
            invoice: {
              id: 707,
              invoiceNumber: "INV-707",
              customerId: 1,
              customerNameSnapshot: "Ready Customer",
              customerPhoneSnapshot: "0771234567",
              deliveryLocationSnapshot: "Kandy",
              subtotal: "12000.00",
              transportFee: "0.00",
              grandTotal: "12000.00",
              effectiveGrandTotal: "12000.00",
              paidAmount: "2000.00",
              balanceDue: "10000.00",
              paymentStatus: "PARTIAL",
              invoiceStatus: "ISSUED",
              issuedByUserId: "cashier-1",
              issuedByName: "Cashier User",
              issuedAt: new Date().toISOString(),
              businessDate: "2026-12-08",
              items: [],
              payments: [],
            },
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    const checkBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Check Invoice Status")
    )!;
    await act(async () => { checkBtn.click(); });
    await flush();

    assert.ok(container.textContent?.includes("Confirm & Issue Invoice"));
    const confirmBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm & Issue Invoice")
    )!;
    await act(async () => { confirmBtn.click(); });
    await flush();

    assert.equal(putCount, 0, "READY confirmation must NOT mutate payload via PUT");
    assert.equal(submitCalled, true);
    assert.ok(container.textContent?.includes("INV-707"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("8. COMMITTED discovery and View/Print Invoice open detail view with zero POST writes", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    let postCount = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (init?.method === "POST") {
        postCount++;
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, {
          success: true,
          data: [{ id: "intent-comm-8", status: "COMMITTED", committedInvoiceId: 808 }],
        });
      }
      if (url === "/api/invoices/808") {
        return jsonResponse(200, {
          success: true,
          data: {
            invoice: {
              id: 808,
              invoiceNumber: "INV-808",
              customerId: 2,
              customerNameSnapshot: "Committed Customer",
              customerPhoneSnapshot: "0712223333",
              deliveryLocationSnapshot: "Matara",
              subtotal: "6000.00",
              transportFee: "0.00",
              grandTotal: "6000.00",
              effectiveGrandTotal: "6000.00",
              paidAmount: "6000.00",
              balanceDue: "0.00",
              paymentStatus: "PAID",
              invoiceStatus: "ISSUED",
              issuedByUserId: "cashier-1",
              issuedByName: "Cashier User",
              issuedAt: new Date().toISOString(),
              businessDate: "2026-12-08",
              items: [],
              payments: [],
            },
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    const viewBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("View / Print Invoice")
    )!;
    assert.ok(viewBtn);
    await act(async () => { viewBtn.click(); });
    await flush();

    assert.equal(postCount, 0);
    assert.ok(container.textContent?.includes("INV-808"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("9. Owner cross-user READY recovery enforces Option B receiver selection and reason >= 5 chars", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    let submittedPayload: Record<string, unknown> | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "owner-1", username: "owner", fullName: "Owner User", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [{ id: "intent-owner-9", status: "READY", grandTotal: "7500.00", createdByUserId: "cashier-2" }],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/intent-owner-9" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, {
          success: true,
          data: {
            id: "intent-owner-9",
            status: "READY",
            grandTotal: "7500.00",
            initialPaymentAmount: "1500.00",
            createdByUserId: "cashier-2",
          },
        });
      }
      if (url === "/api/invoice-intents/intent-owner-9/submit" && init?.method === "POST") {
        submittedPayload = JSON.parse(String(init.body));
        return jsonResponse(200, {
          success: true,
          data: {
            id: "intent-owner-9",
            status: "COMMITTED",
            committedInvoiceId: 909,
            invoice: {
              id: 909,
              invoiceNumber: "INV-909",
              customerId: 1,
              customerNameSnapshot: "Owner Recovered",
              customerPhoneSnapshot: "0770000009",
              deliveryLocationSnapshot: "Kurunegala",
              subtotal: "7500.00",
              transportFee: "0.00",
              grandTotal: "7500.00",
              effectiveGrandTotal: "7500.00",
              paidAmount: "1500.00",
              balanceDue: "6000.00",
              paymentStatus: "PARTIAL",
              invoiceStatus: "ISSUED",
              issuedByUserId: "cashier-2",
              issuedByName: "Cashier 2",
              issuedAt: new Date().toISOString(),
              businessDate: "2026-12-08",
              items: [],
              payments: [],
            },
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    const checkBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Check Invoice Status")
    )!;
    await act(async () => { checkBtn.click(); });
    await flush();

    const confirmBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm & Issue Invoice")
    )!;
    // Clicking without selecting receiver must be blocked client-side
    await act(async () => { confirmBtn.click(); });
    await flush();
    assert.equal(submittedPayload, null);
    assert.ok(container.textContent?.includes("Select who physically received the cash"));

    const ownerSelfRadio = container.querySelector<HTMLInputElement>("input[name='ownerReceiverChoice'][value='OWNER_SELF']")!;
    await act(async () => { ownerSelfRadio.click(); });
    const reasonInput = container.querySelector<HTMLInputElement>("input[placeholder*='Explain why owner']")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(reasonInput, "Owner collected cash at yard");
      reasonInput.dispatchEvent(new Event("input", { bubbles: true }));
      reasonInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => { confirmBtn.click(); });
    await flush();

    assert.equal(submittedPayload?.["cashReceiverUserId"], "owner-1");
    assert.equal(submittedPayload?.["receiverConfirmationReason"], "Owner collected cash at yard");

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("10. Inactive original cashier READY recovery succeeds for Owner with ORIGINAL_CASHIER attribution", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    let submittedPayload: Record<string, unknown> | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "owner-1", username: "owner", fullName: "Owner User", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [{ id: "intent-inact-10", status: "READY", createdByUserId: "inactive-cashier" }],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/intent-inact-10" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, {
          success: true,
          data: {
            id: "intent-inact-10",
            status: "READY",
            grandTotal: "4000.00",
            initialPaymentAmount: "4000.00",
            createdByUserId: "inactive-cashier",
          },
        });
      }
      if (url === "/api/invoice-intents/intent-inact-10/submit" && init?.method === "POST") {
        submittedPayload = JSON.parse(String(init.body));
        return jsonResponse(200, {
          success: true,
          data: {
            id: "intent-inact-10",
            status: "COMMITTED",
            committedInvoiceId: 1010,
            invoice: {
              id: 1010,
              invoiceNumber: "INV-1010",
              customerId: 1,
              customerNameSnapshot: "Inactive Cashier Customer",
              customerPhoneSnapshot: "0771010101",
              deliveryLocationSnapshot: "Negombo",
              subtotal: "4000.00",
              transportFee: "0.00",
              grandTotal: "4000.00",
              effectiveGrandTotal: "4000.00",
              paidAmount: "4000.00",
              balanceDue: "0.00",
              paymentStatus: "PAID",
              invoiceStatus: "ISSUED",
              issuedByUserId: "inactive-cashier",
              issuedByName: "Former Cashier",
              issuedAt: new Date().toISOString(),
              businessDate: "2026-12-08",
              items: [],
              payments: [],
            },
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    const checkBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Check Invoice Status")
    )!;
    await act(async () => { checkBtn.click(); });
    await flush();

    const origRadio = container.querySelector<HTMLInputElement>("input[name='ownerReceiverChoice'][value='ORIGINAL_CASHIER']")!;
    await act(async () => { origRadio.click(); });
    const reasonInput = container.querySelector<HTMLInputElement>("input[placeholder*='Explain why owner']")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(reasonInput, "Cashier deactivated before submit");
      reasonInput.dispatchEvent(new Event("input", { bubbles: true }));
      reasonInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const confirmBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm & Issue Invoice")
    )!;
    await act(async () => { confirmBtn.click(); });
    await flush();

    assert.equal(submittedPayload?.["cashReceiverUserId"], "inactive-cashier");
    assert.ok(container.textContent?.includes("INV-1010"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("11. Unauthorized 403 inspection/submit rejection surfaces error without fallback", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [{ id: "intent-403", status: "READY" }],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/intent-403") {
        return jsonResponse(403, {
          success: false,
          error: { message: "Forbidden: cannot access another cashier's intent" },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    const checkBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Check Invoice Status")
    )!;
    await act(async () => { checkBtn.click(); });
    await flush();

    assert.ok(container.textContent?.includes("Forbidden: cannot access another cashier's intent"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("12. STALE_PRICE during READY confirmation shows notice, refreshes materials, and does NOT auto-submit", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    let materialsCalls = 0;
    let submitCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        materialsCalls++;
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [{ id: "intent-stale-12", status: "READY" }],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/intent-stale-12" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, {
          success: true,
          data: { id: "intent-stale-12", status: "READY", grandTotal: "5000.00", createdBy: "cashier-1" },
        });
      }
      if (url === "/api/invoice-intents/intent-stale-12/submit" && init?.method === "POST") {
        submitCalls++;
        return jsonResponse(409, {
          success: false,
          error: { code: "STALE_PRICE", message: "Material price changed before issuance" },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    const checkBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Check Invoice Status")
    )!;
    await act(async () => { checkBtn.click(); });
    await flush();

    const beforeRefresh = materialsCalls;
    const confirmBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm & Issue Invoice")
    )!;
    await act(async () => { confirmBtn.click(); });
    await flush();

    assert.equal(submitCalls, 1, "Must NOT auto-retry submit on STALE_PRICE");
    assert.ok(materialsCalls > beforeRefresh, "Must refresh materials on STALE_PRICE");
    assert.ok(container.textContent?.includes("STALE_PRICE"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("13. Discovery network error renders Retry alert without falsely showing empty state", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    let failDiscovery = true;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        if (failDiscovery) {
          throw new Error("Network connection failed");
        }
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    const retryBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Retry"
    )!;
    assert.ok(retryBtn, "Retry button must be rendered on discovery error");
    assert.equal(container.textContent?.includes("No unresolved invoice intents found."), false);

    failDiscovery = false;
    await act(async () => { retryBtn.click(); });
    await flush();

    assert.ok(container.textContent?.includes("No unresolved invoice intents found."));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("14. Duplicate click prevention blocks concurrent Confirm & Issue clicks while request is in flight", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    let submitCount = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [{ id: "intent-dup-14", status: "READY" }],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/intent-dup-14" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, {
          success: true,
          data: { id: "intent-dup-14", status: "READY", grandTotal: "3000.00", createdBy: "cashier-1" },
        });
      }
      if (url === "/api/invoice-intents/intent-dup-14/submit" && init?.method === "POST") {
        submitCount++;
        await new Promise((r) => setTimeout(r, 60));
        return jsonResponse(200, {
          success: true,
          data: {
            id: "intent-dup-14",
            status: "COMMITTED",
            committedInvoiceId: 1414,
            invoice: {
              id: 1414,
              invoiceNumber: "INV-1414",
              customerId: 1,
              customerNameSnapshot: "Dup Test",
              customerPhoneSnapshot: "0771414141",
              deliveryLocationSnapshot: "Colombo",
              subtotal: "3000.00",
              transportFee: "0.00",
              grandTotal: "3000.00",
              effectiveGrandTotal: "3000.00",
              paidAmount: "0.00",
              balanceDue: "3000.00",
              paymentStatus: "UNPAID",
              invoiceStatus: "ISSUED",
              issuedByUserId: "cashier-1",
              issuedByName: "Cashier User",
              issuedAt: new Date().toISOString(),
              businessDate: "2026-12-08",
              items: [],
              payments: [],
            },
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    const checkBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Check Invoice Status")
    )!;
    await act(async () => { checkBtn.click(); });
    await flush();

    const confirmBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm & Issue Invoice")
    )!;
    await act(async () => {
      confirmBtn.click();
      confirmBtn.click();
    });
    await new Promise((r) => setTimeout(r, 90));
    await flush();

    assert.equal(submitCount, 1, "Rapid double-click must only send 1 submit request");

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("15. Expired DRAFT shows expired notice, hides Resume Draft, and allows Cancel Draft", async () => {
    window.sessionStorage.clear();
    window.localStorage.setItem("npr_preferred_language", "en");
    let cancelledId = "";

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, {
          success: true,
          data: [
            {
              id: "intent-exp-15",
              status: "DRAFT",
              expiresAt: new Date(Date.now() - 60_000).toISOString(),
            },
          ],
        });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/intent-exp-15/cancel" && init?.method === "POST") {
        cancelledId = "intent-exp-15";
        return jsonResponse(200, {
          success: true,
          data: { id: "intent-exp-15", status: "CANCELLED" },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();

    assert.ok(container.textContent?.includes("Expired (24h)"));
    assert.equal(container.textContent?.includes("Resume Draft"), false);
    const cancelBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Cancel Draft")
    )!;
    assert.ok(cancelBtn);
    await act(async () => { cancelBtn.click(); });
    await flush();

    assert.equal(cancelledId, "intent-exp-15");

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("16. English and Sinhala recovery UI translations render cleanly", async () => {
    window.sessionStorage.clear();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "cashier-1", username: "cashier", fullName: "Cashier User", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, { success: true, data: { customers: [] } });
      }
      if (url === "/api/invoice-intents/unresolved") {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/invoice-intents/recent-committed") {
        return jsonResponse(200, { success: true, data: [] });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    // English persisted language
    window.localStorage.setItem("npr_preferred_language", "en");
    const containerEn = document.createElement("div");
    document.body.appendChild(containerEn);
    const rootEn = createRoot(containerEn);
    await act(async () => {
      rootEn.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();
    assert.ok(containerEn.textContent?.includes("Pending Invoice Recovery"));
    await act(async () => { rootEn.unmount(); });
    containerEn.remove();

    // Sinhala persisted language
    window.localStorage.setItem("npr_preferred_language", "si");
    const containerSi = document.createElement("div");
    document.body.appendChild(containerSi);
    const rootSi = createRoot(containerSi);
    await act(async () => {
      rootSi.render(renderWithProviders(<NewInvoicePage onCancel={() => {}} />));
    });
    await flush();
    await flush();
    assert.ok(containerSi.textContent?.includes("අවසන් නොකළ බිල්පත් ප්‍රතිසාධනය"));
    window.localStorage.removeItem("npr_preferred_language");
    await act(async () => { rootSi.unmount(); });
    containerSi.remove();
  });
});
