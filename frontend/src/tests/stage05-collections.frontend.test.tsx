import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { testDom } from "./domSetup.ts";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import {
  canAccessScreen,
  getNavItemsForRole,
} from "../features/auth/authNavigation.ts";
import { OutstandingCollectionsPage } from "../features/collections/OutstandingCollectionsPage.tsx";
import type { InvoiceDetail, OutstandingInvoiceCollectionRow } from "../types/billing.ts";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function flush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 25));
}

async function setInputValue(
  input: HTMLInputElement,
  value: string
): Promise<void> {
  const proto = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  );
  await act(async () => {
    proto?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function buildRow(
  overrides: Partial<OutstandingInvoiceCollectionRow> = {}
): OutstandingInvoiceCollectionRow {
  return {
    invoiceId: 101,
    invoiceNumber: "NPR-INV-000101",
    issuedAt: "2026-12-01T09:00:00+05:30",
    businessDate: "2026-12-01",
    ageDays: 5,
    customerId: 11,
    customerName: "Saman Builders",
    customerPhone: "0775551111",
    customerLocation: "Gampaha",
    originalGrandTotal: "45000.00",
    totalCredited: "0.00",
    effectiveGrandTotal: "45000.00",
    grossRecordedReceipts: "20000.00",
    totalEntryReversals: "0.00",
    totalCashRefunded: "0.00",
    effectivePaid: "20000.00",
    balanceDue: "25000.00",
    paymentStatus: "PARTIAL",
    hasAdjustmentsOrCredits: false,
    ...overrides,
  };
}

function buildDetail(overrides: Partial<InvoiceDetail> = {}): InvoiceDetail {
  return {
    id: 101,
    invoiceNumber: "NPR-INV-000101",
    customerId: 11,
    customerName: "Saman Builders",
    customerPhone: "0775551111",
    customerLocation: "Gampaha",
    hasTransport: false,
    transportFee: "0.00",
    subtotal: "45000.00",
    grandTotal: "45000.00",
    effectiveGrandTotal: "45000.00",
    paidAmount: "20000.00",
    balanceDue: "25000.00",
    paymentStatus: "PARTIALLY_PAID",
    invoiceStatus: "ISSUED",
    issuedByUserId: "c-1",
    issuedByName: "Cashier 1",
    issuedAt: "2026-12-01T09:00:00+05:30",
    businessDate: "2026-12-01",
    items: [],
    payments: [],
    adjustments: [],
    ...overrides,
  };
}

describe("Stage 05 — Outstanding & Collections Frontend Tests", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    testDom.window.sessionStorage.clear();
    testDom.window.localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
  });

  it("exposes Outstanding & Collections navigation for both OWNER and CASHIER", () => {
    assert.equal(canAccessScreen("OWNER", "outstanding-collections"), true);
    assert.equal(canAccessScreen("CASHIER", "outstanding-collections"), true);
    assert.ok(
      getNavItemsForRole("OWNER").some(
        (i) => i.screen === "outstanding-collections"
      )
    );
    assert.ok(
      getNavItemsForRole("CASHIER").some(
        (i) => i.screen === "outstanding-collections"
      )
    );
  });

  it("searches, filters UNPAID/PARTIAL, preserves idempotencyKey across network timeout retry, and updates list on settlement", async () => {
    let settled = false;
    let attempt = 0;
    const capturedIdemKeys: string[] = [];
    const selectedInvoices: number[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "c-1",
              username: "cashier1",
              fullName: "Cashier 1",
              role: "CASHIER",
            },
          },
        });
      }

      if (url.startsWith("/api/invoices/outstanding")) {
        const rows = settled ? [] : [buildRow()];
        return jsonResponse(200, {
          success: true,
          data: {
            outstanding: {
              filters: {
                search: null,
                status: "ALL",
                customerId: null,
                dateFrom: null,
                dateTo: null,
                sort: "oldest_first",
              },
              pagination: {
                page: 1,
                pageSize: 20,
                totalItems: rows.length,
                totalPages: rows.length === 0 ? 0 : 1,
              },
              filteredOutstandingTotal: settled ? "0.00" : "25000.00",
              rows,
            },
          },
        });
      }

      if (url === "/api/invoices/101") {
        const inv = settled
          ? buildDetail({
              paidAmount: "45000.00",
              balanceDue: "0.00",
              paymentStatus: "PAID",
              payments: [
                {
                  id: 500,
                  receiptNumber: "NPR-REC-000500",
                  invoiceId: 101,
                  cashierUserId: "c-1",
                  cashierName: "Cashier 1",
                  amount: "25000.00",
                  cashTendered: "25000.00",
                  changeReturned: "0.00",
                  paymentMethod: "CASH",
                  notes: null,
                  createdAt: "2026-12-07T09:05:00+05:30",
                },
              ],
            })
          : buildDetail();
        return jsonResponse(200, {
          success: true,
          data: { invoice: inv },
        });
      }

      if (url.startsWith("/api/payment-intents/unresolved")) {
        return jsonResponse(200, {
          success: true,
          data: { intents: [], otherCashierReadyWarning: { hasOtherCashierReadyIntent: false, count: 0, oldestReadyAt: null } },
        });
      }

      if (url === "/api/payment-intents" && init?.method === "POST") {
        const parsed = JSON.parse(String(init.body)) as {
          clientIntentKey: string;
          paymentAmount: string;
        };
        capturedIdemKeys.push(parsed.clientIntentKey);
        attempt += 1;

        if (attempt === 1) {
          throw new TypeError("NetworkError when attempting to fetch resource.");
        }

        return jsonResponse(201, {
          success: true,
          data: {
            recovered: false,
            intent: {
              id: "intent-101",
              clientIntentKey: parsed.clientIntentKey,
              customerId: 11,
              createdByUserId: "c-1",
              allocationMode: "SINGLE",
              paymentAmount: parsed.paymentAmount,
              cashTendered: parsed.paymentAmount,
              plannedAllocations: [{ invoiceId: 101, amount: parsed.paymentAmount, expectedBalanceDue: "25000.00" }],
              requestHash: "c".repeat(64),
              revision: 1,
              status: "DRAFT",
              readyAt: null,
              expiresAt: "2099-01-01T00:00:00Z",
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
              createdAt: "2026-12-07T09:04:00+05:30",
              updatedAt: "2026-12-07T09:04:00+05:30",
            },
          },
        });
      }

      if (url === "/api/payment-intents/intent-101" && init?.method === "PATCH") {
        return jsonResponse(200, {
          success: true,
          data: {
            otherCashierReadyWarning: { hasOtherCashierReadyIntent: false, count: 0, oldestReadyAt: null },
            intent: {
              id: "intent-101",
              status: "READY",
              revision: 2,
              requestHash: "c".repeat(64),
            },
          },
        });
      }

      if (url === "/api/payment-intents/intent-101/submit" && init?.method === "POST") {
        settled = true;
        return jsonResponse(200, {
          success: true,
          data: {
            replayed: false,
            intent: { id: "intent-101", status: "COMMITTED", committedBatchId: 500 },
            receipt: {
              collectionBatchId: 500,
              collectionNumber: "NPR-COL-000500",
              allocations: [{ paymentId: 500, receiptNumber: "NPR-REC-000500", invoiceId: 101 }],
            },
          },
        });
      }

      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof fetch;

    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            LanguageProvider,
            null,
            React.createElement(OutstandingCollectionsPage, {
              onSelectInvoice: (id) => selectedInvoices.push(id),
            })
          )
        )
      );
      await flush();
      await flush();
    });

    assert.match(container.textContent ?? "", /NPR-INV-000101/);
    assert.match(container.textContent ?? "", /25,000\.00/);

    // Click Record Payment -> opens RecordPaymentModal
    const recBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Record Payment")
    )!;
    await act(async () => {
      recBtn.click();
      await flush();
      await flush();
    });

    assert.match(container.textContent ?? "", /Predicted remaining/);

    // First submit triggers network timeout -> preserves idempotencyKey & shows uncertain outcome message
    const form = container.querySelector("div[role='dialog'] form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
    });
    assert.match(
      container.textContent ?? "",
      /same idempotency key so this payment will not be recorded twice/
    );

    // Retry submit -> uses EXACT same idempotencyKey and settles invoice!
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
      await flush();
    });

    assert.equal(capturedIdemKeys.length, 2);
    assert.equal(capturedIdemKeys[0], capturedIdemKeys[1]);
    assert.match(container.textContent ?? "", /NPR-REC-000500/);
    assert.match(container.textContent ?? "", /No outstanding invoices found/);

    // View Invoice & Receipt button navigates to InvoiceDetailPage
    const viewReceiptBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("View Invoice & Receipt")
    )!;
    await act(async () => {
      viewReceiptBtn.click();
    });
    assert.deepEqual(selectedInvoices, [101]);
  });

  it("handles 409 Conflict with Refresh Invoice Balance and search filter updates", async () => {
    let detailBalance = "25000.00";
    const searchedQueries: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "c-1",
              username: "cashier1",
              fullName: "Cashier 1",
              role: "CASHIER",
            },
          },
        });
      }
      if (url.startsWith("/api/invoices/outstanding")) {
        searchedQueries.push(url);
        return jsonResponse(200, {
          success: true,
          data: {
            outstanding: {
              filters: {
                search: null,
                status: "ALL",
                customerId: null,
                dateFrom: null,
                dateTo: null,
                sort: "oldest_first",
              },
              pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
              filteredOutstandingTotal: detailBalance,
              rows: [buildRow({ balanceDue: detailBalance })],
            },
          },
        });
      }
      if (url === "/api/invoices/101") {
        return jsonResponse(200, {
          success: true,
          data: { invoice: buildDetail({ balanceDue: detailBalance }) },
        });
      }
      if (url.startsWith("/api/payment-intents/unresolved")) {
        return jsonResponse(200, {
          success: true,
          data: { intents: [], otherCashierReadyWarning: { hasOtherCashierReadyIntent: false, count: 0, oldestReadyAt: null } },
        });
      }
      if (url === "/api/payment-intents" && init?.method === "POST") {
        detailBalance = "10000.00";
        return jsonResponse(409, {
          success: false,
          error: { message: "Payment exceeds remaining invoice balance of Rs. 10,000.00." },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof fetch;

    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            LanguageProvider,
            null,
            React.createElement(OutstandingCollectionsPage, {
              onSelectInvoice: () => {},
            })
          )
        )
      );
      await flush();
      await flush();
    });

    // Test search input debounce
    const searchInput = container.querySelector("input[type='search']") as HTMLInputElement;
    await setInputValue(searchInput, "Saman");
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(searchedQueries.some((u) => u.includes("search=Saman")));

    // Open modal and trigger 409 conflict -> Refresh Invoice Balance appears
    const recBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Record Payment")
    )!;
    await act(async () => {
      recBtn.click();
      await flush();
      await flush();
    });

    const form = container.querySelector("div[role='dialog'] form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
    });

    const refreshBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Refresh Invoice Balance")
    )!;
    assert.ok(refreshBtn, "Refresh Invoice Balance button must appear on 409");
    await act(async () => {
      refreshBtn.click();
      await flush();
    });
    assert.match(container.textContent ?? "", /10,000\.00/);
  });
});
