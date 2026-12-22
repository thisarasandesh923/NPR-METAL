import type { Pool, PoolClient } from "pg";
import {
  addDecimals,
  decimalToCents,
  centsToDecimal,
  subtractDecimals,
  sumDecimals,
} from "./money.js";
import {
  colomboTodayIso,
  daysBetweenInclusive,
  resolveReportingPeriod,
  type DateFilterMode,
  type ReportingPreset,
  type ResolvedReportingPeriod,
} from "./reporting-period.js";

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

export interface Stage17SectionASales {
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
}

export interface Stage17SectionBReceipts {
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
}

export interface Stage17SectionCOutflows {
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
}

export interface Stage17SectionDNetCashFlow {
  totalVerifiedMoneyReceived: string;
  totalExternalOutflows: string;
  netCashFlow: string;
  confirmedPhysicalCashIn: string;
  physicalCashOutflows: string;
  physicalCashFlow: string;
  unverifiedHistoricalOutflows: string;
  disclaimer: string;
}

export interface Stage17SectionELateEntries {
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
}

export interface Stage17SectionFCashAccountability {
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
}

export interface Stage17SectionGCharts {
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
  sectionA: Stage17SectionASales;
  sectionB: Stage17SectionBReceipts;
  sectionC: Stage17SectionCOutflows;
  sectionD: Stage17SectionDNetCashFlow;
  sectionE: Stage17SectionELateEntries;
  sectionF: Stage17SectionFCashAccountability;
  sectionG: Stage17SectionGCharts;
}

export interface Stage17DrillDownResultDto {
  topic: Stage17DrillDownTopic;
  dateFilterMode: DateFilterMode;
  page: number;
  pageSize: number;
  totalCount: number;
  reconcilingTotal: string;
  secondaryTotal?: string;
  attributionRevisionWatermark: number;
  items: Array<Record<string, unknown>>;
}

function getEffectiveDateExpr(
  mode: DateFilterMode,
  effectiveSql: string,
  recordedSql: string
): string {
  return mode === "recorded" ? recordedSql : effectiveSql;
}

const LATEST_ATTR_CTE = `
WITH latest_attr AS (
  SELECT DISTINCT ON (fea.entity_type, fea.entity_id)
    fea.entity_type,
    fea.entity_id,
    fea.revision,
    fea.attribution_status,
    fea.effective_business_date,
    fea.effective_secondary_date,
    fea.effective_payment_method,
    fea.effective_external_reference,
    fea.effective_custody_status,
    fea.effective_custody_user_id
  FROM public.financial_event_attributions fea
  ORDER BY fea.entity_type, fea.entity_id, fea.revision DESC
)
`;

export async function fetchStage17FinancialReport(
  poolArg: Pool,
  period: ResolvedReportingPeriod,
  dateFilterMode: DateFilterMode = "effective"
): Promise<Stage17FinancialReportDto> {
  const client: PoolClient = await poolArg.connect();
  try {
    await client.query(
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"
    );

    const dFrom = period.dateFrom;
    const dTo = period.dateTo;
    const asOfDate = period.asOfDate;

    const invDateExpr = getEffectiveDateExpr(
      dateFilterMode,
      "COALESCE(la_i.effective_business_date, i.recorded_sale_date, (i.issued_at AT TIME ZONE 'Asia/Colombo')::date)",
      "(i.issued_at AT TIME ZONE 'Asia/Colombo')::date"
    );
    const cnDateExpr = getEffectiveDateExpr(
      dateFilterMode,
      "COALESCE(la_cn.effective_business_date, cn.effective_credit_date, (cn.created_at AT TIME ZONE 'Asia/Colombo')::date)",
      "(cn.created_at AT TIME ZONE 'Asia/Colombo')::date"
    );
    const payDateExpr = getEffectiveDateExpr(
      dateFilterMode,
      "COALESCE(la_p.effective_business_date, p.recorded_payment_date, (p.created_at AT TIME ZONE 'Asia/Colombo')::date)",
      "(p.created_at AT TIME ZONE 'Asia/Colombo')::date"
    );
    const adjDateExpr = getEffectiveDateExpr(
      dateFilterMode,
      "COALESCE(la_pa.effective_business_date, pa.actual_effective_date, (pa.created_at AT TIME ZONE 'Asia/Colombo')::date)",
      "(pa.created_at AT TIME ZONE 'Asia/Colombo')::date"
    );
    const expPaidExpr = getEffectiveDateExpr(
      dateFilterMode,
      "COALESCE(la_oe.effective_business_date, oe.actual_paid_date, oe.expense_date)",
      "(oe.created_at AT TIME ZONE 'Asia/Colombo')::date"
    );
    const expOccExpr =
      "COALESCE(la_oe.effective_secondary_date, oe.expense_occurrence_date, oe.expense_date)";
    const advDateExpr = getEffectiveDateExpr(
      dateFilterMode,
      "COALESCE(la_wa.effective_business_date, wa.advance_date)",
      "(wa.created_at AT TIME ZONE 'Asia/Colombo')::date"
    );
    const salDateExpr = getEffectiveDateExpr(
      dateFilterMode,
      "COALESCE(la_sp.effective_business_date, sp.actual_paid_date, sp.payment_date)",
      "(sp.created_at AT TIME ZONE 'Asia/Colombo')::date"
    );

    // Watermark
    const wmRes = await client.query<{ max_id: string }>(
      `SELECT COALESCE(MAX(id), 0)::text AS max_id FROM public.financial_event_attributions`
    );
    const attributionRevisionWatermark = Number(wmRes.rows[0]?.max_id ?? 0);

    // 1. Sales & Credit Notes
    const salesRes = await client.query<{
      gross_sales: string;
      inv_count: number;
      delayed_count: number;
      delayed_total: string;
    }>(
      `${LATEST_ATTR_CTE}
       SELECT
         COALESCE(SUM(i.grand_total) FILTER (
           WHERE ($1::date IS NULL OR ${invDateExpr} >= $1::date)
             AND ($2::date IS NULL OR ${invDateExpr} <= $2::date)
         ), 0)::numeric(14,2)::text AS gross_sales,
         COUNT(*) FILTER (
           WHERE ($1::date IS NULL OR ${invDateExpr} >= $1::date)
             AND ($2::date IS NULL OR ${invDateExpr} <= $2::date)
         )::int AS inv_count,
         COUNT(*) FILTER (
           WHERE ($1::date IS NULL OR (i.issued_at AT TIME ZONE 'Asia/Colombo')::date >= $1::date)
             AND ($2::date IS NULL OR (i.issued_at AT TIME ZONE 'Asia/Colombo')::date <= $2::date)
             AND COALESCE(la_i.effective_business_date, i.recorded_sale_date, (i.issued_at AT TIME ZONE 'Asia/Colombo')::date)
                 < (i.issued_at AT TIME ZONE 'Asia/Colombo')::date
         )::int AS delayed_count,
         COALESCE(SUM(i.grand_total) FILTER (
           WHERE ($1::date IS NULL OR (i.issued_at AT TIME ZONE 'Asia/Colombo')::date >= $1::date)
             AND ($2::date IS NULL OR (i.issued_at AT TIME ZONE 'Asia/Colombo')::date <= $2::date)
             AND COALESCE(la_i.effective_business_date, i.recorded_sale_date, (i.issued_at AT TIME ZONE 'Asia/Colombo')::date)
                 < (i.issued_at AT TIME ZONE 'Asia/Colombo')::date
         ), 0)::numeric(14,2)::text AS delayed_total
       FROM public.invoices i
       LEFT JOIN latest_attr la_i ON la_i.entity_type = 'INVOICE' AND la_i.entity_id = i.id
       WHERE i.status IN ('ISSUED', 'CANCELLED')`,
      [dFrom, dTo]
    );

    const cnRes = await client.query<{ credit_total: string; cn_count: number }>(
      `${LATEST_ATTR_CTE}
       SELECT
         COALESCE(SUM(cn.credit_amount), 0)::numeric(14,2)::text AS credit_total,
         COUNT(*)::int AS cn_count
       FROM public.credit_notes cn
       LEFT JOIN latest_attr la_cn ON la_cn.entity_type = 'CREDIT_NOTE' AND la_cn.entity_id = cn.id
       WHERE ($1::date IS NULL OR ${cnDateExpr} >= $1::date)
         AND ($2::date IS NULL OR ${cnDateExpr} <= $2::date)`,
      [dFrom, dTo]
    );

    const grossSales = salesRes.rows[0].gross_sales;
    const creditNotesAndCancellations = cnRes.rows[0].credit_total;
    const netSales = subtractDecimals(grossSales, creditNotesAndCancellations);

    // 2. Payments & Adjustments (Section B)
    const payRes = await client.query<{
      gross_receipts: string;
      same_period_collections: string;
      previous_invoice_collections: string;
      confirmed_cash_gross: string;
      verified_bank_gross: string;
      unverified_legacy_cash_gross: string;
      receipt_count: number;
    }>(
      `${LATEST_ATTR_CTE}
       SELECT
         COALESCE(SUM(p.amount), 0)::numeric(14,2)::text AS gross_receipts,
         COALESCE(SUM(p.amount) FILTER (
           WHERE $1::date IS NULL OR ${invDateExpr} >= $1::date
         ), 0)::numeric(14,2)::text AS same_period_collections,
         COALESCE(SUM(p.amount) FILTER (
           WHERE $1::date IS NOT NULL AND ${invDateExpr} < $1::date
         ), 0)::numeric(14,2)::text AS previous_invoice_collections,
         COALESCE(SUM(p.amount) FILTER (
           WHERE COALESCE(la_p.effective_payment_method, p.payment_method) = 'CASH'
             AND (p.payment_date_entry_mode <> 'LEGACY_INFERRED' OR la_p.attribution_status IN ('OWNER_VERIFIED', 'OWNER_CORRECTED'))
             AND COALESCE(la_p.effective_custody_status, p.actual_receiver_status) IN ('RECORDED_USER', 'DESIGNATED_USER')
         ), 0)::numeric(14,2)::text AS confirmed_cash_gross,
         COALESCE(SUM(p.amount) FILTER (
           WHERE COALESCE(la_p.effective_payment_method, p.payment_method) IN ('BANK_DEPOSIT', 'BANK_TRANSFER')
         ), 0)::numeric(14,2)::text AS verified_bank_gross,
         COALESCE(SUM(p.amount) FILTER (
           WHERE COALESCE(la_p.effective_payment_method, p.payment_method) = 'CASH'
             AND NOT (
               (p.payment_date_entry_mode <> 'LEGACY_INFERRED' OR la_p.attribution_status IN ('OWNER_VERIFIED', 'OWNER_CORRECTED'))
               AND COALESCE(la_p.effective_custody_status, p.actual_receiver_status) IN ('RECORDED_USER', 'DESIGNATED_USER')
             )
         ), 0)::numeric(14,2)::text AS unverified_legacy_cash_gross,
         COUNT(*)::int AS receipt_count
       FROM public.payments p
       JOIN public.invoices i ON i.id = p.invoice_id
       LEFT JOIN latest_attr la_p ON la_p.entity_type = 'PAYMENT' AND la_p.entity_id = p.id
       LEFT JOIN latest_attr la_i ON la_i.entity_type = 'INVOICE' AND la_i.entity_id = i.id
       WHERE ($1::date IS NULL OR ${payDateExpr} >= $1::date)
         AND ($2::date IS NULL OR ${payDateExpr} <= $2::date)`,
      [dFrom, dTo]
    );

    const adjRes = await client.query<{
      entry_reversals: string;
      entry_rev_same_period: string;
      entry_rev_prev_inv: string;
      entry_rev_confirmed_cash: string;
      entry_rev_bank: string;
      entry_rev_legacy_cash: string;
      cash_refunds: string;
      cash_refunds_cash_only: string;
    }>(
      `${LATEST_ATTR_CTE}
       SELECT
         COALESCE(SUM(pa.adjustment_amount) FILTER (WHERE pa.adjustment_type = 'ENTRY_REVERSAL'), 0)::numeric(14,2)::text AS entry_reversals,
         COALESCE(SUM(pa.adjustment_amount) FILTER (
           WHERE pa.adjustment_type = 'ENTRY_REVERSAL' AND ($1::date IS NULL OR ${invDateExpr} >= $1::date)
         ), 0)::numeric(14,2)::text AS entry_rev_same_period,
         COALESCE(SUM(pa.adjustment_amount) FILTER (
           WHERE pa.adjustment_type = 'ENTRY_REVERSAL' AND $1::date IS NOT NULL AND ${invDateExpr} < $1::date
         ), 0)::numeric(14,2)::text AS entry_rev_prev_inv,
         COALESCE(SUM(pa.adjustment_amount) FILTER (
           WHERE pa.adjustment_type = 'ENTRY_REVERSAL'
             AND COALESCE(la_p.effective_payment_method, p.payment_method) = 'CASH'
             AND (p.payment_date_entry_mode <> 'LEGACY_INFERRED' OR la_p.attribution_status IN ('OWNER_VERIFIED', 'OWNER_CORRECTED'))
             AND COALESCE(la_p.effective_custody_status, p.actual_receiver_status) IN ('RECORDED_USER', 'DESIGNATED_USER')
         ), 0)::numeric(14,2)::text AS entry_rev_confirmed_cash,
         COALESCE(SUM(pa.adjustment_amount) FILTER (
           WHERE pa.adjustment_type = 'ENTRY_REVERSAL'
             AND COALESCE(la_p.effective_payment_method, p.payment_method) IN ('BANK_DEPOSIT', 'BANK_TRANSFER')
         ), 0)::numeric(14,2)::text AS entry_rev_bank,
         COALESCE(SUM(pa.adjustment_amount) FILTER (
           WHERE pa.adjustment_type = 'ENTRY_REVERSAL'
             AND COALESCE(la_p.effective_payment_method, p.payment_method) = 'CASH'
             AND NOT (
               (p.payment_date_entry_mode <> 'LEGACY_INFERRED' OR la_p.attribution_status IN ('OWNER_VERIFIED', 'OWNER_CORRECTED'))
               AND COALESCE(la_p.effective_custody_status, p.actual_receiver_status) IN ('RECORDED_USER', 'DESIGNATED_USER')
             )
         ), 0)::numeric(14,2)::text AS entry_rev_legacy_cash,
         COALESCE(SUM(pa.adjustment_amount) FILTER (WHERE pa.adjustment_type = 'CASH_REFUND'), 0)::numeric(14,2)::text AS cash_refunds,
         COALESCE(SUM(pa.adjustment_amount) FILTER (
           WHERE pa.adjustment_type = 'CASH_REFUND'
             AND COALESCE(la_pa.effective_payment_method, pa.refund_method, 'CASH') = 'CASH'
         ), 0)::numeric(14,2)::text AS cash_refunds_cash_only
       FROM public.payment_adjustments pa
       JOIN public.payments p ON p.id = pa.payment_id
       JOIN public.invoices i ON i.id = p.invoice_id
       LEFT JOIN latest_attr la_pa ON la_pa.entity_type = 'PAYMENT_ADJUSTMENT' AND la_pa.entity_id = pa.id
       LEFT JOIN latest_attr la_p ON la_p.entity_type = 'PAYMENT' AND la_p.entity_id = p.id
       LEFT JOIN latest_attr la_i ON la_i.entity_type = 'INVOICE' AND la_i.entity_id = i.id
       WHERE ($1::date IS NULL OR ${adjDateExpr} >= $1::date)
         AND ($2::date IS NULL OR ${adjDateExpr} <= $2::date)`,
      [dFrom, dTo]
    );

    const pendingBankRes = await client.query<{ total: string; cnt: number }>(
      `SELECT
         COALESCE(SUM(payment_amount), 0)::numeric(14,2)::text AS total,
         COUNT(*)::int AS cnt
       FROM public.payment_intents
       WHERE status = 'READY'
         AND bank_verification_status = 'PENDING_BANK_VERIFICATION'
         AND ($1::date IS NULL OR COALESCE(actual_payment_date, (created_at AT TIME ZONE 'Asia/Colombo')::date) >= $1::date)
         AND ($2::date IS NULL OR COALESCE(actual_payment_date, (created_at AT TIME ZONE 'Asia/Colombo')::date) <= $2::date)`,
      [dFrom, dTo]
    );

    const pRow = payRes.rows[0];
    const aRow = adjRes.rows[0];
    const samePeriodCollections = subtractDecimals(pRow.same_period_collections, aRow.entry_rev_same_period);
    const previousInvoiceCollections = subtractDecimals(pRow.previous_invoice_collections, aRow.entry_rev_prev_inv);
    const totalVerifiedMoneyReceived = subtractDecimals(pRow.gross_receipts, aRow.entry_reversals);
    const confirmedPhysicalCash = subtractDecimals(pRow.confirmed_cash_gross, aRow.entry_rev_confirmed_cash);
    const verifiedBankCollections = subtractDecimals(pRow.verified_bank_gross, aRow.entry_rev_bank);
    const unverifiedLegacyCash = subtractDecimals(pRow.unverified_legacy_cash_gross, aRow.entry_rev_legacy_cash);

    // 3. Outstanding (Period Invoices, Overall Current, Historical As-Of)
    const periodOutRes = await client.query<{ total: string; cnt: number }>(
      `${LATEST_ATTR_CTE}
       SELECT
         COALESCE(SUM(GREATEST(ilv.balance_due, 0)), 0)::numeric(14,2)::text AS total,
         COUNT(*) FILTER (WHERE ilv.balance_due > 0.00)::int AS cnt
       FROM public.invoice_ledger_view ilv
       JOIN public.invoices i ON i.id = ilv.invoice_id
       LEFT JOIN latest_attr la_i ON la_i.entity_type = 'INVOICE' AND la_i.entity_id = i.id
       WHERE ilv.invoice_status = 'ISSUED'
         AND ilv.balance_due > 0.00
         AND ($1::date IS NULL OR ${invDateExpr} >= $1::date)
         AND ($2::date IS NULL OR ${invDateExpr} <= $2::date)`,
      [dFrom, dTo]
    );

    const overallOutRes = await client.query<{
      overall_outstanding: string;
      overall_open_count: number;
      refund_liabilities: string;
      refund_liability_count: number;
    }>(
      `SELECT
         COALESCE(SUM(GREATEST(balance_due, 0)) FILTER (WHERE invoice_status = 'ISSUED'), 0)::numeric(14,2)::text AS overall_outstanding,
         COUNT(*) FILTER (WHERE invoice_status = 'ISSUED' AND balance_due > 0.00)::int AS overall_open_count,
         COALESCE(SUM(refund_due_to_customer), 0)::numeric(14,2)::text AS refund_liabilities,
         COUNT(*) FILTER (WHERE refund_due_to_customer > 0.00)::int AS refund_liability_count
       FROM public.invoice_ledger_view`
    );

    const asOfRes = await client.query<{
      as_of_outstanding: string;
      as_of_open_count: number;
      as_of_refund_liabilities: string;
      unbacked_cancelled_count: number;
    }>(
      `${LATEST_ATTR_CTE},
       cn AS (
         SELECT cn.invoice_id, COALESCE(SUM(cn.credit_amount), 0) AS credit_total
         FROM public.credit_notes cn
         LEFT JOIN latest_attr la_cn ON la_cn.entity_type = 'CREDIT_NOTE' AND la_cn.entity_id = cn.id
         WHERE COALESCE(la_cn.effective_business_date, cn.effective_credit_date, (cn.created_at AT TIME ZONE 'Asia/Colombo')::date) <= $1::date
         GROUP BY cn.invoice_id
       ),
       pay AS (
         SELECT p.invoice_id, COALESCE(SUM(p.amount), 0) AS gross_paid
         FROM public.payments p
         LEFT JOIN latest_attr la_p ON la_p.entity_type = 'PAYMENT' AND la_p.entity_id = p.id
         WHERE COALESCE(la_p.effective_business_date, p.recorded_payment_date, (p.created_at AT TIME ZONE 'Asia/Colombo')::date) <= $1::date
         GROUP BY p.invoice_id
       ),
       adj AS (
         SELECT p.invoice_id, COALESCE(SUM(pa.adjustment_amount), 0) AS adj_total
         FROM public.payment_adjustments pa
         JOIN public.payments p ON p.id = pa.payment_id
         LEFT JOIN latest_attr la_pa ON la_pa.entity_type = 'PAYMENT_ADJUSTMENT' AND la_pa.entity_id = pa.id
         WHERE COALESCE(la_pa.effective_business_date, pa.actual_effective_date, (pa.created_at AT TIME ZONE 'Asia/Colombo')::date) <= $1::date
         GROUP BY p.invoice_id
       ),
       cn_all AS (
         SELECT invoice_id, COUNT(*)::int AS cnt FROM public.credit_notes GROUP BY invoice_id
       ),
       per_inv AS (
         SELECT i.id, i.status,
           (i.grand_total - COALESCE(cn.credit_total, 0) - (COALESCE(pay.gross_paid, 0) - COALESCE(adj.adj_total, 0))) AS signed_bal,
           COALESCE(cn_all.cnt, 0) AS total_cn
         FROM public.invoices i
         LEFT JOIN latest_attr la_i ON la_i.entity_type = 'INVOICE' AND la_i.entity_id = i.id
         LEFT JOIN cn ON cn.invoice_id = i.id
         LEFT JOIN pay ON pay.invoice_id = i.id
         LEFT JOIN adj ON adj.invoice_id = i.id
         LEFT JOIN cn_all ON cn_all.invoice_id = i.id
         WHERE i.status IN ('ISSUED', 'CANCELLED')
           AND COALESCE(la_i.effective_business_date, i.recorded_sale_date, (i.issued_at AT TIME ZONE 'Asia/Colombo')::date) <= $1::date
       )
       SELECT
         COALESCE(SUM(GREATEST(signed_bal, 0)) FILTER (WHERE status = 'ISSUED'), 0)::numeric(14,2)::text AS as_of_outstanding,
         COUNT(*) FILTER (WHERE status = 'ISSUED' AND signed_bal > 0.00)::int AS as_of_open_count,
         COALESCE(SUM(ABS(LEAST(signed_bal, 0))), 0)::numeric(14,2)::text AS as_of_refund_liabilities,
         COUNT(*) FILTER (WHERE status = 'CANCELLED' AND total_cn = 0)::int AS unbacked_cancelled_count
       FROM per_inv`,
      [asOfDate]
    );
    const asOfRow = asOfRes.rows[0];
    const asOfAvailable = Number(asOfRow.unbacked_cancelled_count) === 0;

    // 4. Section C: Expenses, Worker Advances, Salary Payments, Refunds
    const expRes = await client.query<{
      same_period: string;
      prior_settled: string;
      total_exp: string;
      confirmed_cash_exp: string;
      legacy_unverified_exp: string;
    }>(
      `${LATEST_ATTR_CTE},
       oea_sum AS (
         SELECT original_expense_id, COALESCE(SUM(adjustment_amount), 0) AS adj_amt
         FROM public.operational_expense_adjustments
         GROUP BY original_expense_id
       ),
       eff_exp AS (
         SELECT
           oe.id,
           oe.paid_from_custody,
           GREATEST(0, oe.amount - COALESCE(oea_sum.adj_amt, 0)) AS eff_amt,
           ${expPaidExpr} AS paid_d,
           ${expOccExpr} AS occ_d
         FROM public.operational_expenses oe
         LEFT JOIN latest_attr la_oe ON la_oe.entity_type = 'OPERATIONAL_EXPENSE' AND la_oe.entity_id = oe.id
         LEFT JOIN oea_sum ON oea_sum.original_expense_id = oe.id
       )
       SELECT
         COALESCE(SUM(eff_amt) FILTER (WHERE $1::date IS NULL OR occ_d >= $1::date), 0)::numeric(14,2)::text AS same_period,
         COALESCE(SUM(eff_amt) FILTER (WHERE $1::date IS NOT NULL AND occ_d < $1::date), 0)::numeric(14,2)::text AS prior_settled,
         COALESCE(SUM(eff_amt), 0)::numeric(14,2)::text AS total_exp,
         COALESCE(SUM(eff_amt) FILTER (WHERE paid_from_custody IN ('CASHIER_DRAWER', 'OWNER_SAFE')), 0)::numeric(14,2)::text AS confirmed_cash_exp,
         COALESCE(SUM(eff_amt) FILTER (WHERE paid_from_custody = 'LEGACY_UNVERIFIED'), 0)::numeric(14,2)::text AS legacy_unverified_exp
       FROM eff_exp
       WHERE ($1::date IS NULL OR paid_d >= $1::date)
         AND ($2::date IS NULL OR paid_d <= $2::date)`,
      [dFrom, dTo]
    );

    const expCatRes = await client.query<{
      category: string;
      total_amount: string;
      entry_count: number;
    }>(
      `${LATEST_ATTR_CTE},
       oea_sum AS (
         SELECT original_expense_id, COALESCE(SUM(adjustment_amount), 0) AS adj_amt
         FROM public.operational_expense_adjustments
         GROUP BY original_expense_id
       ),
       eff_exp AS (
         SELECT
           oe.category,
           GREATEST(0, oe.amount - COALESCE(oea_sum.adj_amt, 0)) AS eff_amt,
           ${expPaidExpr} AS paid_d
         FROM public.operational_expenses oe
         LEFT JOIN latest_attr la_oe ON la_oe.entity_type = 'OPERATIONAL_EXPENSE' AND la_oe.entity_id = oe.id
         LEFT JOIN oea_sum ON oea_sum.original_expense_id = oe.id
       )
       SELECT category, SUM(eff_amt)::numeric(14,2)::text AS total_amount, COUNT(*) FILTER (WHERE eff_amt > 0)::int AS entry_count
       FROM eff_exp
       WHERE ($1::date IS NULL OR paid_d >= $1::date)
         AND ($2::date IS NULL OR paid_d <= $2::date)
       GROUP BY category
       HAVING SUM(eff_amt) > 0
       ORDER BY SUM(eff_amt) DESC`,
      [dFrom, dTo]
    );

    const advRes = await client.query<{
      total: string;
      confirmed_cash_adv: string;
      legacy_unverified_adv: string;
    }>(
      `${LATEST_ATTR_CTE},
       waa_sum AS (
         SELECT worker_advance_id, COALESCE(SUM(adjustment_delta), 0) AS adj_amt
         FROM public.worker_advance_adjustments
         GROUP BY worker_advance_id
       )
       SELECT
         COALESCE(SUM(GREATEST(0, wa.amount + COALESCE(waa_sum.adj_amt, 0))), 0)::numeric(14,2)::text AS total,
         COALESCE(SUM(GREATEST(0, wa.amount + COALESCE(waa_sum.adj_amt, 0))) FILTER (WHERE wa.paid_from_custody IN ('CASHIER_DRAWER', 'OWNER_SAFE')), 0)::numeric(14,2)::text AS confirmed_cash_adv,
         COALESCE(SUM(GREATEST(0, wa.amount + COALESCE(waa_sum.adj_amt, 0))) FILTER (WHERE wa.paid_from_custody = 'LEGACY_UNVERIFIED'), 0)::numeric(14,2)::text AS legacy_unverified_adv
       FROM public.worker_advances wa
       LEFT JOIN latest_attr la_wa ON la_wa.entity_type = 'WORKER_ADVANCE' AND la_wa.entity_id = wa.id
       LEFT JOIN waa_sum ON waa_sum.worker_advance_id = wa.id
       WHERE ($1::date IS NULL OR ${advDateExpr} >= $1::date)
         AND ($2::date IS NULL OR ${advDateExpr} <= $2::date)`,
      [dFrom, dTo]
    );

    const salRes = await client.query<{
      total: string;
      confirmed_cash_sal: string;
      legacy_unverified_sal: string;
    }>(
      `${LATEST_ATTR_CTE}
       SELECT
         COALESCE(SUM(sp.amount), 0)::numeric(14,2)::text AS total,
         COALESCE(SUM(sp.amount) FILTER (WHERE COALESCE(la_sp.effective_payment_method, sp.payment_method) = 'CASH' AND sp.paid_from_custody IN ('CASHIER_DRAWER', 'OWNER_SAFE')), 0)::numeric(14,2)::text AS confirmed_cash_sal,
         COALESCE(SUM(sp.amount) FILTER (WHERE sp.paid_from_custody = 'LEGACY_UNVERIFIED'), 0)::numeric(14,2)::text AS legacy_unverified_sal
       FROM public.salary_payments sp
       LEFT JOIN latest_attr la_sp ON la_sp.entity_type = 'SALARY_PAYMENT' AND la_sp.entity_id = sp.id
       WHERE ($1::date IS NULL OR ${salDateExpr} >= $1::date)
         AND ($2::date IS NULL OR ${salDateExpr} <= $2::date)`,
      [dFrom, dTo]
    );

    const unpaidPayRes = await client.query<{ total: string }>(
      `SELECT COALESCE(SUM(GREATEST(pe.net_payable - COALESCE(paid.paid_amt, 0), 0)), 0)::numeric(14,2)::text AS total
       FROM public.payroll_entries pe
       JOIN public.payroll_periods pp ON pp.id = pe.payroll_period_id
       LEFT JOIN (
         SELECT payroll_entry_id, SUM(amount) AS paid_amt
         FROM public.salary_payments
         GROUP BY payroll_entry_id
       ) paid ON paid.payroll_entry_id = pe.id
       WHERE pp.status = 'APPROVED'`
    );

    const expRow = expRes.rows[0];
    const operationalExpensesTotal = expRow.total_exp;
    const workerAdvancesPaid = advRes.rows[0].total;
    const salaryPaymentsPaid = salRes.rows[0].total;
    const customerRefundsPaid = aRow.cash_refunds;
    const totalExternalOutflows = sumDecimals([
      operationalExpensesTotal,
      workerAdvancesPaid,
      salaryPaymentsPaid,
      customerRefundsPaid,
    ]);
    const netCashFlow = subtractDecimals(totalVerifiedMoneyReceived, totalExternalOutflows);
    const physicalCashOutflows = sumDecimals([
      expRow.confirmed_cash_exp,
      advRes.rows[0].confirmed_cash_adv,
      salRes.rows[0].confirmed_cash_sal,
      aRow.cash_refunds_cash_only,
    ]);
    const physicalCashFlow = subtractDecimals(confirmedPhysicalCash, physicalCashOutflows);
    const unverifiedHistoricalOutflows = sumDecimals([
      expRow.legacy_unverified_exp,
      advRes.rows[0].legacy_unverified_adv,
      salRes.rows[0].legacy_unverified_sal,
    ]);

    // 5. Section E: Historical & Late Entry Monitoring
    const lateRes = await client.query<{
      entity_type: string;
      entity_id: string;
      reference_number: string;
      actual_business_date: string;
      recorded_at: string;
      days_delayed: number;
      reason_code: string | null;
      entered_by: string;
      verification_status: string;
      amount: string;
    }>(
      `${LATEST_ATTR_CTE},
       late_all AS (
         SELECT 'INVOICE'::text AS entity_type, i.id AS entity_id, i.invoice_number::text AS reference_number,
           COALESCE(la_i.effective_business_date, i.recorded_sale_date, (i.issued_at AT TIME ZONE 'Asia/Colombo')::date) AS actual_d,
           i.issued_at AS recorded_at,
           ((i.issued_at AT TIME ZONE 'Asia/Colombo')::date - COALESCE(la_i.effective_business_date, i.recorded_sale_date, (i.issued_at AT TIME ZONE 'Asia/Colombo')::date))::int AS days_delayed,
           i.late_entry_reason_code::text AS reason_code,
           u.full_name::text AS entered_by,
           COALESCE(la_i.attribution_status, i.sale_date_entry_mode)::text AS verification_status,
           i.grand_total::numeric(14,2)::text AS amount
         FROM public.invoices i
         JOIN public.users u ON u.id = i.issued_by_user_id
         LEFT JOIN latest_attr la_i ON la_i.entity_type = 'INVOICE' AND la_i.entity_id = i.id
         WHERE i.status IN ('ISSUED', 'CANCELLED')

         UNION ALL
         SELECT 'PAYMENT', p.id, p.receipt_number::text,
           COALESCE(la_p.effective_business_date, p.recorded_payment_date, (p.created_at AT TIME ZONE 'Asia/Colombo')::date),
           p.created_at,
           ((p.created_at AT TIME ZONE 'Asia/Colombo')::date - COALESCE(la_p.effective_business_date, p.recorded_payment_date, (p.created_at AT TIME ZONE 'Asia/Colombo')::date))::int,
           p.late_entry_reason_code::text,
           u.full_name::text,
           COALESCE(la_p.attribution_status, p.payment_date_entry_mode)::text,
           p.amount::numeric(14,2)::text
         FROM public.payments p
         JOIN public.users u ON u.id = p.cashier_user_id
         LEFT JOIN latest_attr la_p ON la_p.entity_type = 'PAYMENT' AND la_p.entity_id = p.id

         UNION ALL
         SELECT 'OPERATIONAL_EXPENSE', oe.id, oe.expense_number::text,
           COALESCE(la_oe.effective_business_date, oe.actual_paid_date, oe.expense_date),
           oe.created_at,
           ((oe.created_at AT TIME ZONE 'Asia/Colombo')::date - COALESCE(la_oe.effective_business_date, oe.actual_paid_date, oe.expense_date))::int,
           oe.late_entry_reason_code::text,
           u.full_name::text,
           COALESCE(la_oe.attribution_status, oe.date_entry_mode)::text,
           oe.amount::numeric(14,2)::text
         FROM public.operational_expenses oe
         JOIN public.users u ON u.id = oe.recorded_by_owner_id
         LEFT JOIN latest_attr la_oe ON la_oe.entity_type = 'OPERATIONAL_EXPENSE' AND la_oe.entity_id = oe.id

         UNION ALL
         SELECT 'WORKER_ADVANCE', wa.id, ('ADV-' || wa.id::text),
           COALESCE(la_wa.effective_business_date, wa.advance_date),
           wa.created_at,
           ((wa.created_at AT TIME ZONE 'Asia/Colombo')::date - COALESCE(la_wa.effective_business_date, wa.advance_date))::int,
           wa.late_entry_reason_code::text,
           u.full_name::text,
           COALESCE(la_wa.attribution_status, wa.date_entry_mode)::text,
           wa.amount::numeric(14,2)::text
         FROM public.worker_advances wa
         JOIN public.users u ON u.id = wa.authorized_by_owner_id
         LEFT JOIN latest_attr la_wa ON la_wa.entity_type = 'WORKER_ADVANCE' AND la_wa.entity_id = wa.id

         UNION ALL
         SELECT 'SALARY_PAYMENT', sp.id, sp.salary_receipt_number::text,
           COALESCE(la_sp.effective_business_date, sp.actual_paid_date, sp.payment_date),
           sp.created_at,
           ((sp.created_at AT TIME ZONE 'Asia/Colombo')::date - COALESCE(la_sp.effective_business_date, sp.actual_paid_date, sp.payment_date))::int,
           sp.late_entry_reason_code::text,
           u.full_name::text,
           COALESCE(la_sp.attribution_status, sp.date_entry_mode)::text,
           sp.amount::numeric(14,2)::text
         FROM public.salary_payments sp
         JOIN public.users u ON u.id = sp.paid_by_owner_id
         LEFT JOIN latest_attr la_sp ON la_sp.entity_type = 'SALARY_PAYMENT' AND la_sp.entity_id = sp.id

         UNION ALL
         SELECT 'PAYMENT_ADJUSTMENT', pa.id, ('PADJ-' || pa.id::text),
           COALESCE(la_pa.effective_business_date, pa.actual_effective_date, (pa.created_at AT TIME ZONE 'Asia/Colombo')::date),
           pa.created_at,
           ((pa.created_at AT TIME ZONE 'Asia/Colombo')::date - COALESCE(la_pa.effective_business_date, pa.actual_effective_date, (pa.created_at AT TIME ZONE 'Asia/Colombo')::date))::int,
           pa.late_entry_reason_code::text,
           u.full_name::text,
           COALESCE(la_pa.attribution_status, pa.date_entry_mode)::text,
           pa.adjustment_amount::numeric(14,2)::text
         FROM public.payment_adjustments pa
         JOIN public.users u ON u.id = pa.performed_by_user_id
         LEFT JOIN latest_attr la_pa ON la_pa.entity_type = 'PAYMENT_ADJUSTMENT' AND la_pa.entity_id = pa.id
         WHERE pa.adjustment_type = 'CASH_REFUND'
       )
       SELECT
         entity_type,
         entity_id::text,
         reference_number,
         actual_d::text AS actual_business_date,
         recorded_at::text,
         days_delayed,
         reason_code,
         entered_by,
         verification_status,
         amount
       FROM late_all
       WHERE days_delayed > 0
         AND (
           ($1::date IS NULL AND $2::date IS NULL)
           OR (actual_d >= $1::date AND actual_d <= $2::date)
           OR ((recorded_at AT TIME ZONE 'Asia/Colombo')::date >= $1::date AND (recorded_at AT TIME ZONE 'Asia/Colombo')::date <= $2::date)
         )
       ORDER BY recorded_at DESC
       LIMIT 100`,
      [dFrom, dTo]
    );

    const lateByType = new Map<string, { count: number; cents: bigint }>();
    for (const r of lateRes.rows) {
      const cur = lateByType.get(r.entity_type) ?? { count: 0, cents: 0n };
      cur.count += 1;
      cur.cents += decimalToCents(r.amount);
      lateByType.set(r.entity_type, cur);
    }

    // 6. Section F: Cash Accountability Summary
    const cashAccRes = await client.query<{
      opening_sum: string | null;
      opening_cnt: number;
      handover_sum: string;
      bank_dep_sum: string;
      counted_sum: string | null;
      counted_cnt: number;
      pend_cust_cnt: number;
      pend_cust_amt: string;
    }>(
      `${LATEST_ATTR_CTE},
       mov AS (
         SELECT
           COALESCE(SUM(CASE WHEN movement_type = 'OPENING_FLOAT_VERIFICATION' THEN amount
                             WHEN movement_type = 'MOVEMENT_REVERSAL' AND to_custody_type = 'EXTERNAL_OPENING' THEN -amount
                             ELSE 0 END), 0) AS opening_net,
           COUNT(*) FILTER (WHERE movement_type = 'OPENING_FLOAT_VERIFICATION') AS opening_cnt,
           COALESCE(SUM(CASE WHEN movement_type IN ('OWNER_TO_CASHIER_HANDOVER', 'CASHIER_TO_OWNER_HANDOVER') THEN amount ELSE 0 END), 0) AS handover_sum,
           COALESCE(SUM(CASE WHEN movement_type = 'CASH_BANK_DEPOSIT' THEN amount
                             WHEN movement_type = 'MOVEMENT_REVERSAL' AND from_custody_type = 'OWN_BANK_ACCOUNT' THEN -amount
                             ELSE 0 END), 0) AS bank_dep_sum
         FROM public.cash_custody_movements
         WHERE ($1::date IS NULL OR business_date >= $1::date)
           AND ($2::date IS NULL OR business_date <= $2::date)
       ),
       latest_rec AS (
         SELECT DISTINCT ON (business_date, custody_type, custody_user_id)
           actual_counted_cash
         FROM public.cash_reconciliation_records
         WHERE ($1::date IS NULL OR business_date >= $1::date)
           AND ($2::date IS NULL OR business_date <= $2::date)
         ORDER BY business_date, custody_type, custody_user_id, revision DESC
       ),
       pend_cust AS (
         SELECT COUNT(*)::int AS cnt, COALESCE(SUM(p.amount), 0) AS amt
         FROM public.payments p
         LEFT JOIN latest_attr la_p ON la_p.entity_type = 'PAYMENT' AND la_p.entity_id = p.id
         WHERE COALESCE(la_p.effective_payment_method, p.payment_method) = 'CASH'
           AND COALESCE(la_p.effective_custody_status, p.actual_receiver_status) IN ('PENDING_OWNER_CUSTODY_VERIFICATION', 'UNKNOWN_HISTORICAL', 'LEGACY_UNVERIFIED')
           AND ($1::date IS NULL OR ${payDateExpr} >= $1::date)
           AND ($2::date IS NULL OR ${payDateExpr} <= $2::date)
       )
       SELECT
         CASE WHEN mov.opening_cnt > 0 THEN mov.opening_net::numeric(14,2)::text ELSE NULL END AS opening_sum,
         mov.opening_cnt::int,
         mov.handover_sum::numeric(14,2)::text,
         mov.bank_dep_sum::numeric(14,2)::text,
         CASE WHEN COUNT(lr.actual_counted_cash) > 0 THEN SUM(lr.actual_counted_cash)::numeric(14,2)::text ELSE NULL END AS counted_sum,
         COUNT(lr.actual_counted_cash)::int AS counted_cnt,
         pend_cust.cnt AS pend_cust_cnt,
         pend_cust.amt::numeric(14,2)::text AS pend_cust_amt
       FROM mov, pend_cust
       LEFT JOIN latest_rec lr ON true
       GROUP BY mov.opening_cnt, mov.opening_net, mov.handover_sum, mov.bank_dep_sum, pend_cust.cnt, pend_cust.amt`,
      [dFrom, dTo]
    );
    const caRow = cashAccRes.rows[0];
    const caReasons: string[] = [];
    if (caRow.opening_sum === null) caReasons.push("MISSING_OPENING_FLOAT");
    if (Number(caRow.pend_cust_cnt) > 0) caReasons.push("PENDING_CUSTODY_VERIFICATION");
    if (caRow.counted_sum === null) caReasons.push("MISSING_PHYSICAL_COUNT");
    if (
      decimalToCents(unverifiedHistoricalOutflows) > 0n ||
      decimalToCents(unverifiedLegacyCash) > 0n
    ) {
      caReasons.push("INCOMPLETE_HISTORICAL_CASH_COVERAGE");
    }
    const expectedClosingCash =
      caRow.opening_sum !== null
        ? subtractDecimals(
            addDecimals(caRow.opening_sum, physicalCashFlow),
            caRow.bank_dep_sum
          )
        : null;
    const varianceAmount =
      expectedClosingCash !== null && caRow.counted_sum !== null
        ? subtractDecimals(caRow.counted_sum, expectedClosingCash)
        : null;

    // 7. Section G: Daily series (capped cleanly via calendar spine when <= 366 days, else active dates)
    const useSpine =
      !period.isAllTime &&
      dFrom !== null &&
      dTo !== null &&
      daysBetweenInclusive(dFrom, dTo) <= 366;

    const spineCte = useSpine
      ? `dates AS (SELECT gs::date AS d FROM generate_series($1::date, $2::date, '1 day'::interval) gs)`
      : `dates AS (
           SELECT DISTINCT d FROM (
             SELECT ${invDateExpr} AS d FROM public.invoices i LEFT JOIN latest_attr la_i ON la_i.entity_type = 'INVOICE' AND la_i.entity_id = i.id WHERE i.status IN ('ISSUED','CANCELLED')
             UNION SELECT ${payDateExpr} AS d FROM public.payments p LEFT JOIN latest_attr la_p ON la_p.entity_type = 'PAYMENT' AND la_p.entity_id = p.id
             UNION SELECT ${expPaidExpr} AS d FROM public.operational_expenses oe LEFT JOIN latest_attr la_oe ON la_oe.entity_type = 'OPERATIONAL_EXPENSE' AND la_oe.entity_id = oe.id
             UNION SELECT ${advDateExpr} AS d FROM public.worker_advances wa LEFT JOIN latest_attr la_wa ON la_wa.entity_type = 'WORKER_ADVANCE' AND la_wa.entity_id = wa.id
             UNION SELECT ${salDateExpr} AS d FROM public.salary_payments sp LEFT JOIN latest_attr la_sp ON la_sp.entity_type = 'SALARY_PAYMENT' AND la_sp.entity_id = sp.id
           ) x
           WHERE d IS NOT NULL
             AND ($1::date IS NULL OR d >= $1::date)
             AND ($2::date IS NULL OR d <= $2::date)
         )`;

    const dailyRes = await client.query<{
      d: string;
      gross_sales: string;
      credit_notes: string;
      confirmed_cash: string;
      verified_bank: string;
      total_received: string;
      external_outflows: string;
    }>(
      `${LATEST_ATTR_CTE},
       ${spineCte},
       d_sales AS (
         SELECT ${invDateExpr} AS d, COALESCE(SUM(i.grand_total), 0) AS amt
         FROM public.invoices i LEFT JOIN latest_attr la_i ON la_i.entity_type='INVOICE' AND la_i.entity_id=i.id
         WHERE i.status IN ('ISSUED','CANCELLED')
         GROUP BY 1
       ),
       d_cn AS (
         SELECT ${cnDateExpr} AS d, COALESCE(SUM(cn.credit_amount), 0) AS amt
         FROM public.credit_notes cn LEFT JOIN latest_attr la_cn ON la_cn.entity_type='CREDIT_NOTE' AND la_cn.entity_id=cn.id
         GROUP BY 1
       ),
       d_pay AS (
         SELECT ${payDateExpr} AS d,
           COALESCE(SUM(p.amount) FILTER (WHERE COALESCE(la_p.effective_payment_method, p.payment_method)='CASH' AND (p.payment_date_entry_mode<>'LEGACY_INFERRED' OR la_p.attribution_status IN ('OWNER_VERIFIED','OWNER_CORRECTED')) AND COALESCE(la_p.effective_custody_status, p.actual_receiver_status) IN ('RECORDED_USER','DESIGNATED_USER')), 0) AS cash_amt,
           COALESCE(SUM(p.amount) FILTER (WHERE COALESCE(la_p.effective_payment_method, p.payment_method) IN ('BANK_DEPOSIT','BANK_TRANSFER')), 0) AS bank_amt,
           COALESCE(SUM(p.amount), 0) AS total_amt
         FROM public.payments p LEFT JOIN latest_attr la_p ON la_p.entity_type='PAYMENT' AND la_p.entity_id=p.id
         GROUP BY 1
       ),
       d_adj AS (
         SELECT ${adjDateExpr} AS d,
           COALESCE(SUM(pa.adjustment_amount) FILTER (WHERE pa.adjustment_type='ENTRY_REVERSAL'), 0) AS rev_amt,
           COALESCE(SUM(pa.adjustment_amount) FILTER (WHERE pa.adjustment_type='CASH_REFUND'), 0) AS ref_amt
         FROM public.payment_adjustments pa LEFT JOIN latest_attr la_pa ON la_pa.entity_type='PAYMENT_ADJUSTMENT' AND la_pa.entity_id=pa.id
         GROUP BY 1
       ),
       oea_sum AS (
         SELECT original_expense_id, COALESCE(SUM(adjustment_amount), 0) AS adj_amt FROM public.operational_expense_adjustments GROUP BY original_expense_id
       ),
       d_exp AS (
         SELECT ${expPaidExpr} AS d, COALESCE(SUM(GREATEST(0, oe.amount - COALESCE(oea_sum.adj_amt, 0))), 0) AS amt
         FROM public.operational_expenses oe
         LEFT JOIN latest_attr la_oe ON la_oe.entity_type='OPERATIONAL_EXPENSE' AND la_oe.entity_id=oe.id
         LEFT JOIN oea_sum ON oea_sum.original_expense_id=oe.id
         GROUP BY 1
       ),
       waa_sum AS (
         SELECT worker_advance_id, COALESCE(SUM(adjustment_delta), 0) AS adj_amt FROM public.worker_advance_adjustments GROUP BY worker_advance_id
       ),
       d_adv AS (
         SELECT ${advDateExpr} AS d, COALESCE(SUM(GREATEST(0, wa.amount + COALESCE(waa_sum.adj_amt, 0))), 0) AS amt
         FROM public.worker_advances wa
         LEFT JOIN latest_attr la_wa ON la_wa.entity_type='WORKER_ADVANCE' AND la_wa.entity_id=wa.id
         LEFT JOIN waa_sum ON waa_sum.worker_advance_id=wa.id
         GROUP BY 1
       ),
       d_sal AS (
         SELECT ${salDateExpr} AS d, COALESCE(SUM(sp.amount), 0) AS amt
         FROM public.salary_payments sp LEFT JOIN latest_attr la_sp ON la_sp.entity_type='SALARY_PAYMENT' AND la_sp.entity_id=sp.id
         GROUP BY 1
       )
       SELECT
         dt.d::text AS d,
         COALESCE(s.amt, 0)::numeric(14,2)::text AS gross_sales,
         COALESCE(c.amt, 0)::numeric(14,2)::text AS credit_notes,
         COALESCE(p.cash_amt, 0)::numeric(14,2)::text AS confirmed_cash,
         COALESCE(p.bank_amt, 0)::numeric(14,2)::text AS verified_bank,
         (COALESCE(p.total_amt, 0) - COALESCE(a.rev_amt, 0))::numeric(14,2)::text AS total_received,
         (COALESCE(e.amt, 0) + COALESCE(av.amt, 0) + COALESCE(sl.amt, 0) + COALESCE(a.ref_amt, 0))::numeric(14,2)::text AS external_outflows
       FROM dates dt
       LEFT JOIN d_sales s ON s.d = dt.d
       LEFT JOIN d_cn c ON c.d = dt.d
       LEFT JOIN d_pay p ON p.d = dt.d
       LEFT JOIN d_adj a ON a.d = dt.d
       LEFT JOIN d_exp e ON e.d = dt.d
       LEFT JOIN d_adv av ON av.d = dt.d
       LEFT JOIN d_sal sl ON sl.d = dt.d
       ORDER BY dt.d ASC`,
      [dFrom, dTo]
    );

    const dailySummary = dailyRes.rows.map((r) => {
      const dNetSales = subtractDecimals(r.gross_sales, r.credit_notes);
      const dNetCashFlow = subtractDecimals(r.total_received, r.external_outflows);
      return {
        date: r.d,
        grossSales: r.gross_sales,
        creditNotes: r.credit_notes,
        netSales: dNetSales,
        confirmedCash: r.confirmed_cash,
        verifiedBank: r.verified_bank,
        totalVerifiedReceived: r.total_received,
        externalOutflows: r.external_outflows,
        netCashFlow: dNetCashFlow,
      };
    });

    // Aggregate weekly & monthly summaries from dailySummary using exact BigInt cents
    const weeklyMap = new Map<string, { ns: bigint; rec: bigint; out: bigint; cf: bigint }>();
    const monthlyMap = new Map<string, { ns: bigint; rec: bigint; out: bigint; cf: bigint }>();
    for (const row of dailySummary) {
      const dt = new Date(`${row.date}T00:00:00Z`);
      const dow = dt.getUTCDay();
      const diff = dow === 0 ? -6 : 1 - dow;
      const ws = new Date(dt.getTime() + diff * 86_400_000).toISOString().slice(0, 10);
      const mKey = row.date.slice(0, 7);

      const w = weeklyMap.get(ws) ?? { ns: 0n, rec: 0n, out: 0n, cf: 0n };
      w.ns += decimalToCents(row.netSales);
      w.rec += decimalToCents(row.totalVerifiedReceived);
      w.out += decimalToCents(row.externalOutflows);
      w.cf += decimalToCents(row.netCashFlow);
      weeklyMap.set(ws, w);

      const m = monthlyMap.get(mKey) ?? { ns: 0n, rec: 0n, out: 0n, cf: 0n };
      m.ns += decimalToCents(row.netSales);
      m.rec += decimalToCents(row.totalVerifiedReceived);
      m.out += decimalToCents(row.externalOutflows);
      m.cf += decimalToCents(row.netCashFlow);
      monthlyMap.set(mKey, m);
    }

    const outflowCategoryBreakdown: Stage17SectionGCharts["outflowCategoryBreakdown"] = [
      ...expCatRes.rows.map((c) => ({
        label: c.category,
        amount: c.total_amount,
        group: "EXPENSE" as const,
      })),
      ...(decimalToCents(workerAdvancesPaid) > 0n
        ? [{ label: "WORKER_ADVANCES", amount: workerAdvancesPaid, group: "ADVANCE" as const }]
        : []),
      ...(decimalToCents(salaryPaymentsPaid) > 0n
        ? [{ label: "SALARY_PAYMENTS", amount: salaryPaymentsPaid, group: "SALARY" as const }]
        : []),
      ...(decimalToCents(customerRefundsPaid) > 0n
        ? [{ label: "CUSTOMER_REFUNDS", amount: customerRefundsPaid, group: "REFUND" as const }]
        : []),
    ];

    await client.query("COMMIT");

    return {
      period: {
        preset: period.preset,
        isAllTime: period.isAllTime,
        dateFrom: period.dateFrom,
        dateTo: period.dateTo,
        asOfDate: period.asOfDate,
        timezone: period.timezone,
        dateFilterMode,
      },
      attributionRevisionWatermark,
      sectionA: {
        grossSales,
        creditNotesAndCancellations,
        netSales,
        issuedInvoiceCount: salesRes.rows[0].inv_count,
        creditNoteCount: cnRes.rows[0].cn_count,
        collectedForPeriodSales: samePeriodCollections,
        periodInvoicesCurrentOutstanding: periodOutRes.rows[0].total,
        periodOpenInvoicesCount: periodOutRes.rows[0].cnt,
        overallCurrentOutstanding: overallOutRes.rows[0].overall_outstanding,
        overallOpenInvoicesCount: overallOutRes.rows[0].overall_open_count,
        customerRefundLiabilities: overallOutRes.rows[0].refund_liabilities,
        refundLiabilityInvoicesCount: overallOutRes.rows[0].refund_liability_count,
        historicalAsOfOutstanding: {
          available: asOfAvailable,
          asOfDate: period.asOfDate,
          total: asOfAvailable ? asOfRow.as_of_outstanding : null,
          openInvoicesCount: asOfAvailable ? asOfRow.as_of_open_count : null,
          refundLiabilitiesTotal: asOfAvailable ? asOfRow.as_of_refund_liabilities : null,
          unavailableReason: asOfAvailable
            ? null
            : "Cancelled invoice(s) exist without a credit note.",
        },
        delayedHistoricalSalesRecordedInPeriod: {
          count: salesRes.rows[0].delayed_count,
          totalAmount: salesRes.rows[0].delayed_total,
        },
      },
      sectionB: {
        samePeriodCollections,
        previousInvoiceCollections,
        entryReversals: aRow.entry_reversals,
        grossVerifiedReceipts: pRow.gross_receipts,
        totalVerifiedMoneyReceived,
        confirmedPhysicalCash,
        verifiedBankCollections,
        unverifiedLegacyCash,
        pendingBankVerificationTotal: pendingBankRes.rows[0].total,
        pendingBankVerificationCount: pendingBankRes.rows[0].cnt,
        receiptCount: pRow.receipt_count,
      },
      sectionC: {
        samePeriodOperationalExpenses: expRow.same_period,
        priorOperationalExpensesSettled: expRow.prior_settled,
        operationalExpensesTotal,
        workerAdvancesPaid,
        salaryPaymentsPaid,
        customerRefundsPaid,
        totalExternalOutflows,
        unpaidApprovedPayrollLiability: unpaidPayRes.rows[0].total,
        entryReversalsDisclosure: aRow.entry_reversals,
        categories: expCatRes.rows.map((c) => ({
          category: c.category,
          totalAmount: c.total_amount,
          entryCount: c.entry_count,
        })),
      },
      sectionD: {
        totalVerifiedMoneyReceived,
        totalExternalOutflows,
        netCashFlow,
        confirmedPhysicalCashIn: confirmedPhysicalCash,
        physicalCashOutflows,
        physicalCashFlow,
        unverifiedHistoricalOutflows,
        disclaimer:
          "External business cash & verified bank flow only — NOT accounting profit and NOT physical cash drawer balance. Internal cash handovers and deposits into NPR's own bank accounts do not reduce Net Cash Flow.",
      },
      sectionE: {
        totalLateCount: lateRes.rows.length,
        lateSalesCount: lateByType.get("INVOICE")?.count ?? 0,
        lateSalesTotal: centsToDecimal(lateByType.get("INVOICE")?.cents ?? 0n),
        latePaymentsCount: lateByType.get("PAYMENT")?.count ?? 0,
        latePaymentsTotal: centsToDecimal(lateByType.get("PAYMENT")?.cents ?? 0n),
        lateExpensesCount: lateByType.get("OPERATIONAL_EXPENSE")?.count ?? 0,
        lateExpensesTotal: centsToDecimal(lateByType.get("OPERATIONAL_EXPENSE")?.cents ?? 0n),
        lateAdvancesCount: lateByType.get("WORKER_ADVANCE")?.count ?? 0,
        lateAdvancesTotal: centsToDecimal(lateByType.get("WORKER_ADVANCE")?.cents ?? 0n),
        lateSalariesCount: lateByType.get("SALARY_PAYMENT")?.count ?? 0,
        lateSalariesTotal: centsToDecimal(lateByType.get("SALARY_PAYMENT")?.cents ?? 0n),
        lateRefundsCount: lateByType.get("PAYMENT_ADJUSTMENT")?.count ?? 0,
        lateRefundsTotal: centsToDecimal(lateByType.get("PAYMENT_ADJUSTMENT")?.cents ?? 0n),
        items: lateRes.rows.map((r) => ({
          entityType: r.entity_type,
          entityId: Number(r.entity_id),
          referenceNumber: r.reference_number,
          actualBusinessDate: r.actual_business_date,
          recordedAt: r.recorded_at,
          daysDelayed: Number(r.days_delayed),
          reasonCode: r.reason_code,
          enteredBy: r.entered_by,
          verificationStatus: r.verification_status,
          amount: r.amount,
        })),
      },
      sectionF: {
        status: caReasons.length === 0 ? "COMPLETE" : "INCOMPLETE",
        incompleteReasons: caReasons,
        verifiedOpeningCash: caRow.opening_sum,
        confirmedPhysicalCashReceipts: confirmedPhysicalCash,
        cashOutflows: physicalCashOutflows,
        internalHandovers: caRow.handover_sum,
        cashBankDeposits: caRow.bank_dep_sum,
        expectedClosingCash,
        actualCountedCash: caRow.counted_sum,
        varianceAmount,
        pendingCustodyCount: caRow.pend_cust_cnt,
        pendingCustodyAmount: caRow.pend_cust_amt,
      },
      sectionG: {
        salesVsMoneyReceivedVsOutflows: dailySummary.map((d) => ({
          date: d.date,
          netSales: d.netSales,
          verifiedMoneyReceived: d.totalVerifiedReceived,
          externalOutflows: d.externalOutflows,
        })),
        netCashFlowTrend: dailySummary.map((d) => ({
          date: d.date,
          netCashFlow: d.netCashFlow,
        })),
        outflowCategoryBreakdown,
        periodSalesCollectionSplit: {
          netSales,
          collectedForPeriodSales: samePeriodCollections,
          periodInvoicesOutstanding: periodOutRes.rows[0].total,
        },
        dailySummary,
        weeklySummary: Array.from(weeklyMap.entries()).map(([weekStart, v]) => ({
          weekStart,
          netSales: centsToDecimal(v.ns),
          totalVerifiedReceived: centsToDecimal(v.rec),
          externalOutflows: centsToDecimal(v.out),
          netCashFlow: centsToDecimal(v.cf),
        })),
        monthlySummary: Array.from(monthlyMap.entries()).map(([month, v]) => ({
          month,
          netSales: centsToDecimal(v.ns),
          totalVerifiedReceived: centsToDecimal(v.rec),
          externalOutflows: centsToDecimal(v.out),
          netCashFlow: centsToDecimal(v.cf),
        })),
      },
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function fetchStage17LifetimeSummary(
  poolArg: Pool
): Promise<Stage17LifetimeSummaryDto> {
  const allTimePeriod = resolveReportingPeriod({ preset: "all_time" });
  const report = await fetchStage17FinancialReport(poolArg, allTimePeriod, "effective");

  const statusRes = await poolArg.query<{
    paid_cnt: number;
    partial_cnt: number;
    unpaid_cnt: number;
    cancelled_cnt: number;
    legacy_cnt: number;
    owner_ver_cnt: number;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE ilv.invoice_status = 'ISSUED' AND ilv.balance_due <= 0.00)::int AS paid_cnt,
       COUNT(*) FILTER (WHERE ilv.invoice_status = 'ISSUED' AND ilv.balance_due > 0.00 AND (i.grand_total - ilv.balance_due) > 0.00)::int AS partial_cnt,
       COUNT(*) FILTER (WHERE ilv.invoice_status = 'ISSUED' AND (i.grand_total - ilv.balance_due) <= 0.00)::int AS unpaid_cnt,
       COUNT(*) FILTER (WHERE ilv.invoice_status = 'CANCELLED')::int AS cancelled_cnt,
       (SELECT COUNT(*)::int FROM public.payments WHERE payment_date_entry_mode = 'LEGACY_INFERRED') AS legacy_cnt,
       (SELECT COUNT(DISTINCT (entity_type, entity_id))::int FROM public.financial_event_attributions) AS owner_ver_cnt
     FROM public.invoice_ledger_view ilv
     JOIN public.invoices i ON i.id = ilv.invoice_id`
  );
  const sr = statusRes.rows[0];

  return {
    asOfDate: colomboTodayIso(),
    lifetimeNetSales: report.sectionA.netSales,
    lifetimeGrossSales: report.sectionA.grossSales,
    lifetimeCreditNotes: report.sectionA.creditNotesAndCancellations,
    lifetimeVerifiedMoneyReceived: report.sectionB.totalVerifiedMoneyReceived,
    confirmedPhysicalCash: report.sectionB.confirmedPhysicalCash,
    verifiedBankCollections: report.sectionB.verifiedBankCollections,
    unverifiedLegacyCash: report.sectionB.unverifiedLegacyCash,
    pendingBankVerificationTotal: report.sectionB.pendingBankVerificationTotal,
    overallCurrentOutstanding: report.sectionA.overallCurrentOutstanding,
    customerRefundLiabilities: report.sectionA.customerRefundLiabilities,
    lifetimeExpensesPaid: report.sectionC.operationalExpensesTotal,
    lifetimeAdvancesPaid: report.sectionC.workerAdvancesPaid,
    lifetimeSalariesPaid: report.sectionC.salaryPaymentsPaid,
    lifetimeRefundsPaid: report.sectionC.customerRefundsPaid,
    lifetimeExternalOutflows: report.sectionC.totalExternalOutflows,
    lifetimeNetCashFlow: report.sectionD.netCashFlow,
    invoiceCountsByStatus: {
      PAID: sr.paid_cnt,
      PARTIALLY_PAID: sr.partial_cnt,
      UNPAID: sr.unpaid_cnt,
      CANCELLED: sr.cancelled_cnt,
    },
    coverageDisclosure: {
      legacyInferredCount: sr.legacy_cnt,
      ownerVerifiedCount: sr.owner_ver_cnt,
      pendingBankCount: report.sectionB.pendingBankVerificationCount,
      pendingCustodyCount: report.sectionF.pendingCustodyCount,
    },
  };
}

export async function fetchStage17DrillDown(
  pool: Pool,
  topic: Stage17DrillDownTopic,
  params: {
    period: ResolvedReportingPeriod;
    dateFilterMode: DateFilterMode;
    scope?: string;
    method?: string;
    mode?: string;
    search?: string;
    page: number;
    pageSize: number;
  }
): Promise<Stage17DrillDownResultDto> {
  const { period, dateFilterMode, page, pageSize } = params;
  const dFrom = period.dateFrom;
  const dTo = period.dateTo;
  const offset = (page - 1) * pageSize;
  const searchPattern = params.search?.trim() ? `%${params.search.trim()}%` : null;

  const invDateExpr = getEffectiveDateExpr(
    dateFilterMode,
    "COALESCE(la_i.effective_business_date, i.recorded_sale_date, (i.issued_at AT TIME ZONE 'Asia/Colombo')::date)",
    "(i.issued_at AT TIME ZONE 'Asia/Colombo')::date"
  );
  const cnDateExpr = getEffectiveDateExpr(
    dateFilterMode,
    "COALESCE(la_cn.effective_business_date, cn.effective_credit_date, (cn.created_at AT TIME ZONE 'Asia/Colombo')::date)",
    "(cn.created_at AT TIME ZONE 'Asia/Colombo')::date"
  );
  const payDateExpr = getEffectiveDateExpr(
    dateFilterMode,
    "COALESCE(la_p.effective_business_date, p.recorded_payment_date, (p.created_at AT TIME ZONE 'Asia/Colombo')::date)",
    "(p.created_at AT TIME ZONE 'Asia/Colombo')::date"
  );
  const adjDateExpr = getEffectiveDateExpr(
    dateFilterMode,
    "COALESCE(la_pa.effective_business_date, pa.actual_effective_date, (pa.created_at AT TIME ZONE 'Asia/Colombo')::date)",
    "(pa.created_at AT TIME ZONE 'Asia/Colombo')::date"
  );
  const expPaidExpr = getEffectiveDateExpr(
    dateFilterMode,
    "COALESCE(la_oe.effective_business_date, oe.actual_paid_date, oe.expense_date)",
    "(oe.created_at AT TIME ZONE 'Asia/Colombo')::date"
  );
  const advDateExpr = getEffectiveDateExpr(
    dateFilterMode,
    "COALESCE(la_wa.effective_business_date, wa.advance_date)",
    "(wa.created_at AT TIME ZONE 'Asia/Colombo')::date"
  );
  const salDateExpr = getEffectiveDateExpr(
    dateFilterMode,
    "COALESCE(la_sp.effective_business_date, sp.actual_paid_date, sp.payment_date)",
    "(sp.created_at AT TIME ZONE 'Asia/Colombo')::date"
  );

  let baseCte = "";
  let selectOrder = "business_date DESC, entity_id DESC";
  const categoryFilterParam =
    topic === "expenses" && params.method?.trim() ? params.method.trim() : null;
  const args: unknown[] = [dFrom, dTo, searchPattern];

  if (topic === "sales") {
    const mode = params.mode ?? "ALL";
    if (mode === "gross_sales") {
      baseCte = `${LATEST_ATTR_CTE}, rows AS (
        SELECT 'INVOICE'::text AS record_type, i.id AS entity_id, i.invoice_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name, ${invDateExpr}::text AS business_date,
          i.issued_at::text AS recorded_at, i.status::text AS status,
          COALESCE(la_i.attribution_status, i.sale_date_entry_mode)::text AS provenance,
          i.grand_total::numeric(14,2) AS signed_amount
        FROM public.invoices i LEFT JOIN latest_attr la_i ON la_i.entity_type='INVOICE' AND la_i.entity_id=i.id
        WHERE i.status IN ('ISSUED','CANCELLED')
          AND ($1::date IS NULL OR ${invDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${invDateExpr} <= $2::date)
      )`;
    } else if (mode === "credits") {
      baseCte = `${LATEST_ATTR_CTE}, rows AS (
        SELECT 'CREDIT_NOTE'::text AS record_type, cn.id AS entity_id, cn.credit_note_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name, ${cnDateExpr}::text AS business_date,
          cn.created_at::text AS recorded_at, 'CREDIT_NOTE'::text AS status,
          COALESCE(la_cn.attribution_status, 'ISSUED')::text AS provenance,
          -cn.credit_amount::numeric(14,2) AS signed_amount
        FROM public.credit_notes cn
        JOIN public.invoices i ON i.id = cn.invoice_id
        LEFT JOIN latest_attr la_cn ON la_cn.entity_type='CREDIT_NOTE' AND la_cn.entity_id=cn.id
        WHERE ($1::date IS NULL OR ${cnDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${cnDateExpr} <= $2::date)
      )`;
    } else if (
      mode === "status_PAID" ||
      mode === "status_PARTIALLY_PAID" ||
      mode === "status_UNPAID" ||
      mode === "status_CANCELLED"
    ) {
      const statusCond =
        mode === "status_PAID"
          ? "ilv.invoice_status = 'ISSUED' AND ilv.balance_due <= 0.00"
          : mode === "status_PARTIALLY_PAID"
            ? "ilv.invoice_status = 'ISSUED' AND ilv.balance_due > 0.00 AND (i.grand_total - ilv.balance_due) > 0.00"
            : mode === "status_UNPAID"
              ? "ilv.invoice_status = 'ISSUED' AND (i.grand_total - ilv.balance_due) <= 0.00"
              : "ilv.invoice_status = 'CANCELLED'";
      baseCte = `${LATEST_ATTR_CTE}, rows AS (
        SELECT 'INVOICE'::text AS record_type, i.id AS entity_id, i.invoice_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name, ${invDateExpr}::text AS business_date,
          i.issued_at::text AS recorded_at, ilv.invoice_status::text AS status,
          COALESCE(la_i.attribution_status, i.sale_date_entry_mode)::text AS provenance,
          i.grand_total::numeric(14,2) AS signed_amount
        FROM public.invoice_ledger_view ilv
        JOIN public.invoices i ON i.id = ilv.invoice_id
        LEFT JOIN latest_attr la_i ON la_i.entity_type='INVOICE' AND la_i.entity_id=i.id
        WHERE (${statusCond})
          AND ($1::date IS NULL OR TRUE) AND ($2::date IS NULL OR TRUE)
      )`;
    } else {
      baseCte = `${LATEST_ATTR_CTE}, rows AS (
        SELECT 'INVOICE'::text AS record_type, i.id AS entity_id, i.invoice_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name, ${invDateExpr}::text AS business_date,
          i.issued_at::text AS recorded_at, i.status::text AS status,
          COALESCE(la_i.attribution_status, i.sale_date_entry_mode)::text AS provenance,
          i.grand_total::numeric(14,2) AS signed_amount
        FROM public.invoices i LEFT JOIN latest_attr la_i ON la_i.entity_type='INVOICE' AND la_i.entity_id=i.id
        WHERE i.status IN ('ISSUED','CANCELLED')
          AND ($1::date IS NULL OR ${invDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${invDateExpr} <= $2::date)
        UNION ALL
        SELECT 'CREDIT_NOTE', cn.id, cn.credit_note_number::text, i.customer_name_snapshot::text,
          ${cnDateExpr}::text, cn.created_at::text, 'CREDIT_NOTE',
          COALESCE(la_cn.attribution_status, 'ISSUED')::text,
          -cn.credit_amount::numeric(14,2)
        FROM public.credit_notes cn
        JOIN public.invoices i ON i.id = cn.invoice_id
        LEFT JOIN latest_attr la_cn ON la_cn.entity_type='CREDIT_NOTE' AND la_cn.entity_id=cn.id
        WHERE ($1::date IS NULL OR ${cnDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${cnDateExpr} <= $2::date)
      )`;
    }
  } else if (topic === "receipts") {
    const scopeFilter =
      params.scope === "SAME_PERIOD"
        ? "AND ($1::date IS NULL OR inv_d >= $1::date)"
        : params.scope === "PREVIOUS_INVOICE"
          ? "AND ($1::date IS NOT NULL AND inv_d < $1::date)"
          : "";
    const methodFilter =
      params.method === "CASH"
        ? "AND method = 'CASH'"
        : params.method === "CONFIRMED_CASH"
          ? "AND method = 'CASH' AND status IN ('RECORDED_USER', 'DESIGNATED_USER')"
          : params.method === "LEGACY_UNVERIFIED_CASH"
            ? "AND method = 'CASH' AND status IN ('LEGACY_UNVERIFIED', 'UNKNOWN_HISTORICAL', 'PENDING_OWNER_CUSTODY_VERIFICATION')"
            : params.method === "BANK"
              ? "AND method IN ('BANK_DEPOSIT', 'BANK_TRANSFER')"
              : "";
    const reversalFilter =
      params.mode === "entry_reversals"
        ? "AND record_type = 'ENTRY_REVERSAL'"
        : "";
    baseCte = `${LATEST_ATTR_CTE}, raw_rows AS (
      SELECT 'PAYMENT'::text AS record_type, p.id AS entity_id, p.receipt_number::text AS reference_number,
        i.customer_name_snapshot::text AS party_name, ${payDateExpr}::text AS business_date,
        p.created_at::text AS recorded_at,
        COALESCE(la_p.effective_custody_status, p.actual_receiver_status)::text AS status,
        COALESCE(la_p.attribution_status, p.payment_date_entry_mode)::text AS provenance,
        COALESCE(la_p.effective_payment_method, p.payment_method)::text AS method,
        ${invDateExpr} AS inv_d,
        p.amount::numeric(14,2) AS signed_amount
      FROM public.payments p
      JOIN public.invoices i ON i.id = p.invoice_id
      LEFT JOIN latest_attr la_p ON la_p.entity_type='PAYMENT' AND la_p.entity_id=p.id
      LEFT JOIN latest_attr la_i ON la_i.entity_type='INVOICE' AND la_i.entity_id=i.id
      WHERE ($1::date IS NULL OR ${payDateExpr} >= $1::date)
        AND ($2::date IS NULL OR ${payDateExpr} <= $2::date)
      UNION ALL
      SELECT 'ENTRY_REVERSAL', pa.id, ('PADJ-' || pa.id::text), i.customer_name_snapshot::text,
        ${adjDateExpr}::text, pa.created_at::text, 'ENTRY_REVERSAL',
        COALESCE(la_pa.attribution_status, pa.date_entry_mode)::text,
        COALESCE(la_p.effective_payment_method, p.payment_method)::text,
        ${invDateExpr} AS inv_d,
        -pa.adjustment_amount::numeric(14,2)
      FROM public.payment_adjustments pa
      JOIN public.payments p ON p.id = pa.payment_id
      JOIN public.invoices i ON i.id = p.invoice_id
      LEFT JOIN latest_attr la_pa ON la_pa.entity_type='PAYMENT_ADJUSTMENT' AND la_pa.entity_id=pa.id
      LEFT JOIN latest_attr la_p ON la_p.entity_type='PAYMENT' AND la_p.entity_id=p.id
      LEFT JOIN latest_attr la_i ON la_i.entity_type='INVOICE' AND la_i.entity_id=i.id
      WHERE pa.adjustment_type = 'ENTRY_REVERSAL'
        AND ($1::date IS NULL OR ${adjDateExpr} >= $1::date)
        AND ($2::date IS NULL OR ${adjDateExpr} <= $2::date)
    ), rows AS (
      SELECT record_type, entity_id, reference_number, party_name, business_date, recorded_at, status, provenance, method, signed_amount
      FROM raw_rows
      WHERE 1=1 ${scopeFilter} ${methodFilter} ${reversalFilter}
    )`;
  } else if (topic === "pending_bank") {
    const pDateExpr = getEffectiveDateExpr(
      dateFilterMode,
      "COALESCE(pi.actual_payment_date, (pi.created_at AT TIME ZONE 'Asia/Colombo')::date)",
      "(pi.created_at AT TIME ZONE 'Asia/Colombo')::date"
    );
    const periodGuard =
      params.mode === "all_pending"
        ? "AND ($1::date IS NULL OR TRUE) AND ($2::date IS NULL OR TRUE)"
        : `AND ($1::date IS NULL OR ${pDateExpr} >= $1::date) AND ($2::date IS NULL OR ${pDateExpr} <= $2::date)`;
    baseCte = `WITH rows AS (
      SELECT 'PENDING_BANK'::text AS record_type, pi.id AS entity_id,
        COALESCE(pi.external_reference, 'PINT-' || pi.id::text)::text AS reference_number,
        c.name::text AS party_name, ${pDateExpr}::text AS business_date,
        pi.created_at::text AS recorded_at,
        (pi.payment_method || ' · ' || pi.bank_verification_status)::text AS status,
        pi.payment_date_entry_mode::text AS provenance,
        pi.payment_amount::numeric(14,2) AS signed_amount
      FROM public.payment_intents pi
      JOIN public.customers c ON c.id = pi.customer_id
      WHERE pi.status = 'READY'
        AND pi.bank_verification_status = 'PENDING_BANK_VERIFICATION'
        ${periodGuard}
    )`;
  } else if (topic === "outstanding") {
    const mode = params.mode ?? "period_invoices";
    if (mode === "as_of_date") {
      baseCte = `${LATEST_ATTR_CTE},
        cn AS (
          SELECT cn.invoice_id, COALESCE(SUM(cn.credit_amount), 0) AS credit_total
          FROM public.credit_notes cn
          LEFT JOIN latest_attr la_cn ON la_cn.entity_type = 'CREDIT_NOTE' AND la_cn.entity_id = cn.id
          WHERE COALESCE(la_cn.effective_business_date, cn.effective_credit_date, (cn.created_at AT TIME ZONE 'Asia/Colombo')::date) <= COALESCE($2::date, (NOW() AT TIME ZONE 'Asia/Colombo')::date)
          GROUP BY cn.invoice_id
        ),
        pay AS (
          SELECT p.invoice_id, COALESCE(SUM(p.amount), 0) AS gross_paid
          FROM public.payments p
          LEFT JOIN latest_attr la_p ON la_p.entity_type = 'PAYMENT' AND la_p.entity_id = p.id
          WHERE COALESCE(la_p.effective_business_date, p.recorded_payment_date, (p.created_at AT TIME ZONE 'Asia/Colombo')::date) <= COALESCE($2::date, (NOW() AT TIME ZONE 'Asia/Colombo')::date)
          GROUP BY p.invoice_id
        ),
        adj AS (
          SELECT p.invoice_id, COALESCE(SUM(pa.adjustment_amount), 0) AS adj_total
          FROM public.payment_adjustments pa
          JOIN public.payments p ON p.id = pa.payment_id
          LEFT JOIN latest_attr la_pa ON la_pa.entity_type = 'PAYMENT_ADJUSTMENT' AND la_pa.entity_id = pa.id
          WHERE COALESCE(la_pa.effective_business_date, pa.actual_effective_date, (pa.created_at AT TIME ZONE 'Asia/Colombo')::date) <= COALESCE($2::date, (NOW() AT TIME ZONE 'Asia/Colombo')::date)
          GROUP BY p.invoice_id
        ),
        per_inv AS (
          SELECT i.id, i.invoice_number, i.customer_name_snapshot, i.issued_at, i.sale_date_entry_mode,
            ${invDateExpr} AS inv_bdate, la_i.attribution_status,
            (i.grand_total - COALESCE(cn.credit_total, 0) - (COALESCE(pay.gross_paid, 0) - COALESCE(adj.adj_total, 0))) AS signed_bal
          FROM public.invoices i
          LEFT JOIN latest_attr la_i ON la_i.entity_type = 'INVOICE' AND la_i.entity_id = i.id
          LEFT JOIN cn ON cn.invoice_id = i.id
          LEFT JOIN pay ON pay.invoice_id = i.id
          LEFT JOIN adj ON adj.invoice_id = i.id
          WHERE i.status = 'ISSUED'
            AND ($1::date IS NULL OR TRUE)
            AND COALESCE(la_i.effective_business_date, i.recorded_sale_date, (i.issued_at AT TIME ZONE 'Asia/Colombo')::date) <= COALESCE($2::date, (NOW() AT TIME ZONE 'Asia/Colombo')::date)
        ),
        rows AS (
          SELECT 'AS_OF_OUTSTANDING'::text AS record_type, id AS entity_id, invoice_number::text AS reference_number,
            customer_name_snapshot::text AS party_name, inv_bdate::text AS business_date,
            issued_at::text AS recorded_at, 'AS_OF_OPEN'::text AS status,
            COALESCE(attribution_status, sale_date_entry_mode)::text AS provenance,
            signed_bal::numeric(14,2) AS signed_amount
          FROM per_inv
          WHERE signed_bal > 0.00
        )`;
    } else if (mode === "refund_liabilities") {
      baseCte = `${LATEST_ATTR_CTE}, rows AS (
        SELECT 'REFUND_LIABILITY'::text AS record_type, i.id AS entity_id, i.invoice_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name, ${invDateExpr}::text AS business_date,
          i.issued_at::text AS recorded_at, 'REFUND_DUE'::text AS status,
          COALESCE(la_i.attribution_status, i.sale_date_entry_mode)::text AS provenance,
          ilv.refund_due_to_customer::numeric(14,2) AS signed_amount
        FROM public.invoice_ledger_view ilv
        JOIN public.invoices i ON i.id = ilv.invoice_id
        LEFT JOIN latest_attr la_i ON la_i.entity_type='INVOICE' AND la_i.entity_id=i.id
        WHERE ilv.invoice_status = 'ISSUED' AND ilv.refund_due_to_customer > 0.00
          AND ($1::date IS NULL OR TRUE) AND ($2::date IS NULL OR TRUE)
      )`;
    } else {
      const modeFilter =
        mode === "overall_current"
          ? "AND ($1::date IS NULL OR TRUE) AND ($2::date IS NULL OR TRUE)"
          : "AND ($1::date IS NULL OR " + invDateExpr + " >= $1::date) AND ($2::date IS NULL OR " + invDateExpr + " <= $2::date)";
      baseCte = `${LATEST_ATTR_CTE}, rows AS (
        SELECT 'OUTSTANDING_INVOICE'::text AS record_type, i.id AS entity_id, i.invoice_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name, ${invDateExpr}::text AS business_date,
          i.issued_at::text AS recorded_at, ilv.invoice_status::text AS status,
          COALESCE(la_i.attribution_status, i.sale_date_entry_mode)::text AS provenance,
          GREATEST(ilv.balance_due, 0)::numeric(14,2) AS signed_amount
        FROM public.invoice_ledger_view ilv
        JOIN public.invoices i ON i.id = ilv.invoice_id
        LEFT JOIN latest_attr la_i ON la_i.entity_type='INVOICE' AND la_i.entity_id=i.id
        WHERE ilv.invoice_status = 'ISSUED' AND ilv.balance_due > 0.00 ${modeFilter}
      )`;
    }
  } else if (topic === "expenses") {
    const expOccExpr =
      "COALESCE(la_oe.effective_occurrence_date, oe.expense_date)";
    const expScopeFilter =
      params.mode === "same_period"
        ? `AND ($1::date IS NULL OR ${expOccExpr} >= $1::date) AND ($2::date IS NULL OR ${expOccExpr} <= $2::date)`
        : params.mode === "prior_settled"
          ? `AND ($1::date IS NOT NULL AND ${expOccExpr} < $1::date)`
          : "";
    const catFilter = categoryFilterParam ? "AND oe.category = $4" : "";
    if (categoryFilterParam) {
      args.push(categoryFilterParam);
    }
    baseCte = `${LATEST_ATTR_CTE},
      oea_sum AS (SELECT original_expense_id, COALESCE(SUM(adjustment_amount), 0) AS adj_amt FROM public.operational_expense_adjustments GROUP BY original_expense_id),
      rows AS (
      SELECT oe.category::text AS record_type, oe.id AS entity_id, oe.expense_number::text AS reference_number,
        oe.description::text AS party_name, ${expPaidExpr}::text AS business_date,
        oe.created_at::text AS recorded_at, oe.paid_from_custody::text AS status,
        COALESCE(la_oe.attribution_status, oe.date_entry_mode)::text AS provenance,
        GREATEST(0, oe.amount - COALESCE(oea_sum.adj_amt, 0))::numeric(14,2) AS signed_amount
      FROM public.operational_expenses oe
      LEFT JOIN latest_attr la_oe ON la_oe.entity_type='OPERATIONAL_EXPENSE' AND la_oe.entity_id=oe.id
      LEFT JOIN oea_sum ON oea_sum.original_expense_id = oe.id
      WHERE ($1::date IS NULL OR ${expPaidExpr} >= $1::date)
        AND ($2::date IS NULL OR ${expPaidExpr} <= $2::date)
        ${expScopeFilter} ${catFilter}
    )`;
  } else if (topic === "worker_advances") {
    baseCte = `${LATEST_ATTR_CTE},
      waa_sum AS (SELECT worker_advance_id, COALESCE(SUM(adjustment_delta), 0) AS adj_amt FROM public.worker_advance_adjustments GROUP BY worker_advance_id),
      rows AS (
      SELECT 'WORKER_ADVANCE'::text AS record_type, wa.id AS entity_id, ('ADV-' || wa.id::text) AS reference_number,
        w.full_name::text AS party_name, ${advDateExpr}::text AS business_date,
        wa.created_at::text AS recorded_at, 'PAID'::text AS status,
        COALESCE(la_wa.attribution_status, wa.date_entry_mode)::text AS provenance,
        GREATEST(0, wa.amount + COALESCE(waa_sum.adj_amt, 0))::numeric(14,2) AS signed_amount
      FROM public.worker_advances wa
      JOIN public.workers w ON w.id = wa.worker_id
      LEFT JOIN latest_attr la_wa ON la_wa.entity_type='WORKER_ADVANCE' AND la_wa.entity_id=wa.id
      LEFT JOIN waa_sum ON waa_sum.worker_advance_id = wa.id
      WHERE ($1::date IS NULL OR ${advDateExpr} >= $1::date)
        AND ($2::date IS NULL OR ${advDateExpr} <= $2::date)
    )`;
  } else if (topic === "salary_payments") {
    if (params.mode === "unpaid_liability") {
      baseCte = `WITH paid_per_entry AS (
        SELECT payroll_entry_id, COALESCE(SUM(amount), 0) AS paid_amt
        FROM public.salary_payments
        GROUP BY payroll_entry_id
      ), rows AS (
        SELECT 'UNPAID_PAYROLL'::text AS record_type, pe.id AS entity_id,
          ('PAY-' || pp.id::text || '-' || pe.id::text) AS reference_number,
          w.full_name::text AS party_name, pp.end_date::text AS business_date,
          pe.created_at::text AS recorded_at, pp.status::text AS status,
          'APPROVED_UNPAID'::text AS provenance,
          GREATEST(0, pe.net_payable - COALESCE(ppe.paid_amt, 0))::numeric(14,2) AS signed_amount
        FROM public.payroll_entries pe
        JOIN public.payroll_periods pp ON pp.id = pe.payroll_period_id
        JOIN public.workers w ON w.id = pe.worker_id
        LEFT JOIN paid_per_entry ppe ON ppe.payroll_entry_id = pe.id
        WHERE pp.status = 'APPROVED'
          AND GREATEST(0, pe.net_payable - COALESCE(ppe.paid_amt, 0)) > 0
          AND ($1::date IS NULL OR TRUE) AND ($2::date IS NULL OR TRUE)
      )`;
    } else {
      baseCte = `${LATEST_ATTR_CTE}, rows AS (
        SELECT 'SALARY_PAYMENT'::text AS record_type, sp.id AS entity_id, sp.salary_receipt_number::text AS reference_number,
          w.full_name::text AS party_name, ${salDateExpr}::text AS business_date,
          sp.created_at::text AS recorded_at, sp.payment_method::text AS status,
          COALESCE(la_sp.attribution_status, sp.date_entry_mode)::text AS provenance,
          sp.amount::numeric(14,2) AS signed_amount
        FROM public.salary_payments sp
        JOIN public.payroll_entries pe ON pe.id = sp.payroll_entry_id
        JOIN public.workers w ON w.id = pe.worker_id
        LEFT JOIN latest_attr la_sp ON la_sp.entity_type='SALARY_PAYMENT' AND la_sp.entity_id=sp.id
        WHERE ($1::date IS NULL OR ${salDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${salDateExpr} <= $2::date)
      )`;
    }
  } else if (topic === "refunds") {
    baseCte = `${LATEST_ATTR_CTE}, rows AS (
      SELECT 'CASH_REFUND'::text AS record_type, pa.id AS entity_id, ('PADJ-' || pa.id::text) AS reference_number,
        i.customer_name_snapshot::text AS party_name, ${adjDateExpr}::text AS business_date,
        pa.created_at::text AS recorded_at, COALESCE(la_pa.effective_payment_method, pa.refund_method, 'CASH')::text AS status,
        COALESCE(la_pa.attribution_status, pa.date_entry_mode)::text AS provenance,
        pa.adjustment_amount::numeric(14,2) AS signed_amount
      FROM public.payment_adjustments pa
      JOIN public.payments p ON p.id = pa.payment_id
      JOIN public.invoices i ON i.id = p.invoice_id
      LEFT JOIN latest_attr la_pa ON la_pa.entity_type='PAYMENT_ADJUSTMENT' AND la_pa.entity_id=pa.id
      WHERE pa.adjustment_type = 'CASH_REFUND'
        AND ($1::date IS NULL OR ${adjDateExpr} >= $1::date)
        AND ($2::date IS NULL OR ${adjDateExpr} <= $2::date)
    )`;
  } else if (topic === "late_entries") {
    const lMode = params.mode ?? "ALL";
    const parts: string[] = [];
    if (lMode === "ALL" || lMode === "delayed_sales") {
      parts.push(`
        SELECT 'DELAYED_SALE'::text AS record_type, i.id AS entity_id, i.invoice_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name,
          ${invDateExpr}::text AS business_date,
          i.issued_at::text AS recorded_at,
          COALESCE(i.late_entry_reason_code, 'LATE_ENTRY')::text AS status,
          (COALESCE(la_i.attribution_status, i.sale_date_entry_mode) || COALESCE(' · ' || u_i.username, ''))::text AS provenance,
          i.grand_total::numeric(14,2) AS signed_amount
        FROM public.invoices i
        LEFT JOIN public.users u_i ON u_i.id = i.issued_by_user_id
        LEFT JOIN latest_attr la_i ON la_i.entity_type='INVOICE' AND la_i.entity_id=i.id
        WHERE i.status IN ('ISSUED','CANCELLED')
          AND ${invDateExpr} < (i.issued_at AT TIME ZONE 'Asia/Colombo')::date
          AND ($1::date IS NULL OR ${invDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${invDateExpr} <= $2::date)
      `);
    }
    if (lMode === "ALL" || lMode === "delayed_payments") {
      parts.push(`
        SELECT 'DELAYED_PAYMENT'::text AS record_type, p.id AS entity_id, p.receipt_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name,
          ${payDateExpr}::text AS business_date,
          p.created_at::text AS recorded_at,
          COALESCE(p.late_entry_reason_code, 'LATE_ENTRY')::text AS status,
          (COALESCE(la_p.attribution_status, p.payment_date_entry_mode) || COALESCE(' · ' || u_p.username, ''))::text AS provenance,
          p.amount::numeric(14,2) AS signed_amount
        FROM public.payments p
        JOIN public.invoices i ON i.id = p.invoice_id
        LEFT JOIN public.users u_p ON u_p.id = p.cashier_user_id
        LEFT JOIN latest_attr la_p ON la_p.entity_type='PAYMENT' AND la_p.entity_id=p.id
        WHERE ${payDateExpr} < (p.created_at AT TIME ZONE 'Asia/Colombo')::date
          AND ($1::date IS NULL OR ${payDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${payDateExpr} <= $2::date)
      `);
    }
    if (lMode === "ALL" || lMode === "delayed_expenses") {
      parts.push(`
        SELECT 'DELAYED_EXPENSE'::text AS record_type, oe.id AS entity_id, oe.expense_number::text AS reference_number,
          oe.description::text AS party_name,
          ${expPaidExpr}::text AS business_date,
          oe.created_at::text AS recorded_at,
          COALESCE(oe.late_entry_reason_code, oe.category)::text AS status,
          (COALESCE(la_oe.attribution_status, oe.date_entry_mode) || COALESCE(' · ' || u_oe.username, ''))::text AS provenance,
          oe.amount::numeric(14,2) AS signed_amount
        FROM public.operational_expenses oe
        LEFT JOIN public.users u_oe ON u_oe.id = oe.recorded_by_owner_id
        LEFT JOIN latest_attr la_oe ON la_oe.entity_type='OPERATIONAL_EXPENSE' AND la_oe.entity_id=oe.id
        WHERE ${expPaidExpr} < (oe.created_at AT TIME ZONE 'Asia/Colombo')::date
          AND ($1::date IS NULL OR ${expPaidExpr} >= $1::date)
          AND ($2::date IS NULL OR ${expPaidExpr} <= $2::date)
      `);
    }
    if (lMode === "ALL" || lMode === "delayed_advances") {
      parts.push(`
        SELECT 'DELAYED_ADVANCE'::text AS record_type, wa.id AS entity_id, ('ADV-' || wa.id::text) AS reference_number,
          w.full_name::text AS party_name,
          ${advDateExpr}::text AS business_date,
          wa.created_at::text AS recorded_at,
          COALESCE(wa.late_entry_reason_code, 'LATE_ENTRY')::text AS status,
          (COALESCE(la_wa.attribution_status, wa.date_entry_mode) || COALESCE(' · ' || u_wa.username, ''))::text AS provenance,
          wa.amount::numeric(14,2) AS signed_amount
        FROM public.worker_advances wa
        JOIN public.workers w ON w.id = wa.worker_id
        LEFT JOIN public.users u_wa ON u_wa.id = wa.authorized_by_owner_id
        LEFT JOIN latest_attr la_wa ON la_wa.entity_type='WORKER_ADVANCE' AND la_wa.entity_id=wa.id
        WHERE ${advDateExpr} < (wa.created_at AT TIME ZONE 'Asia/Colombo')::date
          AND ($1::date IS NULL OR ${advDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${advDateExpr} <= $2::date)
      `);
    }
    if (lMode === "ALL" || lMode === "delayed_salaries") {
      parts.push(`
        SELECT 'DELAYED_SALARY'::text AS record_type, sp.id AS entity_id, sp.salary_receipt_number::text AS reference_number,
          w.full_name::text AS party_name,
          ${salDateExpr}::text AS business_date,
          sp.created_at::text AS recorded_at,
          COALESCE(sp.late_entry_reason_code, sp.payment_method)::text AS status,
          (COALESCE(la_sp.attribution_status, sp.date_entry_mode) || COALESCE(' · ' || u_sp.username, ''))::text AS provenance,
          sp.amount::numeric(14,2) AS signed_amount
        FROM public.salary_payments sp
        JOIN public.payroll_entries pe ON pe.id = sp.payroll_entry_id
        JOIN public.workers w ON w.id = pe.worker_id
        LEFT JOIN public.users u_sp ON u_sp.id = sp.paid_by_owner_id
        LEFT JOIN latest_attr la_sp ON la_sp.entity_type='SALARY_PAYMENT' AND la_sp.entity_id=sp.id
        WHERE ${salDateExpr} < (sp.created_at AT TIME ZONE 'Asia/Colombo')::date
          AND ($1::date IS NULL OR ${salDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${salDateExpr} <= $2::date)
      `);
    }
    if (lMode === "ALL" || lMode === "delayed_refunds") {
      parts.push(`
        SELECT 'DELAYED_REFUND'::text AS record_type, pa.id AS entity_id, ('PADJ-' || pa.id::text) AS reference_number,
          i.customer_name_snapshot::text AS party_name,
          ${adjDateExpr}::text AS business_date,
          pa.created_at::text AS recorded_at,
          COALESCE(pa.late_entry_reason_code, 'CASH_REFUND')::text AS status,
          (COALESCE(la_pa.attribution_status, pa.date_entry_mode) || COALESCE(' · ' || u_pa.username, ''))::text AS provenance,
          pa.adjustment_amount::numeric(14,2) AS signed_amount
        FROM public.payment_adjustments pa
        JOIN public.payments p ON p.id = pa.payment_id
        JOIN public.invoices i ON i.id = p.invoice_id
        LEFT JOIN public.users u_pa ON u_pa.id = pa.performed_by_user_id
        LEFT JOIN latest_attr la_pa ON la_pa.entity_type='PAYMENT_ADJUSTMENT' AND la_pa.entity_id=pa.id
        WHERE pa.adjustment_type = 'CASH_REFUND'
          AND ${adjDateExpr} < (pa.created_at AT TIME ZONE 'Asia/Colombo')::date
          AND ($1::date IS NULL OR ${adjDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${adjDateExpr} <= $2::date)
      `);
    }
    baseCte = `${LATEST_ATTR_CTE}, rows AS (${parts.join(" UNION ALL ")})`;
  } else if (topic === "cash_custody") {
    const cMode = params.mode ?? "ALL";
    if (cMode === "pending_custody") {
      baseCte = `${LATEST_ATTR_CTE}, rows AS (
        SELECT 'PENDING_CUSTODY'::text AS record_type, p.id AS entity_id, p.receipt_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name, ${payDateExpr}::text AS business_date,
          p.created_at::text AS recorded_at, 'PENDING_OWNER_CUSTODY_VERIFICATION'::text AS status,
          COALESCE(la_p.attribution_status, p.payment_date_entry_mode)::text AS provenance,
          p.amount::numeric(14,2) AS signed_amount
        FROM public.payments p
        JOIN public.invoices i ON i.id = p.invoice_id
        LEFT JOIN latest_attr la_p ON la_p.entity_type='PAYMENT' AND la_p.entity_id=p.id
        WHERE COALESCE(la_p.effective_custody_status, p.actual_receiver_status) = 'PENDING_OWNER_CUSTODY_VERIFICATION'
          AND ($1::date IS NULL OR ${payDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${payDateExpr} <= $2::date)
      )`;
    } else if (cMode === "unknown_historical") {
      baseCte = `${LATEST_ATTR_CTE}, rows AS (
        SELECT 'UNKNOWN_HISTORICAL_CUSTODY'::text AS record_type, p.id AS entity_id, p.receipt_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name, ${payDateExpr}::text AS business_date,
          p.created_at::text AS recorded_at,
          COALESCE(la_p.effective_custody_status, p.actual_receiver_status)::text AS status,
          COALESCE(la_p.attribution_status, p.payment_date_entry_mode)::text AS provenance,
          p.amount::numeric(14,2) AS signed_amount
        FROM public.payments p
        JOIN public.invoices i ON i.id = p.invoice_id
        LEFT JOIN latest_attr la_p ON la_p.entity_type='PAYMENT' AND la_p.entity_id=p.id
        WHERE COALESCE(la_p.effective_custody_status, p.actual_receiver_status) IN ('LEGACY_UNVERIFIED', 'UNKNOWN_HISTORICAL')
          AND ($1::date IS NULL OR ${payDateExpr} >= $1::date)
          AND ($2::date IS NULL OR ${payDateExpr} <= $2::date)
      )`;
    } else if (cMode === "opening_float" || cMode === "counted_closing" || cMode === "shortage_excess") {
      const colExpr =
        cMode === "opening_float"
          ? "COALESCE(expected_opening_cash, 0)"
          : cMode === "counted_closing"
            ? "COALESCE(actual_counted_cash, 0)"
            : "COALESCE(variance_amount, 0)";
      baseCte = `WITH rows AS (
        SELECT '${cMode.toUpperCase()}'::text AS record_type, id AS entity_id,
          ('REC-' || business_date::text || '-R' || revision::text) AS reference_number,
          (custody_type || ' · ' || variance_classification)::text AS party_name, business_date::text AS business_date,
          created_at::text AS recorded_at, custody_type::text AS status,
          ('REV-' || revision::text)::text AS provenance,
          ${colExpr}::numeric(14,2) AS signed_amount
        FROM public.cash_reconciliation_records
        WHERE ($1::date IS NULL OR business_date >= $1::date)
          AND ($2::date IS NULL OR business_date <= $2::date)
      )`;
    } else {
      const typeFilter =
        cMode === "owner_to_cashier"
          ? "AND movement_type = 'OWNER_TO_CASHIER_FLOAT'"
          : cMode === "cashier_to_owner"
            ? "AND movement_type = 'CASHIER_TO_OWNER_HANDOVER'"
            : cMode === "own_bank_deposit"
              ? "AND movement_type = 'CASH_TO_OWN_BANK_DEPOSIT'"
              : cMode === "reversals"
                ? "AND movement_type = 'MOVEMENT_REVERSAL'"
                : "";
      baseCte = `WITH rows AS (
        SELECT movement_type::text AS record_type, id AS entity_id, movement_number::text AS reference_number,
          notes::text AS party_name, business_date::text AS business_date,
          created_at::text AS recorded_at, (from_custody_type || ' -> ' || to_custody_type)::text AS status,
          'OWNER_RECORDED'::text AS provenance,
          amount::numeric(14,2) AS signed_amount
        FROM public.cash_custody_movements
        WHERE ($1::date IS NULL OR business_date >= $1::date)
          AND ($2::date IS NULL OR business_date <= $2::date)
          ${typeFilter}
      )`;
    }
  } else {
    // cash_flow (inflows positive, external outflows negative; internal custody transfers excluded)
    const cfMode = params.mode ?? "ALL";
    const cashOnlyPay =
      cfMode === "physical_cash"
        ? "AND COALESCE(la_p.effective_payment_method, p.payment_method) = 'CASH' AND COALESCE(la_p.effective_custody_status, p.actual_receiver_status) IN ('RECORDED_USER', 'DESIGNATED_USER')"
        : "";
    const cashOnlyExp =
      cfMode === "physical_cash"
        ? "AND oe.paid_from_custody IN ('CASHIER_DRAWER', 'OWNER_SAFE')"
        : cfMode === "unverified_historical_outflows"
          ? "AND oe.paid_from_custody = 'LEGACY_UNVERIFIED'"
          : "";
    const cashOnlyAdv =
      cfMode === "physical_cash"
        ? "AND wa.paid_from_custody IN ('CASHIER_DRAWER', 'OWNER_SAFE')"
        : cfMode === "unverified_historical_outflows"
          ? "AND wa.paid_from_custody = 'LEGACY_UNVERIFIED'"
          : "";
    const cashOnlySal =
      cfMode === "physical_cash"
        ? "AND COALESCE(la_sp.effective_payment_method, sp.payment_method) = 'CASH' AND sp.paid_from_custody IN ('CASHIER_DRAWER', 'OWNER_SAFE')"
        : cfMode === "unverified_historical_outflows"
          ? "AND sp.paid_from_custody = 'LEGACY_UNVERIFIED'"
          : "";
    const cashOnlyRef =
      cfMode === "physical_cash"
        ? "AND COALESCE(la_pa.effective_payment_method, pa.refund_method, 'CASH') = 'CASH'"
        : "";

    const cfParts: string[] = [];
    if (cfMode !== "outflows" && cfMode !== "unverified_historical_outflows") {
      cfParts.push(`
        SELECT 'INFLOW_PAYMENT'::text AS record_type, p.id AS entity_id, p.receipt_number::text AS reference_number,
          i.customer_name_snapshot::text AS party_name, ${payDateExpr}::text AS business_date,
          p.created_at::text AS recorded_at, COALESCE(la_p.effective_payment_method, p.payment_method)::text AS status,
          COALESCE(la_p.attribution_status, p.payment_date_entry_mode)::text AS provenance,
          p.amount::numeric(14,2) AS signed_amount
        FROM public.payments p JOIN public.invoices i ON i.id = p.invoice_id
        LEFT JOIN latest_attr la_p ON la_p.entity_type='PAYMENT' AND la_p.entity_id=p.id
        WHERE ($1::date IS NULL OR ${payDateExpr} >= $1::date) AND ($2::date IS NULL OR ${payDateExpr} <= $2::date) ${cashOnlyPay}
        UNION ALL
        SELECT 'INFLOW_REVERSAL', pa.id, ('PADJ-' || pa.id::text), i.customer_name_snapshot::text,
          ${adjDateExpr}::text, pa.created_at::text, 'ENTRY_REVERSAL', 'ADJUSTMENT', -pa.adjustment_amount::numeric(14,2)
        FROM public.payment_adjustments pa JOIN public.payments p ON p.id=pa.payment_id JOIN public.invoices i ON i.id=p.invoice_id
        LEFT JOIN latest_attr la_pa ON la_pa.entity_type='PAYMENT_ADJUSTMENT' AND la_pa.entity_id=pa.id
        LEFT JOIN latest_attr la_p ON la_p.entity_type='PAYMENT' AND la_p.entity_id=p.id
        WHERE pa.adjustment_type='ENTRY_REVERSAL' AND ($1::date IS NULL OR ${adjDateExpr} >= $1::date) AND ($2::date IS NULL OR ${adjDateExpr} <= $2::date) ${cashOnlyPay}
      `);
    }
    if (cfMode !== "inflows") {
      cfParts.push(`
        SELECT 'OUTFLOW_EXPENSE'::text AS record_type, oe.id AS entity_id, oe.expense_number::text AS reference_number, oe.description::text AS party_name,
          ${expPaidExpr}::text AS business_date, oe.created_at::text AS recorded_at, oe.category::text AS status, oe.paid_from_custody::text AS provenance, -GREATEST(0, oe.amount - COALESCE(oea_sum.adj_amt, 0))::numeric(14,2) AS signed_amount
        FROM public.operational_expenses oe LEFT JOIN latest_attr la_oe ON la_oe.entity_type='OPERATIONAL_EXPENSE' AND la_oe.entity_id=oe.id
        LEFT JOIN oea_sum ON oea_sum.original_expense_id=oe.id
        WHERE ($1::date IS NULL OR ${expPaidExpr} >= $1::date) AND ($2::date IS NULL OR ${expPaidExpr} <= $2::date) ${cashOnlyExp}
        UNION ALL
        SELECT 'OUTFLOW_ADVANCE', wa.id, ('ADV-' || wa.id::text), w.full_name::text,
          ${advDateExpr}::text, wa.created_at::text, 'ADVANCE', wa.paid_from_custody::text, -GREATEST(0, wa.amount + COALESCE(waa_sum.adj_amt, 0))::numeric(14,2)
        FROM public.worker_advances wa JOIN public.workers w ON w.id=wa.worker_id
        LEFT JOIN latest_attr la_wa ON la_wa.entity_type='WORKER_ADVANCE' AND la_wa.entity_id=wa.id
        LEFT JOIN waa_sum ON waa_sum.worker_advance_id=wa.id
        WHERE ($1::date IS NULL OR ${advDateExpr} >= $1::date) AND ($2::date IS NULL OR ${advDateExpr} <= $2::date) ${cashOnlyAdv}
        UNION ALL
        SELECT 'OUTFLOW_SALARY', sp.id, sp.salary_receipt_number::text, w.full_name::text,
          ${salDateExpr}::text, sp.created_at::text, sp.payment_method::text, sp.paid_from_custody::text, -sp.amount::numeric(14,2)
        FROM public.salary_payments sp JOIN public.payroll_entries pe ON pe.id=sp.payroll_entry_id JOIN public.workers w ON w.id=pe.worker_id
        LEFT JOIN latest_attr la_sp ON la_sp.entity_type='SALARY_PAYMENT' AND la_sp.entity_id=sp.id
        WHERE ($1::date IS NULL OR ${salDateExpr} >= $1::date) AND ($2::date IS NULL OR ${salDateExpr} <= $2::date) ${cashOnlySal}
      `);
      if (cfMode !== "unverified_historical_outflows") {
        cfParts.push(`
          SELECT 'OUTFLOW_REFUND', pa.id, ('PADJ-' || pa.id::text), i.customer_name_snapshot::text,
            ${adjDateExpr}::text, pa.created_at::text, COALESCE(la_pa.effective_payment_method, pa.refund_method, 'CASH')::text, 'REFUND', -pa.adjustment_amount::numeric(14,2)
          FROM public.payment_adjustments pa JOIN public.payments p ON p.id=pa.payment_id JOIN public.invoices i ON i.id=p.invoice_id
          LEFT JOIN latest_attr la_pa ON la_pa.entity_type='PAYMENT_ADJUSTMENT' AND la_pa.entity_id=pa.id
          WHERE pa.adjustment_type='CASH_REFUND' AND ($1::date IS NULL OR ${adjDateExpr} >= $1::date) AND ($2::date IS NULL OR ${adjDateExpr} <= $2::date) ${cashOnlyRef}
        `);
      }
    }

    baseCte = `${LATEST_ATTR_CTE},
      oea_sum AS (SELECT original_expense_id, COALESCE(SUM(adjustment_amount), 0) AS adj_amt FROM public.operational_expense_adjustments GROUP BY original_expense_id),
      waa_sum AS (SELECT worker_advance_id, COALESCE(SUM(adjustment_delta), 0) AS adj_amt FROM public.worker_advance_adjustments GROUP BY worker_advance_id),
      rows AS (${cfParts.join(" UNION ALL ")})`;
  }

  const limitParam = `$${args.length + 1}`;
  const offsetParam = `$${args.length + 2}`;

  const aggSql = `${baseCte}
    SELECT
      COUNT(*)::int AS total_count,
      COALESCE(SUM(signed_amount), 0)::numeric(14,2)::text AS reconciling_total
    FROM rows
    WHERE ($3::text IS NULL OR reference_number ILIKE $3 OR party_name ILIKE $3)`;

  const pageSql = `${baseCte}
    SELECT record_type, entity_id::text, reference_number, party_name, business_date, recorded_at, status, provenance, signed_amount::numeric(14,2)::text AS amount
    FROM rows
    WHERE ($3::text IS NULL OR reference_number ILIKE $3 OR party_name ILIKE $3)
    ORDER BY ${selectOrder}
    LIMIT ${limitParam} OFFSET ${offsetParam}`;

  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const wmRes = await client.query<{ wm: number }>(
      "SELECT COALESCE(MAX(id), 0)::int AS wm FROM public.financial_attribution_batches"
    );
    const aggRes = await client.query<{ total_count: number; reconciling_total: string }>(
      aggSql,
      args
    );
    const pageRes = await client.query<Record<string, unknown>>(pageSql, [
      ...args,
      pageSize,
      offset,
    ]);
    await client.query("ROLLBACK");

    return {
      topic,
      dateFilterMode,
      page,
      pageSize,
      totalCount: Number(aggRes.rows[0]?.total_count ?? 0),
      reconcilingTotal: aggRes.rows[0]?.reconciling_total ?? "0.00",
      attributionRevisionWatermark: Number(wmRes.rows[0]?.wm ?? 0),
      items: pageRes.rows.map((r) => ({
        ...r,
        entityId: Number(r.entity_id),
      })),
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    client.release();
  }
}
