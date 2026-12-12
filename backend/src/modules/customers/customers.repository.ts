import type { Pool, PoolClient } from "pg";
import type {
  CreateCustomerInput,
  CustomerBalanceRow,
  CustomerDirectoryFilter,
  CustomerDirectorySummaryDto,
  CustomerInvoiceRow,
  CustomerRow,
  UpdateCustomerInput,
} from "./customers.types.js";

export type DbClient = Pool | PoolClient;

export interface CustomerRowWithBalance extends CustomerRow {
  outstanding_balance?: string;
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

export async function searchCustomers(
  client: DbClient,
  query: string,
  limit = 25
): Promise<CustomerRowWithBalance[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    const res = await client.query<CustomerRowWithBalance>(
      `SELECT c.id, c.name, c.phone, c.location, c.notes, c.created_at,
              COALESCE(cb.outstanding_balance, 0.00)::text AS outstanding_balance
       FROM public.customers c
       LEFT JOIN public.customer_balances_view cb ON cb.customer_id = c.id
       ORDER BY c.id DESC
       LIMIT $1`,
      [limit]
    );
    return res.rows;
  }

  const pattern = `%${escapeLikePattern(trimmed)}%`;
  const res = await client.query<CustomerRowWithBalance>(
    `SELECT c.id, c.name, c.phone, c.location, c.notes, c.created_at,
            COALESCE(cb.outstanding_balance, 0.00)::text AS outstanding_balance
     FROM public.customers c
     LEFT JOIN public.customer_balances_view cb ON cb.customer_id = c.id
     WHERE c.name ILIKE $1 ESCAPE '\\'
        OR c.phone ILIKE $1 ESCAPE '\\'
        OR c.location ILIKE $1 ESCAPE '\\'
     ORDER BY c.id DESC
     LIMIT $2`,
    [pattern, limit]
  );
  return res.rows;
}

export async function findCustomerById(
  client: DbClient,
  customerId: number
): Promise<CustomerRow | null> {
  const res = await client.query<CustomerRow>(
    `SELECT id, name, phone, location, notes, created_at
     FROM public.customers
     WHERE id = $1
     LIMIT 1`,
    [customerId]
  );
  return res.rows[0] ?? null;
}

export async function insertCustomer(
  client: DbClient,
  input: CreateCustomerInput,
  createdFromIssuanceIntentId?: string | null
): Promise<CustomerRow> {
  if (createdFromIssuanceIntentId) {
    const res = await client.query<CustomerRow>(
      `INSERT INTO public.customers (
         name, phone, location, notes, created_from_issuance_intent_id
       )
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, phone, location, notes, created_at`,
      [
        input.name.trim(),
        input.phone.trim(),
        input.location.trim(),
        input.notes?.trim() || null,
        createdFromIssuanceIntentId,
      ]
    );
    return res.rows[0];
  }

  const res = await client.query<CustomerRow>(
    `INSERT INTO public.customers (name, phone, location, notes)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, phone, location, notes, created_at`,
    [
      input.name.trim(),
      input.phone.trim(),
      input.location.trim(),
      input.notes?.trim() || null,
    ]
  );
  return res.rows[0];
}

export async function updateCustomer(
  client: DbClient,
  customerId: number,
  input: UpdateCustomerInput
): Promise<CustomerRow | null> {
  const res = await client.query<CustomerRow>(
    `UPDATE public.customers
     SET name = $1,
         phone = $2,
         location = $3,
         notes = $4,
         updated_at = NOW()
     WHERE id = $5
     RETURNING id, name, phone, location, notes, created_at`,
    [
      input.name.trim(),
      input.phone.trim(),
      input.location.trim(),
      input.notes?.trim() || null,
      customerId,
    ]
  );
  return res.rows[0] ?? null;
}

export async function findCustomerBalanceById(
  client: DbClient,
  customerId: number
): Promise<CustomerBalanceRow | null> {
  const res = await client.query<CustomerBalanceRow>(
    `SELECT
       c.id,
       c.name,
       c.phone,
       c.location,
       c.notes,
       c.created_at,
       COALESCE(cb.active_invoice_count, 0)::int AS active_invoice_count,
       COALESCE(cb.cancelled_invoice_count, 0)::int AS cancelled_invoice_count,
       COALESCE(cb.total_billed, 0.00)::text AS total_billed,
       COALESCE(cb.total_paid, 0.00)::text AS total_paid,
       COALESCE(cb.outstanding_balance, 0.00)::text AS outstanding_balance,
       COALESCE(cb.total_refund_due, 0.00)::text AS total_refund_due,
       cb.last_invoice_at
     FROM public.customers c
     LEFT JOIN public.customer_balances_view cb ON cb.customer_id = c.id
     WHERE c.id = $1
     LIMIT 1`,
    [customerId]
  );
  return res.rows[0] ?? null;
}

export async function findCustomerInvoices(
  client: DbClient,
  customerId: number
): Promise<CustomerInvoiceRow[]> {
  const res = await client.query<CustomerInvoiceRow>(
    `SELECT
       invoice_id,
       invoice_number,
       issued_at,
       business_date,
       vehicle_category,
       unit_snapshot,
       has_transport,
       transport_fee,
       subtotal,
       original_grand_total,
       effective_grand_total,
       effective_paid,
       balance_due,
       payment_status,
       invoice_status
     FROM public.invoice_ledger_view
     WHERE customer_id = $1
     ORDER BY issued_at DESC, invoice_id DESC`,
    [customerId]
  );
  return res.rows;
}

export async function searchCustomerDirectory(
  client: DbClient,
  filter: CustomerDirectoryFilter
): Promise<{ rows: CustomerBalanceRow[]; total: number; summary: CustomerDirectorySummaryDto }> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  const trimmedQ = filter.q?.trim();
  if (trimmedQ) {
    params.push(`%${escapeLikePattern(trimmedQ)}%`);
    conditions.push(
      `(c.name ILIKE $${params.length} ESCAPE '\\' OR c.phone ILIKE $${params.length} ESCAPE '\\' OR c.location ILIKE $${params.length} ESCAPE '\\')`
    );
  }

  if (filter.hasBalance) {
    conditions.push(`COALESCE(cb.outstanding_balance, 0.00) > 0.00`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  // Count query
  const countRes = await client.query<{ total: string | number }>(
    `SELECT COUNT(*)::int AS total
     FROM public.customers c
     LEFT JOIN public.customer_balances_view cb ON cb.customer_id = c.id
     ${whereClause}`,
    params
  );
  const total = Number(countRes.rows[0]?.total ?? 0);

  // Global summary KPIs representing the entire dataset
  const summaryRes = await client.query<{
    total_customers: string | number;
    total_receivables: string;
    customers_with_balance_count: string | number;
  }>(
    `SELECT
       COUNT(*)::int AS total_customers,
       COALESCE(SUM(cb.outstanding_balance), 0.00)::text AS total_receivables,
       COUNT(*) FILTER (WHERE COALESCE(cb.outstanding_balance, 0.00) > 0.00)::int AS customers_with_balance_count
     FROM public.customers c
     LEFT JOIN public.customer_balances_view cb ON cb.customer_id = c.id`
  );
  const summaryRow = summaryRes.rows[0];
  const summary: CustomerDirectorySummaryDto = {
    totalCustomers: Number(summaryRow?.total_customers ?? 0),
    totalReceivables: summaryRow?.total_receivables ?? "0.00",
    customersWithBalanceCount: Number(summaryRow?.customers_with_balance_count ?? 0),
  };

  // Data query with pagination
  const page = Math.max(1, filter.page);
  const limit = Math.max(1, Math.min(100, filter.limit));
  const offset = (page - 1) * limit;

  const dataParams = [...params, limit, offset];
  const limitParamIdx = dataParams.length - 1;
  const offsetParamIdx = dataParams.length;

  const dataRes = await client.query<CustomerBalanceRow>(
    `SELECT
       c.id,
       c.name,
       c.phone,
       c.location,
       c.notes,
       c.created_at,
       COALESCE(cb.active_invoice_count, 0)::int AS active_invoice_count,
       COALESCE(cb.cancelled_invoice_count, 0)::int AS cancelled_invoice_count,
       COALESCE(cb.total_billed, 0.00)::text AS total_billed,
       COALESCE(cb.total_paid, 0.00)::text AS total_paid,
       COALESCE(cb.outstanding_balance, 0.00)::text AS outstanding_balance,
       COALESCE(cb.total_refund_due, 0.00)::text AS total_refund_due,
       cb.last_invoice_at
     FROM public.customers c
     LEFT JOIN public.customer_balances_view cb ON cb.customer_id = c.id
     ${whereClause}
     ORDER BY c.id DESC
     LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}`,
    dataParams
  );

  return { rows: dataRes.rows, total, summary };
}
