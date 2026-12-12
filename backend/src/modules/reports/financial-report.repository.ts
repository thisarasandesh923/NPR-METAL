import type { Pool } from "pg";
import {
  decimalToCents,
  subtractDecimals,
  sumDecimals,
} from "./money.js";
import {
  daysBetweenInclusive,
  resolveReportingPeriod,
  type ReportingPreset,
  type ResolvedReportingPeriod,
} from "./reporting-period.js";

export interface FinancialReportQueryOptions {
  period?: ResolvedReportingPeriod;
  page?: number;
  pageSize?: number;
}

export interface Stage03SalesMetrics {
  originalSales: string;
  creditNotesAndCancellations: string;
  salesAdjustments: string;
  netSales: string;
  issuedInvoiceCount: number;
  creditNoteCount: number;
}

export interface Stage03ReceiptsMetrics {
  grossReceipts: string;
  samePeriodCollections: string;
  previousInvoiceCollections: string;
  entryReversals: string;
  correctedReceipts: string;
  cashRefunds: string;
  netEffectiveReceipts: string;
  receiptCount: number;
}

export interface Stage03HistoricalAsOfOutstanding {
  available: boolean;
  asOfDate: string;
  total: string | null;
  openInvoicesCount: number | null;
  refundLiabilitiesTotal: string | null;
  unavailableReason: string | null;
}

export interface Stage03OutstandingMetrics {
  periodInvoicesOutstanding: string;
  periodOpenInvoicesCount: number;
  overallCurrentOutstanding: string;
  overallOpenInvoicesCount: number;
  customerRefundLiabilities: string;
  refundLiabilityInvoicesCount: number;
  historicalAsOfOutstanding: Stage03HistoricalAsOfOutstanding;
}

export interface Stage03ExpensesMetrics {
  operationalExpenses: string;
  salaryAdvances: string;
  salaryPayments: string;
  totalCashExpenses: string;
  categories: Array<{
    category: string;
    totalAmount: string;
  }>;
}

export interface Stage03CashFlowMetrics {
  netEffectiveReceipts: string;
  totalCashExpenses: string;
  netCashFlow: string;
  disclaimer: string;
}

export interface Stage03PayrollMetrics {
  approvedLiabilityTotal: string;
  salaryAdvancesTotal: string;
  netSalaryPaidTotal: string;
}

export interface Stage03DailySummaryRow {
  date: string;
  originalSales: string;
  creditNotesAndCancellations: string;
  netSales: string;
  grossReceipts: string;
  samePeriodCollections: string;
  previousInvoiceCollections: string;
  entryReversals: string;
  cashRefunds: string;
  netEffectiveReceipts: string;
  operationalExpenses: string;
  salaryAdvances: string;
  salaryPayments: string;
  totalCashExpenses: string;
  netCashFlow: string;
}

export interface Stage03DailySummaryPage {
  page: number;
  pageSize: number;
  totalDays: number;
  totalPages: number;
  rows: Stage03DailySummaryRow[];
}

export interface FinancialReportSummaryV2 {
  // Legacy-compatible fields preserved for existing consumers & exports
  dateFrom: string;
  dateTo: string;
  billedSalesTotal: string;
  issuedInvoiceCount: number;
  cashCollectedTotal: string;
  receiptCount: number;
  outstandingReceivablesTotal: string;
  openInvoicesCount: number;
  recordedExpensesTotal: string;
  payrollApprovedLiabilityTotal: string;
  payrollCashPaidTotal: string;
  dailySales: Array<{
    businessDate: string;
    invoiceCount: number;
    billedTotal: string;
    cashCollectedTotal: string;
  }>;
  cashierCollections: Array<{
    userId: string;
    fullName: string;
    receiptCount: number;
    physicalCashMovement: string;
  }>;
  expensesBreakdown: Array<{
    category: string;
    totalAmount: string;
    entryCount: number;
  }>;

  // Stage 03 authoritative financial reporting structure
  period: {
    preset: ReportingPreset;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
  };
  sales: Stage03SalesMetrics;
  receipts: Stage03ReceiptsMetrics;
  outstanding: Stage03OutstandingMetrics;
  expenses: Stage03ExpensesMetrics;
  cashFlow: Stage03CashFlowMetrics;
  payroll: Stage03PayrollMetrics;
  dailySummary: Stage03DailySummaryPage;
}

const MAX_CALENDAR_SPINE_DAYS = 366;

export async function fetchStage03FinancialReport(
  poolArg: Pool,
  dateFrom: string | null,
  dateTo: string | null,
  options: FinancialReportQueryOptions = {}
): Promise<FinancialReportSummaryV2> {
  const hasConnect =
    typeof (poolArg as unknown as { connect?: unknown }).connect === "function";
  const client = hasConnect
    ? await poolArg.connect()
    : (poolArg as unknown as import("pg").PoolClient);
  const pool = client;
  try {
    if (hasConnect) {
      await client.query(
        "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"
      );
    }
  const period =
    options.period ??
    (dateFrom === null && dateTo === null
      ? resolveReportingPeriod({ preset: "all_time" })
      : resolveReportingPeriod({
          preset: "custom",
          dateFrom: dateFrom ?? undefined,
          dateTo: dateTo ?? undefined,
        }));

  const page = Math.max(1, Math.trunc(options.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(options.pageSize ?? 31)));
  const offset = (page - 1) * pageSize;

  const startTs = period.startTimestamp;
  const endTs = period.endExclusiveTimestamp;
  const dateFromBound = period.dateFrom;
  const dateToBound = period.dateTo;

  const useCalendarSpine =
    !period.isAllTime &&
    dateFromBound !== null &&
    dateToBound !== null &&
    daysBetweenInclusive(dateFromBound, dateToBound) <= MAX_CALENDAR_SPINE_DAYS;

  const [
    salesRes,
    creditNotesRes,
    receiptsRes,
    adjustmentsRes,
    periodOutstandingRes,
    overallOutstandingRes,
    historicalAsOfRes,
    legacyBilledRes,
    legacyCashRes,
    legacyOutstandingRes,
    expTotalRes,
    advTotalRes,
    payrollLiabilityRes,
    salaryPaidRes,
    legacyDailyRes,
    dailySummaryRes,
    cashierRes,
    expenseCatRes,
  ] = await Promise.all([
    // 1. Authoritative Original Sales (by issued_at in Asia/Colombo)
    pool.query<{ original_sales: string; inv_count: number }>(
      `SELECT COALESCE(SUM(grand_total), 0)::numeric(18, 2)::text AS original_sales,
              COUNT(*)::int AS inv_count
       FROM public.invoices
       WHERE ($1::timestamptz IS NULL OR issued_at >= $1::timestamptz)
         AND ($2::timestamptz IS NULL OR issued_at < $2::timestamptz)`,
      [startTs, endTs]
    ),

    // 2. Credit Notes / Cancellations (attributed to credit_notes.created_at)
    pool.query<{ credit_total: string; cn_count: number }>(
      `SELECT COALESCE(SUM(credit_amount), 0)::numeric(18, 2)::text AS credit_total,
              COUNT(*)::int AS cn_count
       FROM public.credit_notes
       WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
         AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)`,
      [startTs, endTs]
    ),

    // 3. Gross Receipts split into same-period vs previous-invoice collections
    pool.query<{
      gross_receipts: string;
      same_period_collections: string;
      previous_invoice_collections: string;
      receipt_count: number;
    }>(
      `SELECT COALESCE(SUM(p.amount), 0)::numeric(18, 2)::text AS gross_receipts,
              COALESCE(
                SUM(p.amount) FILTER (
                  WHERE $1::timestamptz IS NULL OR i.issued_at >= $1::timestamptz
                ),
                0
              )::numeric(18, 2)::text AS same_period_collections,
              COALESCE(
                SUM(p.amount) FILTER (
                  WHERE $1::timestamptz IS NOT NULL AND i.issued_at < $1::timestamptz
                ),
                0
              )::numeric(18, 2)::text AS previous_invoice_collections,
              COUNT(*)::int AS receipt_count
       FROM public.payments p
       JOIN public.invoices i ON i.id = p.invoice_id
       WHERE ($1::timestamptz IS NULL OR p.created_at >= $1::timestamptz)
         AND ($2::timestamptz IS NULL OR p.created_at < $2::timestamptz)`,
      [startTs, endTs]
    ),

    // 4. Payment Adjustments split by ENTRY_REVERSAL vs CASH_REFUND
    pool.query<{ entry_reversals: string; cash_refunds: string }>(
      `SELECT COALESCE(
                SUM(adjustment_amount) FILTER (WHERE adjustment_type = 'ENTRY_REVERSAL'),
                0
              )::numeric(18, 2)::text AS entry_reversals,
              COALESCE(
                SUM(adjustment_amount) FILTER (WHERE adjustment_type = 'CASH_REFUND'),
                0
              )::numeric(18, 2)::text AS cash_refunds
       FROM public.payment_adjustments
       WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
         AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)`,
      [startTs, endTs]
    ),

    // 5. Period Invoices Outstanding (unpaid balance of invoices issued in selected period)
    pool.query<{ outstanding: string; open_count: number }>(
      `SELECT COALESCE(SUM(GREATEST(balance_due, 0)), 0)::numeric(18, 2)::text AS outstanding,
              COUNT(*) FILTER (WHERE balance_due > 0.00)::int AS open_count
       FROM public.invoice_ledger_view
       WHERE invoice_status = 'ISSUED'
         AND balance_due > 0.00
         AND ($1::date IS NULL OR business_date >= $1::date)
         AND ($2::date IS NULL OR business_date <= $2::date)`,
      [dateFromBound, dateToBound]
    ),

    // 6. Overall Current Outstanding & Customer Refund Liabilities
    pool.query<{
      overall_outstanding: string;
      overall_open_count: number;
      refund_liabilities: string;
      refund_liability_count: number;
    }>(
      `SELECT COALESCE(
                SUM(GREATEST(balance_due, 0)) FILTER (WHERE invoice_status = 'ISSUED'),
                0
              )::numeric(18, 2)::text AS overall_outstanding,
              COUNT(*) FILTER (
                WHERE invoice_status = 'ISSUED' AND balance_due > 0.00
              )::int AS overall_open_count,
              COALESCE(SUM(refund_due_to_customer), 0)::numeric(18, 2)::text AS refund_liabilities,
              COUNT(*) FILTER (WHERE refund_due_to_customer > 0.00)::int AS refund_liability_count
       FROM public.invoice_ledger_view`
    ),

    // 7. Historical As-Of Outstanding (reconstructed as of asOfEndExclusiveTimestamp)
    pool.query<{
      as_of_outstanding: string;
      as_of_open_count: number;
      as_of_refund_liabilities: string;
      unbacked_cancelled_count: number;
    }>(
      `WITH cn AS (
         SELECT invoice_id, COALESCE(SUM(credit_amount), 0) AS credit_total
         FROM public.credit_notes
         WHERE created_at < $1::timestamptz
         GROUP BY invoice_id
       ),
       pay AS (
         SELECT invoice_id, COALESCE(SUM(amount), 0) AS gross_paid
         FROM public.payments
         WHERE created_at < $1::timestamptz
         GROUP BY invoice_id
       ),
       adj AS (
         SELECT p.invoice_id, COALESCE(SUM(pa.adjustment_amount), 0) AS adj_total
         FROM public.payment_adjustments pa
         JOIN public.payments p ON p.id = pa.payment_id
         WHERE pa.created_at < $1::timestamptz
         GROUP BY p.invoice_id
       ),
       cn_all AS (
         SELECT invoice_id, COUNT(*)::int AS cnt
         FROM public.credit_notes
         GROUP BY invoice_id
       ),
       per_inv AS (
         SELECT i.id,
                i.status,
                (
                  i.grand_total
                  - COALESCE(cn.credit_total, 0)
                  - (COALESCE(pay.gross_paid, 0) - COALESCE(adj.adj_total, 0))
                ) AS signed_balance_as_of,
                COALESCE(cn_all.cnt, 0) AS total_credit_notes
         FROM public.invoices i
         LEFT JOIN cn ON cn.invoice_id = i.id
         LEFT JOIN pay ON pay.invoice_id = i.id
         LEFT JOIN adj ON adj.invoice_id = i.id
         LEFT JOIN cn_all ON cn_all.invoice_id = i.id
         WHERE i.issued_at < $1::timestamptz
       )
       SELECT COALESCE(SUM(GREATEST(signed_balance_as_of, 0)), 0)::numeric(18, 2)::text AS as_of_outstanding,
              COUNT(*) FILTER (WHERE signed_balance_as_of > 0.00)::int AS as_of_open_count,
              COALESCE(SUM(ABS(LEAST(signed_balance_as_of, 0))), 0)::numeric(18, 2)::text AS as_of_refund_liabilities,
              COUNT(*) FILTER (WHERE status = 'CANCELLED' AND total_credit_notes = 0)::int AS unbacked_cancelled_count
       FROM per_inv`,
      [period.asOfEndExclusiveTimestamp]
    ),

    // 8. Legacy billed_total query (kept for mock-unit-test & export compatibility)
    pool.query<{ billed_total: string; inv_count: number }>(
      `SELECT
         COALESCE(SUM(effective_grand_total), 0.00)::NUMERIC(12, 2)::text AS billed_total,
         COUNT(*)::int AS inv_count
       FROM public.invoice_ledger_view
       WHERE invoice_status = 'ISSUED'
         AND ($1::date IS NULL OR business_date >= $1::date)
         AND ($2::date IS NULL OR business_date <= $2::date)`,
      [dateFromBound, dateToBound]
    ),

    // 9. Legacy daily_cash_reconciliation_view query
    pool.query<{ cash_total: string; receipt_count: number }>(
      `SELECT
         COALESCE(SUM(net_effective_cash), 0.00)::NUMERIC(12, 2)::text AS cash_total,
         COALESCE(SUM(receipt_count), 0)::int AS receipt_count
       FROM public.daily_cash_reconciliation_view
       WHERE ($1::date IS NULL OR business_date >= $1::date)
         AND ($2::date IS NULL OR business_date <= $2::date)`,
      [dateFromBound, dateToBound]
    ),

    // 10. Legacy outstanding query
    pool.query<{ outstanding: string; open_count: number }>(
      `SELECT
         COALESCE(SUM(balance_due), 0.00)::NUMERIC(12, 2)::text AS outstanding,
         COUNT(*)::int AS open_count
       FROM public.invoice_ledger_view
       WHERE invoice_status = 'ISSUED' AND balance_due > 0.00`
    ),

    // 11. Operational expenses total (net of period expense adjustments)
    pool.query<{ exp_total: string }>(
      `SELECT (
         COALESCE(
           (SELECT SUM(oe.amount)
            FROM public.operational_expenses oe
            WHERE ($1::date IS NULL OR oe.expense_date >= $1::date)
              AND ($2::date IS NULL OR oe.expense_date <= $2::date)),
           0.00
         ) -
         COALESCE(
           (SELECT SUM(oea.adjustment_amount)
            FROM public.operational_expense_adjustments oea
            WHERE ($3::timestamptz IS NULL OR oea.created_at >= $3::timestamptz)
              AND ($4::timestamptz IS NULL OR oea.created_at < $4::timestamptz)),
           0.00
         )
       )::NUMERIC(18, 2)::text AS exp_total`,
      [dateFromBound, dateToBound, startTs, endTs]
    ),

    // 12. Salary advances total (cash outflow net of period advance adjustments)
    pool.query<{ adv_total: string }>(
      `SELECT (
         COALESCE(
           (SELECT SUM(wa.amount)
            FROM public.worker_advances wa
            WHERE ($1::date IS NULL OR wa.advance_date >= $1::date)
              AND ($2::date IS NULL OR wa.advance_date <= $2::date)),
           0.00
         ) +
         COALESCE(
           (SELECT SUM(waa.adjustment_delta)
            FROM public.worker_advance_adjustments waa
            WHERE ($3::timestamptz IS NULL OR waa.created_at >= $3::timestamptz)
              AND ($4::timestamptz IS NULL OR waa.created_at < $4::timestamptz)),
           0.00
         )
       )::NUMERIC(18, 2)::text AS adv_total`,
      [dateFromBound, dateToBound, startTs, endTs]
    ),

    // 13. Payroll approved liability total (kept separate from cash expenses)
    pool.query<{ liability_total: string }>(
      `SELECT COALESCE(SUM(pe.net_payable), 0.00)::NUMERIC(18, 2)::text AS liability_total
       FROM public.payroll_entries pe
       JOIN public.payroll_periods pp ON pp.id = pe.payroll_period_id
       WHERE pe.status = 'APPROVED'
         AND ($1::date IS NULL OR pp.end_date >= $1::date)
         AND ($2::date IS NULL OR pp.end_date <= $2::date)`,
      [dateFromBound, dateToBound]
    ),

    // 14. Authoritative net salary payments (with latest adjustment correlated subquery)
    pool.query<{ salary_paid: string }>(
      `SELECT COALESCE(SUM(
         COALESCE(
           (SELECT spa.corrected_amount
            FROM public.salary_payment_adjustments spa
            WHERE spa.salary_payment_id = sp.id
            ORDER BY spa.id DESC
            LIMIT 1),
           sp.amount
         )
       ), 0)::numeric(18, 2)::text AS salary_paid
       FROM public.salary_payments sp
       WHERE ($1::date IS NULL OR sp.payment_date >= $1::date)
         AND ($2::date IS NULL OR sp.payment_date <= $2::date)`,
      [dateFromBound, dateToBound]
    ),

    // 15. Legacy dailySales query
    pool.query<{
      business_date: string;
      invoice_count: number;
      billed_total: string;
      cash_collected: string;
    }>(
      `WITH keys AS (
         SELECT business_date FROM public.invoice_ledger_view
         WHERE invoice_status = 'ISSUED'
           AND ($1::date IS NULL OR business_date >= $1::date)
           AND ($2::date IS NULL OR business_date <= $2::date)
         UNION
         SELECT business_date FROM public.daily_cash_reconciliation_view
         WHERE ($1::date IS NULL OR business_date >= $1::date)
           AND ($2::date IS NULL OR business_date <= $2::date)
       ),
       inv_daily AS (
         SELECT business_date, COUNT(*)::int AS invoice_count,
                COALESCE(SUM(effective_grand_total), 0.00)::NUMERIC(12, 2) AS billed_total
         FROM public.invoice_ledger_view
         WHERE invoice_status = 'ISSUED'
           AND ($1::date IS NULL OR business_date >= $1::date)
           AND ($2::date IS NULL OR business_date <= $2::date)
         GROUP BY business_date
       ),
       cash_daily AS (
         SELECT business_date, net_effective_cash
         FROM public.daily_cash_reconciliation_view
         WHERE ($1::date IS NULL OR business_date >= $1::date)
           AND ($2::date IS NULL OR business_date <= $2::date)
       )
       SELECT
         k.business_date::text AS business_date,
         COALESCE(id.invoice_count, 0)::int AS invoice_count,
         COALESCE(id.billed_total, 0.00)::NUMERIC(12, 2)::text AS billed_total,
         COALESCE(cd.net_effective_cash, 0.00)::NUMERIC(12, 2)::text AS cash_collected
       FROM keys k
       LEFT JOIN inv_daily id ON id.business_date = k.business_date
       LEFT JOIN cash_daily cd ON cd.business_date = k.business_date
       ORDER BY k.business_date DESC`,
      [dateFromBound, dateToBound]
    ),

    // 16. Stage 03 Paginated Daily Summary
    pool.query<{
      date: string;
      original_sales: string;
      credit_notes: string;
      gross_receipts: string;
      same_period_collections: string;
      previous_invoice_collections: string;
      entry_reversals: string;
      cash_refunds: string;
      operational_expenses: string;
      salary_advances: string;
      salary_payments: string;
      total_days: number;
    }>(
      `WITH inv_daily AS (
         SELECT (issued_at AT TIME ZONE 'Asia/Colombo')::date AS d,
                COALESCE(SUM(grand_total), 0) AS original_sales
         FROM public.invoices
         WHERE ($1::timestamptz IS NULL OR issued_at >= $1::timestamptz)
           AND ($2::timestamptz IS NULL OR issued_at < $2::timestamptz)
         GROUP BY 1
       ),
       cn_daily AS (
         SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS d,
                COALESCE(SUM(credit_amount), 0) AS credit_notes
         FROM public.credit_notes
         WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
           AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
         GROUP BY 1
       ),
       pay_daily AS (
         SELECT (p.created_at AT TIME ZONE 'Asia/Colombo')::date AS d,
                COALESCE(SUM(p.amount), 0) AS gross_receipts,
                COALESCE(
                  SUM(p.amount) FILTER (
                    WHERE $1::timestamptz IS NULL OR i.issued_at >= $1::timestamptz
                  ),
                  0
                ) AS same_period_collections,
                COALESCE(
                  SUM(p.amount) FILTER (
                    WHERE $1::timestamptz IS NOT NULL AND i.issued_at < $1::timestamptz
                  ),
                  0
                ) AS previous_invoice_collections
         FROM public.payments p
         JOIN public.invoices i ON i.id = p.invoice_id
         WHERE ($1::timestamptz IS NULL OR p.created_at >= $1::timestamptz)
           AND ($2::timestamptz IS NULL OR p.created_at < $2::timestamptz)
         GROUP BY 1
       ),
       adj_daily AS (
         SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS d,
                COALESCE(
                  SUM(adjustment_amount) FILTER (WHERE adjustment_type = 'ENTRY_REVERSAL'),
                  0
                ) AS entry_reversals,
                COALESCE(
                  SUM(adjustment_amount) FILTER (WHERE adjustment_type = 'CASH_REFUND'),
                  0
                ) AS cash_refunds
         FROM public.payment_adjustments
         WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
           AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
         GROUP BY 1
       ),
       exp_daily AS (
         SELECT d, COALESCE(SUM(amt), 0) AS operational_expenses
         FROM (
           SELECT expense_date AS d, amount::numeric(18, 2) AS amt
           FROM public.operational_expenses
           WHERE ($3::date IS NULL OR expense_date >= $3::date)
             AND ($4::date IS NULL OR expense_date <= $4::date)
           UNION ALL
           SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS d,
                  (-adjustment_amount)::numeric(18, 2) AS amt
           FROM public.operational_expense_adjustments
           WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
         ) exp_rows
         GROUP BY d
       ),
       adv_daily AS (
         SELECT d, COALESCE(SUM(amt), 0) AS salary_advances
         FROM (
           SELECT advance_date AS d, amount::numeric(18, 2) AS amt
           FROM public.worker_advances
           WHERE ($3::date IS NULL OR advance_date >= $3::date)
             AND ($4::date IS NULL OR advance_date <= $4::date)
           UNION ALL
           SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS d,
                  adjustment_delta::numeric(18, 2) AS amt
           FROM public.worker_advance_adjustments
           WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
             AND ($2::date IS NULL OR created_at < $2::timestamptz)
         ) adv_rows
         GROUP BY d
       ),
       sal_daily AS (
         SELECT sp.payment_date AS d,
                COALESCE(SUM(
                  COALESCE(
                    (SELECT spa.corrected_amount
                     FROM public.salary_payment_adjustments spa
                     WHERE spa.salary_payment_id = sp.id
                     ORDER BY spa.id DESC
                     LIMIT 1),
                    sp.amount
                  )
                ), 0) AS salary_payments
         FROM public.salary_payments sp
         WHERE ($3::date IS NULL OR sp.payment_date >= $3::date)
           AND ($4::date IS NULL OR sp.payment_date <= $4::date)
         GROUP BY 1
       ),
       date_spine AS (
         SELECT gs::date AS business_date
         FROM generate_series(
           COALESCE($3::date, CURRENT_DATE)::timestamp,
           COALESCE($4::date, CURRENT_DATE)::timestamp,
           '1 day'::interval
         ) AS gs
         WHERE $5::boolean = TRUE
         UNION
         SELECT d AS business_date
         FROM (
           SELECT d FROM inv_daily
           UNION
           SELECT d FROM cn_daily
           UNION
           SELECT d FROM pay_daily
           UNION
           SELECT d FROM adj_daily
           UNION
           SELECT d FROM exp_daily
           UNION
           SELECT d FROM adv_daily
           UNION
           SELECT d FROM sal_daily
         ) active_dates
         WHERE $5::boolean = FALSE
       )
       SELECT ds.business_date::text AS date,
              COALESCE(inv.original_sales, 0)::numeric(18, 2)::text AS original_sales,
              COALESCE(cn.credit_notes, 0)::numeric(18, 2)::text AS credit_notes,
              COALESCE(pay.gross_receipts, 0)::numeric(18, 2)::text AS gross_receipts,
              COALESCE(pay.same_period_collections, 0)::numeric(18, 2)::text AS same_period_collections,
              COALESCE(pay.previous_invoice_collections, 0)::numeric(18, 2)::text AS previous_invoice_collections,
              COALESCE(adj.entry_reversals, 0)::numeric(18, 2)::text AS entry_reversals,
              COALESCE(adj.cash_refunds, 0)::numeric(18, 2)::text AS cash_refunds,
              COALESCE(exp.operational_expenses, 0)::numeric(18, 2)::text AS operational_expenses,
              COALESCE(adv.salary_advances, 0)::numeric(18, 2)::text AS salary_advances,
              COALESCE(sal.salary_payments, 0)::numeric(18, 2)::text AS salary_payments,
              COUNT(*) OVER()::int AS total_days
       FROM date_spine ds
       LEFT JOIN inv_daily inv ON inv.d = ds.business_date
       LEFT JOIN cn_daily cn ON cn.d = ds.business_date
       LEFT JOIN pay_daily pay ON pay.d = ds.business_date
       LEFT JOIN adj_daily adj ON adj.d = ds.business_date
       LEFT JOIN exp_daily exp ON exp.d = ds.business_date
       LEFT JOIN adv_daily adv ON adv.d = ds.business_date
       LEFT JOIN sal_daily sal ON sal.d = ds.business_date
       ORDER BY ds.business_date DESC
       LIMIT $6 OFFSET $7`,
      [startTs, endTs, dateFromBound, dateToBound, useCalendarSpine, pageSize, offset]
    ),

    // 17. Cashier collections breakdown
    pool.query<{
      user_id: string;
      full_name: string;
      receipt_count: number;
      physical_cash: string;
    }>(
      `SELECT user_id,
              full_name,
              COALESCE(SUM(receipt_count), 0)::int AS receipt_count,
              COALESCE(SUM(physical_cash_movement), 0.00)::NUMERIC(18, 2)::text AS physical_cash
       FROM public.cashier_shift_reconciliation_view
       WHERE ($1::date IS NULL OR shift_date >= $1::date)
         AND ($2::date IS NULL OR shift_date <= $2::date)
       GROUP BY user_id, full_name
       ORDER BY LOWER(full_name) ASC`,
      [dateFromBound, dateToBound]
    ),

    // 18. Operational expenses breakdown by category (net of period expense adjustments)
    pool.query<{ category: string; total_amount: string; entry_count: number }>(
      `WITH cat_items AS (
         SELECT COALESCE(NULLIF(TRIM(category), ''), 'OTHER') AS category,
                amount::numeric(18, 2) AS amt,
                1::int AS cnt
         FROM public.operational_expenses
         WHERE ($1::date IS NULL OR expense_date >= $1::date)
           AND ($2::date IS NULL OR expense_date <= $2::date)
         UNION ALL
         SELECT COALESCE(NULLIF(TRIM(oe.category), ''), 'OTHER') AS category,
                (-oea.adjustment_amount)::numeric(18, 2) AS amt,
                0::int AS cnt
         FROM public.operational_expense_adjustments oea
         JOIN public.operational_expenses oe ON oe.id = oea.original_expense_id
         WHERE ($3::timestamptz IS NULL OR oea.created_at >= $3::timestamptz)
           AND ($4::timestamptz IS NULL OR oea.created_at < $4::timestamptz)
       )
       SELECT category,
              COALESCE(SUM(amt), 0.00)::NUMERIC(18, 2)::text AS total_amount,
              SUM(cnt)::int AS entry_count
       FROM cat_items
       GROUP BY category
       HAVING SUM(amt) <> 0.00 OR SUM(cnt) > 0
       ORDER BY SUM(amt) DESC, category ASC`,
      [dateFromBound, dateToBound, startTs, endTs]
    ),
  ]);

  // Sales metrics (exact bigint cents)
  const originalSales = salesRes.rows[0]?.original_sales ?? "0.00";
  const issuedInvoiceCount = salesRes.rows[0]?.inv_count ?? 0;
  const creditNotesAndCancellations = creditNotesRes.rows[0]?.credit_total ?? "0.00";
  const creditNoteCount = creditNotesRes.rows[0]?.cn_count ?? 0;
  const netSales = subtractDecimals(originalSales, creditNotesAndCancellations);

  // Receipts metrics (exact bigint cents)
  const grossReceipts = receiptsRes.rows[0]?.gross_receipts ?? "0.00";
  const samePeriodCollections = receiptsRes.rows[0]?.same_period_collections ?? "0.00";
  const previousInvoiceCollections = receiptsRes.rows[0]?.previous_invoice_collections ?? "0.00";
  const receiptCount = receiptsRes.rows[0]?.receipt_count ?? 0;
  const entryReversals = adjustmentsRes.rows[0]?.entry_reversals ?? "0.00";
  const cashRefunds = adjustmentsRes.rows[0]?.cash_refunds ?? "0.00";
  const correctedReceipts = subtractDecimals(grossReceipts, entryReversals);
  const netEffectiveReceipts = subtractDecimals(correctedReceipts, cashRefunds);

  // Outstanding metrics
  const periodInvoicesOutstanding = periodOutstandingRes.rows[0]?.outstanding ?? "0.00";
  const periodOpenInvoicesCount = periodOutstandingRes.rows[0]?.open_count ?? 0;
  const overallCurrentOutstanding = overallOutstandingRes.rows[0]?.overall_outstanding ?? "0.00";
  const overallOpenInvoicesCount = overallOutstandingRes.rows[0]?.overall_open_count ?? 0;
  const customerRefundLiabilities = overallOutstandingRes.rows[0]?.refund_liabilities ?? "0.00";
  const refundLiabilityInvoicesCount = overallOutstandingRes.rows[0]?.refund_liability_count ?? 0;

  const histRow = historicalAsOfRes.rows[0];
  const hasUnbackedCancelled = (histRow?.unbacked_cancelled_count ?? 0) > 0;
  const historicalAsOfOutstanding: Stage03HistoricalAsOfOutstanding = hasUnbackedCancelled
    ? {
        available: false,
        asOfDate: period.asOfDate,
        total: null,
        openInvoicesCount: null,
        refundLiabilitiesTotal: null,
        unavailableReason:
          "Historical reconstruction unavailable because one or more cancelled invoices lack credit note records.",
      }
    : {
        available: true,
        asOfDate: period.asOfDate,
        total: histRow?.as_of_outstanding ?? "0.00",
        openInvoicesCount: histRow?.as_of_open_count ?? 0,
        refundLiabilitiesTotal: histRow?.as_of_refund_liabilities ?? "0.00",
        unavailableReason: null,
      };

  // Expenses & payroll metrics
  const operationalExpenses = expTotalRes.rows[0]?.exp_total ?? "0.00";
  const salaryAdvances = advTotalRes.rows[0]?.adv_total ?? "0.00";
  const salaryPayments = salaryPaidRes.rows[0]?.salary_paid ?? "0.00";
  const totalCashExpenses = sumDecimals([
    operationalExpenses,
    salaryAdvances,
    salaryPayments,
  ]);
  const approvedLiabilityTotal = payrollLiabilityRes.rows[0]?.liability_total ?? "0.00";

  const categories = expenseCatRes.rows.map((r) => ({
    category: r.category,
    totalAmount: r.total_amount,
  }));
  if (decimalToCents(salaryAdvances) > 0n) {
    categories.push({
      category: "Salary Advances",
      totalAmount: salaryAdvances,
    });
  }
  if (decimalToCents(salaryPayments) > 0n) {
    categories.push({
      category: "Salary Payments",
      totalAmount: salaryPayments,
    });
  }

  // Cash flow
  const netCashFlow = subtractDecimals(netEffectiveReceipts, totalCashExpenses);

  // Daily summary pagination
  const totalDays = dailySummaryRes.rows[0]?.total_days ?? 0;
  const totalPages = totalDays === 0 ? 0 : Math.ceil(totalDays / pageSize);
  const dailySummaryRows: Stage03DailySummaryRow[] = dailySummaryRes.rows.map((row) => {
    const dayNetSales = subtractDecimals(row.original_sales, row.credit_notes);
    const dayCorrectedReceipts = subtractDecimals(row.gross_receipts, row.entry_reversals);
    const dayNetReceipts = subtractDecimals(dayCorrectedReceipts, row.cash_refunds);
    const dayTotalExpenses = sumDecimals([
      row.operational_expenses,
      row.salary_advances,
      row.salary_payments,
    ]);
    const dayNetCashFlow = subtractDecimals(dayNetReceipts, dayTotalExpenses);

    return {
      date: row.date,
      originalSales: row.original_sales,
      creditNotesAndCancellations: row.credit_notes,
      netSales: dayNetSales,
      grossReceipts: row.gross_receipts,
      samePeriodCollections: row.same_period_collections,
      previousInvoiceCollections: row.previous_invoice_collections,
      entryReversals: row.entry_reversals,
      cashRefunds: row.cash_refunds,
      netEffectiveReceipts: dayNetReceipts,
      operationalExpenses: row.operational_expenses,
      salaryAdvances: row.salary_advances,
      salaryPayments: row.salary_payments,
      totalCashExpenses: dayTotalExpenses,
      netCashFlow: dayNetCashFlow,
    };
  });

  // Legacy fields
  const legacyBilledTotal = legacyBilledRes.rows[0]?.billed_total ?? "0.00";
  const legacyInvCount = legacyBilledRes.rows[0]?.inv_count ?? 0;
  const legacyCashTotal = legacyCashRes.rows[0]?.cash_total ?? "0.00";
  const legacyReceiptCount = legacyCashRes.rows[0]?.receipt_count ?? 0;
  const legacyOutstanding = legacyOutstandingRes.rows[0]?.outstanding ?? "0.00";
  const legacyOpenCount = legacyOutstandingRes.rows[0]?.open_count ?? 0;

  return {
    dateFrom: period.dateFrom ?? "ALL_TIME",
    dateTo: period.dateTo ?? period.asOfDate,
    billedSalesTotal: legacyBilledTotal,
    issuedInvoiceCount: legacyInvCount,
    cashCollectedTotal: legacyCashTotal,
    receiptCount: legacyReceiptCount,
    outstandingReceivablesTotal: legacyOutstanding,
    openInvoicesCount: legacyOpenCount,
    recordedExpensesTotal: operationalExpenses,
    payrollApprovedLiabilityTotal: approvedLiabilityTotal,
    payrollCashPaidTotal: salaryPayments,
    dailySales: legacyDailyRes.rows.map((r) => ({
      businessDate: r.business_date,
      invoiceCount: r.invoice_count,
      billedTotal: r.billed_total,
      cashCollectedTotal: r.cash_collected,
    })),
    cashierCollections: cashierRes.rows.map((r) => ({
      userId: r.user_id,
      fullName: r.full_name,
      receiptCount: r.receipt_count,
      physicalCashMovement: r.physical_cash,
    })),
    expensesBreakdown: expenseCatRes.rows.map((r) => ({
      category: r.category,
      totalAmount: r.total_amount,
      entryCount: r.entry_count,
    })),
    period: {
      preset: period.preset,
      isAllTime: period.isAllTime,
      dateFrom: period.dateFrom,
      dateTo: period.dateTo,
      asOfDate: period.asOfDate,
      timezone: period.timezone,
    },
    sales: {
      originalSales,
      creditNotesAndCancellations,
      salesAdjustments: creditNotesAndCancellations,
      netSales,
      issuedInvoiceCount,
      creditNoteCount,
    },
    receipts: {
      grossReceipts,
      samePeriodCollections,
      previousInvoiceCollections,
      entryReversals,
      correctedReceipts,
      cashRefunds,
      netEffectiveReceipts,
      receiptCount,
    },
    outstanding: {
      periodInvoicesOutstanding,
      periodOpenInvoicesCount,
      overallCurrentOutstanding,
      overallOpenInvoicesCount,
      customerRefundLiabilities,
      refundLiabilityInvoicesCount,
      historicalAsOfOutstanding,
    },
    expenses: {
      operationalExpenses,
      salaryAdvances,
      salaryPayments,
      totalCashExpenses,
      categories,
    },
    cashFlow: {
      netEffectiveReceipts,
      totalCashExpenses,
      netCashFlow,
      disclaimer:
        "Operational net cash flow for the selected period (Net Effective Receipts minus Total Cash Expenses). This is not accounting profit and not a physical cash drawer balance.",
    },
    payroll: {
      approvedLiabilityTotal,
      salaryAdvancesTotal: salaryAdvances,
      netSalaryPaidTotal: salaryPayments,
    },
    dailySummary: {
      page,
      pageSize,
      totalDays,
      totalPages,
      rows: dailySummaryRows,
    },
  };
  } finally {
    if (hasConnect) {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
  }
}
