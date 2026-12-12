import type { Pool, PoolClient } from "pg";
import { decimalToCents, subtractDecimals, sumDecimals } from "./money.js";
import {
  daysBetweenInclusive,
  type ResolvedReportingPeriod,
} from "./reporting-period.js";

export interface DrillDownPagination {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface SalesDrillDownRow {
  eventId: string;
  eventType: "INVOICE" | "CREDIT_NOTE";
  referenceNumber: string;
  eventAt: string;
  invoiceId: number;
  invoiceNumber: string;
  invoiceIssuedAt: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  originalInvoiceAmount: string;
  paidAmount: string;
  outstandingBalance: string;
  invoiceStatus: string;
  adjustmentAmount: string;
  netContribution: string;
  reason: string | null;
}

export interface SalesDrillDownResult {
  period: {
    preset: string;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
  };
  eventType: "ALL" | "INVOICE" | "CREDIT_NOTE";
  search: string | null;
  pagination: DrillDownPagination;
  totals: {
    unfilteredOriginalSales: string;
    unfilteredCreditNotes: string;
    unfilteredNetSales: string;
    filteredOriginalSales: string;
    filteredCreditNotes: string;
    filteredNetSales: string;
  };
  rows: SalesDrillDownRow[];
}

export interface ReceiptsDrillDownRow {
  eventId: string;
  eventType: "PAYMENT" | "ENTRY_REVERSAL" | "CASH_REFUND";
  referenceNumber: string;
  eventAt: string;
  invoiceId: number;
  invoiceNumber: string;
  invoiceIssuedAt: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  amount: string;
  signedAmount: string;
  recordedByName: string;
  collectionClassification: "SAME_PERIOD" | "PREVIOUS_INVOICE" | "ADJUSTMENT";
  originalPaymentReceipt: string | null;
  reason: string | null;
}

export interface ReceiptsDrillDownResult {
  period: {
    preset: string;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
  };
  transactionType: "ALL" | "PAYMENT" | "ENTRY_REVERSAL" | "CASH_REFUND";
  collectionScope: "ALL" | "SAME_PERIOD" | "PREVIOUS_INVOICE";
  search: string | null;
  pagination: DrillDownPagination;
  totals: {
    unfilteredGrossReceipts: string;
    unfilteredSamePeriodCollections: string;
    unfilteredPreviousInvoiceCollections: string;
    unfilteredEntryReversals: string;
    unfilteredCashRefunds: string;
    unfilteredNetEffectiveReceipts: string;
    filteredGrossReceipts: string;
    filteredEntryReversals: string;
    filteredCashRefunds: string;
    filteredNetEffectiveReceipts: string;
  };
  rows: ReceiptsDrillDownRow[];
}

export type OutstandingDrillDownMode =
  | "period_invoices"
  | "overall_current"
  | "historical_as_of";

export interface OutstandingDrillDownRow {
  invoiceId: number;
  invoiceNumber: string;
  issuedAt: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  grandTotal: string;
  creditTotal: string;
  netPaid: string;
  balanceDue: string;
  refundDueToCustomer: string;
  paymentStatus: "UNPAID" | "PARTIAL" | "PAID";
}

export interface OutstandingDrillDownResult {
  period: {
    preset: string;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
  };
  mode: OutstandingDrillDownMode;
  statusFilter: "ALL" | "UNPAID" | "PARTIAL";
  search: string | null;
  asOfDate: string;
  available: boolean;
  unavailableReason: string | null;
  pagination: DrillDownPagination;
  totals: {
    unfilteredTotal: string;
    unfilteredOpenInvoicesCount: number;
    filteredTotal: string;
    filteredOpenInvoicesCount: number;
    customerRefundLiabilities: string;
  };
  rows: OutstandingDrillDownRow[];
}

export interface ExpensesDrillDownRow {
  eventId: string;
  eventType:
    | "OPERATIONAL_EXPENSE"
    | "OPERATIONAL_EXPENSE_ADJUSTMENT"
    | "SALARY_ADVANCE"
    | "SALARY_ADVANCE_ADJUSTMENT"
    | "SALARY_PAYMENT";
  referenceNumber: string;
  date: string;
  category: string;
  description: string;
  amount: string;
  originalAmount: string;
  hasAdjustment: boolean;
  recordedByName: string;
  workerId: number | null;
  workerName: string | null;
}

export interface ExpensesDrillDownResult {
  period: {
    preset: string;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
  };
  categoryFilter: string | null;
  search: string | null;
  pagination: DrillDownPagination;
  totals: {
    unfilteredOperationalExpenses: string;
    unfilteredSalaryAdvances: string;
    unfilteredSalaryPayments: string;
    unfilteredTotalCashExpenses: string;
    filteredTotalCashExpenses: string;
  };
  rows: ExpensesDrillDownRow[];
}

export interface CashFlowDrillDownRow {
  eventId: string;
  eventType:
    | "PAYMENT"
    | "ENTRY_REVERSAL"
    | "CASH_REFUND"
    | "OPERATIONAL_EXPENSE"
    | "OPERATIONAL_EXPENSE_ADJUSTMENT"
    | "SALARY_ADVANCE"
    | "SALARY_ADVANCE_ADJUSTMENT"
    | "SALARY_PAYMENT";
  direction: "INFLOW" | "OUTFLOW";
  referenceNumber: string;
  eventAt: string;
  category: string;
  description: string;
  amount: string;
  signedAmount: string;
  actorName: string;
}

export interface CashFlowDrillDownResult {
  period: {
    preset: string;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
  };
  flowDirection: "ALL" | "INFLOW" | "OUTFLOW";
  search: string | null;
  pagination: DrillDownPagination;
  breakdown: {
    grossReceipts: string;
    entryReversals: string;
    correctedReceipts: string;
    cashRefunds: string;
    netEffectiveReceipts: string;
    operationalExpenses: string;
    salaryAdvances: string;
    salaryPayments: string;
    totalCashExpenses: string;
    netCashFlow: string;
    filteredNetContribution: string;
  };
  rows: CashFlowDrillDownRow[];
}

export interface FinancialTrendPoint {
  bucket: string;
  label: string;
  originalSales: string;
  netSales: string;
  netEffectiveReceipts: string;
  totalCashExpenses: string;
  netCashFlow: string;
}

export interface FinancialTrendsResult {
  period: {
    preset: string;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
  };
  granularity: "daily" | "monthly";
  isTruncated: boolean;
  points: FinancialTrendPoint[];
  expenseCategories: Array<{
    category: string;
    totalAmount: string;
  }>;
}

function escapeLikePattern(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return `%${trimmed.replace(/[%_\\]/g, "\\$&")}%`;
}

function normalizePagination(page?: number, pageSize?: number): {
  page: number;
  pageSize: number;
  offset: number;
} {
  const safePage = Math.max(1, Math.trunc(page ?? 1));
  const safeSize = Math.min(100, Math.max(1, Math.trunc(pageSize ?? 25)));
  return {
    page: safePage,
    pageSize: safeSize,
    offset: (safePage - 1) * safeSize,
  };
}

async function withReadOnlySnapshot<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

function formatPeriodMeta(period: ResolvedReportingPeriod) {
  return {
    preset: period.preset,
    isAllTime: period.isAllTime,
    dateFrom: period.dateFrom,
    dateTo: period.dateTo,
    asOfDate: period.asOfDate,
    timezone: period.timezone,
  };
}

export async function fetchSalesDrillDown(
  pool: Pool,
  params: {
    period: ResolvedReportingPeriod;
    eventType?: "ALL" | "INVOICE" | "CREDIT_NOTE";
    search?: string;
    page?: number;
    pageSize?: number;
  }
): Promise<SalesDrillDownResult> {
  const { period } = params;
  const eventType = params.eventType ?? "ALL";
  const searchPattern = escapeLikePattern(params.search);
  const { page, pageSize, offset } = normalizePagination(params.page, params.pageSize);

  return withReadOnlySnapshot(pool, async (client) => {
    const startTs = period.startTimestamp;
    const endTs = period.endExclusiveTimestamp;

    const unfilteredRes = await client.query<{ orig: string; cn: string }>(
        `SELECT
           (SELECT COALESCE(SUM(grand_total), 0)::numeric(18, 2)::text
            FROM public.invoices
            WHERE ($1::timestamptz IS NULL OR issued_at >= $1::timestamptz)
              AND ($2::timestamptz IS NULL OR issued_at < $2::timestamptz)) AS orig,
           (SELECT COALESCE(SUM(credit_amount), 0)::numeric(18, 2)::text
            FROM public.credit_notes
            WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
              AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)) AS cn`,
        [startTs, endTs]
      );
    const filteredAggRes = await client.query<{ orig: string; cn: string; total_items: number }>(
        `WITH events AS (
           SELECT
             'INVOICE'::text AS event_type,
             i.invoice_number AS reference_number,
             i.customer_name_snapshot AS customer_name,
             i.customer_phone_snapshot AS customer_phone,
             i.invoice_number AS invoice_number,
             i.grand_total AS orig_contrib,
             0::numeric(18, 2) AS cn_contrib
           FROM public.invoices i
           WHERE ($1::timestamptz IS NULL OR i.issued_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR i.issued_at < $2::timestamptz)
           UNION ALL
           SELECT
             'CREDIT_NOTE'::text AS event_type,
             cn.credit_note_number AS reference_number,
             i.customer_name_snapshot AS customer_name,
             i.customer_phone_snapshot AS customer_phone,
             i.invoice_number AS invoice_number,
             0::numeric(18, 2) AS orig_contrib,
             cn.credit_amount AS cn_contrib
           FROM public.credit_notes cn
           JOIN public.invoices i ON i.id = cn.invoice_id
           WHERE ($1::timestamptz IS NULL OR cn.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR cn.created_at < $2::timestamptz)
         )
         SELECT
           COALESCE(SUM(orig_contrib), 0)::numeric(18, 2)::text AS orig,
           COALESCE(SUM(cn_contrib), 0)::numeric(18, 2)::text AS cn,
           COUNT(*)::int AS total_items
         FROM events
         WHERE ($3::text = 'ALL' OR event_type = $3::text)
           AND ($4::text IS NULL
                OR reference_number ILIKE $4 ESCAPE '\\'
                OR invoice_number ILIKE $4 ESCAPE '\\'
                OR customer_name ILIKE $4 ESCAPE '\\'
                OR customer_phone ILIKE $4 ESCAPE '\\')`,
        [startTs, endTs, eventType, searchPattern]
      );
    const rowsRes = await client.query<{
        record_id: string;
        event_type: "INVOICE" | "CREDIT_NOTE";
        reference_number: string;
        event_at: string;
        invoice_id: string;
        invoice_number: string;
        invoice_issued_at: string;
        customer_id: string;
        customer_name: string;
        customer_phone: string;
        original_invoice_amount: string;
        paid_amount: string;
        outstanding_balance: string;
        invoice_status: string;
        adjustment_amount: string;
        net_contribution: string;
        reason: string | null;
      }>(
        `WITH events AS (
           SELECT
             i.id::text AS record_id,
             'INVOICE'::text AS event_type,
             i.invoice_number AS reference_number,
             i.issued_at AS event_at,
             i.id AS invoice_id,
             i.invoice_number AS invoice_number,
             i.issued_at AS invoice_issued_at,
             i.customer_id,
             i.customer_name_snapshot AS customer_name,
             i.customer_phone_snapshot AS customer_phone,
             i.grand_total::numeric(18, 2) AS original_invoice_amount,
             COALESCE(ilv.effective_paid, 0)::numeric(18, 2) AS paid_amount,
             COALESCE(ilv.balance_due, 0)::numeric(18, 2) AS outstanding_balance,
             i.status AS invoice_status,
             0::numeric(18, 2) AS adjustment_amount,
             i.grand_total::numeric(18, 2) AS net_contribution,
             NULL::text AS reason
           FROM public.invoices i
           LEFT JOIN public.invoice_ledger_view ilv ON ilv.invoice_id = i.id
           WHERE ($1::timestamptz IS NULL OR i.issued_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR i.issued_at < $2::timestamptz)
           UNION ALL
           SELECT
             cn.id::text AS record_id,
             'CREDIT_NOTE'::text AS event_type,
             cn.credit_note_number AS reference_number,
             cn.created_at AS event_at,
             i.id AS invoice_id,
             i.invoice_number AS invoice_number,
             i.issued_at AS invoice_issued_at,
             i.customer_id,
             i.customer_name_snapshot AS customer_name,
             i.customer_phone_snapshot AS customer_phone,
             i.grand_total::numeric(18, 2) AS original_invoice_amount,
             COALESCE(ilv.effective_paid, 0)::numeric(18, 2) AS paid_amount,
             COALESCE(ilv.balance_due, 0)::numeric(18, 2) AS outstanding_balance,
             i.status AS invoice_status,
             cn.credit_amount::numeric(18, 2) AS adjustment_amount,
             (-cn.credit_amount)::numeric(18, 2) AS net_contribution,
             cn.reason
           FROM public.credit_notes cn
           JOIN public.invoices i ON i.id = cn.invoice_id
           LEFT JOIN public.invoice_ledger_view ilv ON ilv.invoice_id = i.id
           WHERE ($1::timestamptz IS NULL OR cn.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR cn.created_at < $2::timestamptz)
         )
         SELECT
           record_id,
           event_type,
           reference_number,
           event_at::text,
           invoice_id::text,
           invoice_number,
           invoice_issued_at::text,
           customer_id::text,
           customer_name,
           customer_phone,
           original_invoice_amount::text,
           paid_amount::text,
           outstanding_balance::text,
           invoice_status,
           adjustment_amount::text,
           net_contribution::text,
           reason
         FROM events
         WHERE ($3::text = 'ALL' OR event_type = $3::text)
           AND ($4::text IS NULL
                OR reference_number ILIKE $4 ESCAPE '\\'
                OR invoice_number ILIKE $4 ESCAPE '\\'
                OR customer_name ILIKE $4 ESCAPE '\\'
                OR customer_phone ILIKE $4 ESCAPE '\\')
         ORDER BY event_at DESC, event_type ASC, record_id::bigint DESC
         LIMIT $5 OFFSET $6`,
        [startTs, endTs, eventType, searchPattern, pageSize, offset]
      );

    const unOrig = unfilteredRes.rows[0]?.orig ?? "0.00";
    const unCn = unfilteredRes.rows[0]?.cn ?? "0.00";
    const fOrig = filteredAggRes.rows[0]?.orig ?? "0.00";
    const fCn = filteredAggRes.rows[0]?.cn ?? "0.00";
    const totalItems = filteredAggRes.rows[0]?.total_items ?? 0;

    return {
      period: formatPeriodMeta(period),
      eventType,
      search: params.search?.trim() || null,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize),
      },
      totals: {
        unfilteredOriginalSales: unOrig,
        unfilteredCreditNotes: unCn,
        unfilteredNetSales: subtractDecimals(unOrig, unCn),
        filteredOriginalSales: fOrig,
        filteredCreditNotes: fCn,
        filteredNetSales: subtractDecimals(fOrig, fCn),
      },
      rows: rowsRes.rows.map((r) => ({
        eventId: `${r.event_type}:${r.record_id}`,
        eventType: r.event_type,
        referenceNumber: r.reference_number,
        eventAt: r.event_at,
        invoiceId: Number(r.invoice_id),
        invoiceNumber: r.invoice_number,
        invoiceIssuedAt: r.invoice_issued_at,
        customerId: Number(r.customer_id),
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        originalInvoiceAmount: r.original_invoice_amount,
        paidAmount: r.paid_amount,
        outstandingBalance: r.outstanding_balance,
        invoiceStatus: r.invoice_status,
        adjustmentAmount: r.adjustment_amount,
        netContribution: r.net_contribution,
        reason: r.reason,
      })),
    };
  });
}

export async function fetchReceiptsDrillDown(
  pool: Pool,
  params: {
    period: ResolvedReportingPeriod;
    transactionType?: "ALL" | "PAYMENT" | "ENTRY_REVERSAL" | "CASH_REFUND";
    collectionScope?: "ALL" | "SAME_PERIOD" | "PREVIOUS_INVOICE";
    search?: string;
    page?: number;
    pageSize?: number;
  }
): Promise<ReceiptsDrillDownResult> {
  const { period } = params;
  const transactionType = params.transactionType ?? "ALL";
  const collectionScope = params.collectionScope ?? "ALL";
  const searchPattern = escapeLikePattern(params.search);
  const { page, pageSize, offset } = normalizePagination(params.page, params.pageSize);

  return withReadOnlySnapshot(pool, async (client) => {
    const startTs = period.startTimestamp;
    const endTs = period.endExclusiveTimestamp;

    const unPayRes = await client.query<{ gross: string; same_period: string; prev_inv: string }>(
        `SELECT
           COALESCE(SUM(p.amount), 0)::numeric(18, 2)::text AS gross,
           COALESCE(SUM(p.amount) FILTER (WHERE $1::timestamptz IS NULL OR i.issued_at >= $1::timestamptz), 0)::numeric(18, 2)::text AS same_period,
           COALESCE(SUM(p.amount) FILTER (WHERE $1::timestamptz IS NOT NULL AND i.issued_at < $1::timestamptz), 0)::numeric(18, 2)::text AS prev_inv
         FROM public.payments p
         JOIN public.invoices i ON i.id = p.invoice_id
         WHERE ($1::timestamptz IS NULL OR p.created_at >= $1::timestamptz)
           AND ($2::timestamptz IS NULL OR p.created_at < $2::timestamptz)`,
        [startTs, endTs]
      );
    const unAdjRes = await client.query<{ reversals: string; refunds: string }>(
        `SELECT
           COALESCE(SUM(adjustment_amount) FILTER (WHERE adjustment_type = 'ENTRY_REVERSAL'), 0)::numeric(18, 2)::text AS reversals,
           COALESCE(SUM(adjustment_amount) FILTER (WHERE adjustment_type = 'CASH_REFUND'), 0)::numeric(18, 2)::text AS refunds
         FROM public.payment_adjustments
         WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
           AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)`,
        [startTs, endTs]
      );
    const filteredAggRes = await client.query<{
        gross: string;
        reversals: string;
        refunds: string;
        total_items: number;
      }>(
        `WITH events AS (
           SELECT
             'PAYMENT'::text AS event_type,
             p.receipt_number AS reference_number,
             i.invoice_number,
             i.customer_name_snapshot AS customer_name,
             i.customer_phone_snapshot AS customer_phone,
             CASE
               WHEN $1::timestamptz IS NULL OR i.issued_at >= $1::timestamptz THEN 'SAME_PERIOD'
               ELSE 'PREVIOUS_INVOICE'
             END AS collection_classification,
             p.amount::numeric(18, 2) AS gross_contrib,
             0::numeric(18, 2) AS rev_contrib,
             0::numeric(18, 2) AS ref_contrib
           FROM public.payments p
           JOIN public.invoices i ON i.id = p.invoice_id
           WHERE ($1::timestamptz IS NULL OR p.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR p.created_at < $2::timestamptz)
           UNION ALL
           SELECT
             pa.adjustment_type::text AS event_type,
             pa.adjustment_number AS reference_number,
             i.invoice_number,
             i.customer_name_snapshot AS customer_name,
             i.customer_phone_snapshot AS customer_phone,
             'ADJUSTMENT'::text AS collection_classification,
             0::numeric(18, 2) AS gross_contrib,
             CASE WHEN pa.adjustment_type = 'ENTRY_REVERSAL' THEN pa.adjustment_amount ELSE 0 END AS rev_contrib,
             CASE WHEN pa.adjustment_type = 'CASH_REFUND' THEN pa.adjustment_amount ELSE 0 END AS ref_contrib
           FROM public.payment_adjustments pa
           JOIN public.payments p ON p.id = pa.payment_id
           JOIN public.invoices i ON i.id = p.invoice_id
           WHERE ($1::timestamptz IS NULL OR pa.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR pa.created_at < $2::timestamptz)
         )
         SELECT
           COALESCE(SUM(gross_contrib), 0)::numeric(18, 2)::text AS gross,
           COALESCE(SUM(rev_contrib), 0)::numeric(18, 2)::text AS reversals,
           COALESCE(SUM(ref_contrib), 0)::numeric(18, 2)::text AS refunds,
           COUNT(*)::int AS total_items
         FROM events
         WHERE ($3::text = 'ALL' OR event_type = $3::text)
           AND ($4::text = 'ALL' OR collection_classification = $4::text)
           AND ($5::text IS NULL
                OR reference_number ILIKE $5 ESCAPE '\\'
                OR invoice_number ILIKE $5 ESCAPE '\\'
                OR customer_name ILIKE $5 ESCAPE '\\'
                OR customer_phone ILIKE $5 ESCAPE '\\')`,
        [startTs, endTs, transactionType, collectionScope, searchPattern]
      );
    const rowsRes = await client.query<{
        record_id: string;
        event_type: "PAYMENT" | "ENTRY_REVERSAL" | "CASH_REFUND";
        reference_number: string;
        event_at: string;
        invoice_id: string;
        invoice_number: string;
        invoice_issued_at: string;
        customer_id: string;
        customer_name: string;
        customer_phone: string;
        amount: string;
        signed_amount: string;
        recorded_by_name: string;
        collection_classification: "SAME_PERIOD" | "PREVIOUS_INVOICE" | "ADJUSTMENT";
        original_payment_receipt: string | null;
        reason: string | null;
      }>(
        `WITH events AS (
           SELECT
             p.id::text AS record_id,
             'PAYMENT'::text AS event_type,
             p.receipt_number AS reference_number,
             p.created_at AS event_at,
             i.id AS invoice_id,
             i.invoice_number,
             i.issued_at AS invoice_issued_at,
             i.customer_id,
             i.customer_name_snapshot AS customer_name,
             i.customer_phone_snapshot AS customer_phone,
             p.amount::numeric(18, 2) AS amount,
             p.amount::numeric(18, 2) AS signed_amount,
             u.full_name AS recorded_by_name,
             CASE
               WHEN $1::timestamptz IS NULL OR i.issued_at >= $1::timestamptz THEN 'SAME_PERIOD'
               ELSE 'PREVIOUS_INVOICE'
             END AS collection_classification,
             NULL::text AS original_payment_receipt,
             p.notes AS reason
           FROM public.payments p
           JOIN public.invoices i ON i.id = p.invoice_id
           JOIN public.users u ON u.id = p.cashier_user_id
           WHERE ($1::timestamptz IS NULL OR p.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR p.created_at < $2::timestamptz)
           UNION ALL
           SELECT
             pa.id::text AS record_id,
             pa.adjustment_type::text AS event_type,
             pa.adjustment_number AS reference_number,
             pa.created_at AS event_at,
             i.id AS invoice_id,
             i.invoice_number,
             i.issued_at AS invoice_issued_at,
             i.customer_id,
             i.customer_name_snapshot AS customer_name,
             i.customer_phone_snapshot AS customer_phone,
             pa.adjustment_amount::numeric(18, 2) AS amount,
             (-pa.adjustment_amount)::numeric(18, 2) AS signed_amount,
             u.full_name AS recorded_by_name,
             'ADJUSTMENT'::text AS collection_classification,
             p.receipt_number AS original_payment_receipt,
             pa.reason
           FROM public.payment_adjustments pa
           JOIN public.payments p ON p.id = pa.payment_id
           JOIN public.invoices i ON i.id = p.invoice_id
           JOIN public.users u ON u.id = pa.performed_by_user_id
           WHERE ($1::timestamptz IS NULL OR pa.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR pa.created_at < $2::timestamptz)
         )
         SELECT
           record_id,
           event_type,
           reference_number,
           event_at::text,
           invoice_id::text,
           invoice_number,
           invoice_issued_at::text,
           customer_id::text,
           customer_name,
           customer_phone,
           amount::text,
           signed_amount::text,
           recorded_by_name,
           collection_classification,
           original_payment_receipt,
           reason
         FROM events
         WHERE ($3::text = 'ALL' OR event_type = $3::text)
           AND ($4::text = 'ALL' OR collection_classification = $4::text)
           AND ($5::text IS NULL
                OR reference_number ILIKE $5 ESCAPE '\\'
                OR invoice_number ILIKE $5 ESCAPE '\\'
                OR customer_name ILIKE $5 ESCAPE '\\'
                OR customer_phone ILIKE $5 ESCAPE '\\')
         ORDER BY event_at DESC, event_type ASC, record_id::bigint DESC
         LIMIT $6 OFFSET $7`,
        [startTs, endTs, transactionType, collectionScope, searchPattern, pageSize, offset]
      );

    const unGross = unPayRes.rows[0]?.gross ?? "0.00";
    const unSame = unPayRes.rows[0]?.same_period ?? "0.00";
    const unPrev = unPayRes.rows[0]?.prev_inv ?? "0.00";
    const unRev = unAdjRes.rows[0]?.reversals ?? "0.00";
    const unRef = unAdjRes.rows[0]?.refunds ?? "0.00";
    const unNet = subtractDecimals(subtractDecimals(unGross, unRev), unRef);

    const fGross = filteredAggRes.rows[0]?.gross ?? "0.00";
    const fRev = filteredAggRes.rows[0]?.reversals ?? "0.00";
    const fRef = filteredAggRes.rows[0]?.refunds ?? "0.00";
    const fNet = subtractDecimals(subtractDecimals(fGross, fRev), fRef);
    const totalItems = filteredAggRes.rows[0]?.total_items ?? 0;

    return {
      period: formatPeriodMeta(period),
      transactionType,
      collectionScope,
      search: params.search?.trim() || null,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize),
      },
      totals: {
        unfilteredGrossReceipts: unGross,
        unfilteredSamePeriodCollections: unSame,
        unfilteredPreviousInvoiceCollections: unPrev,
        unfilteredEntryReversals: unRev,
        unfilteredCashRefunds: unRef,
        unfilteredNetEffectiveReceipts: unNet,
        filteredGrossReceipts: fGross,
        filteredEntryReversals: fRev,
        filteredCashRefunds: fRef,
        filteredNetEffectiveReceipts: fNet,
      },
      rows: rowsRes.rows.map((r) => ({
        eventId: `${r.event_type}:${r.record_id}`,
        eventType: r.event_type,
        referenceNumber: r.reference_number,
        eventAt: r.event_at,
        invoiceId: Number(r.invoice_id),
        invoiceNumber: r.invoice_number,
        invoiceIssuedAt: r.invoice_issued_at,
        customerId: Number(r.customer_id),
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        amount: r.amount,
        signedAmount: r.signed_amount,
        recordedByName: r.recorded_by_name,
        collectionClassification: r.collection_classification,
        originalPaymentReceipt: r.original_payment_receipt,
        reason: r.reason,
      })),
    };
  });
}

export async function fetchOutstandingDrillDown(
  pool: Pool,
  params: {
    period: ResolvedReportingPeriod;
    mode?: OutstandingDrillDownMode;
    statusFilter?: "ALL" | "UNPAID" | "PARTIAL";
    search?: string;
    page?: number;
    pageSize?: number;
  }
): Promise<OutstandingDrillDownResult> {
  const { period } = params;
  const mode = params.mode ?? "period_invoices";
  const statusFilter = params.statusFilter ?? "ALL";
  const searchPattern = escapeLikePattern(params.search);
  const { page, pageSize, offset } = normalizePagination(params.page, params.pageSize);

  return withReadOnlySnapshot(pool, async (client) => {
    if (mode === "historical_as_of") {
      const asOfTs = period.asOfEndExclusiveTimestamp;
      const checkRes = await client.query<{ unbacked_cancelled_count: number }>(
          `SELECT COUNT(*) FILTER (
             WHERE i.status = 'CANCELLED'
               AND NOT EXISTS (SELECT 1 FROM public.credit_notes cn WHERE cn.invoice_id = i.id)
           )::int AS unbacked_cancelled_count
           FROM public.invoices i
           WHERE i.issued_at < $1::timestamptz`,
          [asOfTs]
        );
      const unfilteredRes = await client.query<{ total: string; open_count: number; refund_liab: string }>(
          `WITH cn AS (
             SELECT invoice_id, COALESCE(SUM(credit_amount), 0) AS credit_total
             FROM public.credit_notes WHERE created_at < $1::timestamptz GROUP BY invoice_id
           ),
           pay AS (
             SELECT invoice_id, COALESCE(SUM(amount), 0) AS gross_paid
             FROM public.payments WHERE created_at < $1::timestamptz GROUP BY invoice_id
           ),
           adj AS (
             SELECT p.invoice_id, COALESCE(SUM(pa.adjustment_amount), 0) AS adj_total
             FROM public.payment_adjustments pa
             JOIN public.payments p ON p.id = pa.payment_id
             WHERE pa.created_at < $1::timestamptz GROUP BY p.invoice_id
           ),
           per_inv AS (
             SELECT
               (i.grand_total - COALESCE(cn.credit_total, 0) - (COALESCE(pay.gross_paid, 0) - COALESCE(adj.adj_total, 0))) AS signed_bal
             FROM public.invoices i
             LEFT JOIN cn ON cn.invoice_id = i.id
             LEFT JOIN pay ON pay.invoice_id = i.id
             LEFT JOIN adj ON adj.invoice_id = i.id
             WHERE i.issued_at < $1::timestamptz
           )
           SELECT
             COALESCE(SUM(GREATEST(signed_bal, 0)), 0)::numeric(18, 2)::text AS total,
             COUNT(*) FILTER (WHERE signed_bal > 0.00)::int AS open_count,
             COALESCE(SUM(ABS(LEAST(signed_bal, 0))), 0)::numeric(18, 2)::text AS refund_liab
           FROM per_inv`,
          [asOfTs]
        );
      const filteredAggRes = await client.query<{ total: string; open_count: number }>(
          `WITH cn AS (
             SELECT invoice_id, COALESCE(SUM(credit_amount), 0) AS credit_total
             FROM public.credit_notes WHERE created_at < $1::timestamptz GROUP BY invoice_id
           ),
           pay AS (
             SELECT invoice_id, COALESCE(SUM(amount), 0) AS gross_paid
             FROM public.payments WHERE created_at < $1::timestamptz GROUP BY invoice_id
           ),
           adj AS (
             SELECT p.invoice_id, COALESCE(SUM(pa.adjustment_amount), 0) AS adj_total
             FROM public.payment_adjustments pa
             JOIN public.payments p ON p.id = pa.payment_id
             WHERE pa.created_at < $1::timestamptz GROUP BY p.invoice_id
           ),
           per_inv AS (
             SELECT
               i.invoice_number,
               i.customer_name_snapshot,
               i.customer_phone_snapshot,
               (COALESCE(pay.gross_paid, 0) - COALESCE(adj.adj_total, 0)) AS net_paid,
               (i.grand_total - COALESCE(cn.credit_total, 0) - (COALESCE(pay.gross_paid, 0) - COALESCE(adj.adj_total, 0))) AS signed_bal
             FROM public.invoices i
             LEFT JOIN cn ON cn.invoice_id = i.id
             LEFT JOIN pay ON pay.invoice_id = i.id
             LEFT JOIN adj ON adj.invoice_id = i.id
             WHERE i.issued_at < $1::timestamptz
           )
           SELECT
             COALESCE(SUM(signed_bal), 0)::numeric(18, 2)::text AS total,
             COUNT(*)::int AS open_count
           FROM per_inv
           WHERE signed_bal > 0.00
             AND ($2::text = 'ALL'
                  OR ($2::text = 'UNPAID' AND net_paid <= 0.00)
                  OR ($2::text = 'PARTIAL' AND net_paid > 0.00))
             AND ($3::text IS NULL
                  OR invoice_number ILIKE $3 ESCAPE '\\'
                  OR customer_name_snapshot ILIKE $3 ESCAPE '\\'
                  OR customer_phone_snapshot ILIKE $3 ESCAPE '\\')`,
          [asOfTs, statusFilter, searchPattern]
        );
      const rowsRes = await client.query<{
          invoice_id: string;
          invoice_number: string;
          issued_at: string;
          customer_id: string;
          customer_name: string;
          customer_phone: string;
          grand_total: string;
          credit_total: string;
          net_paid: string;
          balance_due: string;
          refund_due_to_customer: string;
          payment_status: "UNPAID" | "PARTIAL" | "PAID";
        }>(
          `WITH cn AS (
             SELECT invoice_id, COALESCE(SUM(credit_amount), 0) AS credit_total
             FROM public.credit_notes WHERE created_at < $1::timestamptz GROUP BY invoice_id
           ),
           pay AS (
             SELECT invoice_id, COALESCE(SUM(amount), 0) AS gross_paid
             FROM public.payments WHERE created_at < $1::timestamptz GROUP BY invoice_id
           ),
           adj AS (
             SELECT p.invoice_id, COALESCE(SUM(pa.adjustment_amount), 0) AS adj_total
             FROM public.payment_adjustments pa
             JOIN public.payments p ON p.id = pa.payment_id
             WHERE pa.created_at < $1::timestamptz GROUP BY p.invoice_id
           ),
           per_inv AS (
             SELECT
               i.id AS invoice_id,
               i.invoice_number,
               i.issued_at,
               i.customer_id,
               i.customer_name_snapshot AS customer_name,
               i.customer_phone_snapshot AS customer_phone,
               i.grand_total::numeric(18, 2) AS grand_total,
               COALESCE(cn.credit_total, 0)::numeric(18, 2) AS credit_total,
               (COALESCE(pay.gross_paid, 0) - COALESCE(adj.adj_total, 0))::numeric(18, 2) AS net_paid,
               (i.grand_total - COALESCE(cn.credit_total, 0) - (COALESCE(pay.gross_paid, 0) - COALESCE(adj.adj_total, 0)))::numeric(18, 2) AS signed_bal
             FROM public.invoices i
             LEFT JOIN cn ON cn.invoice_id = i.id
             LEFT JOIN pay ON pay.invoice_id = i.id
             LEFT JOIN adj ON adj.invoice_id = i.id
             WHERE i.issued_at < $1::timestamptz
           )
           SELECT
             invoice_id::text,
             invoice_number,
             issued_at::text,
             customer_id::text,
             customer_name,
             customer_phone,
             grand_total::text,
             credit_total::text,
             net_paid::text,
             GREATEST(signed_bal, 0)::numeric(18, 2)::text AS balance_due,
             ABS(LEAST(signed_bal, 0))::numeric(18, 2)::text AS refund_due_to_customer,
             CASE WHEN net_paid > 0.00 THEN 'PARTIAL' ELSE 'UNPAID' END AS payment_status
           FROM per_inv
           WHERE signed_bal > 0.00
             AND ($2::text = 'ALL'
                  OR ($2::text = 'UNPAID' AND net_paid <= 0.00)
                  OR ($2::text = 'PARTIAL' AND net_paid > 0.00))
             AND ($3::text IS NULL
                  OR invoice_number ILIKE $3 ESCAPE '\\'
                  OR customer_name ILIKE $3 ESCAPE '\\'
                  OR customer_phone ILIKE $3 ESCAPE '\\')
           ORDER BY issued_at DESC, invoice_id DESC
           LIMIT $4 OFFSET $5`,
          [asOfTs, statusFilter, searchPattern, pageSize, offset]
        );

      const unbacked = (checkRes.rows[0]?.unbacked_cancelled_count ?? 0) > 0;
      if (unbacked) {
        return {
          period: formatPeriodMeta(period),
          mode,
          statusFilter,
          search: params.search?.trim() || null,
          asOfDate: period.asOfDate,
          available: false,
          unavailableReason:
            "Historical reconstruction unavailable because one or more cancelled invoices lack credit note records.",
          pagination: { page, pageSize, totalItems: 0, totalPages: 0 },
          totals: {
            unfilteredTotal: "0.00",
            unfilteredOpenInvoicesCount: 0,
            filteredTotal: "0.00",
            filteredOpenInvoicesCount: 0,
            customerRefundLiabilities: "0.00",
          },
          rows: [],
        };
      }

      const totalItems = filteredAggRes.rows[0]?.open_count ?? 0;
      return {
        period: formatPeriodMeta(period),
        mode,
        statusFilter,
        search: params.search?.trim() || null,
        asOfDate: period.asOfDate,
        available: true,
        unavailableReason: null,
        pagination: {
          page,
          pageSize,
          totalItems,
          totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize),
        },
        totals: {
          unfilteredTotal: unfilteredRes.rows[0]?.total ?? "0.00",
          unfilteredOpenInvoicesCount: unfilteredRes.rows[0]?.open_count ?? 0,
          filteredTotal: filteredAggRes.rows[0]?.total ?? "0.00",
          filteredOpenInvoicesCount: totalItems,
          customerRefundLiabilities: unfilteredRes.rows[0]?.refund_liab ?? "0.00",
        },
        rows: rowsRes.rows.map((r) => ({
          invoiceId: Number(r.invoice_id),
          invoiceNumber: r.invoice_number,
          issuedAt: r.issued_at,
          customerId: Number(r.customer_id),
          customerName: r.customer_name,
          customerPhone: r.customer_phone,
          grandTotal: r.grand_total,
          creditTotal: r.credit_total,
          netPaid: r.net_paid,
          balanceDue: r.balance_due,
          refundDueToCustomer: r.refund_due_to_customer,
          paymentStatus: r.payment_status,
        })),
      };
    }

    // Current balances: period_invoices vs overall_current
    const dateFromBound = mode === "period_invoices" ? period.dateFrom : null;
    const dateToBound = mode === "period_invoices" ? period.dateTo : null;

    const unfilteredRes = await client.query<{ total: string; open_count: number }>(
        `SELECT COALESCE(SUM(GREATEST(balance_due, 0)), 0)::numeric(18, 2)::text AS total,
                COUNT(*) FILTER (WHERE balance_due > 0.00)::int AS open_count
         FROM public.invoice_ledger_view
         WHERE invoice_status = 'ISSUED'
           AND balance_due > 0.00
           AND ($1::date IS NULL OR business_date >= $1::date)
           AND ($2::date IS NULL OR business_date <= $2::date)`,
        [dateFromBound, dateToBound]
      );
    const refundRes = await client.query<{ refund_liab: string }>(
        `SELECT COALESCE(SUM(refund_due_to_customer), 0)::numeric(18, 2)::text AS refund_liab
         FROM public.invoice_ledger_view`
      );
    const filteredAggRes = await client.query<{ total: string; open_count: number }>(
        `SELECT COALESCE(SUM(GREATEST(balance_due, 0)), 0)::numeric(18, 2)::text AS total,
                COUNT(*)::int AS open_count
         FROM public.invoice_ledger_view
         WHERE invoice_status = 'ISSUED'
           AND balance_due > 0.00
           AND ($1::date IS NULL OR business_date >= $1::date)
           AND ($2::date IS NULL OR business_date <= $2::date)
           AND ($3::text = 'ALL'
                OR ($3::text = 'UNPAID' AND effective_paid <= 0.00)
                OR ($3::text = 'PARTIAL' AND effective_paid > 0.00))
           AND ($4::text IS NULL
                OR invoice_number ILIKE $4 ESCAPE '\\'
                OR customer_name_snapshot ILIKE $4 ESCAPE '\\'
                OR customer_phone_snapshot ILIKE $4 ESCAPE '\\')`,
        [dateFromBound, dateToBound, statusFilter, searchPattern]
      );
    const rowsRes = await client.query<{
        invoice_id: string;
        invoice_number: string;
        issued_at: string;
        customer_id: string;
        customer_name_snapshot: string;
        customer_phone_snapshot: string;
        grand_total: string;
        credit_total: string;
        net_paid: string;
        balance_due: string;
        refund_due_to_customer: string;
        payment_status: "UNPAID" | "PARTIAL" | "PAID";
      }>(
        `SELECT
           invoice_id::text,
           invoice_number,
           issued_at::text,
           customer_id::text,
           customer_name_snapshot,
           customer_phone_snapshot,
           original_grand_total::numeric(18, 2)::text AS grand_total,
           COALESCE(total_credited, 0)::numeric(18, 2)::text AS credit_total,
           COALESCE(effective_paid, 0)::numeric(18, 2)::text AS net_paid,
           balance_due::numeric(18, 2)::text,
           COALESCE(refund_due_to_customer, 0)::numeric(18, 2)::text AS refund_due_to_customer,
           CASE WHEN COALESCE(effective_paid, 0) > 0.00 THEN 'PARTIAL' ELSE 'UNPAID' END AS payment_status
         FROM public.invoice_ledger_view
         WHERE invoice_status = 'ISSUED'
           AND balance_due > 0.00
           AND ($1::date IS NULL OR business_date >= $1::date)
           AND ($2::date IS NULL OR business_date <= $2::date)
           AND ($3::text = 'ALL'
                OR ($3::text = 'UNPAID' AND effective_paid <= 0.00)
                OR ($3::text = 'PARTIAL' AND effective_paid > 0.00))
           AND ($4::text IS NULL
                OR invoice_number ILIKE $4 ESCAPE '\\'
                OR customer_name_snapshot ILIKE $4 ESCAPE '\\'
                OR customer_phone_snapshot ILIKE $4 ESCAPE '\\')
         ORDER BY issued_at DESC, invoice_id DESC
         LIMIT $5 OFFSET $6`,
        [dateFromBound, dateToBound, statusFilter, searchPattern, pageSize, offset]
      );

    const totalItems = filteredAggRes.rows[0]?.open_count ?? 0;
    return {
      period: formatPeriodMeta(period),
      mode,
      statusFilter,
      search: params.search?.trim() || null,
      asOfDate: period.asOfDate,
      available: true,
      unavailableReason: null,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize),
      },
      totals: {
        unfilteredTotal: unfilteredRes.rows[0]?.total ?? "0.00",
        unfilteredOpenInvoicesCount: unfilteredRes.rows[0]?.open_count ?? 0,
        filteredTotal: filteredAggRes.rows[0]?.total ?? "0.00",
        filteredOpenInvoicesCount: totalItems,
        customerRefundLiabilities: refundRes.rows[0]?.refund_liab ?? "0.00",
      },
      rows: rowsRes.rows.map((r) => ({
        invoiceId: Number(r.invoice_id),
        invoiceNumber: r.invoice_number,
        issuedAt: r.issued_at,
        customerId: Number(r.customer_id),
        customerName: r.customer_name_snapshot,
        customerPhone: r.customer_phone_snapshot,
        grandTotal: r.grand_total,
        creditTotal: r.credit_total,
        netPaid: r.net_paid,
        balanceDue: r.balance_due,
        refundDueToCustomer: r.refund_due_to_customer,
        paymentStatus: r.payment_status,
      })),
    };
  });
}

export async function fetchExpensesDrillDown(
  pool: Pool,
  params: {
    period: ResolvedReportingPeriod;
    category?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }
): Promise<ExpensesDrillDownResult> {
  const { period } = params;
  const rawCat = params.category?.trim();
  const categoryFilter = rawCat && rawCat !== "ALL" ? rawCat : null;
  const searchPattern = escapeLikePattern(params.search);
  const { page, pageSize, offset } = normalizePagination(params.page, params.pageSize);

  return withReadOnlySnapshot(pool, async (client) => {
    const startTs = period.startTimestamp;
    const endTs = period.endExclusiveTimestamp;
    const df = period.dateFrom;
    const dt = period.dateTo;

    const unfilteredRes = await client.query<{ op_exp: string; adv: string; sal: string }>(
        `SELECT
           (
             COALESCE((SELECT SUM(amount) FROM public.operational_expenses
                       WHERE ($1::date IS NULL OR expense_date >= $1::date)
                         AND ($2::date IS NULL OR expense_date <= $2::date)), 0)
             - COALESCE((SELECT SUM(adjustment_amount) FROM public.operational_expense_adjustments
                         WHERE ($3::timestamptz IS NULL OR created_at >= $3::timestamptz)
                           AND ($4::timestamptz IS NULL OR created_at < $4::timestamptz)), 0)
           )::numeric(18, 2)::text AS op_exp,
           (
             COALESCE((SELECT SUM(amount) FROM public.worker_advances
                       WHERE ($1::date IS NULL OR advance_date >= $1::date)
                         AND ($2::date IS NULL OR advance_date <= $2::date)), 0)
             + COALESCE((SELECT SUM(adjustment_delta) FROM public.worker_advance_adjustments
                         WHERE ($3::timestamptz IS NULL OR created_at >= $3::timestamptz)
                           AND ($4::timestamptz IS NULL OR created_at < $4::timestamptz)), 0)
           )::numeric(18, 2)::text AS adv,
           (SELECT COALESCE(SUM(
              COALESCE(
                (SELECT spa.corrected_amount
                 FROM public.salary_payment_adjustments spa
                 WHERE spa.salary_payment_id = sp.id
                 ORDER BY spa.id DESC LIMIT 1),
                sp.amount
              )
            ), 0)::numeric(18, 2)::text
            FROM public.salary_payments sp
            WHERE ($1::date IS NULL OR sp.payment_date >= $1::date)
              AND ($2::date IS NULL OR sp.payment_date <= $2::date)) AS sal`,
        [df, dt, startTs, endTs]
      );
    const filteredAggRes = await client.query<{ filtered_total: string; total_items: number }>(
        `WITH events AS (
           SELECT
             oe.expense_number AS reference_number,
             COALESCE(NULLIF(TRIM(oe.category), ''), 'OTHER') AS category,
             oe.description,
             oe.amount::numeric(18, 2) AS amount,
             u.full_name AS recorded_by_name,
             NULL::text AS worker_name
           FROM public.operational_expenses oe
           JOIN public.users u ON u.id = oe.recorded_by_owner_id
           WHERE ($1::date IS NULL OR oe.expense_date >= $1::date)
             AND ($2::date IS NULL OR oe.expense_date <= $2::date)
           UNION ALL
           SELECT
             oea.adjustment_number AS reference_number,
             COALESCE(NULLIF(TRIM(oe.category), ''), 'OTHER') AS category,
             (oea.adjustment_type || ' on ' || oe.expense_number || ': ' || oea.reason) AS description,
             (-oea.adjustment_amount)::numeric(18, 2) AS amount,
             u.full_name AS recorded_by_name,
             NULL::text AS worker_name
           FROM public.operational_expense_adjustments oea
           JOIN public.operational_expenses oe ON oe.id = oea.original_expense_id
           JOIN public.users u ON u.id = oea.authorized_by_owner_id
           WHERE ($5::timestamptz IS NULL OR oea.created_at >= $5::timestamptz)
             AND ($6::timestamptz IS NULL OR oea.created_at < $6::timestamptz)
           UNION ALL
           SELECT
             wa.advance_number AS reference_number,
             'Salary Advances'::text AS category,
             wa.reason AS description,
             wa.amount::numeric(18, 2) AS amount,
             u.full_name AS recorded_by_name,
             w.full_name AS worker_name
           FROM public.worker_advances wa
           JOIN public.workers w ON w.id = wa.worker_id
           JOIN public.users u ON u.id = wa.authorized_by_owner_id
           WHERE ($1::date IS NULL OR wa.advance_date >= $1::date)
             AND ($2::date IS NULL OR wa.advance_date <= $2::date)
           UNION ALL
           SELECT
             waa.adjustment_number AS reference_number,
             'Salary Advances'::text AS category,
             (waa.adjustment_type || ' on ' || wa.advance_number || ': ' || waa.reason) AS description,
             waa.adjustment_delta::numeric(18, 2) AS amount,
             u.full_name AS recorded_by_name,
             w.full_name AS worker_name
           FROM public.worker_advance_adjustments waa
           JOIN public.worker_advances wa ON wa.id = waa.worker_advance_id
           JOIN public.workers w ON w.id = waa.worker_id
           JOIN public.users u ON u.id = waa.authorized_by_owner_id
           WHERE ($5::timestamptz IS NULL OR waa.created_at >= $5::timestamptz)
             AND ($6::timestamptz IS NULL OR waa.created_at < $6::timestamptz)
           UNION ALL
           SELECT
             sp.salary_receipt_number AS reference_number,
             'Salary Payments'::text AS category,
             ('Salary disbursement for ' || w.full_name) AS description,
             COALESCE(
               (SELECT spa.corrected_amount
                FROM public.salary_payment_adjustments spa
                WHERE spa.salary_payment_id = sp.id
                ORDER BY spa.id DESC LIMIT 1),
               sp.amount
             )::numeric(18, 2) AS amount,
             u.full_name AS recorded_by_name,
             w.full_name AS worker_name
           FROM public.salary_payments sp
           JOIN public.workers w ON w.id = sp.worker_id
           JOIN public.users u ON u.id = sp.paid_by_owner_id
           WHERE ($1::date IS NULL OR sp.payment_date >= $1::date)
             AND ($2::date IS NULL OR sp.payment_date <= $2::date)
         )
         SELECT
           COALESCE(SUM(amount), 0)::numeric(18, 2)::text AS filtered_total,
           COUNT(*)::int AS total_items
         FROM events
         WHERE ($3::text IS NULL OR category = $3::text)
           AND ($4::text IS NULL
                OR reference_number ILIKE $4 ESCAPE '\\'
                OR description ILIKE $4 ESCAPE '\\'
                OR recorded_by_name ILIKE $4 ESCAPE '\\'
                OR COALESCE(worker_name, '') ILIKE $4 ESCAPE '\\')`,
        [df, dt, categoryFilter, searchPattern, startTs, endTs]
      );
    const rowsRes = await client.query<{
        record_id: string;
        event_type: ExpensesDrillDownRow["eventType"];
        reference_number: string;
        date: string;
        category: string;
        description: string;
        amount: string;
        original_amount: string;
        has_adjustment: boolean;
        recorded_by_name: string;
        worker_id: string | null;
        worker_name: string | null;
      }>(
        `WITH events AS (
           SELECT
             oe.id::text AS record_id,
             'OPERATIONAL_EXPENSE'::text AS event_type,
             oe.expense_number AS reference_number,
             oe.expense_date AS business_date,
             COALESCE(NULLIF(TRIM(oe.category), ''), 'OTHER') AS category,
             oe.description,
             oe.amount::numeric(18, 2) AS amount,
             oe.amount::numeric(18, 2) AS original_amount,
             EXISTS (
               SELECT 1 FROM public.operational_expense_adjustments oea WHERE oea.original_expense_id = oe.id
             ) AS has_adjustment,
             u.full_name AS recorded_by_name,
             NULL::bigint AS worker_id,
             NULL::text AS worker_name
           FROM public.operational_expenses oe
           JOIN public.users u ON u.id = oe.recorded_by_owner_id
           WHERE ($1::date IS NULL OR oe.expense_date >= $1::date)
             AND ($2::date IS NULL OR oe.expense_date <= $2::date)
           UNION ALL
           SELECT
             oea.id::text AS record_id,
             'OPERATIONAL_EXPENSE_ADJUSTMENT'::text AS event_type,
             oea.adjustment_number AS reference_number,
             (oea.created_at AT TIME ZONE 'Asia/Colombo')::date AS business_date,
             COALESCE(NULLIF(TRIM(oe.category), ''), 'OTHER') AS category,
             (oea.adjustment_type || ' on ' || oe.expense_number || ': ' || oea.reason) AS description,
             (-oea.adjustment_amount)::numeric(18, 2) AS amount,
             oe.amount::numeric(18, 2) AS original_amount,
             true AS has_adjustment,
             u.full_name AS recorded_by_name,
             NULL::bigint AS worker_id,
             NULL::text AS worker_name
           FROM public.operational_expense_adjustments oea
           JOIN public.operational_expenses oe ON oe.id = oea.original_expense_id
           JOIN public.users u ON u.id = oea.authorized_by_owner_id
           WHERE ($7::timestamptz IS NULL OR oea.created_at >= $7::timestamptz)
             AND ($8::timestamptz IS NULL OR oea.created_at < $8::timestamptz)
           UNION ALL
           SELECT
             wa.id::text AS record_id,
             'SALARY_ADVANCE'::text AS event_type,
             wa.advance_number AS reference_number,
             wa.advance_date AS business_date,
             'Salary Advances'::text AS category,
             wa.reason AS description,
             wa.amount::numeric(18, 2) AS amount,
             wa.amount::numeric(18, 2) AS original_amount,
             EXISTS (
               SELECT 1 FROM public.worker_advance_adjustments waa WHERE waa.worker_advance_id = wa.id
             ) AS has_adjustment,
             u.full_name AS recorded_by_name,
             w.id AS worker_id,
             w.full_name AS worker_name
           FROM public.worker_advances wa
           JOIN public.workers w ON w.id = wa.worker_id
           JOIN public.users u ON u.id = wa.authorized_by_owner_id
           WHERE ($1::date IS NULL OR wa.advance_date >= $1::date)
             AND ($2::date IS NULL OR wa.advance_date <= $2::date)
           UNION ALL
           SELECT
             waa.id::text AS record_id,
             'SALARY_ADVANCE_ADJUSTMENT'::text AS event_type,
             waa.adjustment_number AS reference_number,
             (waa.created_at AT TIME ZONE 'Asia/Colombo')::date AS business_date,
             'Salary Advances'::text AS category,
             (waa.adjustment_type || ' on ' || wa.advance_number || ': ' || waa.reason) AS description,
             waa.adjustment_delta::numeric(18, 2) AS amount,
             wa.amount::numeric(18, 2) AS original_amount,
             true AS has_adjustment,
             u.full_name AS recorded_by_name,
             w.id AS worker_id,
             w.full_name AS worker_name
           FROM public.worker_advance_adjustments waa
           JOIN public.worker_advances wa ON wa.id = waa.worker_advance_id
           JOIN public.workers w ON w.id = waa.worker_id
           JOIN public.users u ON u.id = waa.authorized_by_owner_id
           WHERE ($7::timestamptz IS NULL OR waa.created_at >= $7::timestamptz)
             AND ($8::timestamptz IS NULL OR waa.created_at < $8::timestamptz)
           UNION ALL
           SELECT
             sp.id::text AS record_id,
             'SALARY_PAYMENT'::text AS event_type,
             sp.salary_receipt_number AS reference_number,
             sp.payment_date AS business_date,
             'Salary Payments'::text AS category,
             ('Salary disbursement for ' || w.full_name) AS description,
             COALESCE(
               (SELECT spa.corrected_amount
                FROM public.salary_payment_adjustments spa
                WHERE spa.salary_payment_id = sp.id
                ORDER BY spa.id DESC LIMIT 1),
               sp.amount
             )::numeric(18, 2) AS amount,
             sp.amount::numeric(18, 2) AS original_amount,
             EXISTS (
               SELECT 1 FROM public.salary_payment_adjustments spa WHERE spa.salary_payment_id = sp.id
             ) AS has_adjustment,
             u.full_name AS recorded_by_name,
             w.id AS worker_id,
             w.full_name AS worker_name
           FROM public.salary_payments sp
           JOIN public.workers w ON w.id = sp.worker_id
           JOIN public.users u ON u.id = sp.paid_by_owner_id
           WHERE ($1::date IS NULL OR sp.payment_date >= $1::date)
             AND ($2::date IS NULL OR sp.payment_date <= $2::date)
         )
         SELECT
           record_id,
           event_type,
           reference_number,
           business_date::text AS date,
           category,
           description,
           amount::text,
           original_amount::text,
           has_adjustment,
           recorded_by_name,
           worker_id::text,
           worker_name
         FROM events
         WHERE ($3::text IS NULL OR category = $3::text)
           AND ($4::text IS NULL
                OR reference_number ILIKE $4 ESCAPE '\\'
                OR description ILIKE $4 ESCAPE '\\'
                OR recorded_by_name ILIKE $4 ESCAPE '\\'
                OR COALESCE(worker_name, '') ILIKE $4 ESCAPE '\\')
         ORDER BY business_date DESC, event_type ASC, record_id::bigint DESC
         LIMIT $5 OFFSET $6`,
        [df, dt, categoryFilter, searchPattern, pageSize, offset, startTs, endTs]
      );

    const opExp = unfilteredRes.rows[0]?.op_exp ?? "0.00";
    const adv = unfilteredRes.rows[0]?.adv ?? "0.00";
    const sal = unfilteredRes.rows[0]?.sal ?? "0.00";
    const totalItems = filteredAggRes.rows[0]?.total_items ?? 0;

    return {
      period: formatPeriodMeta(period),
      categoryFilter,
      search: params.search?.trim() || null,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize),
      },
      totals: {
        unfilteredOperationalExpenses: opExp,
        unfilteredSalaryAdvances: adv,
        unfilteredSalaryPayments: sal,
        unfilteredTotalCashExpenses: sumDecimals([opExp, adv, sal]),
        filteredTotalCashExpenses: filteredAggRes.rows[0]?.filtered_total ?? "0.00",
      },
      rows: rowsRes.rows.map((r) => ({
        eventId: `${r.event_type}:${r.record_id}`,
        eventType: r.event_type,
        referenceNumber: r.reference_number,
        date: r.date,
        category: r.category,
        description: r.description,
        amount: r.amount,
        originalAmount: r.original_amount,
        hasAdjustment: r.has_adjustment,
        recordedByName: r.recorded_by_name,
        workerId: r.worker_id ? Number(r.worker_id) : null,
        workerName: r.worker_name,
      })),
    };
  });
}

export async function fetchCashFlowDrillDown(
  pool: Pool,
  params: {
    period: ResolvedReportingPeriod;
    flowDirection?: "ALL" | "INFLOW" | "OUTFLOW";
    search?: string;
    page?: number;
    pageSize?: number;
  }
): Promise<CashFlowDrillDownResult> {
  const { period } = params;
  const flowDirection = params.flowDirection ?? "ALL";
  const searchPattern = escapeLikePattern(params.search);
  const { page, pageSize, offset } = normalizePagination(params.page, params.pageSize);

  return withReadOnlySnapshot(pool, async (client) => {
    const startTs = period.startTimestamp;
    const endTs = period.endExclusiveTimestamp;
    const df = period.dateFrom;
    const dt = period.dateTo;

    const summaryRes = await client.query<{
        gross_receipts: string;
        entry_reversals: string;
        cash_refunds: string;
        op_exp: string;
        adv: string;
        sal: string;
      }>(
        `SELECT
           (SELECT COALESCE(SUM(amount), 0)::numeric(18, 2)::text
            FROM public.payments
            WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
              AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)) AS gross_receipts,
           (SELECT COALESCE(SUM(adjustment_amount) FILTER (WHERE adjustment_type = 'ENTRY_REVERSAL'), 0)::numeric(18, 2)::text
            FROM public.payment_adjustments
            WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
              AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)) AS entry_reversals,
           (SELECT COALESCE(SUM(adjustment_amount) FILTER (WHERE adjustment_type = 'CASH_REFUND'), 0)::numeric(18, 2)::text
            FROM public.payment_adjustments
            WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
              AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)) AS cash_refunds,
           (
             COALESCE((SELECT SUM(amount) FROM public.operational_expenses
                       WHERE ($3::date IS NULL OR expense_date >= $3::date)
                         AND ($4::date IS NULL OR expense_date <= $4::date)), 0)
             - COALESCE((SELECT SUM(adjustment_amount) FROM public.operational_expense_adjustments
                         WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
                           AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)), 0)
           )::numeric(18, 2)::text AS op_exp,
           (
             COALESCE((SELECT SUM(amount) FROM public.worker_advances
                       WHERE ($3::date IS NULL OR advance_date >= $3::date)
                         AND ($4::date IS NULL OR advance_date <= $4::date)), 0)
             + COALESCE((SELECT SUM(adjustment_delta) FROM public.worker_advance_adjustments
                         WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
                           AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)), 0)
           )::numeric(18, 2)::text AS adv,
           (SELECT COALESCE(SUM(
              COALESCE(
                (SELECT spa.corrected_amount
                 FROM public.salary_payment_adjustments spa
                 WHERE spa.salary_payment_id = sp.id
                 ORDER BY spa.id DESC LIMIT 1),
                sp.amount
              )
            ), 0)::numeric(18, 2)::text
            FROM public.salary_payments sp
            WHERE ($3::date IS NULL OR sp.payment_date >= $3::date)
              AND ($4::date IS NULL OR sp.payment_date <= $4::date)) AS sal`,
        [startTs, endTs, df, dt]
      );
    const filteredAggRes = await client.query<{ filtered_net: string; total_items: number }>(
        `WITH events AS (
           SELECT
             'INFLOW'::text AS direction,
             p.receipt_number AS reference_number,
             'Customer Receipt'::text AS category,
             'Payment for ' || i.invoice_number || ' (' || i.customer_name_snapshot || ')' AS description,
             p.amount::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.payments p
           JOIN public.invoices i ON i.id = p.invoice_id
           JOIN public.users u ON u.id = p.cashier_user_id
           WHERE ($1::timestamptz IS NULL OR p.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR p.created_at < $2::timestamptz)
           UNION ALL
           SELECT
             'OUTFLOW'::text AS direction,
             pa.adjustment_number AS reference_number,
             pa.adjustment_type::text AS category,
             pa.reason AS description,
             (-pa.adjustment_amount)::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.payment_adjustments pa
           JOIN public.users u ON u.id = pa.performed_by_user_id
           WHERE ($1::timestamptz IS NULL OR pa.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR pa.created_at < $2::timestamptz)
           UNION ALL
           SELECT
             'OUTFLOW'::text AS direction,
             oe.expense_number AS reference_number,
             COALESCE(NULLIF(TRIM(oe.category), ''), 'OTHER') AS category,
             oe.description,
             (-oe.amount)::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.operational_expenses oe
           JOIN public.users u ON u.id = oe.recorded_by_owner_id
           WHERE ($3::date IS NULL OR oe.expense_date >= $3::date)
             AND ($4::date IS NULL OR oe.expense_date <= $4::date)
           UNION ALL
           SELECT
             'INFLOW'::text AS direction,
             oea.adjustment_number AS reference_number,
             COALESCE(NULLIF(TRIM(oe.category), ''), 'OTHER') AS category,
             (oea.adjustment_type || ' on ' || oe.expense_number || ': ' || oea.reason) AS description,
             oea.adjustment_amount::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.operational_expense_adjustments oea
           JOIN public.operational_expenses oe ON oe.id = oea.original_expense_id
           JOIN public.users u ON u.id = oea.authorized_by_owner_id
           WHERE ($1::timestamptz IS NULL OR oea.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR oea.created_at < $2::timestamptz)
           UNION ALL
           SELECT
             'OUTFLOW'::text AS direction,
             wa.advance_number AS reference_number,
             'Salary Advances'::text AS category,
             wa.reason || ' (' || w.full_name || ')' AS description,
             (-wa.amount)::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.worker_advances wa
           JOIN public.workers w ON w.id = wa.worker_id
           JOIN public.users u ON u.id = wa.authorized_by_owner_id
           WHERE ($3::date IS NULL OR wa.advance_date >= $3::date)
             AND ($4::date IS NULL OR wa.advance_date <= $4::date)
           UNION ALL
           SELECT
             CASE WHEN waa.adjustment_delta <= 0 THEN 'INFLOW' ELSE 'OUTFLOW' END::text AS direction,
             waa.adjustment_number AS reference_number,
             'Salary Advances'::text AS category,
             (waa.adjustment_type || ' on ' || wa.advance_number || ' (' || w.full_name || '): ' || waa.reason) AS description,
             (-waa.adjustment_delta)::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.worker_advance_adjustments waa
           JOIN public.worker_advances wa ON wa.id = waa.worker_advance_id
           JOIN public.workers w ON w.id = waa.worker_id
           JOIN public.users u ON u.id = waa.authorized_by_owner_id
           WHERE ($1::timestamptz IS NULL OR waa.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR waa.created_at < $2::timestamptz)
           UNION ALL
           SELECT
             'OUTFLOW'::text AS direction,
             sp.salary_receipt_number AS reference_number,
             'Salary Payments'::text AS category,
             ('Salary disbursement for ' || w.full_name) AS description,
             (-COALESCE(
               (SELECT spa.corrected_amount
                FROM public.salary_payment_adjustments spa
                WHERE spa.salary_payment_id = sp.id
                ORDER BY spa.id DESC LIMIT 1),
               sp.amount
             ))::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.salary_payments sp
           JOIN public.workers w ON w.id = sp.worker_id
           JOIN public.users u ON u.id = sp.paid_by_owner_id
           WHERE ($3::date IS NULL OR sp.payment_date >= $3::date)
             AND ($4::date IS NULL OR sp.payment_date <= $4::date)
         )
         SELECT
           COALESCE(SUM(signed_amount), 0)::numeric(18, 2)::text AS filtered_net,
           COUNT(*)::int AS total_items
         FROM events
         WHERE ($5::text = 'ALL' OR direction = $5::text)
           AND ($6::text IS NULL
                OR reference_number ILIKE $6 ESCAPE '\\'
                OR category ILIKE $6 ESCAPE '\\'
                OR description ILIKE $6 ESCAPE '\\'
                OR actor_name ILIKE $6 ESCAPE '\\')`,
        [startTs, endTs, df, dt, flowDirection, searchPattern]
      );
    const rowsRes = await client.query<{
        record_id: string;
        event_type: CashFlowDrillDownRow["eventType"];
        direction: "INFLOW" | "OUTFLOW";
        reference_number: string;
        event_at: string;
        category: string;
        description: string;
        amount: string;
        signed_amount: string;
        actor_name: string;
      }>(
        `WITH events AS (
           SELECT
             p.id::text AS record_id,
             'PAYMENT'::text AS event_type,
             'INFLOW'::text AS direction,
             p.receipt_number AS reference_number,
             p.created_at AS event_at,
             'Customer Receipt'::text AS category,
             'Payment for ' || i.invoice_number || ' (' || i.customer_name_snapshot || ')' AS description,
             p.amount::numeric(18, 2) AS amount,
             p.amount::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.payments p
           JOIN public.invoices i ON i.id = p.invoice_id
           JOIN public.users u ON u.id = p.cashier_user_id
           WHERE ($1::timestamptz IS NULL OR p.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR p.created_at < $2::timestamptz)
           UNION ALL
           SELECT
             pa.id::text AS record_id,
             pa.adjustment_type::text AS event_type,
             'OUTFLOW'::text AS direction,
             pa.adjustment_number AS reference_number,
             pa.created_at AS event_at,
             pa.adjustment_type::text AS category,
             pa.reason AS description,
             pa.adjustment_amount::numeric(18, 2) AS amount,
             (-pa.adjustment_amount)::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.payment_adjustments pa
           JOIN public.users u ON u.id = pa.performed_by_user_id
           WHERE ($1::timestamptz IS NULL OR pa.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR pa.created_at < $2::timestamptz)
           UNION ALL
           SELECT
             oe.id::text AS record_id,
             'OPERATIONAL_EXPENSE'::text AS event_type,
             'OUTFLOW'::text AS direction,
             oe.expense_number AS reference_number,
             oe.created_at AS event_at,
             COALESCE(NULLIF(TRIM(oe.category), ''), 'OTHER') AS category,
             oe.description,
             oe.amount::numeric(18, 2) AS amount,
             (-oe.amount)::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.operational_expenses oe
           JOIN public.users u ON u.id = oe.recorded_by_owner_id
           WHERE ($3::date IS NULL OR oe.expense_date >= $3::date)
             AND ($4::date IS NULL OR oe.expense_date <= $4::date)
           UNION ALL
           SELECT
             oea.id::text AS record_id,
             'OPERATIONAL_EXPENSE_ADJUSTMENT'::text AS event_type,
             'INFLOW'::text AS direction,
             oea.adjustment_number AS reference_number,
             oea.created_at AS event_at,
             COALESCE(NULLIF(TRIM(oe.category), ''), 'OTHER') AS category,
             (oea.adjustment_type || ' on ' || oe.expense_number || ': ' || oea.reason) AS description,
             oea.adjustment_amount::numeric(18, 2) AS amount,
             oea.adjustment_amount::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.operational_expense_adjustments oea
           JOIN public.operational_expenses oe ON oe.id = oea.original_expense_id
           JOIN public.users u ON u.id = oea.authorized_by_owner_id
           WHERE ($1::timestamptz IS NULL OR oea.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR oea.created_at < $2::timestamptz)
           UNION ALL
           SELECT
             wa.id::text AS record_id,
             'SALARY_ADVANCE'::text AS event_type,
             'OUTFLOW'::text AS direction,
             wa.advance_number AS reference_number,
             wa.created_at AS event_at,
             'Salary Advances'::text AS category,
             wa.reason || ' (' || w.full_name || ')' AS description,
             wa.amount::numeric(18, 2) AS amount,
             (-wa.amount)::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.worker_advances wa
           JOIN public.workers w ON w.id = wa.worker_id
           JOIN public.users u ON u.id = wa.authorized_by_owner_id
           WHERE ($3::date IS NULL OR wa.advance_date >= $3::date)
             AND ($4::date IS NULL OR wa.advance_date <= $4::date)
           UNION ALL
           SELECT
             waa.id::text AS record_id,
             'SALARY_ADVANCE_ADJUSTMENT'::text AS event_type,
             CASE WHEN waa.adjustment_delta <= 0 THEN 'INFLOW' ELSE 'OUTFLOW' END::text AS direction,
             waa.adjustment_number AS reference_number,
             waa.created_at AS event_at,
             'Salary Advances'::text AS category,
             (waa.adjustment_type || ' on ' || wa.advance_number || ' (' || w.full_name || '): ' || waa.reason) AS description,
             ABS(waa.adjustment_delta)::numeric(18, 2) AS amount,
             (-waa.adjustment_delta)::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.worker_advance_adjustments waa
           JOIN public.worker_advances wa ON wa.id = waa.worker_advance_id
           JOIN public.workers w ON w.id = waa.worker_id
           JOIN public.users u ON u.id = waa.authorized_by_owner_id
           WHERE ($1::timestamptz IS NULL OR waa.created_at >= $1::timestamptz)
             AND ($2::timestamptz IS NULL OR waa.created_at < $2::timestamptz)
           UNION ALL
           SELECT
             sp.id::text AS record_id,
             'SALARY_PAYMENT'::text AS event_type,
             'OUTFLOW'::text AS direction,
             sp.salary_receipt_number AS reference_number,
             sp.created_at AS event_at,
             'Salary Payments'::text AS category,
             ('Salary disbursement for ' || w.full_name) AS description,
             COALESCE(
               (SELECT spa.corrected_amount
                FROM public.salary_payment_adjustments spa
                WHERE spa.salary_payment_id = sp.id
                ORDER BY spa.id DESC LIMIT 1),
               sp.amount
             )::numeric(18, 2) AS amount,
             (-COALESCE(
               (SELECT spa.corrected_amount
                FROM public.salary_payment_adjustments spa
                WHERE spa.salary_payment_id = sp.id
                ORDER BY spa.id DESC LIMIT 1),
               sp.amount
             ))::numeric(18, 2) AS signed_amount,
             u.full_name AS actor_name
           FROM public.salary_payments sp
           JOIN public.workers w ON w.id = sp.worker_id
           JOIN public.users u ON u.id = sp.paid_by_owner_id
           WHERE ($3::date IS NULL OR sp.payment_date >= $3::date)
             AND ($4::date IS NULL OR sp.payment_date <= $4::date)
         )
         SELECT
           record_id,
           event_type,
           direction,
           reference_number,
           event_at::text,
           category,
           description,
           amount::text,
           signed_amount::text,
           actor_name
         FROM events
         WHERE ($5::text = 'ALL' OR direction = $5::text)
           AND ($6::text IS NULL
                OR reference_number ILIKE $6 ESCAPE '\\'
                OR category ILIKE $6 ESCAPE '\\'
                OR description ILIKE $6 ESCAPE '\\'
                OR actor_name ILIKE $6 ESCAPE '\\')
         ORDER BY event_at DESC, event_type ASC, record_id::bigint DESC
         LIMIT $7 OFFSET $8`,
        [startTs, endTs, df, dt, flowDirection, searchPattern, pageSize, offset]
      );

    const gross = summaryRes.rows[0]?.gross_receipts ?? "0.00";
    const rev = summaryRes.rows[0]?.entry_reversals ?? "0.00";
    const ref = summaryRes.rows[0]?.cash_refunds ?? "0.00";
    const corrected = subtractDecimals(gross, rev);
    const netReceipts = subtractDecimals(corrected, ref);

    const opExp = summaryRes.rows[0]?.op_exp ?? "0.00";
    const adv = summaryRes.rows[0]?.adv ?? "0.00";
    const sal = summaryRes.rows[0]?.sal ?? "0.00";
    const totalExpenses = sumDecimals([opExp, adv, sal]);
    const netCashFlow = subtractDecimals(netReceipts, totalExpenses);
    const totalItems = filteredAggRes.rows[0]?.total_items ?? 0;

    return {
      period: formatPeriodMeta(period),
      flowDirection,
      search: params.search?.trim() || null,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize),
      },
      breakdown: {
        grossReceipts: gross,
        entryReversals: rev,
        correctedReceipts: corrected,
        cashRefunds: ref,
        netEffectiveReceipts: netReceipts,
        operationalExpenses: opExp,
        salaryAdvances: adv,
        salaryPayments: sal,
        totalCashExpenses: totalExpenses,
        netCashFlow,
        filteredNetContribution: filteredAggRes.rows[0]?.filtered_net ?? "0.00",
      },
      rows: rowsRes.rows.map((r) => ({
        eventId: `${r.event_type}:${r.record_id}`,
        eventType: r.event_type,
        direction: r.direction,
        referenceNumber: r.reference_number,
        eventAt: r.event_at,
        category: r.category,
        description: r.description,
        amount: r.amount,
        signedAmount: r.signed_amount,
        actorName: r.actor_name,
      })),
    };
  });
}

export async function fetchFinancialTrends(
  pool: Pool,
  period: ResolvedReportingPeriod
): Promise<FinancialTrendsResult> {
  return withReadOnlySnapshot(pool, async (client) => {
    const startTs = period.startTimestamp;
    const endTs = period.endExclusiveTimestamp;
    const df = period.dateFrom;
    const dt = period.dateTo;

    const useDaily =
      !period.isAllTime &&
      df !== null &&
      dt !== null &&
      daysBetweenInclusive(df, dt) <= 90;

    const catRes = await client.query<{ category: string; total_amount: string }>(
        `WITH cat_items AS (
           SELECT COALESCE(NULLIF(TRIM(category), ''), 'OTHER') AS category,
                  amount::numeric(18, 2) AS amt
           FROM public.operational_expenses
           WHERE ($1::date IS NULL OR expense_date >= $1::date)
             AND ($2::date IS NULL OR expense_date <= $2::date)
           UNION ALL
           SELECT COALESCE(NULLIF(TRIM(oe.category), ''), 'OTHER') AS category,
                  (-oea.adjustment_amount)::numeric(18, 2) AS amt
           FROM public.operational_expense_adjustments oea
           JOIN public.operational_expenses oe ON oe.id = oea.original_expense_id
           WHERE ($3::timestamptz IS NULL OR oea.created_at >= $3::timestamptz)
             AND ($4::timestamptz IS NULL OR oea.created_at < $4::timestamptz)
         )
         SELECT category, COALESCE(SUM(amt), 0.00)::numeric(18, 2)::text AS total_amount
         FROM cat_items
         GROUP BY category
         HAVING SUM(amt) <> 0.00
         ORDER BY SUM(amt) DESC, category ASC`,
        [df, dt, startTs, endTs]
      );
    const advRes = await client.query<{ adv_total: string }>(
        `SELECT (
           COALESCE((SELECT SUM(amount) FROM public.worker_advances
                     WHERE ($1::date IS NULL OR advance_date >= $1::date)
                       AND ($2::date IS NULL OR advance_date <= $2::date)), 0.00)
           + COALESCE((SELECT SUM(adjustment_delta) FROM public.worker_advance_adjustments
                       WHERE ($3::timestamptz IS NULL OR created_at >= $3::timestamptz)
                         AND ($4::timestamptz IS NULL OR created_at < $4::timestamptz)), 0.00)
         )::numeric(18, 2)::text AS adv_total`,
        [df, dt, startTs, endTs]
      );
    const salRes = await client.query<{ sal_total: string }>(
        `SELECT COALESCE(SUM(
           COALESCE(
             (SELECT spa.corrected_amount FROM public.salary_payment_adjustments spa
              WHERE spa.salary_payment_id = sp.id ORDER BY spa.id DESC LIMIT 1),
             sp.amount
           )
         ), 0.00)::numeric(18, 2)::text AS sal_total
         FROM public.salary_payments sp
         WHERE ($1::date IS NULL OR sp.payment_date >= $1::date)
           AND ($2::date IS NULL OR sp.payment_date <= $2::date)`,
        [df, dt]
      );
    const trendRes = await (useDaily
        ? client.query<{
            bucket: string;
            original_sales: string;
            credit_notes: string;
            gross_receipts: string;
            adjustments: string;
            op_exp: string;
            adv: string;
            sal: string;
          }>(
            `WITH spine AS (
               SELECT gs::date AS d
               FROM generate_series($3::date::timestamp, $4::date::timestamp, '1 day'::interval) AS gs
             ),
             inv AS (
               SELECT (issued_at AT TIME ZONE 'Asia/Colombo')::date AS d, COALESCE(SUM(grand_total), 0) AS total
               FROM public.invoices
               WHERE issued_at >= $1::timestamptz AND issued_at < $2::timestamptz
               GROUP BY 1
             ),
             cn AS (
               SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS d, COALESCE(SUM(credit_amount), 0) AS total
               FROM public.credit_notes
               WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
               GROUP BY 1
             ),
             pay AS (
               SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS d, COALESCE(SUM(amount), 0) AS total
               FROM public.payments
               WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
               GROUP BY 1
             ),
             adj AS (
               SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS d, COALESCE(SUM(adjustment_amount), 0) AS total
               FROM public.payment_adjustments
               WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
               GROUP BY 1
             ),
             exp AS (
               SELECT d, COALESCE(SUM(amt), 0) AS total
               FROM (
                 SELECT expense_date AS d, amount::numeric(18, 2) AS amt
                 FROM public.operational_expenses
                 WHERE expense_date >= $3::date AND expense_date <= $4::date
                 UNION ALL
                 SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS d,
                        (-adjustment_amount)::numeric(18, 2) AS amt
                 FROM public.operational_expense_adjustments
                 WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
               ) exp_rows
               GROUP BY d
             ),
             adv AS (
               SELECT d, COALESCE(SUM(amt), 0) AS total
               FROM (
                 SELECT advance_date AS d, amount::numeric(18, 2) AS amt
                 FROM public.worker_advances
                 WHERE advance_date >= $3::date AND advance_date <= $4::date
                 UNION ALL
                 SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS d,
                        adjustment_delta::numeric(18, 2) AS amt
                 FROM public.worker_advance_adjustments
                 WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
               ) adv_rows
               GROUP BY d
             ),
             sal AS (
               SELECT sp.payment_date AS d,
                      COALESCE(SUM(COALESCE(
                        (SELECT spa.corrected_amount FROM public.salary_payment_adjustments spa
                         WHERE spa.salary_payment_id = sp.id ORDER BY spa.id DESC LIMIT 1),
                        sp.amount
                      )), 0) AS total
               FROM public.salary_payments sp
               WHERE sp.payment_date >= $3::date AND sp.payment_date <= $4::date
               GROUP BY 1
             )
             SELECT
               s.d::text AS bucket,
               COALESCE(inv.total, 0)::numeric(18, 2)::text AS original_sales,
               COALESCE(cn.total, 0)::numeric(18, 2)::text AS credit_notes,
               COALESCE(pay.total, 0)::numeric(18, 2)::text AS gross_receipts,
               COALESCE(adj.total, 0)::numeric(18, 2)::text AS adjustments,
               COALESCE(exp.total, 0)::numeric(18, 2)::text AS op_exp,
               COALESCE(adv.total, 0)::numeric(18, 2)::text AS adv,
               COALESCE(sal.total, 0)::numeric(18, 2)::text AS sal
             FROM spine s
             LEFT JOIN inv ON inv.d = s.d
             LEFT JOIN cn ON cn.d = s.d
             LEFT JOIN pay ON pay.d = s.d
             LEFT JOIN adj ON adj.d = s.d
             LEFT JOIN exp ON exp.d = s.d
             LEFT JOIN adv ON adv.d = s.d
             LEFT JOIN sal ON sal.d = s.d
             ORDER BY s.d ASC`,
            [startTs, endTs, df, dt]
          )
        : client.query<{
            bucket: string;
            original_sales: string;
            credit_notes: string;
            gross_receipts: string;
            adjustments: string;
            op_exp: string;
            adv: string;
            sal: string;
          }>(
            `WITH inv AS (
               SELECT TO_CHAR((issued_at AT TIME ZONE 'Asia/Colombo')::date, 'YYYY-MM') AS m, COALESCE(SUM(grand_total), 0) AS total
               FROM public.invoices
               WHERE ($1::timestamptz IS NULL OR issued_at >= $1::timestamptz)
                 AND ($2::timestamptz IS NULL OR issued_at < $2::timestamptz)
               GROUP BY 1
             ),
             cn AS (
               SELECT TO_CHAR((created_at AT TIME ZONE 'Asia/Colombo')::date, 'YYYY-MM') AS m, COALESCE(SUM(credit_amount), 0) AS total
               FROM public.credit_notes
               WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
                 AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
               GROUP BY 1
             ),
             pay AS (
               SELECT TO_CHAR((created_at AT TIME ZONE 'Asia/Colombo')::date, 'YYYY-MM') AS m, COALESCE(SUM(amount), 0) AS total
               FROM public.payments
               WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
                 AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
               GROUP BY 1
             ),
             adj AS (
               SELECT TO_CHAR((created_at AT TIME ZONE 'Asia/Colombo')::date, 'YYYY-MM') AS m, COALESCE(SUM(adjustment_amount), 0) AS total
               FROM public.payment_adjustments
               WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
                 AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
               GROUP BY 1
             ),
             exp AS (
               SELECT m, COALESCE(SUM(amt), 0) AS total
               FROM (
                 SELECT TO_CHAR(expense_date, 'YYYY-MM') AS m, amount::numeric(18, 2) AS amt
                 FROM public.operational_expenses
                 WHERE ($3::date IS NULL OR expense_date >= $3::date)
                   AND ($4::date IS NULL OR expense_date <= $4::date)
                 UNION ALL
                 SELECT TO_CHAR((created_at AT TIME ZONE 'Asia/Colombo')::date, 'YYYY-MM') AS m,
                        (-adjustment_amount)::numeric(18, 2) AS amt
                 FROM public.operational_expense_adjustments
                 WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
                   AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
               ) exp_rows
               GROUP BY m
             ),
             adv AS (
               SELECT m, COALESCE(SUM(amt), 0) AS total
               FROM (
                 SELECT TO_CHAR(advance_date, 'YYYY-MM') AS m, amount::numeric(18, 2) AS amt
                 FROM public.worker_advances
                 WHERE ($3::date IS NULL OR advance_date >= $3::date)
                   AND ($4::date IS NULL OR advance_date <= $4::date)
                 UNION ALL
                 SELECT TO_CHAR((created_at AT TIME ZONE 'Asia/Colombo')::date, 'YYYY-MM') AS m,
                        adjustment_delta::numeric(18, 2) AS amt
                 FROM public.worker_advance_adjustments
                 WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
                   AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
               ) adv_rows
               GROUP BY m
             ),
             sal AS (
               SELECT TO_CHAR(sp.payment_date, 'YYYY-MM') AS m,
                      COALESCE(SUM(COALESCE(
                        (SELECT spa.corrected_amount FROM public.salary_payment_adjustments spa
                         WHERE spa.salary_payment_id = sp.id ORDER BY spa.id DESC LIMIT 1),
                        sp.amount
                      )), 0) AS total
               FROM public.salary_payments sp
               WHERE ($3::date IS NULL OR sp.payment_date >= $3::date)
                 AND ($4::date IS NULL OR sp.payment_date <= $4::date)
               GROUP BY 1
             ),
             months AS (
               SELECT m FROM inv
               UNION SELECT m FROM cn
               UNION SELECT m FROM pay
               UNION SELECT m FROM adj
               UNION SELECT m FROM exp
               UNION SELECT m FROM adv
               UNION SELECT m FROM sal
             )
             SELECT
               mo.m AS bucket,
               COALESCE(inv.total, 0)::numeric(18, 2)::text AS original_sales,
               COALESCE(cn.total, 0)::numeric(18, 2)::text AS credit_notes,
               COALESCE(pay.total, 0)::numeric(18, 2)::text AS gross_receipts,
               COALESCE(adj.total, 0)::numeric(18, 2)::text AS adjustments,
               COALESCE(exp.total, 0)::numeric(18, 2)::text AS op_exp,
               COALESCE(adv.total, 0)::numeric(18, 2)::text AS adv,
               COALESCE(sal.total, 0)::numeric(18, 2)::text AS sal
             FROM months mo
             LEFT JOIN inv ON inv.m = mo.m
             LEFT JOIN cn ON cn.m = mo.m
             LEFT JOIN pay ON pay.m = mo.m
             LEFT JOIN adj ON adj.m = mo.m
             LEFT JOIN exp ON exp.m = mo.m
             LEFT JOIN adv ON adv.m = mo.m
             LEFT JOIN sal ON sal.m = mo.m
             ORDER BY mo.m ASC
             LIMIT 61`,
            [startTs, endTs, df, dt]
          ));

    const isTruncated = !useDaily && trendRes.rows.length > 60;
    const rawRows = isTruncated ? trendRes.rows.slice(-60) : trendRes.rows;

    const points: FinancialTrendPoint[] = rawRows.map((r) => {
      const netSales = subtractDecimals(r.original_sales, r.credit_notes);
      const netReceipts = subtractDecimals(r.gross_receipts, r.adjustments);
      const totalExp = sumDecimals([r.op_exp, r.adv, r.sal]);
      const netCashFlow = subtractDecimals(netReceipts, totalExp);
      return {
        bucket: r.bucket,
        label: r.bucket,
        originalSales: r.original_sales,
        netSales,
        netEffectiveReceipts: netReceipts,
        totalCashExpenses: totalExp,
        netCashFlow,
      };
    });

    const expenseCategories = catRes.rows.map((c) => ({
      category: c.category,
      totalAmount: c.total_amount,
    }));
    const advTotal = advRes.rows[0]?.adv_total ?? "0.00";
    const salTotal = salRes.rows[0]?.sal_total ?? "0.00";
    if (decimalToCents(advTotal) > 0n) {
      expenseCategories.push({ category: "Salary Advances", totalAmount: advTotal });
    }
    if (decimalToCents(salTotal) > 0n) {
      expenseCategories.push({ category: "Salary Payments", totalAmount: salTotal });
    }

    return {
      period: formatPeriodMeta(period),
      granularity: useDaily ? "daily" : "monthly",
      isTruncated,
      points,
      expenseCategories,
    };
  });
}
