import "./domSetup.ts";
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { canAccessScreen } from "../features/auth/authNavigation.ts";
import { BankVerificationsPage } from "../features/owner/components/BankVerificationsPage.tsx";
import { HistoricalRecoveryPage } from "../features/owner/components/HistoricalRecoveryPage.tsx";

const origFetch = globalThis.fetch;

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function errResp(code: string, message: string, status: number): Response {
  return new Response(JSON.stringify({ success: false, error: { code, message } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function flush(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Stage 17D — Owner Bank Verification Queue & Historical Data Recovery Centre UI", () => {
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

  it("enforces Owner-only screen access for bank-verifications and historical-recovery", () => {
    assert.equal(canAccessScreen("OWNER", "bank-verifications"), true);
    assert.equal(canAccessScreen("OWNER", "historical-recovery"), true);
    assert.equal(canAccessScreen("CASHIER", "bank-verifications"), false);
    assert.equal(canAccessScreen("CASHIER", "historical-recovery"), false);
  });

  it("renders BankVerificationsPage, verifies & opens confirmed receipt, and handles stale 409", async () => {
    let verifyCalls = 0;
    let queueEmpty = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/auth/me") {
        return jsonResp({
          user: { id: "owner-1", username: "owner", fullName: "Owner User", role: "OWNER" },
          features: { stage17BusinessDatesEnabled: true, stage17NonCashEnabled: true, colomboToday: "2026-12-22" },
        });
      }
      if (url === "/api/owner/bank-verifications/pending" && method === "GET") {
        return jsonResp(
          queueEmpty
            ? []
            : [
                {
                  id: "intent-bank-1",
                  clientIntentKey: "k-bank-1",
                  customerId: 10,
                  customerName: "Quarry Builders Pvt Ltd",
                  customerPhone: "0779001122",
                  createdByUserId: "cashier-1",
                  createdByName: "Cashier One",
                  allocationMode: "SINGLE",
                  paymentAmount: "5000.00",
                  paymentMethod: "BANK_DEPOSIT",
                  externalReference: "BOC-SLIP-771",
                  actualPaymentDate: "2026-12-21",
                  paymentDateEntryMode: "LATE_ENTRY",
                  plannedAllocations: [{ invoiceId: 501, amount: "5000.00" }],
                  readyAt: new Date().toISOString(),
                  createdAt: new Date().toISOString(),
                },
              ]
        );
      }
      if (url === "/api/collections/88/receipt" && method === "GET") {
        return jsonResp({
          collectionBatchId: 88,
          collectionNumber: "COL-2026-0088",
          paymentIntentId: "intent-bank-1",
          paidAt: new Date().toISOString(),
          allocationMode: "SINGLE",
          paymentMethod: "BANK_DEPOSIT",
          customerId: 10,
          customerName: "Quarry Builders Pvt Ltd",
          customerPhone: "0779001122",
          receivedByUserId: "owner-1",
          receivedByName: "Owner User",
          totalAppliedAmount: "5000.00",
          cashTendered: null,
          changeReturned: null,
          notes: null,
          allocationCount: 1,
          allocations: [
            {
              paymentId: 301,
              receiptNumber: "RCP-2026-0301",
              invoiceId: 501,
              invoiceNumber: "INV-2026-0501",
              invoiceIssuedAt: new Date().toISOString(),
              invoiceStatus: "ISSUED",
              previousBalanceSnapshot: "5000.00",
              amountApplied: "5000.00",
              resultingBalanceSnapshot: "0.00",
              effectiveInvoiceLiabilitySnapshot: "5000.00",
              currentInvoiceBalanceDue: "0.00",
              adjustmentStatus: "NONE",
              totalAdjustedAmount: "0.00",
            },
          ],
        });
      }
      if (url === "/api/owner/bank-verifications/intent-bank-1/verify" && method === "POST") {
        verifyCalls += 1;
        if (verifyCalls === 1) {
          return errResp(
            "STALE_ALLOCATION_REVALIDATION_REQUIRED",
            "Invoice balance changed before verification.",
            409
          );
        }
        queueEmpty = true;
        return jsonResp({
          replayed: false,
          intent: { id: "intent-bank-1", status: "COMMITTED" },
          receipt: {
            collectionBatchId: 88,
            collectionNumber: "COL-2026-0088",
            paymentIntentId: "intent-bank-1",
            paidAt: new Date().toISOString(),
            allocationMode: "SINGLE",
            paymentMethod: "BANK_DEPOSIT",
            customerId: 10,
            customerName: "Quarry Builders Pvt Ltd",
            customerPhone: "0779001122",
            receivedByUserId: "owner-1",
            receivedByName: "Owner User",
            totalAppliedAmount: "5000.00",
            cashTendered: null,
            changeReturned: null,
            notes: null,
            allocationCount: 1,
            allocations: [
              {
                paymentId: 301,
                receiptNumber: "RCP-2026-0301",
                invoiceId: 501,
                invoiceNumber: "INV-2026-0501",
                invoiceIssuedAt: new Date().toISOString(),
                invoiceStatus: "ISSUED",
                previousBalanceSnapshot: "5000.00",
                amountApplied: "5000.00",
                resultingBalanceSnapshot: "0.00",
                effectiveInvoiceLiabilitySnapshot: "5000.00",
                currentInvoiceBalanceDue: "0.00",
                adjustmentStatus: "NONE",
                totalAdjustedAmount: "0.00",
              },
            ],
          },
        });
      }
      return jsonResp({});
    }) as typeof fetch;

    await act(async () => {
      root.render(
        <AuthProvider>
          <LanguageProvider>
            <BankVerificationsPage />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush(60);

    assert.ok(container.textContent?.includes("BOC-SLIP-771"));
    assert.ok(container.textContent?.includes("Cashier One"));

    const verifyBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      /Verify & Commit/i.test(b.textContent ?? "")
    )!;
    assert.ok(verifyBtn);

    // First click hits 409 STALE_ALLOCATION_REVALIDATION_REQUIRED
    await act(async () => {
      verifyBtn.click();
    });
    await flush(50);
    assert.ok(container.textContent?.includes("STALE_ALLOCATION_REVALIDATION_REQUIRED"));

    // Second click succeeds and shows confirmed receipt
    await act(async () => {
      verifyBtn.click();
    });
    await flush(60);
    assert.ok(container.textContent?.includes("COL-2026-0088"));
  });

  it("renders HistoricalRecoveryPage, stages record, previews reconciliation, and commits batch", async () => {
    let committedPayload: any = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/auth/me") {
        return jsonResp({
          user: { id: "owner-1", username: "owner", fullName: "Owner User", role: "OWNER" },
          features: { stage17BusinessDatesEnabled: true, stage17NonCashEnabled: true, colomboToday: "2026-12-22" },
        });
      }
      if (url.startsWith("/api/owner/historical-recovery/records") && method === "GET") {
        return jsonResp({
          items: [
            {
              entityType: "INVOICE",
              entityId: 401,
              referenceNumber: "INV-2026-0401",
              partyName: "Legacy Customer Co",
              amount: "12000.00",
              recordedAt: "2026-12-10T06:00:00.000Z",
              inferredDate: "2026-12-10",
              recordedBusinessDate: null,
              effectiveBusinessDate: "2026-12-10",
              effectiveSecondaryDate: null,
              dateEntryMode: "LEGACY_INFERRED",
              originalPaymentMethod: null,
              effectivePaymentMethod: null,
              effectiveExternalReference: null,
              effectiveCustodyStatus: null,
              effectiveCustodyUserId: null,
              effectiveCustodyUserName: null,
              remarksEvidence: "Manual bill from Dec 05",
              latestRevision: 0,
              latestAttributionStatus: null,
              latestBatchNumber: null,
              latestAuthorizedAt: null,
            },
          ],
          totalItems: 1,
          page: 1,
          pageSize: 20,
          totalPages: 1,
        });
      }
      if (url === "/api/owner/historical-recovery/batches/preview" && method === "POST") {
        return jsonResp({
          valid: true,
          itemCount: 1,
          preReconciliation: {
            invoicesTotal: "12000.00",
            paymentsTotal: "0.00",
            expensesTotal: "0.00",
            advancesTotal: "0.00",
            salaryPaymentsTotal: "0.00",
            creditNotesTotal: "0.00",
            paymentAdjustmentsTotal: "0.00",
          },
          resolvedItems: [],
        });
      }
      if (url === "/api/owner/historical-recovery/batches" && method === "POST") {
        committedPayload = init?.body ? JSON.parse(String(init.body)) : {};
        return jsonResp({
          replayed: false,
          batch: {
            id: 1,
            batchNumber: "NPR-ATTR-000001",
            authorizedByOwnerId: "owner-1",
            reasonCode: committedPayload.reasonCode,
            ownerReviewNote: committedPayload.ownerReviewNote,
            itemCount: 1,
            reconciliationProof: { verifiedZeroDelta: true },
            createdAt: new Date().toISOString(),
          },
          historyItems: [],
        });
      }
      return jsonResp({});
    }) as typeof fetch;

    await act(async () => {
      root.render(
        <AuthProvider>
          <LanguageProvider>
            <HistoricalRecoveryPage />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush(60);

    assert.ok(container.textContent?.includes("INV-2026-0401"));
    assert.ok(container.textContent?.includes("Manual bill from Dec 05"));

    const checkbox = container.querySelector('input[aria-label="Select INVOICE INV-2026-0401"]') as HTMLInputElement;
    assert.ok(checkbox);
    await act(async () => {
      checkbox.click();
    });
    await flush(30);

    const noteInput = container.querySelector('input[placeholder*="physical ledger"]') as HTMLInputElement;
    assert.ok(noteInput);
    await act(async () => {
      setInputValue(noteInput, "Confirmed against December manual ledger book.");
    });

    const previewBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      /Preview & Reconcile/i.test(b.textContent ?? "")
    )!;
    await act(async () => {
      previewBtn.click();
    });
    await flush(50);
    assert.ok(container.textContent?.includes("Zero-Delta Verified"));

    const commitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      /Confirm & Commit Batch/i.test(b.textContent ?? "")
    )!;
    await act(async () => {
      commitBtn.click();
    });
    await flush(60);
    assert.ok(container.textContent?.includes("NPR-ATTR-000001"));
    assert.equal(committedPayload?.items[0]?.entityId, 401);
  });
});
