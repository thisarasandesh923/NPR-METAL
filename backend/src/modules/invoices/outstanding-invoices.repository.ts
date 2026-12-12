import type { Pool } from "pg";
import { ValidationError } from "../../errors/appError.js";
import {
  colomboTodayIso,
  parseStrictIsoDate,
} from "../reports/reporting-period.js";

export type OutstandingSortOrder = "oldest_first" | "recent_first";
export type OutstandingStatusFilter = "ALL" | "UNPAID" | "PARTIAL";

export interface OutstandingInvoicesQuery {
  search?: string;
  status?: OutstandingStatusFilter;
  customerId?: number;
  dateFrom?: string;
  dateTo?: string;
  sort?: OutstandingSortOrder;
  page?: number;
  pageSize?: number;
}

export interface OutstandingInvoiceCollectionRow {
  invoiceId: number;
  invoiceNumber: string;
  issuedAt: string;
  businessDate: string;
  ageDays: number;
  customerId: number;
  customerName: string;
  customerPhone: string;
  customerLocation: string;
  originalGrandTotal: string;
  totalCredited: string;
  effectiveGrandTotal: string;
  grossRecordedReceipts: string;
  totalEntryReversals: string;
  totalCashRefunded: string;
  effectivePaid: string;
  balanceDue: string;
  paymentStatus: "UNPAID" | "PARTIAL";
  hasAdjustmentsOrCredits: boolean;
}

export interface OutstandingInvoicesResult {
  filters: {
    search: string | null;
    status: OutstandingStatusFilter;
    customerId: number | null;
    dateFrom: string | null;
    dateTo: string | null;
    sort: OutstandingSortOrder;
  };
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  filteredOutstandingTotal: string;
  rows: OutstandingInvoiceCollectionRow[];
}

function escapeLikePattern(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return `%${trimmed.replace(/[%_\\]/g, "\\$&")}%`;
}

function daysBetweenDates(earlierIso: string, laterIso: string): number {
  const [y1, m1, d1] = earlierIso.split("-").map(Number);
  const [y2, m2, d2] = laterIso.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.max(0, Math.floor((t2 - t1) / 86_400_000));
}

export async function fetchOutstandingInvoicesForCollection(
  pool: Pool,
  query: OutstandingInvoicesQuery = {}
): Promise<OutstandingInvoicesResult> {
  const status: OutstandingStatusFilter = query.status ?? "ALL";
  const sort: OutstandingSortOrder = query.sort ?? "oldest_first";
  const searchPattern = escapeLikePattern(query.search);
  const customerId =
    query.customerId !== undefined && Number.isInteger(query.customerId)
      ? query.customerId
      : null;

  const dateFrom = query.dateFrom?.trim()
    ? parseStrictIsoDate(query.dateFrom, "dateFrom")
    : null;
  const dateTo = query.dateTo?.trim()
    ? parseStrictIsoDate(query.dateTo, "dateTo")
    : null;

  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new ValidationError("dateFrom cannot be after dateTo.");
  }

  const page = Math.max(1, Math.trunc(query.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(query.pageSize ?? 20)));
  const offset = (page - 1) * pageSize;
  const todayColombo = colomboTodayIso();

  const client = await pool.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");

    const aggRes = await client.query<{
      total_items: number;
      filtered_total: string;
    }>(
      `SELECT
         COUNT(*)::int AS total_items,
         COALESCE(SUM(balance_due), 0.00)::numeric(18, 2)::text AS filtered_total
       FROM public.invoice_ledger_view
       WHERE invoice_status = 'ISSUED'
         AND balance_due > 0.00
         AND ($1::text = 'ALL'
              OR ($1::text = 'UNPAID' AND effective_paid <= 0.00)
              OR ($1::text = 'PARTIAL' AND effective_paid > 0.00))
         AND ($2::bigint IS NULL OR customer_id = $2::bigint)
         AND ($3::date IS NULL OR business_date >= $3::date)
         AND ($4::date IS NULL OR business_date <= $4::date)
         AND ($5::text IS NULL
              OR invoice_number ILIKE $5 ESCAPE '\\'
              OR customer_name_snapshot ILIKE $5 ESCAPE '\\'
              OR customer_phone_snapshot ILIKE $5 ESCAPE '\\')`,
      [status, customerId, dateFrom, dateTo, searchPattern]
    );

    const rowsRes = await client.query<{
      invoice_id: string;
      invoice_number: string;
      issued_at: string;
      business_date: string;
      customer_id: string;
      customer_name_snapshot: string;
      customer_phone_snapshot: string;
      customer_location_snapshot: string;
      original_grand_total: string;
      total_credited: string;
      effective_grand_total: string;
      gross_recorded_receipts: string;
      total_entry_reversals: string;
      total_cash_refunded: string;
      effective_paid: string;
      balance_due: string;
      payment_status: "UNPAID" | "PARTIAL";
      has_adj_or_credit: boolean;
    }>(
      `SELECT
         invoice_id::text,
         invoice_number,
         issued_at::text,
         business_date::text,
         customer_id::text,
         customer_name_snapshot,
         customer_phone_snapshot,
         customer_location_snapshot,
         original_grand_total::numeric(18, 2)::text,
         COALESCE(total_credited, 0)::numeric(18, 2)::text AS total_credited,
         effective_grand_total::numeric(18, 2)::text,
         COALESCE(gross_recorded_receipts, 0)::numeric(18, 2)::text AS gross_recorded_receipts,
         COALESCE(total_entry_reversals, 0)::numeric(18, 2)::text AS total_entry_reversals,
         COALESCE(total_cash_refunded, 0)::numeric(18, 2)::text AS total_cash_refunded,
         COALESCE(effective_paid, 0)::numeric(18, 2)::text AS effective_paid,
         balance_due::numeric(18, 2)::text,
         CASE WHEN COALESCE(effective_paid, 0) > 0.00 THEN 'PARTIAL' ELSE 'UNPAID' END AS payment_status,
         (COALESCE(total_credited, 0) > 0.00
          OR COALESCE(total_entry_reversals, 0) > 0.00
          OR COALESCE(total_cash_refunded, 0) > 0.00) AS has_adj_or_credit
       FROM public.invoice_ledger_view
       WHERE invoice_status = 'ISSUED'
         AND balance_due > 0.00
         AND ($1::text = 'ALL'
              OR ($1::text = 'UNPAID' AND effective_paid <= 0.00)
              OR ($1::text = 'PARTIAL' AND effective_paid > 0.00))
         AND ($2::bigint IS NULL OR customer_id = $2::bigint)
         AND ($3::date IS NULL OR business_date >= $3::date)
         AND ($4::date IS NULL OR business_date <= $4::date)
         AND ($5::text IS NULL
              OR invoice_number ILIKE $5 ESCAPE '\\'
              OR customer_name_snapshot ILIKE $5 ESCAPE '\\'
              OR customer_phone_snapshot ILIKE $5 ESCAPE '\\')
       ORDER BY
         CASE WHEN $6::text = 'oldest_first' THEN issued_at END ASC,
         CASE WHEN $6::text = 'oldest_first' THEN invoice_id END ASC,
         CASE WHEN $6::text = 'recent_first' THEN issued_at END DESC,
         CASE WHEN $6::text = 'recent_first' THEN invoice_id END DESC
       LIMIT $7 OFFSET $8`,
      [status, customerId, dateFrom, dateTo, searchPattern, sort, pageSize, offset]
    );

    await client.query("COMMIT");

    const totalItems = aggRes.rows[0]?.total_items ?? 0;

    return {
      filters: {
        search: query.search?.trim() || null,
        status,
        customerId,
        dateFrom,
        dateTo,
        sort,
      },
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize),
      },
      filteredOutstandingTotal: aggRes.rows[0]?.filtered_total ?? "0.00",
      rows: rowsRes.rows.map((r) => ({
        invoiceId: Number(r.invoice_id),
        invoiceNumber: r.invoice_number,
        issuedAt: r.issued_at,
        businessDate: r.business_date,
        ageDays: daysBetweenDates(r.business_date, todayColombo),
        customerId: Number(r.customer_id),
        customerName: r.customer_name_snapshot,
        customerPhone: r.customer_phone_snapshot,
        customerLocation: r.customer_location_snapshot,
        originalGrandTotal: r.original_grand_total,
        totalCredited: r.total_credited,
        effectiveGrandTotal: r.effective_grand_total,
        grossRecordedReceipts: r.gross_recorded_receipts,
        totalEntryReversals: r.total_entry_reversals,
        totalCashRefunded: r.total_cash_refunded,
        effectivePaid: r.effective_paid,
        balanceDue: r.balance_due,
        paymentStatus: r.payment_status,
        hasAdjustmentsOrCredits: r.has_adj_or_credit,
      })),
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
