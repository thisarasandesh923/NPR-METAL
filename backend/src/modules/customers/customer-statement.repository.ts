import type { Pool } from "pg";
import {
  addDecimals,
  centsToDecimal,
  decimalToCents,
  subtractDecimals,
} from "../reports/money.js";
import {
  resolveReportingPeriod,
  type ReportingPeriodInput,
} from "../reports/reporting-period.js";

export type CustomerStatementEventType =
  | "INVOICE"
  | "PAYMENT"
  | "CREDIT_NOTE"
  | "ENTRY_REVERSAL"
  | "CASH_REFUND";

export interface CustomerStatementRow {
  eventId: string;
  eventType: CustomerStatementEventType;
  eventAt: string;
  referenceNumber: string;
  description: string;
  debit: string;
  credit: string;
  signedDelta: string;
  runningBalance: string;
  invoiceId: number;
  invoiceNumber: string;
  paymentId: number | null;
  paymentReceiptNumber: string | null;
}

export interface CustomerStatementResult {
  customer: {
    id: number;
    name: string;
    phone: string;
    location: string;
  };
  period: {
    preset: string;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
  };
  historicalReconstructionAvailable: boolean;
  unavailableReason: string | null;
  summary: {
    openingBalance: string;
    periodInvoiceDebits: string;
    periodPaymentCredits: string;
    periodCreditNotes: string;
    periodReversalsAndRefunds: string;
    closingSignedBalance: string;
    currentCollectibleOutstanding: string;
    currentRefundLiability: string;
  };
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  rows: CustomerStatementRow[];
}

export async function fetchCustomerStatement(
  pool: Pool,
  customerId: number,
  input: ReportingPeriodInput & {
    page?: number;
    pageSize?: number;
  } = {}
): Promise<CustomerStatementResult | null> {
  const period = resolveReportingPeriod(
    {
      preset: input.preset ?? (input.date || input.dateFrom || input.dateTo ? undefined : "all_time"),
      date: input.date,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
    },
    { defaultPreset: "all_time" as never }
  );

  const page = Math.max(1, Math.trunc(input.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(input.pageSize ?? 25)));
  const offset = (page - 1) * pageSize;

  const startTs = period.startTimestamp;
  const endTs = period.endExclusiveTimestamp;

  const client = await pool.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");

    const custRes = await client.query<{
      id: string;
      name: string;
      phone: string;
      location: string;
    }>(
      `SELECT id::text, name, phone, location
       FROM public.customers
       WHERE id = $1`,
      [customerId]
    );
    const cust = custRes.rows[0];
    if (!cust) {
      await client.query("COMMIT");
      return null;
    }

    const unbackedRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM public.invoices i
       WHERE i.customer_id = $1
         AND i.status = 'CANCELLED'
         AND NOT EXISTS (
           SELECT 1 FROM public.credit_notes cn WHERE cn.invoice_id = i.id
         )`,
      [customerId]
    );
    const unbackedCancelledCount = unbackedRes.rows[0]?.cnt ?? 0;

    // Opening balance from all events strictly before startTimestamp (0.00 for all_time)
    const openingRes = await client.query<{ opening_balance: string }>(
      `WITH pre_events AS (
         SELECT i.grand_total::numeric(18, 2) AS delta
         FROM public.invoices i
         WHERE i.customer_id = $1
           AND $2::timestamptz IS NOT NULL
           AND i.issued_at < $2::timestamptz
         UNION ALL
         SELECT (-p.amount)::numeric(18, 2) AS delta
         FROM public.payments p
         JOIN public.invoices i ON i.id = p.invoice_id
         WHERE i.customer_id = $1
           AND $2::timestamptz IS NOT NULL
           AND p.created_at < $2::timestamptz
         UNION ALL
         SELECT (-cn.credit_amount)::numeric(18, 2) AS delta
         FROM public.credit_notes cn
         JOIN public.invoices i ON i.id = cn.invoice_id
         WHERE i.customer_id = $1
           AND $2::timestamptz IS NOT NULL
           AND cn.created_at < $2::timestamptz
         UNION ALL
         SELECT pa.adjustment_amount::numeric(18, 2) AS delta
         FROM public.payment_adjustments pa
         JOIN public.payments p ON p.id = pa.payment_id
         JOIN public.invoices i ON i.id = p.invoice_id
         WHERE i.customer_id = $1
           AND $2::timestamptz IS NOT NULL
           AND pa.created_at < $2::timestamptz
       )
       SELECT COALESCE(SUM(delta), 0.00)::numeric(18, 2)::text AS opening_balance
       FROM pre_events`,
      [customerId, startTs]
    );

    const periodAggRes = await client.query<{
      inv_debits: string;
      pay_credits: string;
      cn_credits: string;
      adj_debits: string;
      total_items: number;
    }>(
      `WITH period_events AS (
         SELECT
           'INVOICE'::text AS event_type,
           i.grand_total::numeric(18, 2) AS debit,
           0::numeric(18, 2) AS credit
         FROM public.invoices i
         WHERE i.customer_id = $1
           AND ($2::timestamptz IS NULL OR i.issued_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR i.issued_at < $3::timestamptz)
         UNION ALL
         SELECT
           'PAYMENT'::text AS event_type,
           0::numeric(18, 2) AS debit,
           p.amount::numeric(18, 2) AS credit
         FROM public.payments p
         JOIN public.invoices i ON i.id = p.invoice_id
         WHERE i.customer_id = $1
           AND ($2::timestamptz IS NULL OR p.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)
         UNION ALL
         SELECT
           'CREDIT_NOTE'::text AS event_type,
           0::numeric(18, 2) AS debit,
           cn.credit_amount::numeric(18, 2) AS credit
         FROM public.credit_notes cn
         JOIN public.invoices i ON i.id = cn.invoice_id
         WHERE i.customer_id = $1
           AND ($2::timestamptz IS NULL OR cn.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR cn.created_at < $3::timestamptz)
         UNION ALL
         SELECT
           pa.adjustment_type::text AS event_type,
           pa.adjustment_amount::numeric(18, 2) AS debit,
           0::numeric(18, 2) AS credit
         FROM public.payment_adjustments pa
         JOIN public.payments p ON p.id = pa.payment_id
         JOIN public.invoices i ON i.id = p.invoice_id
         WHERE i.customer_id = $1
           AND ($2::timestamptz IS NULL OR pa.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR pa.created_at < $3::timestamptz)
       )
       SELECT
         COALESCE(SUM(debit) FILTER (WHERE event_type = 'INVOICE'), 0.00)::numeric(18, 2)::text AS inv_debits,
         COALESCE(SUM(credit) FILTER (WHERE event_type = 'PAYMENT'), 0.00)::numeric(18, 2)::text AS pay_credits,
         COALESCE(SUM(credit) FILTER (WHERE event_type = 'CREDIT_NOTE'), 0.00)::numeric(18, 2)::text AS cn_credits,
         COALESCE(SUM(debit) FILTER (WHERE event_type IN ('ENTRY_REVERSAL', 'CASH_REFUND')), 0.00)::numeric(18, 2)::text AS adj_debits,
         COUNT(*)::int AS total_items
       FROM period_events`,
      [customerId, startTs, endTs]
    );

    const ledgerRes = await client.query<{
      collectible_outstanding: string;
      refund_liability: string;
    }>(
      `SELECT
         COALESCE(SUM(GREATEST(balance_due, 0)) FILTER (WHERE invoice_status = 'ISSUED'), 0.00)::numeric(18, 2)::text AS collectible_outstanding,
         COALESCE(SUM(refund_due_to_customer), 0.00)::numeric(18, 2)::text AS refund_liability
       FROM public.invoice_ledger_view
       WHERE customer_id = $1`,
      [customerId]
    );

    const rowsRes = await client.query<{
      record_id: string;
      event_type: CustomerStatementEventType;
      event_at: string;
      reference_number: string;
      description: string;
      debit: string;
      credit: string;
      signed_delta: string;
      cumulative_delta: string;
      invoice_id: string;
      invoice_number: string;
      payment_id: string | null;
      payment_receipt_number: string | null;
    }>(
      `WITH period_events AS (
         SELECT
           i.id AS record_id,
           1 AS event_rank,
           'INVOICE'::text AS event_type,
           i.issued_at AS event_at,
           i.invoice_number AS reference_number,
           ('Issued invoice ' || i.invoice_number) AS description,
           i.grand_total::numeric(18, 2) AS debit,
           0.00::numeric(18, 2) AS credit,
           i.grand_total::numeric(18, 2) AS signed_delta,
           i.id AS invoice_id,
           i.invoice_number,
           NULL::bigint AS payment_id,
           NULL::text AS payment_receipt_number
         FROM public.invoices i
         WHERE i.customer_id = $1
           AND ($2::timestamptz IS NULL OR i.issued_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR i.issued_at < $3::timestamptz)
         UNION ALL
         SELECT
           p.id AS record_id,
           2 AS event_rank,
           'PAYMENT'::text AS event_type,
           p.created_at AS event_at,
           p.receipt_number AS reference_number,
           ('Cash payment received against ' || i.invoice_number) AS description,
           0.00::numeric(18, 2) AS debit,
           p.amount::numeric(18, 2) AS credit,
           (-p.amount)::numeric(18, 2) AS signed_delta,
           i.id AS invoice_id,
           i.invoice_number,
           p.id AS payment_id,
           p.receipt_number AS payment_receipt_number
         FROM public.payments p
         JOIN public.invoices i ON i.id = p.invoice_id
         WHERE i.customer_id = $1
           AND ($2::timestamptz IS NULL OR p.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)
         UNION ALL
         SELECT
           cn.id AS record_id,
           3 AS event_rank,
           'CREDIT_NOTE'::text AS event_type,
           cn.created_at AS event_at,
           cn.credit_note_number AS reference_number,
           ('Credit note on ' || i.invoice_number || ': ' || cn.reason) AS description,
           0.00::numeric(18, 2) AS debit,
           cn.credit_amount::numeric(18, 2) AS credit,
           (-cn.credit_amount)::numeric(18, 2) AS signed_delta,
           i.id AS invoice_id,
           i.invoice_number,
           NULL::bigint AS payment_id,
           NULL::text AS payment_receipt_number
         FROM public.credit_notes cn
         JOIN public.invoices i ON i.id = cn.invoice_id
         WHERE i.customer_id = $1
           AND ($2::timestamptz IS NULL OR cn.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR cn.created_at < $3::timestamptz)
         UNION ALL
         SELECT
           pa.id AS record_id,
           CASE WHEN pa.adjustment_type = 'ENTRY_REVERSAL' THEN 4 ELSE 5 END AS event_rank,
           pa.adjustment_type::text AS event_type,
           pa.created_at AS event_at,
           pa.adjustment_number AS reference_number,
           (CASE WHEN pa.adjustment_type = 'ENTRY_REVERSAL' THEN 'Payment reversal on ' ELSE 'Cash refund on ' END || p.receipt_number || ': ' || pa.reason) AS description,
           pa.adjustment_amount::numeric(18, 2) AS debit,
           0.00::numeric(18, 2) AS credit,
           pa.adjustment_amount::numeric(18, 2) AS signed_delta,
           i.id AS invoice_id,
           i.invoice_number,
           p.id AS payment_id,
           p.receipt_number AS payment_receipt_number
         FROM public.payment_adjustments pa
         JOIN public.payments p ON p.id = pa.payment_id
         JOIN public.invoices i ON i.id = p.invoice_id
         WHERE i.customer_id = $1
           AND ($2::timestamptz IS NULL OR pa.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR pa.created_at < $3::timestamptz)
       ),
       ordered AS (
         SELECT
           record_id,
           event_rank,
           event_type,
           event_at,
           reference_number,
           description,
           debit,
           credit,
           signed_delta,
           SUM(signed_delta) OVER (
             ORDER BY event_at ASC, event_rank ASC, record_id ASC
             ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
           ) AS cumulative_delta,
           invoice_id,
           invoice_number,
           payment_id,
           payment_receipt_number
         FROM period_events
       )
       SELECT
         record_id::text,
         event_type,
         event_at::text,
         reference_number,
         description,
         debit::text,
         credit::text,
         signed_delta::text,
         cumulative_delta::numeric(18, 2)::text AS cumulative_delta,
         invoice_id::text,
         invoice_number,
         payment_id::text,
         payment_receipt_number
       FROM ordered
       ORDER BY event_at ASC, event_rank ASC, record_id ASC
       LIMIT $4 OFFSET $5`,
      [customerId, startTs, endTs, pageSize, offset]
    );

    await client.query("COMMIT");

    const openingBalance = openingRes.rows[0]?.opening_balance ?? "0.00";
    const invDebits = periodAggRes.rows[0]?.inv_debits ?? "0.00";
    const payCredits = periodAggRes.rows[0]?.pay_credits ?? "0.00";
    const cnCredits = periodAggRes.rows[0]?.cn_credits ?? "0.00";
    const adjDebits = periodAggRes.rows[0]?.adj_debits ?? "0.00";
    const totalItems = periodAggRes.rows[0]?.total_items ?? 0;

    const periodNet = subtractDecimals(
      addDecimals(invDebits, adjDebits),
      addDecimals(payCredits, cnCredits)
    );
    const closingSignedBalance = addDecimals(openingBalance, periodNet);
    const openingCents = decimalToCents(openingBalance);

    const historicalReconstructionAvailable = unbackedCancelledCount === 0;

    return {
      customer: {
        id: Number(cust.id),
        name: cust.name,
        phone: cust.phone,
        location: cust.location,
      },
      period: {
        preset: period.preset,
        isAllTime: period.isAllTime,
        dateFrom: period.dateFrom,
        dateTo: period.dateTo,
        asOfDate: period.asOfDate,
        timezone: period.timezone,
      },
      historicalReconstructionAvailable,
      unavailableReason: historicalReconstructionAvailable
        ? null
        : "One or more cancelled invoices for this customer lack backing credit note records.",
      summary: {
        openingBalance,
        periodInvoiceDebits: invDebits,
        periodPaymentCredits: payCredits,
        periodCreditNotes: cnCredits,
        periodReversalsAndRefunds: adjDebits,
        closingSignedBalance,
        currentCollectibleOutstanding:
          ledgerRes.rows[0]?.collectible_outstanding ?? "0.00",
        currentRefundLiability:
          ledgerRes.rows[0]?.refund_liability ?? "0.00",
      },
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize),
      },
      rows: rowsRes.rows.map((r) => ({
        eventId: `${r.event_type}:${r.record_id}`,
        eventType: r.event_type,
        eventAt: r.event_at,
        referenceNumber: r.reference_number,
        description: r.description,
        debit: r.debit,
        credit: r.credit,
        signedDelta: r.signed_delta,
        runningBalance: centsToDecimal(
          openingCents + decimalToCents(r.cumulative_delta)
        ),
        invoiceId: Number(r.invoice_id),
        invoiceNumber: r.invoice_number,
        paymentId: r.payment_id ? Number(r.payment_id) : null,
        paymentReceiptNumber: r.payment_receipt_number,
      })),
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
