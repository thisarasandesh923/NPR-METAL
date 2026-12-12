import "./domSetup.ts";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { InvoiceDetailPage } from "../features/invoices/components/InvoiceDetailPage.tsx";
import { PayrollPage } from "../features/payroll/PayrollPage.tsx";
import type { InvoiceDetail } from "../types/billing.ts";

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

async function flush(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function setControlValue(
  el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string
): void {
  const proto =
    el.tagName === "SELECT"
      ? window.HTMLSelectElement.prototype
      : el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new window.Event("input", { bubbles: true }));
  el.dispatchEvent(new window.Event("change", { bubbles: true }));
}

function buildInvoiceFixture(overrides?: Partial<InvoiceDetail>): InvoiceDetail {
  return {
    id: 501,
    invoiceNumber: "NPR-INV-000501",
    customerId: 12,
    customerName: "Ruwan Silva",
    customerPhone: "0775551234",
    customerLocation: "Tangalle",
    hasTransport: false,
    transportFee: "0.00",
    subtotal: "50000.00",
    grandTotal: "50000.00",
    effectiveGrandTotal: "50000.00",
    paidAmount: "50000.00",
    balanceDue: "0.00",
    paymentStatus: "PAID",
    invoiceStatus: "ISSUED",
    issuedByUserId: "u-owner-1",
    issuedByName: "Owner User",
    issuedAt: "2026-12-09T06:00:00.000Z",
    businessDate: "2026-12-09",
    vehicleCategory: "TRACTOR",
    unitSnapshot: "ft³",
    items: [
      {
        id: 1,
        materialId: 1,
        materialName: "3/4 Metal",
        quantity: "200.000",
        unitPrice: "250.00",
        lineTotal: "50000.00",
        unitSnapshot: "ft³",
        vehicleCategorySnapshot: "TRACTOR",
      },
    ],
    payments: [
      {
        id: 101,
        receiptNumber: "NPR-REC-000501",
        invoiceId: 501,
        cashierUserId: "u-cashier-1",
        cashierName: "Cashier One",
        amount: "50000.00",
        cashTendered: "50000.00",
        changeReturned: "0.00",
        paymentMethod: "CASH",
        notes: "Initial full payment",
        createdAt: "2026-12-09T06:00:00.000Z",
      },
    ],
    creditNotes: [],
    refundDueToCustomer: "0.00",
    ...overrides,
  };
}

describe("Stage 09 — Owner Financial Corrections Frontend Tests", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.localStorage.removeItem("npr_preferred_language");
    window.sessionStorage.clear();
  });

  it("1. Owner cancels paid invoice with validation, sees PENDING_CUSTOMER_REFUND liability, and triggers linked replacement", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    let cancelBody: Record<string, unknown> | null = null;
    let replacementInvId: number | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-owner-1", username: "owner", fullName: "Owner", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url === "/api/invoices/501/cancel" && init?.method === "POST") {
        cancelBody = JSON.parse(String(init.body ?? "{}"));
        const updated = buildInvoiceFixture({
          invoiceStatus: "CANCELLED",
          effectiveGrandTotal: "0.00",
          refundDueToCustomer: "50000.00",
          creditNotes: [
            {
              id: 71,
              creditNoteNumber: "NPR-CN-000071",
              invoiceId: 501,
              creditAmount: "50000.00",
              reason: String(cancelBody?.reason ?? ""),
              excessCashResolution: "PENDING_CUSTOMER_REFUND",
              authorizedByOwnerId: "u-owner-1",
              authorizedByOwnerName: "Owner",
              createdAt: "2026-12-09T07:00:00.000Z",
            },
          ],
        });
        return jsonResponse(201, {
          success: true,
          data: {
            replayed: false,
            creditNote: updated.creditNotes![0],
            invoice: updated,
          },
        });
      }
      return jsonResponse(404, { success: false, error: { code: "NOT_FOUND", message: url } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        renderWithProviders(
          <InvoiceDetailPage
            invoiceId={501}
            initialInvoice={buildInvoiceFixture()}
            userRole="OWNER"
            onBack={() => {}}
            onCreateReplacement={(id) => {
              replacementInvId = id;
            }}
          />
        )
      );
    });
    await flush();

    const cancelBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Cancel Invoice")
    );
    assert.ok(cancelBtn, "Owner must see Cancel Invoice button");

    await act(async () => {
      cancelBtn!.click();
    });
    await flush();

    const dialog = container.querySelector("div[role='dialog']")!;
    assert.ok(dialog, "Cancel invoice modal must open");
    const reasonArea = dialog.querySelector<HTMLTextAreaElement>("textarea")!;
    const cancelForm = dialog.querySelector<HTMLFormElement>("form")!;
    assert.ok(reasonArea && cancelForm, "Cancel reason textarea and form must be shown");

    // Short reason must be rejected before API call when form submits
    await act(async () => {
      setControlValue(reasonArea, "short");
    });
    await act(async () => {
      cancelForm.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    assert.equal(cancelBody, null, "Short reason must not send cancel API request");
    assert.ok(dialog.textContent?.includes("at least 10 characters"));

    // Valid reason enables submit button and succeeds
    await act(async () => {
      setControlValue(reasonArea, "Wrong customer selected on issued invoice");
    });
    const confirmBtn = dialog.querySelector<HTMLButtonElement>("button[type='submit']")!;
    assert.ok(confirmBtn && !confirmBtn.disabled, "Confirm cancellation submit button must be enabled");
    await act(async () => {
      confirmBtn.click();
    });
    await flush();

    assert.ok(cancelBody, "Cancel API request must be sent");
    assert.equal(cancelBody!["reason"], "Wrong customer selected on issued invoice");
    assert.equal(cancelBody!["excessCashResolution"], "PENDING_CUSTOMER_REFUND");
    assert.ok(String(cancelBody!["idempotencyKey"]).length >= 16);
    assert.ok(container.textContent?.includes("NPR-CN-000071"));
    assert.ok(container.textContent?.includes("PENDING_CUSTOMER_REFUND"));

    const replaceBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Create Linked Replacement Invoice")
    );
    assert.ok(replaceBtn, "Owner must see Create Linked Replacement Invoice on cancelled invoice");
    await act(async () => {
      replaceBtn!.click();
    });
    assert.equal(replacementInvId, 501);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("2. Owner payment ENTRY_REVERSAL preserves idempotencyKey across network retry and prevents double-click", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    const sentBodies: Array<Record<string, unknown>> = [];
    let attempt = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-owner-1", username: "owner", fullName: "Owner", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url === "/api/payments/101/adjust" && init?.method === "POST") {
        attempt++;
        const parsed = JSON.parse(String(init.body ?? "{}"));
        sentBodies.push(parsed);
        if (attempt === 1) {
          throw new TypeError("Simulated connection reset");
        }
        return jsonResponse(201, {
          success: true,
          data: {
            replayed: false,
            adjustment: {
              id: 88,
              adjustmentNumber: "NPR-ADJ-000088",
              paymentId: 101,
              adjustmentType: parsed.adjustmentType,
              adjustmentAmount: parsed.amount,
              reason: parsed.reason,
              createdAt: "2026-12-09T07:10:00.000Z",
            },
            invoice: buildInvoiceFixture({
              paidAmount: "25000.00",
              balanceDue: "25000.00",
              paymentStatus: "PARTIALLY_PAID",
              payments: [
                {
                  ...buildInvoiceFixture().payments[0],
                  amount: "30000.00",
                },
              ],
            }),
          },
        });
      }
      return jsonResponse(404, { success: false, error: { code: "NOT_FOUND", message: url } });
    }) as typeof globalThis.fetch;

    const initialInv = buildInvoiceFixture({
      paidAmount: "30000.00",
      balanceDue: "20000.00",
      paymentStatus: "PARTIALLY_PAID",
      payments: [
        {
          ...buildInvoiceFixture().payments[0],
          amount: "30000.00",
          cashTendered: "30000.00",
        },
      ],
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        renderWithProviders(
          <InvoiceDetailPage
            invoiceId={501}
            initialInvoice={initialInv}
            userRole="OWNER"
            onBack={() => {}}
          />
        )
      );
    });
    await flush();

    const adjustBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Reverse Entry / Refund")
    )!;
    assert.ok(adjustBtn, "Reverse Entry / Refund button must exist for Owner");
    await act(async () => {
      adjustBtn.click();
    });
    await flush();

    const typeSelect = container.querySelector<HTMLSelectElement>(
      "select[aria-label='Payment Adjustment Type']"
    )!;
    const amtInput = container.querySelector<HTMLInputElement>("input[type='number']")!;
    const reasonArea = container.querySelector<HTMLTextAreaElement>("textarea")!;
    assert.ok(typeSelect && amtInput && reasonArea);

    await act(async () => {
      setControlValue(typeSelect, "ENTRY_REVERSAL");
      setControlValue(amtInput, "5000.00");
      setControlValue(reasonArea, "Cashier miskeyed extra Rs. 5,000");
    });

    const submitAdjBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm Entry Reversal")
    )!;
    assert.ok(submitAdjBtn);

    // Attempt 1 fails with network error
    await act(async () => {
      submitAdjBtn.click();
    });
    await flush();
    assert.equal(sentBodies.length, 1);

    // Retry reuses the exact same idempotencyKey
    await act(async () => {
      submitAdjBtn.click();
      submitAdjBtn.click();
    });
    await flush();

    assert.equal(sentBodies.length, 2, "Double-click while submitting must send only 1 retry");
    assert.equal(sentBodies[0]!["idempotencyKey"], sentBodies[1]!["idempotencyKey"]);
    assert.equal(sentBodies[1]!["adjustmentType"], "ENTRY_REVERSAL");
    assert.equal(sentBodies[1]!["amount"], "5000.00");

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("2b. Owner CASH_REFUND on cancelled paid invoice shows Refund Due preview and records cash refund", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    let capturedBody: Record<string, unknown> | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-owner-1", username: "owner", fullName: "Owner", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url === "/api/payments/101/adjust" && init?.method === "POST") {
        capturedBody = JSON.parse(String(init.body ?? "{}"));
        return jsonResponse(201, {
          success: true,
          data: {
            replayed: false,
            adjustment: {
              id: 89,
              adjustmentNumber: "NPR-ADJ-000089",
              paymentId: 101,
              adjustmentType: "CASH_REFUND",
              adjustmentAmount: "50000.00",
              reason: capturedBody!["reason"],
              createdAt: "2026-12-09T07:20:00.000Z",
            },
            invoice: buildInvoiceFixture({
              invoiceStatus: "CANCELLED",
              effectiveGrandTotal: "0.00",
              paidAmount: "0.00",
              balanceDue: "0.00",
              refundDueToCustomer: "0.00",
            }),
          },
        });
      }
      return jsonResponse(404, { success: false, error: { code: "NOT_FOUND", message: url } });
    }) as typeof globalThis.fetch;

    const cancelledPaidInv = buildInvoiceFixture({
      invoiceStatus: "CANCELLED",
      effectiveGrandTotal: "0.00",
      refundDueToCustomer: "50000.00",
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        renderWithProviders(
          <InvoiceDetailPage
            invoiceId={501}
            initialInvoice={cancelledPaidInv}
            userRole="OWNER"
            onBack={() => {}}
          />
        )
      );
    });
    await flush();

    const adjustBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Reverse Entry / Refund")
    )!;
    assert.ok(adjustBtn);
    await act(async () => {
      adjustBtn.click();
    });
    await flush();

    const typeSelect = container.querySelector<HTMLSelectElement>(
      "select[aria-label='Payment Adjustment Type']"
    )!;
    const amtInput = container.querySelector<HTMLInputElement>("input[type='number']")!;
    const reasonArea = container.querySelector<HTMLTextAreaElement>("textarea")!;

    await act(async () => {
      setControlValue(typeSelect, "CASH_REFUND");
      setControlValue(amtInput, "50000.00");
      setControlValue(reasonArea, "Returned Rs. 50,000 cash after cancelling paid invoice");
    });

    assert.ok(container.textContent?.includes("Refund Due Rs. 0.00"));
    const submitRefundBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm Cash Refund")
    )!;
    assert.ok(submitRefundBtn);
    await act(async () => {
      submitRefundBtn.click();
    });
    await flush();

    assert.ok(capturedBody);
    assert.equal(capturedBody!["adjustmentType"], "CASH_REFUND");
    assert.equal(capturedBody!["amount"], "50000.00");
    assert.ok(container.textContent?.includes("Updated refund due: Rs. 0.00"));

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("3. Cashier RBAC hides Owner-only invoice cancellation, replacement, and payment adjustment controls", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    globalThis.fetch = (async () =>
      jsonResponse(200, {
        success: true,
        data: {
          user: { id: "u-cashier-1", username: "cashier", fullName: "Cashier", role: "CASHIER" },
          mode: "live",
        },
      })) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        renderWithProviders(
          <InvoiceDetailPage
            invoiceId={501}
            initialInvoice={buildInvoiceFixture({ invoiceStatus: "CANCELLED" })}
            userRole="CASHIER"
            onBack={() => {}}
            onCreateReplacement={() => {}}
          />
        )
      );
    });
    await flush();

    const text = container.textContent ?? "";
    assert.ok(!text.includes("Cancel Invoice"));
    assert.ok(!text.includes("Create Linked Replacement Invoice"));
    assert.ok(!text.includes("Reverse Entry"));

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("4. Owner corrects operational expense with linked replacement and views adjustment history", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    let correctBody: Record<string, unknown> | null = null;
    let historyCalls = 0;

    let currentExpenses = [
      {
        id: 101,
        expenseNumber: "NPR-EXP-000101",
        expenseDate: "2026-12-09",
        category: "TEA",
        description: "Tea bill typo",
        amount: "2000.00",
        effectiveAmount: "2000.00",
        adjustedAmount: "0.00",
        recordedByRole: "CASHIER",
        recordedByName: "Cashier One",
        createdAt: "2026-12-09T06:00:00.000Z",
      },
    ];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-owner-1", username: "owner", fullName: "Owner", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/workers")) {
        return jsonResponse(200, { success: true, data: { workers: [] } });
      }
      if (url.startsWith("/api/payroll/periods")) {
        return jsonResponse(200, { success: true, data: { periods: [] } });
      }
      if (url.startsWith("/api/payroll/advances") && !url.includes("/adjust")) {
        return jsonResponse(200, { success: true, data: { advances: [] } });
      }
      if (url.startsWith("/api/payroll/payments")) {
        return jsonResponse(200, { success: true, data: { payments: [] } });
      }
      if (url.startsWith("/api/expenses") && (!init?.method || init.method === "GET") && !url.includes("/adjustments")) {
        return jsonResponse(200, {
          success: true,
          data: { expenses: currentExpenses, totalAmount: "26500.00" },
        });
      }
      if (url === "/api/expenses/101/correct" && init?.method === "POST") {
        correctBody = JSON.parse(String(init.body ?? "{}"));
        const repl = (correctBody!["replacement"] ?? {}) as Record<string, unknown>;
        const adj = {
          id: 301,
          adjustmentNumber: "NPR-EADJ-000301",
          originalExpenseId: 101,
          adjustmentType: correctBody!["adjustmentType"],
          adjustmentAmount: String(correctBody!["adjustmentAmount"]),
          reason: String(correctBody!["reason"]),
          replacementExpenseId: 102,
          replacementExpenseNumber: "NPR-EXP-000102",
          authorizedByOwnerId: "u-owner-1",
          authorizedByName: "Owner",
          createdAt: "2026-12-09T07:30:00.000Z",
        };
        currentExpenses = [
          {
            ...currentExpenses[0],
            adjustedAmount: "2000.00",
            effectiveAmount: "0.00",
          },
          {
            id: 102,
            expenseNumber: "NPR-EXP-000102",
            expenseDate: String(repl["expenseDate"] ?? "2026-12-09"),
            category: String(repl["category"] ?? "TEA"),
            description: String(repl["description"] ?? ""),
            amount: String(repl["amount"] ?? "1500.00"),
            effectiveAmount: String(repl["amount"] ?? "1500.00"),
            adjustedAmount: "0.00",
            recordedByRole: "OWNER",
            recordedByName: "Owner",
            createdAt: "2026-12-09T07:30:00.000Z",
          },
        ];
        return jsonResponse(201, {
          success: true,
          data: {
            replayed: false,
            adjustment: adj,
            replacementExpense: currentExpenses[1],
            originalExpense: currentExpenses[0],
          },
        });
      }
      if (url === "/api/expenses/101/adjustments") {
        historyCalls++;
        return jsonResponse(200, {
          success: true,
          data: {
            expenseId: 101,
            adjustments: [
              {
                id: 301,
                adjustmentNumber: "NPR-EADJ-000301",
                originalExpenseId: 101,
                adjustmentType: "ENTRY_REVERSAL",
                adjustmentAmount: "2000.00",
                reason: "Actual tea bill was Rs. 1,500",
                replacementExpenseId: 102,
                replacementExpenseNumber: "NPR-EXP-000102",
                authorizedByOwnerId: "u-owner-1",
                authorizedByName: "Owner",
                createdAt: "2026-12-09T07:30:00.000Z",
              },
            ],
          },
        });
      }
      return jsonResponse(404, { success: false, error: { code: "NOT_FOUND", message: url } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(renderWithProviders(<PayrollPage />));
    });
    await flush();
    await flush();

    const expTab = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Operating Expenses")
    )!;
    assert.ok(expTab);
    await act(async () => {
      expTab.click();
    });
    await flush();

    const correctBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Correct / Reverse")
    )!;
    assert.ok(correctBtn, "Owner must see Correct / Reverse button on expense row");
    await act(async () => {
      correctBtn.click();
    });
    await flush();

    const expDialog = container.querySelector("div[role='dialog']")!;
    assert.ok(expDialog, "Expense correction dialog must open");
    const typeSel = expDialog.querySelector<HTMLSelectElement>(
      "select[aria-label='Expense Correction Type']"
    )!;
    assert.ok(typeSel);
    await act(async () => {
      setControlValue(typeSel, "ENTRY_REVERSAL");
    });

    const reasonBox = expDialog.querySelector<HTMLTextAreaElement>("textarea")!;
    assert.ok(reasonBox);
    await act(async () => {
      setControlValue(reasonBox, "Actual tea bill was Rs. 1,500");
    });

    const repCheckbox = expDialog.querySelector<HTMLInputElement>("input[type='checkbox']")!;
    assert.ok(repCheckbox, "Linked replacement checkbox must exist");
    await act(async () => {
      repCheckbox.click();
    });
    await flush();

    const repAmtInput = expDialog.querySelector<HTMLInputElement>(
      "input[placeholder='e.g. 1500.00']"
    )!;
    const repDescInput = expDialog.querySelector<HTMLInputElement>("input[type='text']")!;
    assert.ok(repAmtInput && repDescInput);

    await act(async () => {
      setControlValue(repAmtInput, "1500.00");
      setControlValue(repDescInput, "Corrected tea receipt");
    });

    const submitExpBtn = expDialog.querySelector<HTMLButtonElement>("button[type='submit']")!;
    assert.ok(submitExpBtn);
    await act(async () => {
      submitExpBtn.click();
    });
    await flush();

    assert.ok(correctBody);
    assert.equal(correctBody!["adjustmentType"], "ENTRY_REVERSAL");
    assert.equal(correctBody!["adjustmentAmount"], "2000.00");
    const sentRepl = correctBody!["replacement"] as Record<string, unknown>;
    assert.equal(sentRepl?.["amount"], "1500.00");
    assert.equal(sentRepl?.["description"], "Corrected tea receipt");
    assert.ok(String(correctBody!["idempotencyKey"]).length >= 16);
    assert.ok(container.textContent?.includes("NPR-EXP-000102"));

    const histBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Adjustments"
    )!;
    assert.ok(histBtn);
    await act(async () => {
      histBtn.click();
    });
    await flush();
    assert.equal(historyCalls, 1);
    assert.ok(container.textContent?.includes("NPR-EADJ-000301"));

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("5. Owner salary advance AMOUNT_CORRECTION succeeds, VOID on settled payroll shows 409 error, and Cashier cannot see correction buttons", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    let adjBody: Record<string, unknown> | null = null;
    let role: "OWNER" | "CASHIER" = "OWNER";

    const advances = [
      {
        id: 201,
        advanceNumber: "NPR-ADV-000201",
        workerId: 5,
        workerName: "Kamal Perera",
        workerCode: "W-005",
        advanceDate: "2026-12-08",
        amount: "5000.00",
        effectiveAmount: "5000.00",
        adjustedDelta: "0.00",
        reason: "Initial cash advance",
        recordedByName: "Cashier One",
        createdAt: "2026-12-08T08:00:00.000Z",
      },
      {
        id: 202,
        advanceNumber: "NPR-ADV-000202",
        workerId: 6,
        workerName: "Nimal Jaya",
        workerCode: "W-006",
        advanceDate: "2026-12-01",
        amount: "3000.00",
        effectiveAmount: "3000.00",
        adjustedDelta: "0.00",
        reason: "Settled period advance",
        recordedByName: "Cashier One",
        createdAt: "2026-12-01T08:00:00.000Z",
      },
    ];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-actor", username: role.toLowerCase(), fullName: role, role },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/workers")) {
        return jsonResponse(200, { success: true, data: { workers: [] } });
      }
      if (url.startsWith("/api/payroll/periods")) {
        return jsonResponse(200, { success: true, data: { periods: [] } });
      }
      if (url === "/api/payroll/advances/201/adjust" && init?.method === "POST") {
        adjBody = JSON.parse(String(init.body ?? "{}"));
        advances[0] = { ...advances[0], adjustedDelta: "-1500.00", effectiveAmount: "3500.00" };
        return jsonResponse(201, {
          success: true,
          data: {
            replayed: false,
            adjustment: {
              id: 401,
              adjustmentNumber: "NPR-AADJ-000401",
              workerAdvanceId: 201,
              workerId: 5,
              adjustmentType: adjBody!["adjustmentType"],
              priorEffectiveAmount: "5000.00",
              correctedAmount: String(adjBody!["correctedAmount"]),
              adjustmentDelta: "-1500.00",
              reason: adjBody!["reason"],
              authorizedByOwnerId: "u-actor",
              authorizedByName: "Owner",
              createdAt: "2026-12-09T08:00:00.000Z",
            },
            advance: advances[0],
          },
        });
      }
      if (url === "/api/payroll/advances/202/adjust" && init?.method === "POST") {
        return jsonResponse(409, {
          success: false,
          error: {
            code: "CONFLICT",
            message: "Cannot adjust advance already settled in approved payroll period",
          },
        });
      }
      if (url === "/api/payroll/advances/201/adjustments") {
        return jsonResponse(200, {
          success: true,
          data: {
            advanceId: 201,
            adjustments: [
              {
                id: 401,
                adjustmentNumber: "NPR-AADJ-000401",
                workerAdvanceId: 201,
                workerId: 5,
                adjustmentType: "AMOUNT_CORRECTION",
                priorEffectiveAmount: "5000.00",
                correctedAmount: "3500.00",
                adjustmentDelta: "-1500.00",
                reason: "Actual voucher was Rs. 3,500",
                authorizedByOwnerId: "u-actor",
                authorizedByName: "Owner",
                createdAt: "2026-12-09T08:00:00.000Z",
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/payroll/advances")) {
        return jsonResponse(200, { success: true, data: { advances } });
      }
      if (url.startsWith("/api/payroll/payments")) {
        return jsonResponse(200, { success: true, data: { payments: [] } });
      }
      if (url.startsWith("/api/expenses")) {
        return jsonResponse(200, { success: true, data: { expenses: [], totalAmount: "0.00" } });
      }
      return jsonResponse(404, { success: false, error: { code: "NOT_FOUND", message: url } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(renderWithProviders(<PayrollPage />));
    });
    await flush();
    await flush();

    const advTab = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Salary Advances")
    )!;
    assert.ok(advTab);
    await act(async () => {
      advTab.click();
    });
    await flush();

    const correctBtns = Array.from(container.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("Correct Amount")
    );
    assert.equal(correctBtns.length, 2);
    await act(async () => {
      correctBtns[0]!.click();
    });
    await flush();

    const advDialog = container.querySelector("div[role='dialog']")!;
    assert.ok(advDialog);
    const amtInput = advDialog.querySelector<HTMLInputElement>("input[type='number']")!;
    const reasonArea = advDialog.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      setControlValue(amtInput, "3500.00");
      setControlValue(reasonArea, "Actual voucher was Rs. 3,500");
    });

    const confirmBtn = advDialog.querySelector<HTMLButtonElement>("button[type='submit']")!;
    assert.ok(confirmBtn);
    await act(async () => {
      confirmBtn.click();
    });
    await flush();

    assert.ok(adjBody);
    assert.equal(adjBody!["adjustmentType"], "AMOUNT_CORRECTION");
    assert.equal(adjBody!["correctedAmount"], "3500.00");
    assert.ok(String(adjBody!["idempotencyKey"]).length >= 16);

    // Attempt VOID on settled advance 202 -> 409 conflict displayed cleanly
    const voidBtns = Array.from(container.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("Void Advance")
    );
    await act(async () => {
      voidBtns[1]!.click();
    });
    await flush();
    const voidDialog = container.querySelector("div[role='dialog']")!;
    const voidReason = voidDialog.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      setControlValue(voidReason, "Attempting unsafe void on approved payroll advance");
    });
    const confirmVoid = voidDialog.querySelector<HTMLButtonElement>("button[type='submit']")!;
    await act(async () => {
      confirmVoid.click();
    });
    await flush();
    assert.ok(
      container.textContent?.includes("settled in approved payroll period"),
      "409 conflict message must be rendered"
    );

    const histBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "History"
    )!;
    await act(async () => {
      histBtn.click();
    });
    await flush();
    assert.ok(container.textContent?.includes("NPR-AADJ-000401"));

    await act(async () => {
      root.unmount();
    });

    // Now render as CASHIER on a fresh React root -> Owner correction actions must be hidden
    role = "CASHIER";
    const cashierRoot = createRoot(container);
    await act(async () => {
      cashierRoot.render(renderWithProviders(<PayrollPage />));
    });
    await flush();
    await flush();
    const advTabCashier = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Salary Advances")
    )!;
    await act(async () => {
      advTabCashier.click();
    });
    await flush();
    assert.ok(!container.textContent?.includes("Correct Amount"));
    assert.ok(!container.textContent?.includes("Void Advance"));

    await act(async () => {
      cashierRoot.unmount();
    });
    container.remove();
  });

  it("6. Renders Sinhala (si) Stage 09 correction labels on InvoiceDetailPage and PayrollPage", async () => {
    window.localStorage.setItem("npr_preferred_language", "si");
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-owner-1", username: "owner", fullName: "Owner", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/workers")) {
        return jsonResponse(200, { success: true, data: { workers: [] } });
      }
      if (url.startsWith("/api/payroll/periods")) {
        return jsonResponse(200, { success: true, data: { periods: [] } });
      }
      if (url.startsWith("/api/payroll/advances")) {
        return jsonResponse(200, { success: true, data: { advances: [] } });
      }
      if (url.startsWith("/api/payroll/payments")) {
        return jsonResponse(200, { success: true, data: { payments: [] } });
      }
      if (url.startsWith("/api/expenses")) {
        return jsonResponse(200, {
          success: true,
          data: {
            expenses: [
              {
                id: 101,
                expenseNumber: "NPR-EXP-000101",
                expenseDate: "2026-12-09",
                category: "TEA",
                description: "Tea",
                amount: "2000.00",
                effectiveAmount: "2000.00",
                adjustedAmount: "0.00",
                recordedByRole: "OWNER",
                recordedByName: "Owner",
                createdAt: "2026-12-09T06:00:00.000Z",
              },
            ],
            totalAmount: "2000.00",
          },
        });
      }
      return jsonResponse(404, { success: false, error: { code: "NOT_FOUND", message: url } });
    }) as typeof globalThis.fetch;

    const invContainer = document.createElement("div");
    document.body.appendChild(invContainer);
    const invRoot = createRoot(invContainer);
    await act(async () => {
      invRoot.render(
        renderWithProviders(
          <InvoiceDetailPage
            invoiceId={501}
            initialInvoice={buildInvoiceFixture()}
            userRole="OWNER"
            onBack={() => {}}
          />
        )
      );
    });
    await flush();
    assert.ok(invContainer.textContent?.includes("බිල්පත අවලංගු කරන්න"));
    await act(async () => {
      invRoot.unmount();
    });
    invContainer.remove();

    const payContainer = document.createElement("div");
    document.body.appendChild(payContainer);
    const payRoot = createRoot(payContainer);
    await act(async () => {
      payRoot.render(renderWithProviders(<PayrollPage />));
    });
    await flush();
    await flush();
    const expTabSi = Array.from(payContainer.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("වියදම්") || b.textContent?.includes("Operating Expenses")
    )!;
    assert.ok(expTabSi, "Expenses tab must render in Sinhala");
    await act(async () => {
      expTabSi.click();
    });
    await flush();
    assert.ok(payContainer.textContent?.includes("නිවැරදි කරන්න / අවලංගු"));
    await act(async () => {
      payRoot.unmount();
    });
    payContainer.remove();
  });
});
