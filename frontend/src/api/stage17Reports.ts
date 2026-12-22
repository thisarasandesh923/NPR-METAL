import { apiRequest } from "./client.ts";
import type {
  DateFilterMode,
  ReportingPeriodFilterState,
  ReportingPreset,
} from "../types/operations.ts";

export type Stage17DrillDownTopic =
  | "sales"
  | "receipts"
  | "pending_bank"
  | "outstanding"
  | "expenses"
  | "cash_flow"
  | "worker_advances"
  | "salary_payments"
  | "refunds"
  | "late_entries"
  | "cash_custody";

export interface Stage17FinancialReportDto {
  period: {
    preset: ReportingPreset;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
    dateFilterMode: DateFilterMode;
  };
  attributionRevisionWatermark: number;
  sectionA: {
    grossSales: string;
    creditNotesAndCancellations: string;
    netSales: string;
    issuedInvoiceCount: number;
    creditNoteCount: number;
    collectedForPeriodSales: string;
    periodInvoicesCurrentOutstanding: string;
    periodOpenInvoicesCount: number;
    overallCurrentOutstanding: string;
    overallOpenInvoicesCount: number;
    customerRefundLiabilities: string;
    refundLiabilityInvoicesCount: number;
    historicalAsOfOutstanding: {
      available: boolean;
      asOfDate: string;
      total: string | null;
      openInvoicesCount: number | null;
      refundLiabilitiesTotal: string | null;
      unavailableReason: string | null;
    };
    delayedHistoricalSalesRecordedInPeriod: {
      count: number;
      totalAmount: string;
    };
  };
  sectionB: {
    samePeriodCollections: string;
    previousInvoiceCollections: string;
    entryReversals: string;
    grossVerifiedReceipts: string;
    totalVerifiedMoneyReceived: string;
    confirmedPhysicalCash: string;
    verifiedBankCollections: string;
    unverifiedLegacyCash: string;
    pendingBankVerificationTotal: string;
    pendingBankVerificationCount: number;
    receiptCount: number;
  };
  sectionC: {
    samePeriodOperationalExpenses: string;
    priorOperationalExpensesSettled: string;
    operationalExpensesTotal: string;
    workerAdvancesPaid: string;
    salaryPaymentsPaid: string;
    customerRefundsPaid: string;
    totalExternalOutflows: string;
    unpaidApprovedPayrollLiability: string;
    entryReversalsDisclosure: string;
    categories: Array<{
      category: string;
      totalAmount: string;
      entryCount: number;
    }>;
  };
  sectionD: {
    totalVerifiedMoneyReceived: string;
    totalExternalOutflows: string;
    netCashFlow: string;
    confirmedPhysicalCashIn: string;
    physicalCashOutflows: string;
    physicalCashFlow: string;
    unverifiedHistoricalOutflows?: string;
    disclaimer: string;
  };
  sectionE: {
    totalLateCount: number;
    lateSalesCount: number;
    lateSalesTotal: string;
    latePaymentsCount: number;
    latePaymentsTotal: string;
    lateExpensesCount: number;
    lateExpensesTotal: string;
    lateAdvancesCount: number;
    lateAdvancesTotal: string;
    lateSalariesCount: number;
    lateSalariesTotal: string;
    lateRefundsCount: number;
    lateRefundsTotal: string;
    items: Array<{
      entityType: string;
      entityId: number;
      referenceNumber: string;
      actualBusinessDate: string;
      recordedAt: string;
      daysDelayed: number;
      reasonCode: string | null;
      enteredBy: string;
      verificationStatus: string;
      amount: string;
    }>;
  };
  sectionF: {
    status: "COMPLETE" | "INCOMPLETE";
    incompleteReasons: string[];
    verifiedOpeningCash: string | null;
    confirmedPhysicalCashReceipts: string;
    cashOutflows: string;
    internalHandovers: string;
    cashBankDeposits: string;
    expectedClosingCash: string | null;
    actualCountedCash: string | null;
    varianceAmount: string | null;
    pendingCustodyCount: number;
    pendingCustodyAmount: string;
  };
  sectionG: {
    salesVsMoneyReceivedVsOutflows: Array<{
      date: string;
      netSales: string;
      verifiedMoneyReceived: string;
      externalOutflows: string;
    }>;
    netCashFlowTrend: Array<{
      date: string;
      netCashFlow: string;
    }>;
    outflowCategoryBreakdown: Array<{
      label: string;
      amount: string;
      group: "EXPENSE" | "ADVANCE" | "SALARY" | "REFUND";
    }>;
    periodSalesCollectionSplit: {
      netSales: string;
      collectedForPeriodSales: string;
      periodInvoicesOutstanding: string;
    };
    dailySummary: Array<{
      date: string;
      grossSales: string;
      creditNotes: string;
      netSales: string;
      confirmedCash: string;
      verifiedBank: string;
      totalVerifiedReceived: string;
      externalOutflows: string;
      netCashFlow: string;
    }>;
    weeklySummary: Array<{
      weekStart: string;
      netSales: string;
      totalVerifiedReceived: string;
      externalOutflows: string;
      netCashFlow: string;
    }>;
    monthlySummary: Array<{
      month: string;
      netSales: string;
      totalVerifiedReceived: string;
      externalOutflows: string;
      netCashFlow: string;
    }>;
  };
}

export interface Stage17LifetimeSummaryDto {
  asOfDate: string;
  lifetimeNetSales: string;
  lifetimeGrossSales: string;
  lifetimeCreditNotes: string;
  lifetimeVerifiedMoneyReceived: string;
  confirmedPhysicalCash: string;
  verifiedBankCollections: string;
  unverifiedLegacyCash: string;
  pendingBankVerificationTotal: string;
  overallCurrentOutstanding: string;
  customerRefundLiabilities: string;
  lifetimeExpensesPaid: string;
  lifetimeAdvancesPaid: string;
  lifetimeSalariesPaid: string;
  lifetimeRefundsPaid: string;
  lifetimeExternalOutflows: string;
  lifetimeNetCashFlow: string;
  invoiceCountsByStatus: {
    PAID: number;
    PARTIALLY_PAID: number;
    UNPAID: number;
    CANCELLED: number;
  };
  coverageDisclosure: {
    legacyInferredCount: number;
    ownerVerifiedCount: number;
    pendingBankCount: number;
    pendingCustodyCount: number;
  };
}

export interface Stage17DrillDownResultDto {
  topic: Stage17DrillDownTopic;
  dateFilterMode: DateFilterMode;
  page: number;
  pageSize: number;
  totalCount: number;
  reconcilingTotal: string;
  attributionRevisionWatermark?: number;
  items: Array<{
    record_type: string;
    entityId: number;
    reference_number: string;
    party_name: string;
    business_date: string;
    recorded_at: string;
    status: string;
    provenance: string;
    amount: string;
  }>;
}

function appendFilterParams(
  sp: URLSearchParams,
  filter: ReportingPeriodFilterState
): void {
  sp.set("preset", filter.preset);
  if (filter.dateFilterMode) sp.set("dateFilterMode", filter.dateFilterMode);
  if (filter.preset === "specific_date" && filter.date) {
    sp.set("date", filter.date);
  } else if (filter.preset === "custom") {
    if (filter.dateFrom) sp.set("dateFrom", filter.dateFrom);
    if (filter.dateTo) sp.set("dateTo", filter.dateTo);
  }
}

export async function fetchStage17FinancialReport(
  filter: ReportingPeriodFilterState
): Promise<Stage17FinancialReportDto> {
  const sp = new URLSearchParams();
  appendFilterParams(sp, filter);
  const res = await apiRequest<{ report: Stage17FinancialReportDto }>(
    `/api/reports/financial/stage17?${sp.toString()}`
  );
  return res.report;
}

export async function fetchStage17LifetimeSummary(): Promise<Stage17LifetimeSummaryDto> {
  const res = await apiRequest<{ lifetime: Stage17LifetimeSummaryDto }>(
    "/api/reports/financial/lifetime-summary"
  );
  return res.lifetime;
}

export async function fetchStage17DrillDown(
  topic: Stage17DrillDownTopic,
  filter: ReportingPeriodFilterState,
  options: {
    scope?: string;
    method?: string;
    mode?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  } = {}
): Promise<Stage17DrillDownResultDto> {
  const sp = new URLSearchParams();
  appendFilterParams(sp, filter);
  if (options.scope) sp.set("scope", options.scope);
  if (options.method) sp.set("method", options.method);
  if (options.mode) sp.set("mode", options.mode);
  if (options.search) sp.set("search", options.search);
  sp.set("page", String(options.page ?? 1));
  sp.set("pageSize", String(options.pageSize ?? 20));
  const res = await apiRequest<{ drillDown: Stage17DrillDownResultDto }>(
    `/api/reports/financial/stage17/drill-down/${topic}?${sp.toString()}`
  );
  return res.drillDown;
}
