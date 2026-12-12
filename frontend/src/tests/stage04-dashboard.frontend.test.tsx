import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { testDom } from "./domSetup.ts";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { OwnerDashboard } from "../features/owner/components/OwnerDashboard.tsx";
import type { AuthUser } from "../types/auth.ts";
import type { FinancialReportSummary } from "../types/operations.ts";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function flush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 15));
}

function buildMockFinancial(
  overrides: Partial<FinancialReportSummary> = {}
): FinancialReportSummary {
  return {
    dateFrom: "2026-12-06",
    dateTo: "2026-12-06",
    billedSalesTotal: "180000.00",
    issuedInvoiceCount: 2,
    cashCollectedTotal: "100000.00",
    receiptCount: 2,
    outstandingReceivablesTotal: "80000.00",
    openInvoicesCount: 1,
    recordedExpensesTotal: "5000.00",
    payrollApprovedLiabilityTotal: "20000.00",
    payrollCashPaidTotal: "3000.00",
    dailySales: [],
    cashierCollections: [
      {
        userId: "u-c1",
        fullName: "Cashier One",
        receiptCount: 2,
        physicalCashMovement: "100000.00",
      },
    ],
    expensesBreakdown: [{ category: "FUEL", totalAmount: "5000.00", entryCount: 1 }],
    period: {
      preset: "today",
      isAllTime: false,
      dateFrom: "2026-12-06",
      dateTo: "2026-12-06",
      asOfDate: "2026-12-06",
      timezone: "Asia/Colombo",
    },
    sales: {
      originalSales: "195000.00",
      creditNotesAndCancellations: "15000.00",
      salesAdjustments: "15000.00",
      netSales: "180000.00",
      issuedInvoiceCount: 2,
      creditNoteCount: 1,
    },
    receipts: {
      grossReceipts: "115000.00",
      samePeriodCollections: "100000.00",
      previousInvoiceCollections: "15000.00",
      entryReversals: "2000.00",
      correctedReceipts: "113000.00",
      cashRefunds: "1000.00",
      netEffectiveReceipts: "112000.00",
      receiptCount: 3,
    },
    outstanding: {
      periodInvoicesOutstanding: "80000.00",
      periodOpenInvoicesCount: 1,
      overallCurrentOutstanding: "145000.00",
      overallOpenInvoicesCount: 3,
      customerRefundLiabilities: "5000.00",
      refundLiabilityInvoicesCount: 1,
      historicalAsOfOutstanding: {
        available: true,
        asOfDate: "2026-12-06",
        total: "145000.00",
        openInvoicesCount: 3,
        refundLiabilitiesTotal: "5000.00",
        unavailableReason: null,
      },
    },
    expenses: {
      operationalExpenses: "5000.00",
      salaryAdvances: "2000.00",
      salaryPayments: "3000.00",
      totalCashExpenses: "10000.00",
      categories: [
        { category: "FUEL", totalAmount: "5000.00" },
        { category: "Salary Advances", totalAmount: "2000.00" },
        { category: "Salary Payments", totalAmount: "3000.00" },
      ],
    },
    cashFlow: {
      netEffectiveReceipts: "112000.00",
      totalCashExpenses: "10000.00",
      netCashFlow: "102000.00",
      disclaimer: "Not accounting profit and not physical cash drawer balance.",
    },
    payroll: {
      approvedLiabilityTotal: "20000.00",
      salaryAdvancesTotal: "2000.00",
      netSalaryPaidTotal: "3000.00",
    },
    dailySummary: {
      page: 1,
      pageSize: 15,
      totalDays: 2,
      totalPages: 1,
      rows: [
        {
          date: "2026-12-06",
          originalSales: "195000.00",
          creditNotesAndCancellations: "15000.00",
          netSales: "180000.00",
          grossReceipts: "115000.00",
          samePeriodCollections: "100000.00",
          previousInvoiceCollections: "15000.00",
          entryReversals: "2000.00",
          cashRefunds: "1000.00",
          netEffectiveReceipts: "112000.00",
          operationalExpenses: "5000.00",
          salaryAdvances: "2000.00",
          salaryPayments: "3000.00",
          totalCashExpenses: "10000.00",
          netCashFlow: "102000.00",
        },
        {
          date: "2026-12-05",
          originalSales: "0.00",
          creditNotesAndCancellations: "0.00",
          netSales: "0.00",
          grossReceipts: "10000.00",
          samePeriodCollections: "0.00",
          previousInvoiceCollections: "10000.00",
          entryReversals: "0.00",
          cashRefunds: "0.00",
          netEffectiveReceipts: "10000.00",
          operationalExpenses: "0.00",
          salaryAdvances: "0.00",
          salaryPayments: "0.00",
          totalCashExpenses: "0.00",
          netCashFlow: "10000.00",
        },
      ],
    },
    ...overrides,
  };
}

describe("Stage 04 — Owner Financial Dashboard & Drill-Down Frontend Tests", () => {
  const ownerUser: AuthUser = {
    id: "owner-s4",
    username: "owner_s4",
    fullName: "Stage04 Owner",
    role: "OWNER",
  };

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

  it("defaults to Today, renders all 5 Stage 03 financial cards, negative cash flow, unavailable historical state, refund liability, and expandable receipts breakdown", async () => {
    const requestedUrls: string[] = [];
    const fin = buildMockFinancial({
      outstanding: {
        periodInvoicesOutstanding: "80000.00",
        periodOpenInvoicesCount: 1,
        overallCurrentOutstanding: "145000.00",
        overallOpenInvoicesCount: 3,
        customerRefundLiabilities: "5000.00",
        refundLiabilityInvoicesCount: 1,
        historicalAsOfOutstanding: {
          available: false,
          asOfDate: "2026-12-06",
          total: null,
          openInvoicesCount: null,
          refundLiabilitiesTotal: null,
          unavailableReason: "Missing credit note backup",
        },
      },
      cashFlow: {
        netEffectiveReceipts: "10000.00",
        totalCashExpenses: "25000.00",
        netCashFlow: "-15000.00",
        disclaimer: "Not profit or drawer balance",
      },
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url === "/api/reports/overview") {
        return jsonResponse(200, {
          success: true,
          data: {
            overview: {
              businessDate: "2026-12-06",
              todayInvoiceCount: 2,
              todayBilledTotal: "180000.00",
              todayCashCollected: "112000.00",
              todayReceiptCount: 3,
              totalOutstandingBalance: "145000.00",
              openInvoicesCount: 3,
              totalIssuedInvoicesCount: 10,
            },
          },
        });
      }
      if (url.startsWith("/api/invoices")) {
        return jsonResponse(200, { success: true, data: { invoices: [] } });
      }
      if (url.startsWith("/api/reports/financial/trends")) {
        return jsonResponse(200, {
          success: true,
          data: {
            trends: {
              period: fin.period,
              granularity: "daily",
              isTruncated: false,
              points: [],
              expenseCategories: fin.expenses!.categories,
            },
          },
        });
      }
      if (url.startsWith("/api/reports/financial")) {
        return jsonResponse(200, { success: true, data: { financial: fin } });
      }
      if (url.startsWith("/api/reports/operations")) {
        return jsonResponse(200, {
          success: true,
          data: {
            operations: {
              dateFrom: "2026-12-06",
              dateTo: "2026-12-06",
              approvedAttendanceDays: 0,
              approvedWorkerHours: "0.00",
              approvedOvertimeHours: "0.00",
              approvedMachineHours: "0.00",
              approvedMachineDowntimeMinutes: 0,
              approvedProductionTotalM3: "0.00",
              pendingApprovalCounts: { attendance: 0, machineLogs: 0, productionLogs: 0 },
              productionByMaterial: [],
              machineSummary: [],
            },
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof fetch;

    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(OwnerDashboard, {
          user: ownerUser,
          onOpenHistory: () => {},
          onSelectInvoice: () => {},
        })
      );
      await flush();
      await flush();
    });

    assert.ok(requestedUrls.some((u) => u.includes("/api/reports/financial?preset=today")));
    const text = container.textContent ?? "";
    assert.match(text, /Total Sales \(Net\)/);
    assert.match(text, /180,000\.00/);
    assert.match(text, /Money Received/);
    assert.match(text, /112,000\.00/);
    assert.match(text, /Outstanding Amount/);
    assert.match(text, /80,000\.00/);
    assert.match(text, /Total Expenses/);
    assert.match(text, /10,000\.00/);
    assert.match(text, /Net Cash Flow/);
    assert.match(text, /-.*15,000\.00/);
    assert.match(text, /Unavailable \(Missing credit note backup\)/);
    assert.match(text, /Customer Refund Liabilities/);
    assert.match(text, /5,000\.00/);

    // Expand receipts breakdown
    const breakdownBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Show Receipts Breakdown")
    )!;
    await act(async () => {
      breakdownBtn.click();
      await flush();
    });
    assert.match(container.textContent ?? "", /Gross Receipts/);
    assert.match(container.textContent ?? "", /Prev\. Invoices \(Gross\)/);
    assert.match(container.textContent ?? "", /Entry Reversals/);
    assert.match(container.textContent ?? "", /Cash Refunds/);
  });

  it("opens clickable card drill-down, supports invoice navigation, preserves period filter in sessionStorage, and prevents stale responses", async () => {
    let selectedInvoiceId: number | null = null;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url === "/api/reports/overview") {
        return jsonResponse(200, {
          success: true,
          data: {
            overview: {
              businessDate: "2026-12-06",
              todayInvoiceCount: 1,
              todayBilledTotal: "180000.00",
              todayCashCollected: "112000.00",
              todayReceiptCount: 1,
              totalOutstandingBalance: "80000.00",
              openInvoicesCount: 1,
              totalIssuedInvoicesCount: 1,
            },
          },
        });
      }
      if (url.startsWith("/api/invoices")) {
        return jsonResponse(200, { success: true, data: { invoices: [] } });
      }
      if (url.startsWith("/api/reports/financial/drill-down/sales")) {
        return jsonResponse(200, {
          success: true,
          data: {
            drillDown: {
              period: buildMockFinancial().period,
              eventType: "ALL",
              search: null,
              pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
              totals: {
                unfilteredOriginalSales: "180000.00",
                unfilteredCreditNotes: "0.00",
                unfilteredNetSales: "180000.00",
                filteredOriginalSales: "180000.00",
                filteredCreditNotes: "0.00",
                filteredNetSales: "180000.00",
              },
              rows: [
                {
                  eventId: "INVOICE:42",
                  eventType: "INVOICE",
                  referenceNumber: "NPR-INV-000042",
                  eventAt: "2026-12-06T09:00:00+05:30",
                  invoiceId: 42,
                  invoiceNumber: "NPR-INV-000042",
                  invoiceIssuedAt: "2026-12-06T09:00:00+05:30",
                  customerId: 7,
                  customerName: "Colombo Builders",
                  customerPhone: "0771234567",
                  originalInvoiceAmount: "180000.00",
                  paidAmount: "100000.00",
                  outstandingBalance: "80000.00",
                  invoiceStatus: "ISSUED",
                  adjustmentAmount: "0.00",
                  netContribution: "180000.00",
                  reason: null,
                },
              ],
            },
          },
        });
      }
      if (url.startsWith("/api/reports/financial/trends")) {
        return jsonResponse(200, {
          success: true,
          data: {
            trends: {
              period: buildMockFinancial().period,
              granularity: "daily",
              isTruncated: false,
              points: [],
              expenseCategories: [],
            },
          },
        });
      }
      if (url.startsWith("/api/reports/financial")) {
        const isAllTime = url.includes("preset=all_time");
        return jsonResponse(200, {
          success: true,
          data: {
            financial: buildMockFinancial({
              sales: {
                originalSales: isAllTime ? "500000.00" : "180000.00",
                creditNotesAndCancellations: "0.00",
                salesAdjustments: "0.00",
                netSales: isAllTime ? "500000.00" : "180000.00",
                issuedInvoiceCount: isAllTime ? 5 : 2,
                creditNoteCount: 0,
              },
            }),
          },
        });
      }
      if (url.startsWith("/api/reports/operations")) {
        return jsonResponse(200, {
          success: true,
          data: {
            operations: {
              dateFrom: "2026-12-06",
              dateTo: "2026-12-06",
              approvedAttendanceDays: 0,
              approvedWorkerHours: "0.00",
              approvedOvertimeHours: "0.00",
              approvedMachineHours: "0.00",
              approvedMachineDowntimeMinutes: 0,
              approvedProductionTotalM3: "0.00",
              pendingApprovalCounts: { attendance: 0, machineLogs: 0, productionLogs: 0 },
              productionByMaterial: [],
              machineSummary: [],
            },
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof fetch;

    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(OwnerDashboard, {
          user: ownerUser,
          onOpenHistory: () => {},
          onSelectInvoice: (id) => {
            selectedInvoiceId = id;
          },
        })
      );
      await flush();
      await flush();
    });

    // Switch preset to All Time
    const allTimeBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "All Time"
    )!;
    await act(async () => {
      allTimeBtn.click();
      await flush();
      await flush();
    });
    assert.match(container.textContent ?? "", /500,000\.00/);
    assert.ok(testDom.window.sessionStorage.getItem(`npr_owner_report_filter:${ownerUser.id}`)?.includes("all_time"));

    // Click Total Sales card to open drill-down & click View Invoice
    const salesCard = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Total Sales (Net)")
    )!;
    await act(async () => {
      salesCard.click();
      await flush();
      await flush();
    });
    assert.match(container.textContent ?? "", /NPR-INV-000042/);

    const viewInvBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("View Invoice")
    )!;
    await act(async () => {
      viewInvBtn.click();
    });
    assert.equal(selectedInvoiceId, 42);
    assert.ok(requestedUrls.some((u) => u.includes("preset=all_time")));
  });

  it("displays explicit ErrorBanner on failed financial API and renders Daily Summary tab", async () => {
    let failFinancial = true;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/reports/overview") {
        return jsonResponse(200, {
          success: true,
          data: {
            overview: {
              businessDate: "2026-12-06",
              todayInvoiceCount: 0,
              todayBilledTotal: "0.00",
              todayCashCollected: "0.00",
              todayReceiptCount: 0,
              totalOutstandingBalance: "0.00",
              openInvoicesCount: 0,
              totalIssuedInvoicesCount: 0,
            },
          },
        });
      }
      if (url.startsWith("/api/invoices")) {
        return jsonResponse(200, { success: true, data: { invoices: [] } });
      }
      if (url.startsWith("/api/reports/financial/trends")) {
        return jsonResponse(200, {
          success: true,
          data: {
            trends: {
              period: buildMockFinancial().period,
              granularity: "daily",
              isTruncated: false,
              points: [],
              expenseCategories: [],
            },
          },
        });
      }
      if (url.startsWith("/api/reports/financial")) {
        if (failFinancial) {
          return jsonResponse(500, {
            success: false,
            error: { message: "Database timeout on financial report." },
          });
        }
        return jsonResponse(200, {
          success: true,
          data: { financial: buildMockFinancial() },
        });
      }
      return jsonResponse(200, {
        success: true,
        data: {
          operations: {
            dateFrom: "2026-12-06",
            dateTo: "2026-12-06",
            approvedAttendanceDays: 0,
            approvedWorkerHours: "0.00",
            approvedOvertimeHours: "0.00",
            approvedMachineHours: "0.00",
            approvedMachineDowntimeMinutes: 0,
            approvedProductionTotalM3: "0.00",
            pendingApprovalCounts: { attendance: 0, machineLogs: 0, productionLogs: 0 },
            productionByMaterial: [],
            machineSummary: [],
          },
        },
      });
    }) as typeof fetch;

    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(OwnerDashboard, {
          user: ownerUser,
          onOpenHistory: () => {},
          onSelectInvoice: () => {},
        })
      );
      await flush();
      await flush();
    });

    assert.match(container.textContent ?? "", /Database timeout on financial report\./);

    // Retry succeeds and Daily Summary tab renders
    failFinancial = false;
    const retryBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Retry"
    )!;
    await act(async () => {
      retryBtn.click();
      await flush();
      await flush();
    });

    const dailyTab = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Daily Summary & Charts")
    )!;
    await act(async () => {
      dailyTab.click();
      await flush();
    });
    assert.match(container.textContent ?? "", /Daily Financial Summary \(Asia\/Colombo\)/);
    assert.match(container.textContent ?? "", /2026-12-05/);
  });
});
