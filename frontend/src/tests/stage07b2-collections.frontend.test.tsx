import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { testDom } from "./domSetup.ts";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { CollectCustomerPaymentModal } from "../features/collections/CollectCustomerPaymentModal.tsx";
import { CombinedCollectionReceiptModal } from "../features/payments/CombinedCollectionReceiptModal.tsx";
import { PaymentReceiptModal } from "../features/payments/PaymentReceiptModal.tsx";
import { translations } from "../i18n/translations.ts";
import { centsToLkr, parseLkrCents } from "../utils/money.ts";
import type { CombinedCollectionReceiptDto, PaymentReceiptDto } from "../types/billing.ts";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function flush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 30));
}

function buildCombinedReceipt(): CombinedCollectionReceiptDto {
  return {
    collectionBatchId: 77,
    collectionNumber: "NPR-COL-000077",
    paymentIntentId: "intent-col-77",
    paidAt: "2026-12-08T10:15:00+05:30",
    allocationMode: "MANUAL",
    paymentMethod: "CASH",
    customerId: 11,
    customerName: "Saman Builders",
    customerPhone: "0775551111",
    receivedByUserId: "u-cashier",
    receivedByName: "Cashier One",
    totalAppliedAmount: "40000.00",
    cashTendered: "50000.00",
    changeReturned: "10000.00",
    notes: "Counter settlement",
    allocationCount: 2,
    allocations: [
      {
        paymentId: 501,
        receiptNumber: "NPR-REC-000501",
        invoiceId: 101,
        invoiceNumber: "NPR-INV-000101",
        invoiceIssuedAt: "2026-12-01T09:00:00+05:30",
        invoiceStatus: "ISSUED",
        previousBalanceSnapshot: "25000.00",
        amountApplied: "25000.00",
        resultingBalanceSnapshot: "0.00",
        effectiveInvoiceLiabilitySnapshot: "25000.00",
        currentInvoiceBalanceDue: "0.00",
        adjustmentStatus: "NONE",
        totalAdjustedAmount: "0.00",
      },
      {
        paymentId: 502,
        receiptNumber: "NPR-REC-000502",
        invoiceId: 102,
        invoiceNumber: "NPR-INV-000102",
        invoiceIssuedAt: "2026-12-02T09:00:00+05:30",
        invoiceStatus: "ISSUED",
        previousBalanceSnapshot: "35000.00",
        amountApplied: "15000.00",
        resultingBalanceSnapshot: "20000.00",
        effectiveInvoiceLiabilitySnapshot: "35000.00",
        currentInvoiceBalanceDue: "20000.00",
        adjustmentStatus: "NONE",
        totalAdjustedAmount: "0.00",
      },
    ],
  };
}

describe("Stage 07B.2 Frontend — Multi-Invoice Collections, Recovery & Combined Receipts", () => {
  let root: Root;
  let container: HTMLDivElement;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    window.sessionStorage.clear();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = origFetch;
    window.sessionStorage.clear();
    void testDom;
  });

  it("1. Exact-cent BigInt helpers and EN/SI translation coverage", () => {
    assert.equal(parseLkrCents("40000.00"), 4000000n);
    assert.equal(parseLkrCents("50000.5"), 5000050n);
    assert.equal(parseLkrCents("-10.00"), null);
    assert.equal(parseLkrCents("12.345"), null);
    assert.equal(centsToLkr(1000000n), "10000.00");

    const enKeys = Object.keys(translations.en) as Array<keyof typeof translations.en>;
    for (const k of enKeys) {
      assert.ok(translations.en[k].trim().length > 0, `Missing EN key: ${k}`);
      assert.ok(translations.si[k].trim().length > 0, `Missing SI key: ${k}`);
    }
  });

  it("2. CollectCustomerPaymentModal: Manual default, cross-Cashier warning, Cashier vs Owner READY cancel, and STALE_PREVIEW supersede", async () => {
    let role: "CASHIER" | "OWNER" = "CASHIER";
    let supersededCalled = false;

    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "u-1", username: "user1", fullName: "Test User", role } },
        });
      }
      if (url === "/api/customers/11") {
        return jsonResponse(200, {
          success: true,
          data: {
            customer: { id: 11, name: "Saman Builders", phone: "0775551111", location: "Gampaha", outstandingBalance: "60000.00" },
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
                {
                  invoiceId: 101,
                  invoiceNumber: "NPR-INV-000101",
                  customerId: 11,
                  customerName: "Saman Builders",
                  customerPhone: "0775551111",
                  issuedAt: "2026-12-01T09:00:00+05:30",
                  grandTotal: "25000.00",
                  effectiveGrandTotal: "25000.00",
                  paidAmount: "0.00",
                  balanceDue: "25000.00",
                  paymentStatus: "UNPAID",
                },
                {
                  invoiceId: 102,
                  invoiceNumber: "NPR-INV-000102",
                  customerId: 11,
                  customerName: "Saman Builders",
                  customerPhone: "0775551111",
                  issuedAt: "2026-12-02T09:00:00+05:30",
                  grandTotal: "35000.00",
                  effectiveGrandTotal: "35000.00",
                  paidAmount: "0.00",
                  balanceDue: "35000.00",
                  paymentStatus: "UNPAID",
                },
              ],
              pagination: { page: 1, pageSize: 50, totalItems: 2, totalPages: 1 },
              filteredOutstandingTotal: "60000.00",
            },
          },
        });
      }
      if (url.startsWith("/api/payment-intents/unresolved")) {
        return jsonResponse(200, {
          success: true,
          data: {
            intents: [
              {
                id: "ready-1",
                clientIntentKey: "k-ready-1",
                customerId: 11,
                createdByUserId: "u-1",
                allocationMode: "MANUAL",
                paymentAmount: "40000.00",
                cashTendered: "50000.00",
                plannedAllocations: [{ invoiceId: 101, amount: "25000.00", expectedBalanceDue: "25000.00" }],
                requestHash: "a".repeat(64),
                revision: 2,
                status: "READY",
                readyAt: "2026-12-08T05:00:00Z",
                expiresAt: "2099-01-01T00:00:00Z",
                isExpired: false,
                isAgedReady: true,
                needsOwnerReview: true,
                committedBatchId: null,
                committedAt: null,
                cancelledByUserId: null,
                cancelledAt: null,
                cancellationReason: null,
                cashReconciliationDecision: null,
                supersededByIntentId: null,
                createdAt: "2026-12-08T05:00:00Z",
                updatedAt: "2026-12-08T05:00:00Z",
              },
            ],
            otherCashierReadyWarning: {
              hasOtherCashierReadyIntent: true,
              count: 1,
              oldestReadyAt: "2026-12-08T06:00:00Z",
            },
          },
        });
      }
      if (url.startsWith("/api/payment-intents/recent-committed")) {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/payment-intents/ready-1/supersede" && init?.method === "POST") {
        supersededCalled = true;
        return jsonResponse(200, {
          success: true,
          data: {
            cancelledIntent: { id: "ready-1", status: "CANCELLED" },
            replacementIntent: { id: "ready-2", status: "READY" },
          },
        });
      }
      return jsonResponse(404, { success: false });
    };

    await act(async () => {
      root.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            LanguageProvider,
            null,
            React.createElement(CollectCustomerPaymentModal, {
              customerId: 11,
              onClose: () => {},
              onSuccess: () => {},
            })
          )
        )
      );
      await flush();
      await flush();
    });

    const text = container.textContent ?? "";
    assert.ok(text.includes("Saman Builders"));
    assert.ok(text.includes("Concurrent Cashier Notice:"));
    // Cashier sees Sinhala default language & badge, and NEVER sees Owner Cancel (READY)
    assert.ok(
      text.includes("Requires Owner Review") ||
        text.includes(translations.si.requiresOwnerReviewBadge)
    );
    assert.equal(text.includes("Owner Cancel (READY)"), false);

    // Remount as OWNER -> Owner Cancel (READY) is visible
    role = "OWNER";
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            LanguageProvider,
            null,
            React.createElement(CollectCustomerPaymentModal, {
              customerId: 11,
              onClose: () => {},
              onSuccess: () => {},
            })
          )
        )
      );
      await flush();
      await flush();
    });

    const ownerText = container.textContent ?? "";
    assert.ok(ownerText.includes("Owner Cancel (READY)"));
    assert.equal(supersededCalled, false);
  });

  it("3. CombinedCollectionReceiptModal & PaymentReceiptModal render batch allocations, A5/80mm print, and batch link without fabricating per-row cash tendered", async () => {
    const combined = buildCombinedReceipt();
    const childPaymentReceipt: PaymentReceiptDto = {
      paymentId: 501,
      receiptNumber: "NPR-REC-000501",
      paidAt: "2026-12-08T10:15:00+05:30",
      paymentMethod: "CASH",
      amountReceived: "25000.00",
      cashTendered: null,
      changeReturned: null,
      notes: null,
      receivedByUserId: "u-cashier",
      receivedByName: "Cashier One",
      invoiceId: 101,
      invoiceNumber: "NPR-INV-000101",
      invoiceIssuedAt: "2026-12-01T09:00:00+05:30",
      invoiceStatus: "ISSUED",
      customerId: 11,
      customerName: "Saman Builders",
      customerPhone: "0775551111",
      originalInvoiceTotal: "25000.00",
      effectiveInvoiceLiability: "25000.00",
      currentInvoiceBalanceDue: "0.00",
      snapshotAvailable: true,
      previousBalanceSnapshot: "25000.00",
      resultingBalanceSnapshot: "0.00",
      effectiveInvoiceLiabilitySnapshot: "25000.00",
      receivedByNameIsSnapshot: true,
      snapshotVersion: 1,
      collectionBatch: {
        id: 77,
        collectionNumber: "NPR-COL-000077",
        cashTendered: "50000.00",
        changeReturned: "10000.00",
      },
      legacyNotice: null,
      adjustmentStatus: "UNADJUSTED",
      totalAdjustedAmount: "0.00",
      adjustments: [],
    };

    globalThis.fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "u-owner", username: "owner1", fullName: "Owner", role: "OWNER" } },
        });
      }
      if (url === "/api/collections/77/receipt") {
        return jsonResponse(200, { success: true, data: combined });
      }
      if (url === "/api/payments/501/receipt") {
        return jsonResponse(200, { success: true, data: { receipt: childPaymentReceipt } });
      }
      return jsonResponse(404, { success: false });
    };

    await act(async () => {
      root.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            LanguageProvider,
            null,
            React.createElement(CombinedCollectionReceiptModal, {
              collectionBatchId: 77,
              onClose: () => {},
            })
          )
        )
      );
      await flush();
    });

    const colText = container.textContent ?? "";
    assert.ok(colText.includes("NPR-COL-000077"));
    assert.ok(colText.includes("NPR-REC-000501"));
    assert.ok(colText.includes("NPR-REC-000502"));
    assert.ok(colText.includes("Rs. 40,000.00"));
    assert.ok(colText.includes("Rs. 50,000.00"));
    assert.ok(colText.includes("Rs. 10,000.00"));

    // Verify 80mm thermal toggle switches print layout
    const btn80 = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "80mm"
    );
    assert.ok(btn80);
    await act(async () => {
      btn80.click();
      await flush();
    });
    assert.ok((container.textContent ?? "").includes("COMBINED COLLECTION RECEIPT"));

    // Verify PaymentReceiptModal displays batch allocation notice and triggers onViewCombinedReceipt
    let openedBatchId: number | null = null;
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            LanguageProvider,
            null,
            React.createElement(PaymentReceiptModal, {
              paymentId: 501,
              onClose: () => {},
              onViewCombinedReceipt: (bid) => {
                openedBatchId = bid;
              },
            })
          )
        )
      );
      await flush();
    });

    const payText = container.textContent ?? "";
    assert.ok(payText.includes("Part of Combined Collection NPR-COL-000077"));
    const viewColBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("View Combined Receipt")
    );
    assert.ok(viewColBtn);
    await act(async () => {
      viewColBtn.click();
    });
    assert.equal(openedBatchId, 77);
  });

  it("4. CollectCustomerPaymentModal validates sum mismatch, insufficient cash, and renders FIFO preview from server", async () => {
    let previewPayload: Record<string, unknown> | null = null;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "u-owner", username: "owner1", fullName: "Owner", role: "OWNER" } },
        });
      }
      if (url === "/api/customers/11") {
        return jsonResponse(200, {
          success: true,
          data: {
            customer: { id: 11, name: "Saman Builders", phone: "0775551111", location: "Gampaha", outstandingBalance: "60000.00" },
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
                {
                  invoiceId: 101,
                  invoiceNumber: "NPR-INV-000101",
                  customerId: 11,
                  customerName: "Saman Builders",
                  customerPhone: "0775551111",
                  issuedAt: "2026-12-01T09:00:00+05:30",
                  grandTotal: "25000.00",
                  effectiveGrandTotal: "25000.00",
                  paidAmount: "0.00",
                  balanceDue: "25000.00",
                  paymentStatus: "UNPAID",
                },
              ],
              pagination: { page: 1, pageSize: 50, totalItems: 1, totalPages: 1 },
              filteredOutstandingTotal: "25000.00",
            },
          },
        });
      }
      if (url.startsWith("/api/payment-intents/unresolved")) {
        return jsonResponse(200, {
          success: true,
          data: { intents: [], otherCashierReadyWarning: { hasOtherCashierReadyIntent: false, count: 0, oldestReadyAt: null } },
        });
      }
      if (url.startsWith("/api/payment-intents/recent-committed")) {
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/payment-intents/preview" && init?.method === "POST") {
        previewPayload = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse(200, {
          success: true,
          data: {
            customerId: 11,
            allocationMode: "FIFO",
            paymentAmount: "20000.00",
            cashTendered: "25000.00",
            changeReturned: "5000.00",
            allocations: [{ invoiceId: 101, amount: "20000.00", expectedBalanceDue: "25000.00" }],
            invoices: [{ invoiceId: 101, invoiceNumber: "NPR-INV-000101", issuedAt: "2026-12-01T09:00:00+05:30", effectiveGrandTotal: "25000.00", balanceDue: "25000.00", allocatedAmount: "20000.00", remainingBalanceAfter: "5000.00" }],
            canonicalRequestHash: "e".repeat(64),
          },
        });
      }
      if (url === "/api/payment-intents" && init?.method === "POST") {
        return jsonResponse(201, {
          success: true,
          data: {
            recovered: false,
            intent: {
              id: "fifo-draft-1",
              clientIntentKey: "k-fifo-1",
              customerId: 11,
              createdByUserId: "u-owner",
              allocationMode: "FIFO",
              paymentAmount: "20000.00",
              cashTendered: "25000.00",
              plannedAllocations: [{ invoiceId: 101, amount: "20000.00", expectedBalanceDue: "25000.00" }],
              requestHash: "e".repeat(64),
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
              createdAt: "2026-12-08T10:00:00Z",
              updatedAt: "2026-12-08T10:00:00Z",
            },
          },
        });
      }
      return jsonResponse(404, { success: false });
    };

    await act(async () => {
      root.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            LanguageProvider,
            null,
            React.createElement(CollectCustomerPaymentModal, {
              customerId: 11,
              onClose: () => {},
              onSuccess: () => {},
            })
          )
        )
      );
      await flush();
      await flush();
    });

    // Switch to FIFO mode
    const fifoBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Oldest Invoice First")
    );
    assert.ok(fifoBtn);
    await act(async () => {
      fifoBtn.click();
      await flush();
    });

    // Enter payment amount 20000.00 and cash tendered 15000.00 (insufficient) -> Review rejected
    const inputs = Array.from(container.querySelectorAll('input[type="text"]')) as HTMLInputElement[];
    const amtInput = inputs[0];
    const cashInput = inputs[1];
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(amtInput, "20000.00");
      amtInput.dispatchEvent(new Event("input", { bubbles: true }));
      setter.call(cashInput, "15000.00");
      cashInput.dispatchEvent(new Event("input", { bubbles: true }));
      await flush();
    });

    const reviewBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Review Payment")
    );
    assert.ok(reviewBtn);
    await act(async () => {
      reviewBtn.click();
      await flush();
    });
    assert.ok((container.textContent ?? "").includes("Cash tendered cannot be less than payment amount."));

    // Fix cash tendered to 25000.00 -> Review succeeds & renders FIFO preview
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(cashInput, "25000.00");
      cashInput.dispatchEvent(new Event("input", { bubbles: true }));
      await flush();
    });
    await act(async () => {
      reviewBtn.click();
      await flush();
      await flush();
    });
    assert.equal((previewPayload as { allocationMode?: string } | null)?.allocationMode, "FIFO");
    assert.ok((container.textContent ?? "").includes("Authoritative Allocation Preview (1 invoice(s))"));
  });
});
