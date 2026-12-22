import type { Pool } from "pg";
import { ValidationError } from "../../errors/appError.js";
import {
  buildCsvBuffer,
  buildPdfBuffer,
  buildXlsxBuffer,
  type ExportFormat,
} from "../../utils/exports.js";
import {
  buildGeneralExportPayload,
  buildPayrollExportPayload,
  type GeneralReportExportType,
} from "./reports.exports.js";
import {
  fetchAttendanceExportRows,
  fetchCollectionsExportRows,
  fetchFinancialReport,
  fetchInvoicesExportRows,
  fetchMachineLogsExportRows,
  fetchOperationsReport,
  fetchOutstandingExportRows,
  fetchOwnerOverviewReport,
  fetchPayrollExportRows,
  fetchProductionExportRows,
  type FinancialReportSummary,
  type OperationsReportSummary,
  type OwnerOverviewReport,
} from "./reports.repository.js";

import {
  fetchCashFlowDrillDown,
  fetchExpensesDrillDown,
  fetchFinancialTrends,
  fetchOutstandingDrillDown,
  fetchReceiptsDrillDown,
  fetchSalesDrillDown,
  type CashFlowDrillDownResult,
  type ExpensesDrillDownResult,
  type FinancialTrendsResult,
  type OutstandingDrillDownMode,
  type OutstandingDrillDownResult,
  type ReceiptsDrillDownResult,
  type SalesDrillDownResult,
} from "./financial-drilldown.repository.js";
import {
  resolveReportingPeriod,
  type DateFilterMode,
  type ReportingPeriodInput,
} from "./reporting-period.js";
import {
  fetchStage17DrillDown,
  fetchStage17FinancialReport,
  fetchStage17LifetimeSummary,
  type Stage17DrillDownResultDto,
  type Stage17DrillDownTopic,
  type Stage17FinancialReportDto,
  type Stage17LifetimeSummaryDto,
} from "./stage17-financial-report.repository.js";

export interface FinancialReportRequest extends ReportingPeriodInput {
  page?: number;
  pageSize?: number;
}

function validateDateRange(dateFrom?: string, dateTo?: string): {
  dateFrom: string;
  dateTo: string;
} {
  const resolved = resolveReportingPeriod(
    { dateFrom, dateTo },
    { defaultPreset: "this_month" }
  );
  return {
    dateFrom: resolved.dateFrom ?? resolved.asOfDate,
    dateTo: resolved.dateTo ?? resolved.asOfDate,
  };
}

async function renderBuffer(
  format: ExportFormat,
  payload: ReturnType<typeof buildGeneralExportPayload>
): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
  if (format === "csv") {
    return {
      buffer: buildCsvBuffer(payload),
      mimeType: "text/csv; charset=utf-8",
      filename: `${payload.filenameBase}.csv`,
    };
  }
  if (format === "xlsx") {
    return {
      buffer: await buildXlsxBuffer(payload),
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `${payload.filenameBase}.xlsx`,
    };
  }
  return {
    buffer: await buildPdfBuffer(payload),
    mimeType: "application/pdf",
    filename: `${payload.filenameBase}.pdf`,
  };
}

export class ReportsService {
  constructor(private readonly pool: Pool) {}

  async getOverview(): Promise<OwnerOverviewReport> {
    return fetchOwnerOverviewReport(this.pool);
  }

  async getFinancialReport(
    dateFromOrInput?: string | FinancialReportRequest,
    dateTo?: string
  ): Promise<FinancialReportSummary> {
    const request: FinancialReportRequest =
      typeof dateFromOrInput === "object" && dateFromOrInput !== null
        ? dateFromOrInput
        : { dateFrom: dateFromOrInput, dateTo };

    const period = resolveReportingPeriod(
      {
        preset: request.preset,
        date: request.date,
        dateFrom: request.dateFrom,
        dateTo: request.dateTo,
      },
      { defaultPreset: "today" }
    );

    return fetchFinancialReport(this.pool, period.dateFrom, period.dateTo, {
      period,
      page: request.page,
      pageSize: request.pageSize,
    });
  }

  async getFinancialTrends(
    input: ReportingPeriodInput = {}
  ): Promise<FinancialTrendsResult> {
    const period = resolveReportingPeriod(input, { defaultPreset: "today" });
    return fetchFinancialTrends(this.pool, period);
  }

  async getStage17FinancialReport(
    input: ReportingPeriodInput = {}
  ): Promise<Stage17FinancialReportDto> {
    const period = resolveReportingPeriod(input, { defaultPreset: "today" });
    const mode: DateFilterMode =
      input.dateFilterMode === "recorded" ? "recorded" : "effective";
    return fetchStage17FinancialReport(this.pool, period, mode);
  }

  async getStage17LifetimeSummary(): Promise<Stage17LifetimeSummaryDto> {
    return fetchStage17LifetimeSummary(this.pool);
  }

  async getStage17DrillDown(
    topic: Stage17DrillDownTopic,
    input: ReportingPeriodInput & {
      scope?: string;
      method?: string;
      mode?: string;
      search?: string;
      page?: number;
      pageSize?: number;
    }
  ): Promise<Stage17DrillDownResultDto> {
    const period = resolveReportingPeriod(input, { defaultPreset: "today" });
    const mode: DateFilterMode =
      input.dateFilterMode === "recorded" ? "recorded" : "effective";
    return fetchStage17DrillDown(this.pool, topic, {
      period,
      dateFilterMode: mode,
      scope: input.scope,
      method: input.method,
      mode: input.mode,
      search: input.search,
      page: Math.max(1, Math.trunc(input.page ?? 1)),
      pageSize: Math.min(100, Math.max(1, Math.trunc(input.pageSize ?? 25))),
    });
  }

  async getSalesDrillDown(
    input: ReportingPeriodInput & {
      eventType?: "ALL" | "INVOICE" | "CREDIT_NOTE";
      search?: string;
      page?: number;
      pageSize?: number;
    }
  ): Promise<SalesDrillDownResult> {
    const period = resolveReportingPeriod(input, { defaultPreset: "today" });
    return fetchSalesDrillDown(this.pool, {
      period,
      eventType: input.eventType,
      search: input.search,
      page: input.page,
      pageSize: input.pageSize,
    });
  }

  async getReceiptsDrillDown(
    input: ReportingPeriodInput & {
      transactionType?: "ALL" | "PAYMENT" | "ENTRY_REVERSAL" | "CASH_REFUND";
      collectionScope?: "ALL" | "SAME_PERIOD" | "PREVIOUS_INVOICE";
      search?: string;
      page?: number;
      pageSize?: number;
    }
  ): Promise<ReceiptsDrillDownResult> {
    const period = resolveReportingPeriod(input, { defaultPreset: "today" });
    return fetchReceiptsDrillDown(this.pool, {
      period,
      transactionType: input.transactionType,
      collectionScope: input.collectionScope,
      search: input.search,
      page: input.page,
      pageSize: input.pageSize,
    });
  }

  async getOutstandingDrillDown(
    input: ReportingPeriodInput & {
      mode?: OutstandingDrillDownMode;
      statusFilter?: "ALL" | "UNPAID" | "PARTIAL";
      search?: string;
      page?: number;
      pageSize?: number;
    }
  ): Promise<OutstandingDrillDownResult> {
    const period = resolveReportingPeriod(input, { defaultPreset: "today" });
    return fetchOutstandingDrillDown(this.pool, {
      period,
      mode: input.mode,
      statusFilter: input.statusFilter,
      search: input.search,
      page: input.page,
      pageSize: input.pageSize,
    });
  }

  async getExpensesDrillDown(
    input: ReportingPeriodInput & {
      category?: string;
      search?: string;
      page?: number;
      pageSize?: number;
    }
  ): Promise<ExpensesDrillDownResult> {
    const period = resolveReportingPeriod(input, { defaultPreset: "today" });
    return fetchExpensesDrillDown(this.pool, {
      period,
      category: input.category,
      search: input.search,
      page: input.page,
      pageSize: input.pageSize,
    });
  }

  async getCashFlowDrillDown(
    input: ReportingPeriodInput & {
      flowDirection?: "ALL" | "INFLOW" | "OUTFLOW";
      search?: string;
      page?: number;
      pageSize?: number;
    }
  ): Promise<CashFlowDrillDownResult> {
    const period = resolveReportingPeriod(input, { defaultPreset: "today" });
    return fetchCashFlowDrillDown(this.pool, {
      period,
      flowDirection: input.flowDirection,
      search: input.search,
      page: input.page,
      pageSize: input.pageSize,
    });
  }

  async getOperationsReport(
    dateFrom?: string,
    dateTo?: string
  ): Promise<OperationsReportSummary> {
    const range = validateDateRange(dateFrom, dateTo);
    return fetchOperationsReport(this.pool, range.dateFrom, range.dateTo);
  }

  async exportGeneralReport(params: {
    type: GeneralReportExportType;
    format: ExportFormat;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
    const range = validateDateRange(params.dateFrom, params.dateTo);

    let payload;
    switch (params.type) {
      case "invoices":
        payload = buildGeneralExportPayload({
          type: "invoices",
          ...range,
          rows: await fetchInvoicesExportRows(this.pool, range.dateFrom, range.dateTo),
        });
        break;
      case "collections":
        payload = buildGeneralExportPayload({
          type: "collections",
          ...range,
          rows: await fetchCollectionsExportRows(this.pool, range.dateFrom, range.dateTo),
        });
        break;
      case "outstanding":
        payload = buildGeneralExportPayload({
          type: "outstanding",
          ...range,
          rows: await fetchOutstandingExportRows(this.pool),
        });
        break;
      case "attendance":
        payload = buildGeneralExportPayload({
          type: "attendance",
          ...range,
          rows: await fetchAttendanceExportRows(this.pool, range.dateFrom, range.dateTo),
        });
        break;
      case "machines":
        payload = buildGeneralExportPayload({
          type: "machines",
          ...range,
          rows: await fetchMachineLogsExportRows(this.pool, range.dateFrom, range.dateTo),
        });
        break;
      case "production":
        payload = buildGeneralExportPayload({
          type: "production",
          ...range,
          rows: await fetchProductionExportRows(this.pool, range.dateFrom, range.dateTo),
        });
        break;
      case "summary": {
        const [financial, operations] = await Promise.all([
          fetchFinancialReport(this.pool, range.dateFrom, range.dateTo),
          fetchOperationsReport(this.pool, range.dateFrom, range.dateTo),
        ]);
        payload = buildGeneralExportPayload({
          type: "summary",
          ...range,
          financial,
          operations,
        });
        break;
      }
    }

    return renderBuffer(params.format, payload);
  }

  async exportPayrollReport(params: {
    format: ExportFormat;
    dateFrom?: string;
    dateTo?: string;
    periodId?: number;
  }): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
    const range = validateDateRange(params.dateFrom, params.dateTo);
    const rows = await fetchPayrollExportRows(
      this.pool,
      range.dateFrom,
      range.dateTo,
      params.periodId
    );
    const payload = buildPayrollExportPayload({
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
      periodId: params.periodId,
      rows,
    });
    return renderBuffer(params.format, payload);
  }
}
