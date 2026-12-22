import type { Pool, PoolClient } from "pg";
import type {
  InvoiceCreditNoteDto,
  InvoiceDetailDto,
  InvoiceHeaderVehicleCategory,
  InvoiceItemDto,
  InvoicePaymentDto,
  InvoiceStatus,
  InvoiceSummaryDto,
  PaymentStatus,
  VehicleCategory,
} from "./invoices.types.js";

export type DbClient = Pool | PoolClient;

export interface IdempotencyRecordRow {
  operation_type: string;
  request_hash: string;
  actor_user_id: string;
  response_status: number;
  response_payload: unknown;
  expires_at: Date;
}

interface InvoiceLedgerRow {
  invoice_id: string | number;
  invoice_number: string;
  customer_id: string | number;
  customer_name_snapshot: string;
  customer_phone_snapshot: string;
  customer_location_snapshot: string;
  has_transport: boolean;
  transport_fee: string;
  subtotal: string;
  original_grand_total: string;
  effective_grand_total: string;
  effective_paid: string;
  balance_due: string;
  payment_status: PaymentStatus;
  invoice_status: InvoiceStatus;
  issued_by_user_id: string;
  issued_by_name: string;
  issued_at: Date;
  business_date: Date | string;
  vehicle_category: string | null;
  unit_snapshot: string | null;
  invoice_remarks?: string | null;
  refund_due_to_customer?: string | null;
  replaced_from_invoice_id?: string | number | null;
  replaced_from_invoice_number?: string | null;
  replaced_by_invoice_id?: string | number | null;
  replaced_by_invoice_number?: string | null;
}

interface InvoiceItemRow {
  id: string | number;
  material_id: number;
  material_name_snapshot: string;
  quantity: string;
  unit_price: string;
  line_total: string;
  unit_snapshot: string | null;
  vehicle_category_snapshot: string | null;
}


interface InvoicePaymentRow {
  id: string | number;
  receipt_number: string;
  invoice_id: string | number;
  cashier_user_id: string;
  cashier_name: string;
  amount: string;
  cash_tendered: string | null;
  change_returned: string | null;
  payment_method: "CASH";
  notes: string | null;
  created_at: Date;
}


function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

function formatDateOnly(value: Date | string): string {
  if (typeof value === "string") {
    return value.slice(0, 10);
  }
  return value.toISOString().slice(0, 10);
}

function mapSummaryRow(row: InvoiceLedgerRow): InvoiceSummaryDto {
  return {
    id: Number(row.invoice_id),
    invoiceNumber: row.invoice_number,
    customerId: Number(row.customer_id),
    customerName: row.customer_name_snapshot,
    customerPhone: row.customer_phone_snapshot,
    customerLocation: row.customer_location_snapshot,
    hasTransport: row.has_transport,
    transportFee: row.transport_fee,
    subtotal: row.subtotal,
    grandTotal: row.original_grand_total,
    effectiveGrandTotal: row.effective_grand_total,
    paidAmount: row.effective_paid,
    balanceDue: row.balance_due,
    paymentStatus: row.payment_status,
    invoiceStatus: row.invoice_status,
    issuedByUserId: row.issued_by_user_id,
    issuedByName: row.issued_by_name,
    issuedAt: row.issued_at.toISOString(),
    businessDate: formatDateOnly(row.business_date),
    vehicleCategory: (row.vehicle_category as InvoiceHeaderVehicleCategory) || null,
    unitSnapshot: row.unit_snapshot || "m³",
    remarks: row.invoice_remarks ?? null,
    invoiceRemarks: row.invoice_remarks ?? null,
  };
}

export async function acquireIdempotencyLock(
  client: PoolClient,
  operationType: string,
  idempotencyKey: string
): Promise<void> {
  await client.query(
    `SELECT pg_advisory_xact_lock(
       ('x' || substr(md5($1 || ':' || $2), 1, 16))::bit(64)::bigint
     )`,
    [operationType, idempotencyKey]
  );
}

export async function findIdempotencyRecord(
  client: DbClient,
  idempotencyKey: string
): Promise<IdempotencyRecordRow | null> {
  const res = await client.query<IdempotencyRecordRow>(
    `SELECT
       operation_type,
       request_hash,
       actor_user_id,
       response_status,
       response_payload,
       expires_at
     FROM public.idempotency_records
     WHERE idempotency_key = $1
     LIMIT 1`,
    [idempotencyKey]
  );
  return res.rows[0] ?? null;
}

export async function insertIdempotencyRecord(
  client: PoolClient,
  params: {
    idempotencyKey: string;
    operationType: string;
    requestHash: string;
    actorUserId: string;
    responseStatus: number;
    responsePayload: unknown;
    ttlHours?: number;
  }
): Promise<void> {
  const ttl = params.ttlHours ?? 24;
  await client.query(
    `INSERT INTO public.idempotency_records (
       idempotency_key,
       operation_type,
       request_hash,
       actor_user_id,
       response_status,
       response_payload,
       expires_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       NOW() + ($7 || ' hours')::interval
     )`,
    [
      params.idempotencyKey,
      params.operationType,
      params.requestHash,
      params.actorUserId,
      params.responseStatus,
      JSON.stringify(params.responsePayload),
      String(ttl),
    ]
  );
}

export async function deleteExpiredIdempotencyRecord(
  client: PoolClient,
  idempotencyKey: string
): Promise<void> {
  await client.query(
    `DELETE FROM public.idempotency_records
     WHERE idempotency_key = $1 AND expires_at < NOW()`,
    [idempotencyKey]
  );
}

export async function insertDraftInvoice(
  client: PoolClient,
  params: {
    customerId: number;
    customerNameSnapshot: string;
    customerPhoneSnapshot: string;
    customerLocationSnapshot: string;
    hasTransport: boolean;
    transportFee: string;
    issuedByUserId: string;
    vehicleCategory?: string | null;
    unitSnapshot?: string | null;
    invoiceRemarks?: string | null;
    invoiceIssuanceIntentId?: string | null;
    replacedFromInvoiceId?: number | null;
    recordedSaleDate?: string | null;
    saleDateEntryMode?: "LEGACY_INFERRED" | "SAME_DAY" | "LATE_ENTRY";
    lateEntryReasonCode?: string | null;
    lateEntryReasonNote?: string | null;
  }
): Promise<{ id: number; invoiceNumber: string }> {
  const res = await client.query<{ id: string | number; invoice_number: string }>(
    `INSERT INTO public.invoices (
       customer_id,
       customer_name_snapshot,
       customer_phone_snapshot,
       customer_location_snapshot,
       has_transport,
       transport_fee,
       subtotal,
       grand_total,
       status,
       issued_by_user_id,
       vehicle_category,
       unit_snapshot,
       invoice_remarks,
       invoice_issuance_intent_id,
       replaced_from_invoice_id,
       recorded_sale_date,
       sale_date_entry_mode,
       late_entry_reason_code,
       late_entry_reason_note
     ) VALUES ($1, $2, $3, $4, $5, $6, 0.00, $6, 'DRAFT', $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     RETURNING id, invoice_number`,
    [
      params.customerId,
      params.customerNameSnapshot,
      params.customerPhoneSnapshot,
      params.customerLocationSnapshot,
      params.hasTransport,
      params.transportFee,
      params.issuedByUserId,
      params.vehicleCategory ?? null,
      params.unitSnapshot ?? null,
      params.invoiceRemarks ?? null,
      params.invoiceIssuanceIntentId ?? null,
      params.replacedFromInvoiceId ?? null,
      params.recordedSaleDate ?? null,
      params.saleDateEntryMode ?? "LEGACY_INFERRED",
      params.lateEntryReasonCode ?? null,
      params.lateEntryReasonNote ?? null,
    ]
  );
  return {
    id: Number(res.rows[0].id),
    invoiceNumber: res.rows[0].invoice_number,
  };
}

export async function insertInvoiceItem(
  client: PoolClient,
  params: {
    invoiceId: number;
    materialId: number;
    materialNameSnapshot: string;
    quantity: string;
    unitPrice: string;
    lineTotal: string;
    unitSnapshot?: string | null;
    vehicleCategorySnapshot?: string | null;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO public.invoice_items (
       invoice_id,
       material_id,
       material_name_snapshot,
       quantity,
       unit_price,
       line_total,
       unit_snapshot,
       vehicle_category_snapshot
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      params.invoiceId,
      params.materialId,
      params.materialNameSnapshot,
      params.quantity,
      params.unitPrice,
      params.lineTotal,
      params.unitSnapshot ?? null,
      params.vehicleCategorySnapshot ?? null,
    ]
  );
}

export async function finalizeDraftInvoice(
  client: PoolClient,
  params: {
    invoiceId: number;
    subtotal: string;
    grandTotal: string;
  }
): Promise<void> {
  await client.query(
    `UPDATE public.invoices
     SET subtotal = $1,
         grand_total = $2,
         status = 'ISSUED',
         issued_at = NOW()
     WHERE id = $3`,
    [params.subtotal, params.grandTotal, params.invoiceId]
  );
}

export async function listIssuedInvoices(
  client: DbClient,
  filters: {
    q?: string;
    paymentStatus?: string;
    limit: number;
  }
): Promise<InvoiceSummaryDto[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.q?.trim()) {
    params.push(`%${escapeLikePattern(filters.q.trim())}%`);
    const idx = params.length;
    conditions.push(
      `(ilv.invoice_number ILIKE $${idx} ESCAPE '\\' OR ilv.customer_name_snapshot ILIKE $${idx} ESCAPE '\\' OR ilv.customer_phone_snapshot ILIKE $${idx} ESCAPE '\\')`
    );
  }

  if (filters.paymentStatus?.trim()) {
    params.push(filters.paymentStatus.trim());
    conditions.push(`ilv.payment_status = $${params.length}`);
  }

  params.push(filters.limit);
  const limitParamIdx = params.length;

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const res = await client.query<InvoiceLedgerRow>(
    `SELECT
       ilv.invoice_id,
       ilv.invoice_number,
       ilv.customer_id,
       ilv.customer_name_snapshot,
       ilv.customer_phone_snapshot,
       ilv.customer_location_snapshot,
       ilv.has_transport,
       ilv.transport_fee::text AS transport_fee,
       ilv.subtotal::text AS subtotal,
       ilv.original_grand_total::text AS original_grand_total,
       ilv.effective_grand_total::text AS effective_grand_total,
       ilv.effective_paid::text AS effective_paid,
       ilv.balance_due::text AS balance_due,
       ilv.payment_status,
       ilv.invoice_status,
       ilv.issued_by_user_id,
       u.full_name AS issued_by_name,
       ilv.issued_at,
       ilv.business_date::text AS business_date,
       ilv.vehicle_category,
       ilv.unit_snapshot,
       ilv.invoice_remarks
     FROM public.invoice_ledger_view ilv
     JOIN public.users u ON u.id = ilv.issued_by_user_id
     ${whereClause}
     ORDER BY ilv.issued_at DESC, ilv.invoice_id DESC
     LIMIT $${limitParamIdx}`,
    params
  );

  return res.rows.map(mapSummaryRow);
}

export async function findInvoiceDetailById(
  client: DbClient,
  invoiceId: number
): Promise<InvoiceDetailDto | null> {
  const headerRes = await client.query<InvoiceLedgerRow>(
    `SELECT
       ilv.invoice_id,
       ilv.invoice_number,
       ilv.customer_id,
       ilv.customer_name_snapshot,
       ilv.customer_phone_snapshot,
       ilv.customer_location_snapshot,
       ilv.has_transport,
       ilv.transport_fee::text AS transport_fee,
       ilv.subtotal::text AS subtotal,
       ilv.original_grand_total::text AS original_grand_total,
       ilv.effective_grand_total::text AS effective_grand_total,
       ilv.effective_paid::text AS effective_paid,
       ilv.balance_due::text AS balance_due,
       ilv.payment_status,
       ilv.invoice_status,
       ilv.issued_by_user_id,
       u.full_name AS issued_by_name,
       ilv.issued_at,
       ilv.business_date::text AS business_date,
       ilv.vehicle_category,
       ilv.unit_snapshot,
       ilv.invoice_remarks,
       ilv.refund_due_to_customer::text AS refund_due_to_customer,
       i.replaced_from_invoice_id,
       orig.invoice_number AS replaced_from_invoice_number,
       repl.id AS replaced_by_invoice_id,
       repl.invoice_number AS replaced_by_invoice_number
     FROM public.invoice_ledger_view ilv
     JOIN public.users u ON u.id = ilv.issued_by_user_id
     JOIN public.invoices i ON i.id = ilv.invoice_id
     LEFT JOIN public.invoices orig ON orig.id = i.replaced_from_invoice_id
     LEFT JOIN public.invoices repl ON repl.replaced_from_invoice_id = i.id
     WHERE ilv.invoice_id = $1
     LIMIT 1`,
    [invoiceId]
  );

  const header = headerRes.rows[0];
  if (!header) {
    return null;
  }

  const itemsRes = await client.query<InvoiceItemRow>(
    `SELECT
       id,
       material_id,
       material_name_snapshot,
       quantity::text AS quantity,
       unit_price::text AS unit_price,
       line_total::text AS line_total,
       unit_snapshot,
       vehicle_category_snapshot
     FROM public.invoice_items
     WHERE invoice_id = $1
     ORDER BY id ASC`,
    [invoiceId]
  );

  const paymentsRes = await client.query<InvoicePaymentRow>(
    `SELECT
       p.id,
       p.receipt_number,
       p.invoice_id,
       p.cashier_user_id,
       u.full_name AS cashier_name,
      p.amount::text AS amount,
        p.cash_tendered::text AS cash_tendered,
      p.change_returned::text AS change_returned,
      p.payment_method,
       p.notes,
       p.created_at
     FROM public.payments p
     JOIN public.users u ON u.id = p.cashier_user_id
     WHERE p.invoice_id = $1
     ORDER BY p.created_at ASC, p.id ASC`,
    [invoiceId]
  );

  const items: InvoiceItemDto[] = itemsRes.rows.map((r) => {
    const unitSnapshot = r.unit_snapshot || "m³";
    const formattedQty =
      unitSnapshot === "LOAD" && /^\d+\.\d{2}0$/.test(r.quantity)
        ? r.quantity.slice(0, -1)
        : r.quantity;
    return {
      id: Number(r.id),
      materialId: r.material_id,
      materialName: r.material_name_snapshot,
      quantity: formattedQty,
      unitPrice: r.unit_price,
      lineTotal: r.line_total,
      unitSnapshot,
      vehicleCategorySnapshot: (r.vehicle_category_snapshot as VehicleCategory) || null,
    };
  });

  const payments: InvoicePaymentDto[] = paymentsRes.rows.map((p) => ({
    id: Number(p.id),
    receiptNumber: p.receipt_number,
    invoiceId: Number(p.invoice_id),
    cashierUserId: p.cashier_user_id,
    cashierName: p.cashier_name,
    amount: p.amount,

    cashTendered: p.cash_tendered,
    changeReturned: p.change_returned,

    paymentMethod: p.payment_method,
    notes: p.notes,
    createdAt: p.created_at.toISOString(),
  }));

  const adjRes = await client.query<{
    id: string | number;
    adjustment_number: string;
    payment_id: string | number;
    receipt_number: string;
    adjustment_type: "ENTRY_REVERSAL" | "CASH_REFUND";
    adjustment_amount: string;
    reason: string;
    authorized_by_owner_id: string;
    authorized_by_owner_name: string;
    created_at: Date;
  }>(
    `SELECT
       pa.id,
       pa.adjustment_number,
       pa.payment_id,
       p.receipt_number,
       pa.adjustment_type,
       pa.adjustment_amount::text AS adjustment_amount,
       pa.reason,
       pa.authorized_by_owner_id,
       u.full_name AS authorized_by_owner_name,
       pa.created_at
     FROM public.payment_adjustments pa
     JOIN public.payments p ON p.id = pa.payment_id
     JOIN public.users u ON u.id = pa.authorized_by_owner_id
     WHERE p.invoice_id = $1
     ORDER BY pa.created_at ASC, pa.id ASC`,
    [invoiceId]
  );

  const creditRes = await client.query<{
    id: string | number;
    credit_note_number: string;
    invoice_id: string | number;
    credit_amount: string;
    excess_cash_resolution: InvoiceCreditNoteDto["excessCashResolution"];
    reason: string;
    authorized_by_owner_id: string;
    authorized_by_owner_name: string;
    created_at: Date;
  }>(
    `SELECT
       cn.id,
       cn.credit_note_number,
       cn.invoice_id,
       cn.credit_amount::text AS credit_amount,
       cn.excess_cash_resolution,
       cn.reason,
       cn.authorized_by_owner_id,
       u.full_name AS authorized_by_owner_name,
       cn.created_at
     FROM public.credit_notes cn
     JOIN public.users u ON u.id = cn.authorized_by_owner_id
     WHERE cn.invoice_id = $1
     ORDER BY cn.created_at ASC, cn.id ASC`,
    [invoiceId]
  );

  return {
    ...mapSummaryRow(header),
    refundDueToCustomer: header.refund_due_to_customer ?? "0.00",
    replacedFromInvoiceId:
      header.replaced_from_invoice_id !== undefined &&
      header.replaced_from_invoice_id !== null
        ? Number(header.replaced_from_invoice_id)
        : null,
    replacedFromInvoiceNumber: header.replaced_from_invoice_number ?? null,
    replacedByInvoiceId:
      header.replaced_by_invoice_id !== undefined &&
      header.replaced_by_invoice_id !== null
        ? Number(header.replaced_by_invoice_id)
        : null,
    replacedByInvoiceNumber: header.replaced_by_invoice_number ?? null,
    items,
    payments,
    adjustments: adjRes.rows.map((a) => ({
      id: Number(a.id),
      adjustmentNumber: a.adjustment_number,
      paymentId: Number(a.payment_id),
      receiptNumber: a.receipt_number,
      adjustmentType: a.adjustment_type,
      adjustmentAmount: a.adjustment_amount,
      reason: a.reason,
      authorizedByOwnerId: a.authorized_by_owner_id,
      authorizedByOwnerName: a.authorized_by_owner_name,
      createdAt: a.created_at.toISOString(),
    })),
    creditNotes: creditRes.rows.map((cn) => ({
      id: Number(cn.id),
      creditNoteNumber: cn.credit_note_number,
      invoiceId: Number(cn.invoice_id),
      creditAmount: cn.credit_amount,
      excessCashResolution: cn.excess_cash_resolution,
      reason: cn.reason,
      authorizedByOwnerId: cn.authorized_by_owner_id,
      authorizedByOwnerName: cn.authorized_by_owner_name,
      createdAt: cn.created_at.toISOString(),
    })),
  };
}

export async function lockInvoiceForCancellation(
  client: PoolClient,
  invoiceId: number
): Promise<{
  id: number;
  invoiceNumber: string;
  customerId: number;
  status: string;
  grandTotal: string;
  priorCredited: string;
  grossPaid: string;
  adjustedAmount: string;
} | null> {
  const preRes = await client.query<{
    id: string | number;
    invoice_number: string;
    customer_id: string | number;
    status: string;
    grand_total: string;
  }>(
    `SELECT id, invoice_number, customer_id, status, grand_total::text AS grand_total
     FROM public.invoices
     WHERE id = $1`,
    [invoiceId]
  );

  let inv = preRes.rows[0];
  if (!inv) {
    return null;
  }

  if (inv.status !== "ISSUED") {
    return {
      id: Number(inv.id),
      invoiceNumber: inv.invoice_number,
      customerId: Number(inv.customer_id),
      status: inv.status,
      grandTotal: inv.grand_total,
      priorCredited: "0.00",
      grossPaid: "0.00",
      adjustedAmount: "0.00",
    };
  }

  const invRes = await client.query<{
    id: string | number;
    invoice_number: string;
    customer_id: string | number;
    status: string;
    grand_total: string;
  }>(
    `SELECT id, invoice_number, customer_id, status, grand_total::text AS grand_total
     FROM public.invoices
     WHERE id = $1
     FOR UPDATE`,
    [invoiceId]
  );

  if (invRes.rows[0]) {
    inv = invRes.rows[0];
  } else {
    // Concurrent cancellation may transition status -> CANCELLED, filtering it from UPDATE RLS
    const recheckRes = await client.query<typeof inv>(
      `SELECT id, invoice_number, customer_id, status, grand_total::text AS grand_total
       FROM public.invoices
       WHERE id = $1`,
      [invoiceId]
    );
    if (!recheckRes.rows[0]) {
      return null;
    }
    inv = recheckRes.rows[0];
  }

  await client.query(`SELECT pg_advisory_xact_lock(20260901, $1::int)`, [invoiceId]);

  const credRes = await client.query<{ total: string }>(
    `SELECT COALESCE(SUM(credit_amount), 0.00)::NUMERIC(12, 2)::text AS total
     FROM public.credit_notes
     WHERE invoice_id = $1`,
    [invoiceId]
  );
  const paidRes = await client.query<{ total: string }>(
    `SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12, 2)::text AS total
     FROM public.payments
     WHERE invoice_id = $1`,
    [invoiceId]
  );
  const adjRes = await client.query<{ total: string }>(
    `SELECT COALESCE(SUM(pa.adjustment_amount), 0.00)::NUMERIC(12, 2)::text AS total
     FROM public.payment_adjustments pa
     JOIN public.payments py ON py.id = pa.payment_id
     WHERE py.invoice_id = $1`,
    [invoiceId]
  );

  return {
    id: Number(inv.id),
    invoiceNumber: inv.invoice_number,
    customerId: Number(inv.customer_id),
    status: inv.status,
    grandTotal: inv.grand_total,
    priorCredited: credRes.rows[0].total,
    grossPaid: paidRes.rows[0].total,
    adjustedAmount: adjRes.rows[0].total,
  };
}

export async function findCreditNoteByIdempotencyKey(
  client: DbClient,
  idempotencyKey: string
): Promise<{
  id: number;
  credit_note_number: string;
  invoice_id: number;
  authorized_by_owner_id: string;
  credit_amount: string;
  excess_cash_resolution: "NONE" | "REFUNDED_IN_TX" | "ENTRY_REVERSED_IN_TX" | "PENDING_CUSTOMER_REFUND";
  reason: string;
  created_at: Date;
} | null> {
  const res = await client.query<{
    id: string | number;
    credit_note_number: string;
    invoice_id: string | number;
    authorized_by_owner_id: string;
    credit_amount: string;
    excess_cash_resolution: "NONE" | "REFUNDED_IN_TX" | "ENTRY_REVERSED_IN_TX" | "PENDING_CUSTOMER_REFUND";
    reason: string;
    created_at: Date;
  }>(
    `SELECT
       id,
       credit_note_number,
       invoice_id,
       authorized_by_owner_id,
       credit_amount::text AS credit_amount,
       excess_cash_resolution,
       reason,
       created_at
     FROM public.credit_notes
     WHERE idempotency_key = $1
     LIMIT 1`,
    [idempotencyKey]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    credit_note_number: row.credit_note_number,
    invoice_id: Number(row.invoice_id),
    authorized_by_owner_id: row.authorized_by_owner_id,
    credit_amount: row.credit_amount,
    excess_cash_resolution: row.excess_cash_resolution,
    reason: row.reason,
    created_at: row.created_at,
  };
}

export async function insertCreditNote(
  client: PoolClient,
  params: {
    invoiceId: number;
    authorizedByOwnerId: string;
    creditAmount: string;
    excessCashResolution: "NONE" | "PENDING_CUSTOMER_REFUND";
    idempotencyKey: string;
    reason: string;
  }
): Promise<{ id: number; creditNoteNumber: string; createdAt: Date }> {
  const res = await client.query<{
    id: string | number;
    credit_note_number: string;
    created_at: Date;
  }>(
    `INSERT INTO public.credit_notes (
       invoice_id,
       authorized_by_owner_id,
       credit_amount,
       excess_cash_resolution,
       idempotency_key,
       reason
     ) VALUES ($1, $2, $3::numeric(12, 2), $4, $5, $6)
     RETURNING id, credit_note_number, created_at`,
    [
      params.invoiceId,
      params.authorizedByOwnerId,
      params.creditAmount,
      params.excessCashResolution,
      params.idempotencyKey,
      params.reason,
    ]
  );
  return {
    id: Number(res.rows[0].id),
    creditNoteNumber: res.rows[0].credit_note_number,
    createdAt: res.rows[0].created_at,
  };
}

export async function markInvoiceCancelled(
  client: PoolClient,
  invoiceId: number
): Promise<void> {
  await client.query(
    `UPDATE public.invoices
     SET status = 'CANCELLED'
     WHERE id = $1 AND status = 'ISSUED'`,
    [invoiceId]
  );
}

export async function lockInvoiceReplacementTarget(
  client: PoolClient,
  invoiceId: number
): Promise<{
  id: number;
  invoiceNumber: string;
  status: string;
  replacedByInvoiceId: number | null;
} | null> {
  await client.query(`SELECT pg_advisory_xact_lock(20260902, $1::int)`, [invoiceId]);
  const res = await client.query<{
    id: string | number;
    invoice_number: string;
    status: string;
    replaced_by_invoice_id: string | number | null;
  }>(
    `SELECT
       i.id,
       i.invoice_number,
       i.status,
       (
         SELECT r.id
         FROM public.invoices r
         WHERE r.replaced_from_invoice_id = i.id
         LIMIT 1
       ) AS replaced_by_invoice_id
     FROM public.invoices i
     WHERE i.id = $1`,
    [invoiceId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    invoiceNumber: row.invoice_number,
    status: row.status,
    replacedByInvoiceId:
      row.replaced_by_invoice_id !== null ? Number(row.replaced_by_invoice_id) : null,
  };
}
