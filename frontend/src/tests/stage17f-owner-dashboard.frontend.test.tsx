import "./domSetup.ts";
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { DateRangeFilterBar } from "../features/owner/components/DateRangeFilterBar.tsx";
import { Stage17OwnerFinancialView } from "../features/owner/components/Stage17OwnerFinancialView.tsx";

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

describe("Stage 17F — Owner Financial Dashboard, Sections A-H, 4 Charts & Reconciling Drilldowns", () => {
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

  it("supports all date presets + Effective/Recorded toggle and renders Sections A-H with reconciling drilldown", async () => {
    let filterState: {
      preset: "today" | "yesterday" | "this_week" | "this_month" | "last_month" | "this_year" | "specific_date" | "custom" | "all_time";
      dateFilterMode?: "effective" | "recorded";
    } = { preset: "today", dateFilterMode: "effective" };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/me")) {
        return jsonResp({
          user: { id: "u-owner", username: "owner", fullName: "Owner One", role: "OWNER" },
          featureFlags: {
            stage17BusinessDatesEnabled: true,
            stage17NonCashEnabled: true,
            colomboToday: "2026-12-22",
          },
        });
      }
      if (url.includes("/api/reports/financial/stage17/drill-down/sales")) {
        return jsonResp({
          drillDown: {
            topic: "sales",
            dateFilterMode: "effective",
            page: 1,
            pageSize: 15,
            totalCount: 1,
            reconcilingTotal: "5000.00",
            items: [
              {
                record_type: "INVOICE",
                entityId: 101,
                reference_number: "NPR-INV-000101",
                party_name: "Matara Quarry",
                business_date: "2026-12-22",
                recorded_at: "2026-12-22T05:00:00Z",
                status: "ISSUED",
                provenance: "SAME_DAY",
                amount: "5000.00",
              },
            ],
          },
        });
      }
      if (url.includes("/api/reports/financial/stage17")) {
        return jsonResp({
          report: {
            period: {
              preset: "today",
              isAllTime: false,
              dateFrom: "2026-12-22",
              dateTo: "2026-12-22",
              asOfDate: "2026-12-22",
              timezone: "Asia/Colombo",
              dateFilterMode: "effective",
            },
            attributionRevisionWatermark: 3,
            sectionA: {
              grossSales: "5000.00",
              creditNotesAndCancellations: "0.00",
              netSales: "5000.00",
              issuedInvoiceCount: 1,
              creditNoteCount: 0,
              collectedForPeriodSales: "2500.00",
              periodInvoicesCurrentOutstanding: "2500.00",
              periodOpenInvoicesCount: 1,
              overallCurrentOutstanding: "8500.00",
              overallOpenInvoicesCount: 2,
              customerRefundLiabilities: "0.00",
              refundLiabilityInvoicesCount: 0,
              historicalAsOfOutstanding: {
                available: true,
                asOfDate: "2026-12-22",
                total: "8500.00",
                openInvoicesCount: 2,
                refundLiabilitiesTotal: "0.00",
                unavailableReason: null,
              },
              delayedHistoricalSalesRecordedInPeriod: { count: 1, totalAmount: "10000.00" },
            },
            sectionB: {
              samePeriodCollections: "2500.00",
              previousInvoiceCollections: "4000.00",
              entryReversals: "0.00",
              grossVerifiedReceipts: "6500.00",
              totalVerifiedMoneyReceived: "6500.00",
              confirmedPhysicalCash: "4000.00",
              verifiedBankCollections: "2500.00",
              unverifiedLegacyCash: "0.00",
              pendingBankVerificationTotal: "1500.00",
              pendingBankVerificationCount: 1,
              receiptCount: 2,
            },
            sectionC: {
              samePeriodOperationalExpenses: "0.00",
              priorOperationalExpensesSettled: "1200.00",
              operationalExpensesTotal: "1200.00",
              workerAdvancesPaid: "0.00",
              salaryPaymentsPaid: "0.00",
              customerRefundsPaid: "0.00",
              totalExternalOutflows: "1200.00",
              unpaidApprovedPayrollLiability: "0.00",
              entryReversalsDisclosure: "0.00",
              categories: [{ category: "FUEL", totalAmount: "1200.00", entryCount: 1 }],
            },
            sectionD: {
              totalVerifiedMoneyReceived: "6500.00",
              totalExternalOutflows: "1200.00",
              netCashFlow: "5300.00",
              confirmedPhysicalCashIn: "4000.00",
              physicalCashOutflows: "1200.00",
              physicalCashFlow: "2800.00",
              disclaimer: "External business cash & verified bank flow only — NOT accounting profit.",
            },
            sectionE: {
              totalLateCount: 1,
              lateSalesCount: 1,
              lateSalesTotal: "10000.00",
              latePaymentsCount: 0,
              latePaymentsTotal: "0.00",
              lateExpensesCount: 0,
              lateExpensesTotal: "0.00",
              lateAdvancesCount: 0,
              lateAdvancesTotal: "0.00",
              lateSalariesCount: 0,
              lateSalariesTotal: "0.00",
              lateRefundsCount: 0,
              lateRefundsTotal: "0.00",
              items: [],
            },
            sectionF: {
              status: "INCOMPLETE",
              incompleteReasons: ["MISSING_OPENING_FLOAT"],
              verifiedOpeningCash: null,
              confirmedPhysicalCashReceipts: "4000.00",
              cashOutflows: "1200.00",
              internalHandovers: "500.00",
              cashBankDeposits: "0.00",
              expectedClosingCash: null,
              actualCountedCash: null,
              varianceAmount: null,
              pendingCustodyCount: 0,
              pendingCustodyAmount: "0.00",
            },
            sectionG: {
              salesVsMoneyReceivedVsOutflows: [
                { date: "2026-12-22", netSales: "5000.00", verifiedMoneyReceived: "6500.00", externalOutflows: "1200.00" },
              ],
              netCashFlowTrend: [{ date: "2026-12-22", netCashFlow: "5300.00" }],
              outflowCategoryBreakdown: [{ label: "FUEL", amount: "1200.00", group: "EXPENSE" }],
              periodSalesCollectionSplit: {
                netSales: "5000.00",
                collectedForPeriodSales: "2500.00",
                periodInvoicesOutstanding: "2500.00",
              },
              dailySummary: [
                {
                  date: "2026-12-22",
                  grossSales: "5000.00",
                  creditNotes: "0.00",
                  netSales: "5000.00",
                  confirmedCash: "4000.00",
                  verifiedBank: "2500.00",
                  totalVerifiedReceived: "6500.00",
                  externalOutflows: "1200.00",
                  netCashFlow: "5300.00",
                },
              ],
              weeklySummary: [],
              monthlySummary: [],
            },
          },
        });
      }
      if (url.includes("/api/reports/financial/lifetime-summary")) {
        return jsonResp({
          lifetime: {
            asOfDate: "2026-12-22",
            lifetimeNetSales: "15000.00",
            lifetimeGrossSales: "15000.00",
            lifetimeCreditNotes: "0.00",
            lifetimeVerifiedMoneyReceived: "6500.00",
            confirmedPhysicalCash: "4000.00",
            verifiedBankCollections: "2500.00",
            unverifiedLegacyCash: "0.00",
            pendingBankVerificationTotal: "1500.00",
            overallCurrentOutstanding: "8500.00",
            customerRefundLiabilities: "0.00",
            lifetimeExpensesPaid: "1200.00",
            lifetimeAdvancesPaid: "0.00",
            lifetimeSalariesPaid: "0.00",
            lifetimeRefundsPaid: "0.00",
            lifetimeExternalOutflows: "1200.00",
            lifetimeNetCashFlow: "5300.00",
            invoiceCountsByStatus: { PAID: 0, PARTIALLY_PAID: 2, UNPAID: 0, CANCELLED: 0 },
            coverageDisclosure: { legacyInferredCount: 0, ownerVerifiedCount: 1, pendingBankCount: 1, pendingCustodyCount: 0 },
          },
        });
      }
      return jsonResp({});
    }) as typeof fetch;

    await act(async () => {
      root.render(
        <AuthProvider>
          <LanguageProvider>
            <DateRangeFilterBar
              value={filterState}
              onChange={(next) => {
                filterState = next;
              }}
              asOfDate="2026-12-22"
            />
            <Stage17OwnerFinancialView filter={filterState} />
          </LanguageProvider>
        </AuthProvider>
      );
    });
    await flush(60);

    const text = container.textContent ?? "";
    assert.ok(text.includes("Last Month"), "Expected Last Month preset");
    assert.ok(text.includes("This Year"), "Expected This Year preset");
    assert.ok(text.includes("Actual Business Date"), "Expected Effective date toggle");
    assert.ok(text.includes("System Recorded Date"), "Expected Recorded date toggle");
    assert.ok(text.includes("Section A"), "Expected Section A");
    assert.ok(text.includes("Section H"), "Expected Section H");
    assert.ok(text.includes("15,000.00"), "Expected Lifetime Net Sales");

    // Click Period Net Sales card -> opens reconciling drilldown
    const salesCard = Array.from(container.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes("Period Net Sales")
    );
    assert.ok(salesCard, "Expected clickable Period Net Sales card");
    await act(async () => {
      salesCard.click();
    });
    await flush(60);

    const drillTotal = container.querySelector('[data-testid="drilldown-reconciling-total"]');
    assert.ok(drillTotal, "Expected drilldown panel reconciling total");
    assert.ok((drillTotal.textContent ?? "").includes("5,000.00"));
    assert.ok((container.textContent ?? "").includes("NPR-INV-000101"));
  });
});
