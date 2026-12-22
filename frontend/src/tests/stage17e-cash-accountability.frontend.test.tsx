import "./domSetup.ts";
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { canAccessScreen } from "../features/auth/authNavigation.ts";
import { CashAccountabilityPage } from "../features/owner/components/CashAccountabilityPage.tsx";

const origFetch = globalThis.fetch;

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function flush(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function setInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  )!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Stage 17E — Owner Cash Accountability & Custody Reconciliation UI", () => {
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
    globalThis.fetch = origFetch;
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("enforces OWNER-only access and renders incomplete status, separated bank/cash totals, movements, and reconciliations", async () => {
    assert.equal(canAccessScreen("OWNER", "cash-accountability"), true);
    assert.equal(canAccessScreen("CASHIER", "cash-accountability"), false);

    const captured: {
      movement: Record<string, unknown> | null;
      reconciliation: Record<string, unknown> | null;
    } = { movement: null, reconciliation: null };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/me")) {
        return jsonResp({
          user: { id: "u-owner", username: "owner", fullName: "Owner One", role: "OWNER" },
          featureFlags: {
            stage17BusinessDatesEnabled: true,
            stage17NonCashEnabled: true,
            colomboToday: "2026-12-20",
          },
        });
      }
      if (url.includes("/api/owner/cash-accountability/summary")) {
        return jsonResp({
          dateFrom: "2026-12-20",
          dateTo: "2026-12-20",
          custodyType: "ALL",
          custodyUserId: null,
          status: "INCOMPLETE",
          incompleteReasons: ["MISSING_OPENING_FLOAT", "PENDING_CUSTODY_VERIFICATION"],
          totals: {
            verifiedOpeningCash: null,
            confirmedCashReceipts: "7000.00",
            verifiedBankCollections: "3000.00",
            pendingBankVerification: "1500.00",
            pendingCustodyCash: "2000.00",
            unknownOrLegacyCash: "0.00",
            cashExpenses: "1000.00",
            cashAdvances: "0.00",
            cashSalaries: "0.00",
            cashRefunds: "0.00",
            internalHandovers: "0.00",
            cashBankDeposits: "0.00",
            netCashMovement: "6000.00",
            expectedClosingCash: null,
            actualCountedCash: null,
            varianceAmount: null,
          },
          holders: [
            {
              custodyType: "OWNER_SAFE",
              userId: null,
              label: "Owner Safe",
              userRole: "OWNER",
              verifiedOpeningCash: null,
              openingSource: "MISSING",
              confirmedCashReceipts: "0.00",
              handoversIn: "0.00",
              cashExpenses: "1000.00",
              cashAdvances: "0.00",
              cashSalaries: "0.00",
              cashRefunds: "0.00",
              handoversOut: "0.00",
              bankDeposits: "0.00",
              netCashMovement: "-1000.00",
              expectedClosingCash: null,
              actualCountedCash: null,
              varianceAmount: null,
              varianceClassification: "OPENING_UNVERIFIED",
              latestReconciliation: null,
            },
          ],
          movements: [],
          reconciliations: [],
          pendingCustodyItems: [
            {
              paymentId: 42,
              receiptNumber: "RCPT-000042",
              invoiceNumber: "INV-000042",
              customerName: "Quarry Buyer",
              amount: "2000.00",
              effectiveDate: "2026-12-20",
              recordedAt: "2026-12-20T05:00:00Z",
              recordedByUserId: "u-cashier",
              recordedByUserName: "Cashier One",
              custodyStatus: "PENDING_OWNER_CUSTODY_VERIFICATION",
              custodyUserId: null,
              latestRevision: 0,
              remarks: "Owner collected earlier",
            },
          ],
          drilldowns: [
            {
              category: "CASH_RECEIPT",
              entityId: 41,
              referenceNumber: "RCPT-000041",
              partyName: "Cash Buyer",
              effectiveDate: "2026-12-20",
              amount: "7000.00",
              paymentMethod: "CASH",
              custodyType: "CASHIER_DRAWER",
              custodyUserId: "u-cashier",
              custodyUserName: "Cashier One",
              custodyStatus: "RECORDED_USER",
            },
          ],
          users: [
            { id: "u-owner", fullName: "Owner One", role: "OWNER", isActive: true },
            { id: "u-cashier", fullName: "Cashier One", role: "CASHIER", isActive: true },
          ],
        });
      }
      if (url.endsWith("/api/owner/cash-accountability/movements") && init?.method === "POST") {
        captured.movement = JSON.parse(String(init.body));
        return jsonResp({ replayed: false, movement: { id: 1, movementNumber: "CM-000001" } });
      }
      if (url.endsWith("/api/owner/cash-accountability/reconciliations") && init?.method === "POST") {
        captured.reconciliation = JSON.parse(String(init.body));
        return jsonResp({ replayed: false, reconciliation: { id: 1, revision: 1 } });
      }
      return jsonResp({});
    }) as typeof fetch;

    await act(async () => {
      root.render(
        <AuthProvider>
          <LanguageProvider>
            <CashAccountabilityPage />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush(60);

    const text = container.textContent ?? "";
    assert.ok(text.includes("INCOMPLETE"), "Expected INCOMPLETE banner");
    assert.ok(text.includes("MISSING_OPENING_FLOAT"));
    assert.ok(text.includes("RCPT-000042"));
    assert.ok(text.includes("RCPT-000041"));

    // Submit an opening float movement
    const amountInputs = container.querySelectorAll('input[type="number"]');
    setInputValue(amountInputs[0] as HTMLInputElement, "10000.00");
    const notesInput = container.querySelector(
      'input[placeholder="Enter movement explanation..."]'
    ) as HTMLInputElement;
    setInputValue(notesInput, "Verified opening float");

    const forms = container.querySelectorAll("form");
    await act(async () => {
      forms[0].dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush(60);
    assert.ok(captured.movement, "Expected movement POST");
    assert.equal(captured.movement.movementType, "OPENING_FLOAT_VERIFICATION");
    assert.equal(captured.movement.amount, "10000.00");

    // Submit a physical cash count
    setInputValue(amountInputs[1] as HTMLInputElement, "9000.00");
    await act(async () => {
      forms[1].dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush(60);
    assert.ok(captured.reconciliation, "Expected reconciliation POST");
    assert.equal(captured.reconciliation.actualCountedCash, "9000.00");
  });
});
