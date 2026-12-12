import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { testDom } from "./domSetup.ts";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { RecordPaymentModal } from "../features/invoices/components/RecordPaymentModal.tsx";
import { PaymentReceiptModal } from "../features/payments/PaymentReceiptModal.tsx";
import { CustomerStatementModal } from "../features/customers/components/CustomerStatementModal.tsx";
import type {
  CustomerStatementResult,
  InvoiceDetail,
  PaymentReceiptDto,
} from "../types/billing.ts";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function flush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 25));
}

function buildInvoice(): InvoiceDetail {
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
    issuedByUserId: "u-cashier",
    issuedByName: "Cashier One",
    issuedAt: "2026-12-01T09:00:00+05:30",
    businessDate: "2026-12-01",
    items: [],
    payments: [],
    adjustments: [],
  };
}

function buildReceipt(
  overrides: Partial<PaymentReceiptDto> = {}
): PaymentReceiptDto {
  return {
    paymentId: 501,
    receiptNumber: "NPR-RCP-000501",
    paidAt: "2026-12-01T10:05:00+05:30",
    paymentMethod: "CASH",
    amountReceived: "15000.00",
    cashTendered: "20000.00",
    changeReturned: "5000.00",
    notes: "Partial deposit",
    receivedByUserId: "u-cashier",
    receivedByName: "Cashier One",
    invoiceId: 101,
    invoiceNumber: "NPR-INV-000101",
    invoiceIssuedAt: "2026-12-01T09:00:00+05:30",
    invoiceStatus: "ISSUED",
    customerId: 11,
    customerName: "Saman Builders",
    customerPhone: "0775551111",
    originalInvoiceTotal: "45000.00",
    effectiveInvoiceLiability: "45000.00",
    currentInvoiceBalanceDue: "25000.00",
    snapshotAvailable: false,
    previousBalanceSnapshot: null,
    resultingBalanceSnapshot: null,
    effectiveInvoiceLiabilitySnapshot: null,
    receivedByNameIsSnapshot: false,
    snapshotVersion: null,
    legacyNotice:
      "Legacy receipt: payment-time balance snapshot was not captured in the pre-023 schema.",
    adjustmentStatus: "UNADJUSTED",
    totalAdjustedAmount: "0.00",
    adjustments: [],
    ...overrides,
  };
}

function buildStatement(
  overrides: Partial<CustomerStatementResult> = {}
): CustomerStatementResult {
  return {
    customer: {
      id: 11,
      name: "Saman Builders",
      phone: "0775551111",
      location: "Gampaha",
    },
    period: {
      preset: "all_time",
      isAllTime: true,
      dateFrom: null,
      dateTo: null,
      asOfDate: "2026-12-07",
      timezone: "Asia/Colombo",
    },
    historicalReconstructionAvailable: true,
    unavailableReason: null,
    summary: {
      openingBalance: "0.00",
      periodInvoiceDebits: "70000.00",
      periodPaymentCredits: "40000.00",
      periodCreditNotes: "0.00",
      periodReversalsAndRefunds: "0.00",
      closingSignedBalance: "30000.00",
      currentCollectibleOutstanding: "30000.00",
      currentRefundLiability: "0.00",
    },
    pagination: {
      page: 1,
      pageSize: 25,
      totalItems: 2,
      totalPages: 1,
    },
    rows: [
      {
        eventId: "inv:101",
        eventType: "INVOICE",
        eventAt: "2026-12-01T09:00:00+05:30",
        referenceNumber: "NPR-INV-000101",
        description: "Sales Invoice Issued",
        debit: "40000.00",
        credit: "0.00",
        signedDelta: "40000.00",
        runningBalance: "40000.00",
        invoiceId: 101,
        invoiceNumber: "NPR-INV-000101",
        paymentId: null,
        paymentReceiptNumber: null,
      },
      {
        eventId: "pay:501",
        eventType: "PAYMENT",
        eventAt: "2026-12-01T10:05:00+05:30",
        referenceNumber: "NPR-RCP-000501",
        description: "Cash Payment Received",
        debit: "0.00",
        credit: "15000.00",
        signedDelta: "-15000.00",
        runningBalance: "25000.00",
        invoiceId: 101,
        invoiceNumber: "NPR-INV-000101",
        paymentId: 501,
        paymentReceiptNumber: "NPR-RCP-000501",
      },
    ],
    ...overrides,
  };
}

describe("Stage 06A Frontend — Payment Recovery, Receipts & Customer Statements", () => {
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

  it("recovers an uncertain payment across modal close and reload using sessionStorage and replays the exact idempotencyKey", async () => {
    const sentKeys: string[] = [];
    let attempt = 0;

    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "u-cashier",
              username: "cashier1",
              fullName: "Cashier One",
              role: "CASHIER",
            },
          },
        });
      }
      if (url === "/api/payment-intents" && init?.method === "POST") {
        attempt += 1;
        const parsed = JSON.parse(String(init.body));
        sentKeys.push(parsed.clientIntentKey);
        if (attempt === 1) {
          throw new TypeError("Network dropped");
        }
        return jsonResponse(201, {
          success: true,
          data: {
            recovered: false,
            intent: {
              id: "intent-1",
              clientIntentKey: parsed.clientIntentKey,
              customerId: 11,
              createdByUserId: "u-cashier",
              allocationMode: "SINGLE",
              paymentAmount: "5000.00",
              cashTendered: "5000.00",
              plannedAllocations: [{ invoiceId: 101, amount: "5000.00", expectedBalanceDue: "25000.00" }],
              requestHash: "a".repeat(64),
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
              createdAt: "2026-12-01T10:00:00Z",
              updatedAt: "2026-12-01T10:00:00Z",
            },
          },
        });
      }
      if (url === "/api/payment-intents/intent-1" && init?.method === "PATCH") {
        return jsonResponse(200, {
          success: true,
          data: {
            otherCashierReadyWarning: { hasOtherCashierReadyIntent: false, count: 0, oldestReadyAt: null },
            intent: {
              id: "intent-1",
              clientIntentKey: sentKeys[0],
              customerId: 11,
              createdByUserId: "u-cashier",
              allocationMode: "SINGLE",
              paymentAmount: "5000.00",
              cashTendered: "5000.00",
              plannedAllocations: [{ invoiceId: 101, amount: "5000.00", expectedBalanceDue: "25000.00" }],
              requestHash: "a".repeat(64),
              revision: 2,
              status: "READY",
              readyAt: "2026-12-01T10:01:00Z",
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
              createdAt: "2026-12-01T10:00:00Z",
              updatedAt: "2026-12-01T10:01:00Z",
            },
          },
        });
      }
      if (url === "/api/payment-intents/intent-1/submit" && init?.method === "POST") {
        return jsonResponse(200, {
          success: true,
          data: {
            replayed: true,
            intent: { id: "intent-1", status: "COMMITTED", committedBatchId: 1 },
            receipt: {
              collectionBatchId: 1,
              collectionNumber: "NPR-COL-000001",
              allocations: [{ paymentId: 501, receiptNumber: "NPR-RCP-000501", invoiceId: 101 }],
            },
          },
        });
      }
      if (url === "/api/invoices/101" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, { success: true, data: { invoice: buildInvoice() } });
      }
      if (url.startsWith("/api/payment-intents/unresolved")) {
        return jsonResponse(200, {
          success: true,
          data: { intents: [], otherCashierReadyWarning: { hasOtherCashierReadyIntent: false, count: 0, oldestReadyAt: null } },
        });
      }
      return jsonResponse(404, { success: false, message: "Not found" });
    };

    const invoice = buildInvoice();
    let succeededReceipt = "";

    await act(async () => {
      root.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            LanguageProvider,
            null,
            React.createElement(RecordPaymentModal, {
              invoice,
              onClose: () => {},
              onSuccess: (_inv, receipt) => {
                succeededReceipt = receipt;
              },
            })
          )
        )
      );
      await flush();
    });

    const amountInput = container.querySelector(
      "#payment-amount-input"
    ) as HTMLInputElement;
    const proto = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    );
    await act(async () => {
      proto?.set?.call(amountInput, "5000");
      amountInput.dispatchEvent(new Event("input", { bubbles: true }));
      amountInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const form = container.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
      await flush();
    });

    assert.ok(
      container.textContent?.includes("Idempotency Key preserved:")
    );

    // Simulate modal close + reopen (same sessionStorage)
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
            React.createElement(RecordPaymentModal, {
              invoice,
              onClose: () => {},
              onSuccess: (_inv, receipt) => {
                succeededReceipt = receipt;
              },
            })
          )
        )
      );
      await flush();
    });

    assert.ok(
      container.textContent?.includes("Idempotency Key preserved:")
    );
    // Abandon Uncommitted Draft MUST NOT be visible until Check Server Status proves NOT_COMMITTED
    assert.equal(
      container.textContent?.includes("Abandon Uncommitted Draft"),
      false
    );
    assert.ok(container.textContent?.includes("Check Server Status"));

    const restoredInput = container.querySelector(
      "#payment-amount-input"
    ) as HTMLInputElement;
    assert.equal(restoredInput.value, "5000");
    assert.equal(restoredInput.disabled, true);

    const retryBtn = container.querySelector(
      'button[type="submit"]'
    ) as HTMLButtonElement | null;
    assert.ok(retryBtn);

    await act(async () => {
      retryBtn.click();
      await flush();
    });

    assert.equal(sentKeys.length, 2);
    assert.equal(sentKeys[0], sentKeys[1]);
    assert.equal(succeededReceipt, "NPR-RCP-000501");
  });

  it("keeps uncertain payment locked on UNRESOLVED server status (never exposes Abandon Draft) and recovers COMMITTED directly", async () => {
    let serverStatusMode: "COMMITTED" | "UNRESOLVED" = "COMMITTED";
    let currentUserId = "u-cashier";

    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: currentUserId,
              username: currentUserId,
              fullName: "Cashier",
              role: "CASHIER",
            },
          },
        });
      }
      if (url === "/api/payment-intents" && init?.method === "POST") {
        throw new TypeError("HTTP response lost after commit");
      }
      if (url.startsWith("/api/payment-intents/unresolved")) {
        return jsonResponse(200, {
          success: true,
          data: { intents: [], otherCashierReadyWarning: { hasOtherCashierReadyIntent: false, count: 0, oldestReadyAt: null } },
        });
      }
      if (url.startsWith("/api/payment-intents/recent-committed")) {
        if (serverStatusMode === "COMMITTED") {
          const saved = JSON.parse(window.sessionStorage.getItem(`npr_pending_payment:${currentUserId}:101`) || "{}");
          return jsonResponse(200, {
            success: true,
            data: [{
              id: "intent-committed-1",
              clientIntentKey: saved.idempotencyKey ?? "k1",
              customerId: 11,
              createdByUserId: currentUserId,
              allocationMode: "SINGLE",
              paymentAmount: "5000.00",
              cashTendered: "5000.00",
              plannedAllocations: [{ invoiceId: 101, amount: "5000.00", expectedBalanceDue: "25000.00" }],
              requestHash: "a".repeat(64),
              revision: 2,
              status: "COMMITTED",
              committedBatchId: 1,
            }],
          });
        }
        return jsonResponse(200, { success: true, data: [] });
      }
      if (url === "/api/payment-intents/intent-committed-1/submit" && init?.method === "POST") {
        return jsonResponse(200, {
          success: true,
          data: {
            replayed: true,
            intent: { id: "intent-committed-1", status: "COMMITTED", committedBatchId: 1 },
            receipt: {
              collectionBatchId: 1,
              collectionNumber: "NPR-COL-000001",
              allocations: [{ paymentId: 501, receiptNumber: "NPR-RCP-000501", invoiceId: 101 }],
            },
          },
        });
      }
      if (url === "/api/invoices/101" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, { success: true, data: { invoice: buildInvoice() } });
      }
      return jsonResponse(404, { success: false });
    };

    const invoice = buildInvoice();
    let recoveredReceipt = "";

    await act(async () => {
      root.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            LanguageProvider,
            null,
            React.createElement(RecordPaymentModal, {
              invoice,
              onClose: () => {},
              onSuccess: (_inv, rcp) => {
                recoveredReceipt = rcp;
              },
            })
          )
        )
      );
      await flush();
    });

    await act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
    });

    assert.equal(
      container.textContent?.includes("Abandon Uncommitted Draft"),
      false
    );

    // 1) Switching authenticated user does NOT expose u-cashier's pending recovery
    currentUserId = "u-cashier-2";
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
            React.createElement(RecordPaymentModal, {
              invoice,
              onClose: () => {},
              onSuccess: () => {},
            })
          )
        )
      );
      await flush();
    });
    assert.equal(
      container.textContent?.includes("Idempotency Key preserved:"),
      false
    );

    // 2) Switch back to u-cashier, Check Server Status -> UNRESOLVED keeps draft locked (no Abandon button!)
    currentUserId = "u-cashier";
    serverStatusMode = "UNRESOLVED";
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
            React.createElement(RecordPaymentModal, {
              invoice,
              onClose: () => {},
              onSuccess: (_inv, rcp) => {
                recoveredReceipt = rcp;
              },
            })
          )
        )
      );
      await flush();
    });

    const checkBtn1 = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Check Server Status")
    )!;
    await act(async () => {
      checkBtn1.click();
      await flush();
    });
    assert.equal(
      container.textContent?.includes("Abandon Uncommitted Draft"),
      false
    );
    assert.ok(
      container.textContent?.includes("No committed payment found yet")
    );

    // 3) If Check Server Status finds COMMITTED, it resolves immediately without duplicate payment
    serverStatusMode = "COMMITTED";
    const checkBtn2 = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Check Server Status")
    )!;
    await act(async () => {
      checkBtn2.click();
      await flush();
    });
    assert.equal(recoveredReceipt, "NPR-RCP-000501");
  });

  it("renders PaymentReceiptModal with legacy notice, cash tendered/change, and adjustment annotations", async () => {
    globalThis.fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/payments/501/receipt") {
        return jsonResponse(200, {
          success: true,
          data: {
            receipt: buildReceipt({
              adjustmentStatus: "PARTIALLY_ADJUSTED",
              totalAdjustedAmount: "2000.00",
              adjustments: [
                {
                  id: 1,
                  adjustmentNumber: "ADJ-0001",
                  adjustmentType: "ENTRY_REVERSAL",
                  adjustmentAmount: "2000.00",
                  reason: "Miscounted note",
                  createdAt: "2026-12-01T11:00:00+05:30",
                },
              ],
            }),
          },
        });
      }
      return jsonResponse(404, { success: false });
    };

    await act(async () => {
      root.render(
        React.createElement(PaymentReceiptModal, {
          paymentId: 501,
          onClose: () => {},
        })
      );
      await flush();
    });

    const text = container.textContent ?? "";
    assert.ok(text.includes("NPR-RCP-000501"));
    assert.ok(text.includes("Legacy Receipt Notice"));
    assert.ok(text.includes("Partially Adjusted"));
    assert.ok(text.includes("ADJ-0001"));
    assert.ok(text.includes("Rs. 20,000.00"));
    assert.ok(text.includes("Rs. 5,000.00"));
  });

  it("renders CustomerStatementModal with period filters, running balances, and error retry", async () => {
    let callCount = 0;
    globalThis.fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/customers/11/statement")) {
        callCount += 1;
        if (callCount === 1) {
          return jsonResponse(500, {
            success: false,
            error: { message: "Statement temporarily unavailable" },
            message: "Statement temporarily unavailable",
          });
        }
        return jsonResponse(200, {
          success: true,
          data: { statement: buildStatement() },
        });
      }
      return jsonResponse(404, { success: false });
    };

    await act(async () => {
      root.render(
        React.createElement(CustomerStatementModal, {
          customerId: 11,
          customerName: "Saman Builders",
          onClose: () => {},
        })
      );
      await flush();
    });

    assert.ok(
      container.textContent?.includes("Statement temporarily unavailable")
    );

    const retryBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Retry")
    );
    assert.ok(retryBtn);

    await act(async () => {
      retryBtn.click();
      await flush();
    });

    const text = container.textContent ?? "";
    assert.ok(text.includes("Saman Builders"));
    assert.ok(text.includes("NPR-INV-000101"));
    assert.ok(text.includes("NPR-RCP-000501"));
    assert.ok(text.includes("Rs. 40,000.00"));
    assert.ok(text.includes("Rs. 25,000.00"));
  });
});
