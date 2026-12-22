import "./domSetup.ts";
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { NewInvoicePage } from "../features/invoices/components/NewInvoicePage.tsx";
import { RecordPaymentModal } from "../features/invoices/components/RecordPaymentModal.tsx";
import { PayrollPage } from "../features/payroll/PayrollPage.tsx";
import {
  addDaysIso,
  getColomboTodayIso,
  LATE_ENTRY_REASON_CODES,
  validateBusinessDateClient,
} from "../utils/stage17.ts";
import type { InvoiceDetail } from "../types/billing.ts";

const origFetch = globalThis.fetch;

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeInvoice(): InvoiceDetail {
  return {
    id: 501,
    invoiceNumber: "INV-2026-0501",
    customerId: 10,
    customerName: "Test Quarry Customer",
    customerPhone: "0771234567",
    customerLocation: "Colombo",
    subtotal: "5000.00",
    hasTransport: false,
    transportFee: "0.00",
    grandTotal: "5000.00",
    effectiveGrandTotal: "5000.00",
    paidAmount: "0.00",
    balanceDue: "5000.00",
    paymentStatus: "UNPAID",
    invoiceStatus: "ISSUED",
    businessDate: "2026-12-22",
    issuedByUserId: "cashier-1",
    issuedByName: "Cashier One",
    issuedAt: "2026-12-22T04:00:00.000Z",
    vehicleCategory: "TRACTOR",
    unitSnapshot: "ft³",
    items: [],
    payments: [],
    creditNotes: [],
  };
}

async function flush(ms = 35) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function setInputValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto =
    el.tagName === "SELECT"
      ? window.HTMLSelectElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function setupMockFetch(options: {
  role: "CASHIER" | "OWNER";
  stage17BusinessDatesEnabled: boolean;
  stage17NonCashEnabled: boolean;
  onPaymentIntentCreate?: (body: any) => void;
  onExpensePost?: (body: any) => void;
}) {
  const today = getColomboTodayIso();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";

    if (url === "/api/auth/me") {
      return jsonResp({
        user: {
          id: options.role === "OWNER" ? "owner-1" : "cashier-1",
          username: options.role === "OWNER" ? "owner" : "cashier1",
          fullName: options.role === "OWNER" ? "Owner User" : "Cashier One",
          role: options.role,
        },
        features: {
          stage17BusinessDatesEnabled: options.stage17BusinessDatesEnabled,
          stage17NonCashEnabled: options.stage17NonCashEnabled,
          colomboToday: today,
        },
      });
    }

    if (url.startsWith("/api/materials")) {
      return jsonResp({
        materials: [
          {
            id: 1,
            code: "M34",
            name: '3/4" Aggregate',
            unit: "ft³",
            pricingType: "VARIABLE",
            currentUnitPrice: "5000.00",
            tractorPricePerFt3: "5000.00",
            tipperPricePerFt3: "5200.00",
            tractorPricePerLoad: null,
            tipperPricePerLoad: null,
            isActive: true,
            version: 1,
          },
        ],
      });
    }

    if (url.startsWith("/api/invoice-intents/unresolved")) {
      return jsonResp({
        intents: [],
        otherCashierReadyWarning: { hasOtherCashierReadyIntent: false, count: 0, oldestReadyAt: null },
      });
    }
    if (url.startsWith("/api/invoice-intents/recent-committed")) {
      return jsonResp({ intents: [] });
    }
    if (url.startsWith("/api/payment-intents/unresolved")) {
      return jsonResp({
        intents: [],
        otherCashierReadyWarning: { hasOtherCashierReadyIntent: false, count: 0, oldestReadyAt: null },
      });
    }
    if (url.startsWith("/api/payment-intents/recent-committed")) {
      return jsonResp({ intents: [] });
    }

    if (url === "/api/payment-intents" && method === "POST") {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      options.onPaymentIntentCreate?.(body);
      return jsonResp(
        {
          recovered: false,
          intent: {
            id: "pi-17c-1",
            clientIntentKey: body.clientIntentKey,
            customerId: body.customerId,
            createdByUserId: "cashier-1",
            allocationMode: "SINGLE",
            paymentAmount: body.paymentAmount,
            cashTendered: body.cashTendered ?? null,
            plannedAllocations: [
              { invoiceId: 501, amount: body.paymentAmount, expectedBalanceDue: "5000.00" },
            ],
            requestHash: "hash-1",
            revision: 1,
            status: "DRAFT",
            readyAt: null,
            expiresAt: "2099-01-01T00:00:00.000Z",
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
            paymentMethod: body.paymentMethod ?? "CASH",
            externalReference: body.externalReference ?? null,
            bankVerificationStatus: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        },
        201
      );
    }

    if (url.startsWith("/api/payment-intents/pi-17c-1") && method === "PATCH") {
      return jsonResp({
        intent: {
          id: "pi-17c-1",
          clientIntentKey: "k1",
          customerId: 10,
          createdByUserId: "cashier-1",
          allocationMode: "SINGLE",
          paymentAmount: "5000.00",
          cashTendered: null,
          plannedAllocations: [
            { invoiceId: 501, amount: "5000.00", expectedBalanceDue: "5000.00" },
          ],
          requestHash: "hash-ready",
          revision: 2,
          status: "READY",
          readyAt: new Date().toISOString(),
          expiresAt: "2099-01-01T00:00:00.000Z",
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
          paymentMethod: "BANK_TRANSFER",
          externalReference: "CEFTS-8899",
          bankVerificationStatus: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        otherCashierReadyWarning: { hasOtherCashierReadyIntent: false, count: 0, oldestReadyAt: null },
      });
    }

    if (url === "/api/payment-intents/pi-17c-1/submit" && method === "POST") {
      return jsonResp({
        replayed: false,
        pendingBankVerification: true,
        receipt: null,
        intent: {
          id: "pi-17c-1",
          clientIntentKey: "k1",
          customerId: 10,
          createdByUserId: "cashier-1",
          allocationMode: "SINGLE",
          paymentAmount: "5000.00",
          cashTendered: null,
          plannedAllocations: [
            { invoiceId: 501, amount: "5000.00", expectedBalanceDue: "5000.00" },
          ],
          requestHash: "hash-ready",
          revision: 2,
          status: "READY",
          readyAt: new Date().toISOString(),
          expiresAt: "2099-01-01T00:00:00.000Z",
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
          paymentMethod: "BANK_TRANSFER",
          externalReference: "CEFTS-8899",
          bankVerificationStatus: "PENDING_BANK_VERIFICATION",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      });
    }

    if (url.startsWith("/api/invoices/501")) {
      return jsonResp({ invoice: makeInvoice(), items: [], payments: [], creditNotes: [] });
    }
    if (url.startsWith("/api/workers")) return jsonResp({ workers: [] });
    if (url.startsWith("/api/payroll/periods")) return jsonResp({ periods: [] });
    if (url.startsWith("/api/payroll/advances")) return jsonResp({ advances: [] });
    if (url.startsWith("/api/expenses") && method === "GET") return jsonResp({ expenses: [] });
    if (url === "/api/expenses" && method === "POST") {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      options.onExpensePost?.(body);
      return jsonResp(
        {
          expense: {
            id: 901,
            expenseNumber: "EXP-2026-0901",
            expenseDate: body.actualPaidDate ?? body.expenseDate ?? today,
            category: body.category,
            description: body.description,
            amount: body.amount,
            recordedByUserId: "cashier-1",
            recordedByName: "Cashier One",
            createdAt: new Date().toISOString(),
          },
        },
        201
      );
    }

    return jsonResp({});
  }) as typeof fetch;
}

describe("Stage 17C — Cashier UI Business Dates, Non-Cash Bank Verification & Custody", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = origFetch;
  });

  it("validates 7-day Cashier backdating limit, 8 approved reasons, OTHER >= 5 chars, and future date rejection", () => {
    const today = getColomboTodayIso();
    const eightDaysAgo = addDaysIso(today, -8);
    const sevenDaysAgo = addDaysIso(today, -7);
    const tomorrow = addDaysIso(today, 1);

    assert.equal(LATE_ENTRY_REASON_CODES.length, 8);
    assert.ok(
      validateBusinessDateClient({
        dateEntryMode: "LATE_ENTRY",
        businessDate: tomorrow,
        lateEntryReasonCode: "POWER_CUT",
        lateEntryReasonNote: "",
        isOwner: true,
        colomboToday: today,
      })?.includes("future")
    );

    assert.ok(
      validateBusinessDateClient({
        dateEntryMode: "LATE_ENTRY",
        businessDate: eightDaysAgo,
        lateEntryReasonCode: "POWER_CUT",
        lateEntryReasonNote: "",
        isOwner: false,
        colomboToday: today,
      })?.includes("7 calendar days")
    );

    assert.equal(
      validateBusinessDateClient({
        dateEntryMode: "LATE_ENTRY",
        businessDate: sevenDaysAgo,
        lateEntryReasonCode: "POWER_CUT",
        lateEntryReasonNote: "",
        isOwner: false,
        colomboToday: today,
      }),
      null
    );

    assert.ok(
      validateBusinessDateClient({
        dateEntryMode: "LATE_ENTRY",
        businessDate: sevenDaysAgo,
        lateEntryReasonCode: "OTHER",
        lateEntryReasonNote: "abc",
        isOwner: false,
        colomboToday: today,
      })?.includes("5 characters")
    );
  });

  it("preserves legacy UI when Stage 17 feature flags are disabled", async () => {
    setupMockFetch({
      role: "CASHIER",
      stage17BusinessDatesEnabled: false,
      stage17NonCashEnabled: false,
    });

    await act(async () => {
      root.render(
        <AuthProvider>
          <LanguageProvider>
            <NewInvoicePage onCancel={() => undefined} />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush(120);

    assert.ok(
      container.textContent?.includes("නව විකුණුම් බිල්පතක් සකස් කිරීම") ||
        container.textContent?.includes("New Sales Invoice"),
      `Unexpected text: ${container.textContent?.slice(0, 200)}`
    );
    assert.equal(container.textContent?.includes("Actual Sale Date"), false);
    assert.equal(container.textContent?.includes("සැබෑ විකුණුම් දිනය"), false);
    assert.equal(container.querySelector('select[name="initialPaymentMethod"]'), null);
  });

  it("handles pending bank verification on RecordPaymentModal without issuing a confirmed receipt", async () => {
    let capturedIntentBody: any = null;
    setupMockFetch({
      role: "CASHIER",
      stage17BusinessDatesEnabled: true,
      stage17NonCashEnabled: true,
      onPaymentIntentCreate: (body) => {
        capturedIntentBody = body;
      },
    });

    let successCalled = false;
    await act(async () => {
      root.render(
        <AuthProvider>
          <LanguageProvider>
            <RecordPaymentModal
              invoice={makeInvoice()}
              onClose={() => undefined}
              onSuccess={() => {
                successCalled = true;
              }}
            />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush(60);

    const methodSelect = container.querySelector("#single-payment-method") as HTMLSelectElement;
    assert.ok(methodSelect, "Payment method selector must render when Stage 17 non-cash flag is enabled");
    await act(async () => {
      setInputValue(methodSelect, "BANK_TRANSFER");
    });

    assert.ok(
      container.textContent?.includes("හිමිකරුගේ තහවුරු කිරීම අපේක්ෂිතයි") ||
        container.textContent?.includes("Pending Owner Verification"),
      `method=${methodSelect.value}, text=${container.textContent?.slice(0, 300)}`
    );

    const refInput = container.querySelector("#single-payment-reference") as HTMLInputElement;
    assert.ok(refInput);
    await act(async () => {
      setInputValue(refInput, "CEFTS-8899");
    });

    const form = container.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush(80);

    assert.ok(
      container.textContent?.includes("හිමිකරුගේ බැංකු තහවුරු කිරීම සඳහා යොමු කරන ලදී") ||
        container.textContent?.includes("Submitted for Owner Bank Verification")
    );
    assert.equal(successCalled, false, "Pending bank verification must NOT trigger confirmed receipt");
    assert.equal(capturedIntentBody?.paymentMethod, "BANK_TRANSFER");
    assert.equal(capturedIntentBody?.externalReference, "CEFTS-8899");
  });

  it("submits expense occurrence date, actual paid date, and custody on PayrollPage when enabled", async () => {
    let capturedExpenseBody: any = null;
    setupMockFetch({
      role: "CASHIER",
      stage17BusinessDatesEnabled: true,
      stage17NonCashEnabled: true,
      onExpensePost: (body) => {
        capturedExpenseBody = body;
      },
    });

    await act(async () => {
      root.render(
        <AuthProvider>
          <LanguageProvider>
            <PayrollPage />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush(60);

    const buttons = Array.from(container.querySelectorAll("button"));
    const expTab = buttons.find((b) => /Expenses/i.test(b.textContent ?? ""));
    assert.ok(expTab, "Expenses tab button must exist");
    await act(async () => {
      expTab!.click();
    });
    await flush(40);

    const occInput = container.querySelector("#expense-occurrence-date") as HTMLInputElement;
    assert.ok(occInput, "Expense occurrence date input must render when Stage 17 is enabled");
    const today = getColomboTodayIso();
    const tenDaysAgo = addDaysIso(today, -10);
    await act(async () => {
      setInputValue(occInput, tenDaysAgo);
    });

    const descInput = container.querySelector('input[placeholder="Expense description"]') as HTMLInputElement;
    const amtInput = container.querySelector('input[placeholder="Amount (LKR)"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(descInput, "Generator diesel bill settled today");
      setInputValue(amtInput, "2500.00");
    });

    const form = occInput.closest("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush(60);

    assert.ok(capturedExpenseBody !== null);
    assert.equal(capturedExpenseBody.expenseOccurrenceDate, tenDaysAgo);
    assert.equal(capturedExpenseBody.actualPaidDate, today);
    assert.equal(capturedExpenseBody.paidFromCustody, "CASHIER_DRAWER");
    assert.equal(capturedExpenseBody.dateEntryMode, "SAME_DAY");
  });
});
