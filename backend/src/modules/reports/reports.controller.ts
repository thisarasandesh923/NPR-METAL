import type { Request, Response } from "express";
import { z } from "zod";
import { ValidationError } from "../../errors/appError.js";
import type { ExportFormat } from "../../utils/exports.js";
import type { GeneralReportExportType } from "./reports.exports.js";
import type { ReportsService } from "./reports.service.js";
import type { Stage17DrillDownTopic } from "./stage17-financial-report.repository.js";

const STAGE17_DRILLDOWN_TOPICS = new Set<Stage17DrillDownTopic>([
  "sales",
  "receipts",
  "pending_bank",
  "outstanding",
  "expenses",
  "cash_flow",
  "worker_advances",
  "salary_payments",
  "refunds",
  "late_entries",
  "cash_custody",
]);

const rangeSchema = z.object({
  preset: z.string().trim().optional(),
  date: z.string().trim().optional(),
  dateFrom: z.string().trim().optional(),
  dateTo: z.string().trim().optional(),
  dateFilterMode: z.enum(["effective", "recorded"]).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const drillDownBaseSchema = rangeSchema.extend({
  search: z.string().trim().max(100).optional(),
});

const salesDrillDownSchema = drillDownBaseSchema.extend({
  eventType: z.enum(["ALL", "INVOICE", "CREDIT_NOTE"]).optional(),
});

const receiptsDrillDownSchema = drillDownBaseSchema.extend({
  transactionType: z
    .enum(["ALL", "PAYMENT", "ENTRY_REVERSAL", "CASH_REFUND"])
    .optional(),
  collectionScope: z
    .enum(["ALL", "SAME_PERIOD", "PREVIOUS_INVOICE"])
    .optional(),
});

const outstandingDrillDownSchema = drillDownBaseSchema.extend({
  mode: z
    .enum(["period_invoices", "overall_current", "historical_as_of"])
    .optional(),
  statusFilter: z.enum(["ALL", "UNPAID", "PARTIAL"]).optional(),
});

const expensesDrillDownSchema = drillDownBaseSchema.extend({
  category: z.string().trim().max(60).optional(),
});

const cashFlowDrillDownSchema = drillDownBaseSchema.extend({
  flowDirection: z.enum(["ALL", "INFLOW", "OUTFLOW"]).optional(),
});

const generalExportQuerySchema = z.object({
  type: z.enum([
    "invoices",
    "collections",
    "outstanding",
    "attendance",
    "machines",
    "production",
    "summary",
  ]),
  format: z.enum(["csv", "xlsx", "pdf"]),
  dateFrom: z.string().trim().optional(),
  dateTo: z.string().trim().optional(),
});

const payrollExportQuerySchema = z.object({
  format: z.enum(["csv", "xlsx", "pdf"]),
  dateFrom: z.string().trim().optional(),
  dateTo: z.string().trim().optional(),
  periodId: z.coerce.number().int().positive().optional(),
});

export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  overview = async (_req: Request, res: Response): Promise<void> => {
    const overview = await this.reportsService.getOverview();
    res.status(200).json({
      success: true,
      data: { overview },
    });
  };

  financial = async (req: Request, res: Response): Promise<void> => {
    const parsed = rangeSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid report date range parameters.");
    }
    const financial = await this.reportsService.getFinancialReport({
      preset: parsed.data.preset,
      date: parsed.data.date,
      dateFrom: parsed.data.dateFrom,
      dateTo: parsed.data.dateTo,
      page: parsed.data.page,
      pageSize: parsed.data.pageSize,
    });
    res.status(200).json({
      success: true,
      data: { financial },
    });
  };

  financialTrends = async (req: Request, res: Response): Promise<void> => {
    const parsed = rangeSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid report date range parameters.");
    }
    const trends = await this.reportsService.getFinancialTrends({
      preset: parsed.data.preset,
      date: parsed.data.date,
      dateFrom: parsed.data.dateFrom,
      dateTo: parsed.data.dateTo,
    });
    res.status(200).json({
      success: true,
      data: { trends },
    });
  };

  stage17Financial = async (req: Request, res: Response): Promise<void> => {
    const parsed = rangeSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid Stage 17 report date range parameters.");
    }
    const report = await this.reportsService.getStage17FinancialReport({
      preset: parsed.data.preset,
      date: parsed.data.date,
      dateFrom: parsed.data.dateFrom,
      dateTo: parsed.data.dateTo,
      dateFilterMode: parsed.data.dateFilterMode,
    });
    res.status(200).json({
      success: true,
      data: { report },
    });
  };

  stage17LifetimeSummary = async (_req: Request, res: Response): Promise<void> => {
    const lifetime = await this.reportsService.getStage17LifetimeSummary();
    res.status(200).json({
      success: true,
      data: { lifetime },
    });
  };

  stage17DrillDown = async (req: Request, res: Response): Promise<void> => {
    const rawTopic = String(req.params.topic ?? "").trim() as Stage17DrillDownTopic;
    if (!STAGE17_DRILLDOWN_TOPICS.has(rawTopic)) {
      throw new ValidationError("Unsupported Stage 17 drill-down topic.");
    }
    const parsed = drillDownBaseSchema
      .extend({
        scope: z.string().trim().optional(),
        method: z.string().trim().optional(),
        mode: z.string().trim().optional(),
      })
      .safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid Stage 17 drill-down parameters.");
    }
    const drillDown = await this.reportsService.getStage17DrillDown(
      rawTopic,
      parsed.data
    );
    res.status(200).json({
      success: true,
      data: { drillDown },
    });
  };

  salesDrillDown = async (req: Request, res: Response): Promise<void> => {
    const parsed = salesDrillDownSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid sales drill-down parameters.");
    }
    const drillDown = await this.reportsService.getSalesDrillDown(parsed.data);
    res.status(200).json({
      success: true,
      data: { drillDown },
    });
  };

  receiptsDrillDown = async (req: Request, res: Response): Promise<void> => {
    const parsed = receiptsDrillDownSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid receipts drill-down parameters.");
    }
    const drillDown = await this.reportsService.getReceiptsDrillDown(parsed.data);
    res.status(200).json({
      success: true,
      data: { drillDown },
    });
  };

  outstandingDrillDown = async (req: Request, res: Response): Promise<void> => {
    const parsed = outstandingDrillDownSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid outstanding drill-down parameters.");
    }
    const drillDown = await this.reportsService.getOutstandingDrillDown(parsed.data);
    res.status(200).json({
      success: true,
      data: { drillDown },
    });
  };

  expensesDrillDown = async (req: Request, res: Response): Promise<void> => {
    const parsed = expensesDrillDownSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid expenses drill-down parameters.");
    }
    const drillDown = await this.reportsService.getExpensesDrillDown(parsed.data);
    res.status(200).json({
      success: true,
      data: { drillDown },
    });
  };

  cashFlowDrillDown = async (req: Request, res: Response): Promise<void> => {
    const parsed = cashFlowDrillDownSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid cash flow drill-down parameters.");
    }
    const drillDown = await this.reportsService.getCashFlowDrillDown(parsed.data);
    res.status(200).json({
      success: true,
      data: { drillDown },
    });
  };

  operations = async (req: Request, res: Response): Promise<void> => {
    const parsed = rangeSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid report date range parameters.");
    }
    const operations = await this.reportsService.getOperationsReport(
      parsed.data.dateFrom,
      parsed.data.dateTo
    );
    res.status(200).json({
      success: true,
      data: { operations },
    });
  };

  exportGeneral = async (req: Request, res: Response): Promise<void> => {
    if (req.query.type === "payroll") {
      throw new ValidationError(
        "Payroll exports must use the dedicated OWNER-only /api/reports/export/payroll endpoint."
      );
    }
    const parsed = generalExportQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Invalid export parameters."
      );
    }
    const result = await this.reportsService.exportGeneralReport({
      type: parsed.data.type as GeneralReportExportType,
      format: parsed.data.format as ExportFormat,
      dateFrom: parsed.data.dateFrom,
      dateTo: parsed.data.dateTo,
    });
    res.setHeader("Content-Type", result.mimeType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${result.filename}"`
    );
    res.status(200).send(result.buffer);
  };

  exportPayroll = async (req: Request, res: Response): Promise<void> => {
    const parsed = payrollExportQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Invalid payroll export parameters."
      );
    }
    const result = await this.reportsService.exportPayrollReport({
      format: parsed.data.format as ExportFormat,
      dateFrom: parsed.data.dateFrom,
      dateTo: parsed.data.dateTo,
      periodId: parsed.data.periodId,
    });
    res.setHeader("Content-Type", result.mimeType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${result.filename}"`
    );
    res.status(200).send(result.buffer);
  };
}
