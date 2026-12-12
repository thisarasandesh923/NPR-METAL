import type { Pool, PoolClient } from "pg";
import type {
  AllocationMode,
  CashReconciliationDecision,
  CombinedCollectionAllocationItem,
  CombinedCollectionReceiptDto,
  PaymentIntentDto,
  PaymentIntentRow,
  PlannedAllocationItem,
} from "./payment-intents.types.js";

const AGED_READY_THRESHOLD_HOURS = 2;

export interface CustomerSnapshot {
  id: number;
  fullName: string;
  phone: string;
}

export interface EligibleInvoiceBalanceRow {
  invoiceId: number;
  invoiceNumber: string;
  customerId: number;
  issuedAt: string;
  status: string;
  effectiveGrandTotal: string;
  balanceDue: string;
}

export interface CollectionBatchRow {
  id: number;
  collectionNumber: string;
  paymentIntentId: string;
  createdAt: string;
}

const INTENT_SELECT_COLUMNS = `
  id,
  client_intent_key,
  customer_id,
  created_by_user_id,
  allocation_mode,
  payment_amount::numeric(12, 2)::text AS payment_amount,
  cash_tendered::numeric(12, 2)::text AS cash_tendered,
  planned_allocations,
  initial_request_hash,
  request_hash,
  revision,
  status,
  ready_at::text AS ready_at,
  expires_at::text AS expires_at,
  committed_batch_id,
  committed_at::text AS committed_at,
  cancelled_by_user_id,
  cancelled_at::text AS cancelled_at,
  cancellation_reason,
  cash_reconciliation_decision,
  superseded_by_intent_id,
  created_at::text AS created_at,
  updated_at::text AS updated_at
`;

export function mapIntentRowToDto(
  row: PaymentIntentRow,
  nowMs: number = Date.now()
): PaymentIntentDto {
  const expiresMs = Date.parse(row.expires_at);
  const isExpired =
    row.status === "DRAFT" && Number.isFinite(expiresMs) && nowMs >= expiresMs;
  const readyMs = row.ready_at ? Date.parse(row.ready_at) : NaN;
  const isAgedReady =
    row.status === "READY" &&
    Number.isFinite(readyMs) &&
    nowMs - readyMs >= AGED_READY_THRESHOLD_HOURS * 60 * 60 * 1000;

  return {
    id: row.id,
    clientIntentKey: row.client_intent_key,
    customerId: Number(row.customer_id),
    createdByUserId: row.created_by_user_id,
    allocationMode: row.allocation_mode,
    paymentAmount: row.payment_amount,
    cashTendered: row.cash_tendered,
    plannedAllocations: Array.isArray(row.planned_allocations)
      ? row.planned_allocations
      : [],
    initialRequestHash: row.initial_request_hash ?? null,
    requestHash: row.request_hash,
    revision: Number(row.revision),
    status: row.status,
    readyAt: row.ready_at,
    expiresAt: row.expires_at,
    isExpired,
    isAgedReady,
    needsOwnerReview: isAgedReady,
    committedBatchId:
      row.committed_batch_id !== null ? Number(row.committed_batch_id) : null,
    committedAt: row.committed_at,
    cancelledByUserId: row.cancelled_by_user_id,
    cancelledAt: row.cancelled_at,
    cancellationReason: row.cancellation_reason,
    cashReconciliationDecision: row.cash_reconciliation_decision,
    supersededByIntentId: row.superseded_by_intent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function findCustomerSnapshotById(
  client: PoolClient,
  customerId: number
): Promise<CustomerSnapshot | null> {
  const res = await client.query<{
    id: string | number;
    name: string;
    phone: string;
  }>(
    `SELECT id, name, phone
     FROM public.customers
     WHERE id = $1`,
    [customerId]
  );

  const row = res.rows[0];
  if (!row) {
    return null;
  }
  return {
    id: Number(row.id),
    fullName: row.name,
    phone: row.phone,
  };
}

export async function lockCustomerForCollection(
  client: PoolClient,
  customerId: number
): Promise<CustomerSnapshot | null> {
  const res = await client.query<{
    id: string | number;
    name: string;
    phone: string;
  }>(
    `SELECT id, name, phone
     FROM public.customers
     WHERE id = $1
     FOR UPDATE`,
    [customerId]
  );

  const row = res.rows[0];
  if (!row) {
    return null;
  }
  return {
    id: Number(row.id),
    fullName: row.name,
    phone: row.phone,
  };
}

export async function findEligibleFifoInvoices(
  client: PoolClient,
  customerId: number
): Promise<EligibleInvoiceBalanceRow[]> {
  const res = await client.query<{
    invoice_id: string | number;
    invoice_number: string;
    customer_id: string | number;
    issued_at: string;
    invoice_status: string;
    effective_grand_total: string;
    balance_due: string;
  }>(
    `SELECT
       ilv.invoice_id,
       ilv.invoice_number,
       ilv.customer_id,
       ilv.issued_at::text AS issued_at,
       ilv.invoice_status,
       ilv.effective_grand_total::numeric(12, 2)::text AS effective_grand_total,
       ilv.balance_due::numeric(12, 2)::text AS balance_due
     FROM public.invoice_ledger_view ilv
     WHERE ilv.customer_id = $1
       AND ilv.invoice_status = 'ISSUED'
       AND ilv.balance_due > 0.00
     ORDER BY ilv.issued_at ASC, ilv.invoice_id ASC`,
    [customerId]
  );

  return res.rows.map((row) => ({
    invoiceId: Number(row.invoice_id),
    invoiceNumber: row.invoice_number,
    customerId: Number(row.customer_id),
    issuedAt: row.issued_at,
    status: row.invoice_status,
    effectiveGrandTotal: row.effective_grand_total,
    balanceDue: row.balance_due,
  }));
}

export async function findInvoicesByIdsReadOnly(
  client: PoolClient,
  invoiceIds: number[]
): Promise<Map<number, EligibleInvoiceBalanceRow>> {
  const sortedUniqueIds = [...new Set(invoiceIds)].sort((a, b) => a - b);
  if (sortedUniqueIds.length === 0) {
    return new Map();
  }

  const res = await client.query<{
    invoice_id: string | number;
    invoice_number: string;
    customer_id: string | number;
    issued_at: string;
    invoice_status: string;
    effective_grand_total: string;
    balance_due: string;
  }>(
    `SELECT
       i.id AS invoice_id,
       i.invoice_number,
       i.customer_id,
       i.issued_at::text AS issued_at,
       i.status AS invoice_status,
       COALESCE(ilv.effective_grand_total, i.grand_total)::numeric(12, 2)::text AS effective_grand_total,
       COALESCE(ilv.balance_due, 0.00)::numeric(12, 2)::text AS balance_due
     FROM public.invoices i
     LEFT JOIN public.invoice_ledger_view ilv ON ilv.invoice_id = i.id
     WHERE i.id = ANY($1::bigint[])
     ORDER BY i.id ASC`,
    [sortedUniqueIds]
  );

  const result = new Map<number, EligibleInvoiceBalanceRow>();
  for (const row of res.rows) {
    result.set(Number(row.invoice_id), {
      invoiceId: Number(row.invoice_id),
      invoiceNumber: row.invoice_number,
      customerId: Number(row.customer_id),
      issuedAt: row.issued_at,
      status: row.invoice_status,
      effectiveGrandTotal: row.effective_grand_total,
      balanceDue: row.balance_due,
    });
  }
  return result;
}

export async function findUserSnapshotById(
  client: PoolClient,
  userId: string
): Promise<{ id: string; fullName: string; role: string; isActive: boolean } | null> {
  const res = await client.query<{
    id: string;
    full_name: string;
    role: string;
    is_active: boolean;
  }>(
    `SELECT id, full_name, role, is_active
     FROM public.users
     WHERE id = $1`,
    [userId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    fullName: row.full_name,
    role: row.role,
    isActive: row.is_active,
  };
}

export async function lockInvoicesByIdsAsc(
  client: PoolClient,
  invoiceIds: number[]
): Promise<Map<number, EligibleInvoiceBalanceRow>> {
  const sortedUniqueIds = [...new Set(invoiceIds)].sort((a, b) => a - b);
  if (sortedUniqueIds.length === 0) {
    return new Map();
  }

  // Acquire exclusive locks strictly in ascending invoice ID order
  await client.query(
    `SELECT id
     FROM public.invoices
     WHERE id = ANY($1::bigint[])
     ORDER BY id ASC
     FOR UPDATE`,
    [sortedUniqueIds]
  );

  const res = await client.query<{
    invoice_id: string | number;
    invoice_number: string;
    customer_id: string | number;
    issued_at: string;
    invoice_status: string;
    effective_grand_total: string;
    balance_due: string;
  }>(
    `SELECT
       i.id AS invoice_id,
       i.invoice_number,
       i.customer_id,
       i.issued_at::text AS issued_at,
       i.status AS invoice_status,
       COALESCE(ilv.effective_grand_total, i.grand_total)::numeric(12, 2)::text AS effective_grand_total,
       COALESCE(ilv.balance_due, 0.00)::numeric(12, 2)::text AS balance_due
     FROM public.invoices i
     LEFT JOIN public.invoice_ledger_view ilv ON ilv.invoice_id = i.id
     WHERE i.id = ANY($1::bigint[])
     ORDER BY i.id ASC`,
    [sortedUniqueIds]
  );

  const result = new Map<number, EligibleInvoiceBalanceRow>();
  for (const row of res.rows) {
    result.set(Number(row.invoice_id), {
      invoiceId: Number(row.invoice_id),
      invoiceNumber: row.invoice_number,
      customerId: Number(row.customer_id),
      issuedAt: row.issued_at,
      status: row.invoice_status,
      effectiveGrandTotal: row.effective_grand_total,
      balanceDue: row.balance_due,
    });
  }
  return result;
}

export async function findPaymentIntentByClientKey(
  client: PoolClient,
  clientIntentKey: string
): Promise<PaymentIntentRow | null> {
  const res = await client.query<PaymentIntentRow>(
    `SELECT ${INTENT_SELECT_COLUMNS}
     FROM public.payment_intents
     WHERE client_intent_key = $1`,
    [clientIntentKey]
  );
  return res.rows[0] ?? null;
}

export async function lockPaymentIntentById(
  client: PoolClient,
  intentId: string
): Promise<PaymentIntentRow | null> {
  const res = await client.query<PaymentIntentRow>(
    `SELECT ${INTENT_SELECT_COLUMNS}
     FROM public.payment_intents
     WHERE id = $1
     FOR UPDATE`,
    [intentId]
  );
  return res.rows[0] ?? null;
}

export async function findPaymentIntentById(
  pool: Pool | PoolClient,
  intentId: string
): Promise<PaymentIntentRow | null> {
  const res = await pool.query<PaymentIntentRow>(
    `SELECT ${INTENT_SELECT_COLUMNS}
     FROM public.payment_intents
     WHERE id = $1`,
    [intentId]
  );
  return res.rows[0] ?? null;
}

export async function insertPaymentIntentDraft(
  client: PoolClient,
  params: {
    clientIntentKey: string;
    customerId: number;
    createdByUserId: string;
    allocationMode: AllocationMode;
    paymentAmount: string;
    cashTendered: string | null;
    plannedAllocations: PlannedAllocationItem[];
    initialRequestHash: string;
    requestHash: string;
  }
): Promise<PaymentIntentRow> {
  const res = await client.query<PaymentIntentRow>(
    `INSERT INTO public.payment_intents (
       client_intent_key,
       customer_id,
       created_by_user_id,
       allocation_mode,
       payment_amount,
       cash_tendered,
       planned_allocations,
       initial_request_hash,
       request_hash,
       revision,
       status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, 1, 'DRAFT')
     RETURNING ${INTENT_SELECT_COLUMNS}`,
    [
      params.clientIntentKey,
      params.customerId,
      params.createdByUserId,
      params.allocationMode,
      params.paymentAmount,
      params.cashTendered,
      JSON.stringify(params.plannedAllocations),
      params.initialRequestHash,
      params.requestHash,
    ]
  );
  return res.rows[0];
}

export async function updatePaymentIntentDraftOrConfirm(
  client: PoolClient,
  params: {
    intentId: string;
    nextRevision: number;
    nextStatus: "DRAFT" | "READY";
    allocationMode: AllocationMode;
    paymentAmount: string;
    cashTendered: string | null;
    plannedAllocations: PlannedAllocationItem[];
    requestHash: string;
  }
): Promise<PaymentIntentRow> {
  const res = await client.query<PaymentIntentRow>(
    `UPDATE public.payment_intents
     SET allocation_mode = $2,
         payment_amount = $3,
         cash_tendered = $4,
         planned_allocations = $5::jsonb,
         request_hash = $6,
         revision = $7,
         status = $8
     WHERE id = $1
     RETURNING ${INTENT_SELECT_COLUMNS}`,
    [
      params.intentId,
      params.allocationMode,
      params.paymentAmount,
      params.cashTendered,
      JSON.stringify(params.plannedAllocations),
      params.requestHash,
      params.nextRevision,
      params.nextStatus,
    ]
  );
  return res.rows[0];
}

export async function cancelPaymentIntentRow(
  client: PoolClient,
  params: {
    intentId: string;
    cancelledByUserId: string;
    reason: string;
    cashReconciliationDecision: CashReconciliationDecision | null;
    supersededByIntentId?: string | null;
  }
): Promise<PaymentIntentRow> {
  const res = await client.query<PaymentIntentRow>(
    `UPDATE public.payment_intents
     SET status = 'CANCELLED',
         cancelled_by_user_id = $2,
         cancellation_reason = $3,
         cash_reconciliation_decision = $4,
         superseded_by_intent_id = $5
     WHERE id = $1
     RETURNING ${INTENT_SELECT_COLUMNS}`,
    [
      params.intentId,
      params.cancelledByUserId,
      params.reason,
      params.cashReconciliationDecision,
      params.supersededByIntentId ?? null,
    ]
  );
  return res.rows[0];
}

export async function markPaymentIntentCommitted(
  client: PoolClient,
  params: {
    intentId: string;
    committedBatchId: number;
  }
): Promise<PaymentIntentRow> {
  const res = await client.query<PaymentIntentRow>(
    `UPDATE public.payment_intents
     SET status = 'COMMITTED',
         committed_batch_id = $2
     WHERE id = $1
     RETURNING ${INTENT_SELECT_COLUMNS}`,
    [params.intentId, params.committedBatchId]
  );
  return res.rows[0];
}

export async function insertCollectionBatch(
  client: PoolClient,
  params: {
    paymentIntentId: string;
    customerId: number;
    customerNameSnapshot: string;
    customerPhoneSnapshot: string;
    allocationMode: AllocationMode;
    totalAppliedAmount: string;
    cashTendered: string | null;
    changeReturned: string | null;
    cashierUserId: string;
    submittedByUserId: string;
    receiverConfirmationReason: string | null;
    receivedByNameSnapshot: string;
    idempotencyKey: string;
    notes: string | null;
  }
): Promise<CollectionBatchRow> {
  const res = await client.query<{
    id: string | number;
    collection_number: string;
    payment_intent_id: string;
    created_at: string;
  }>(
    `INSERT INTO public.collection_batches (
       payment_intent_id,
       customer_id,
       customer_name_snapshot,
       customer_phone_snapshot,
       allocation_mode,
       total_applied_amount,
       cash_tendered,
       change_returned,
       cashier_user_id,
       submitted_by_user_id,
       receiver_confirmation_reason,
       received_by_name_snapshot,
       idempotency_key,
       notes
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING id, collection_number, payment_intent_id, created_at::text AS created_at`,
    [
      params.paymentIntentId,
      params.customerId,
      params.customerNameSnapshot,
      params.customerPhoneSnapshot,
      params.allocationMode,
      params.totalAppliedAmount,
      params.cashTendered,
      params.changeReturned,
      params.cashierUserId,
      params.submittedByUserId,
      params.receiverConfirmationReason,
      params.receivedByNameSnapshot,
      params.idempotencyKey,
      params.notes,
    ]
  );

  const row = res.rows[0];
  return {
    id: Number(row.id),
    collectionNumber: row.collection_number,
    paymentIntentId: row.payment_intent_id,
    createdAt: row.created_at,
  };
}

export async function countOtherCashierReadyIntents(
  client: PoolClient,
  customerId: number,
  actorUserId: string
): Promise<{ count: number; oldestReadyAt: string | null }> {
  const res = await client.query<{
    cnt: string;
    oldest_ready_at: string | null;
  }>(
    `SELECT
       COUNT(*)::text AS cnt,
       MIN(ready_at)::text AS oldest_ready_at
     FROM public.payment_intents
     WHERE customer_id = $1
       AND status = 'READY'
       AND created_by_user_id <> $2`,
    [customerId, actorUserId]
  );
  const row = res.rows[0];
  return {
    count: Number(row?.cnt ?? "0"),
    oldestReadyAt: row?.oldest_ready_at ?? null,
  };
}

export async function findUnresolvedIntents(
  pool: Pool,
  params: {
    actorUserId: string;
    isOwner: boolean;
    customerId?: number;
  }
): Promise<{
  rows: PaymentIntentRow[];
  otherCashierReadyCount: number;
  otherCashierOldestReadyAt: string | null;
}> {
  const filters: string[] = ["status IN ('DRAFT', 'READY')"];
  const values: unknown[] = [];
  let idx = 1;

  if (!params.isOwner) {
    filters.push(`created_by_user_id = $${idx++}`);
    values.push(params.actorUserId);
  }
  if (params.customerId !== undefined) {
    filters.push(`customer_id = $${idx++}`);
    values.push(params.customerId);
  }

  const res = await pool.query<PaymentIntentRow>(
    `SELECT ${INTENT_SELECT_COLUMNS}
     FROM public.payment_intents
     WHERE ${filters.join(" AND ")}
     ORDER BY updated_at DESC`,
    values
  );

  let otherCashierReadyCount = 0;
  let otherCashierOldestReadyAt: string | null = null;

  if (!params.isOwner) {
    const warnValues: unknown[] = [params.actorUserId];
    let warnFilter = "status = 'READY' AND created_by_user_id <> $1";
    if (params.customerId !== undefined) {
      warnFilter += " AND customer_id = $2";
      warnValues.push(params.customerId);
    }
    const warnRes = await pool.query<{
      cnt: string;
      oldest_ready_at: string | null;
    }>(
      `SELECT COUNT(*)::text AS cnt, MIN(ready_at)::text AS oldest_ready_at
       FROM public.payment_intents
       WHERE ${warnFilter}`,
      warnValues
    );
    otherCashierReadyCount = Number(warnRes.rows[0]?.cnt ?? "0");
    otherCashierOldestReadyAt = warnRes.rows[0]?.oldest_ready_at ?? null;
  }

  return {
    rows: res.rows,
    otherCashierReadyCount,
    otherCashierOldestReadyAt,
  };
}

export async function findRecentCommittedIntents(
  pool: Pool,
  params: {
    actorUserId: string;
    isOwner: boolean;
    customerId?: number;
  }
): Promise<PaymentIntentRow[]> {
  const filters: string[] = [
    "status = 'COMMITTED'",
    "committed_at >= NOW() - INTERVAL '24 hours'",
  ];
  const values: unknown[] = [];
  let idx = 1;

  if (!params.isOwner) {
    filters.push(`created_by_user_id = $${idx++}`);
    values.push(params.actorUserId);
  }
  if (params.customerId !== undefined) {
    filters.push(`customer_id = $${idx++}`);
    values.push(params.customerId);
  }

  const res = await pool.query<PaymentIntentRow>(
    `SELECT ${INTENT_SELECT_COLUMNS}
     FROM public.payment_intents
     WHERE ${filters.join(" AND ")}
     ORDER BY committed_at DESC
     LIMIT 50`,
    values
  );
  return res.rows;
}

export async function findCombinedCollectionReceiptById(
  pool: Pool | PoolClient,
  batchId: number
): Promise<CombinedCollectionReceiptDto | null> {
  const headerRes = await pool.query<{
    id: string;
    collection_number: string;
    payment_intent_id: string;
    paid_at: string;
    allocation_mode: AllocationMode;
    customer_id: string;
    customer_name_snapshot: string;
    customer_phone_snapshot: string;
    cashier_user_id: string;
    received_by_name_snapshot: string;
    total_applied_amount: string;
    cash_tendered: string | null;
    change_returned: string | null;
    notes: string | null;
  }>(
    `SELECT
       id::text,
       collection_number,
       payment_intent_id,
       created_at::text AS paid_at,
       allocation_mode,
       customer_id::text,
       customer_name_snapshot,
       customer_phone_snapshot,
       cashier_user_id,
       received_by_name_snapshot,
       total_applied_amount::numeric(12, 2)::text AS total_applied_amount,
       cash_tendered::numeric(12, 2)::text AS cash_tendered,
       change_returned::numeric(12, 2)::text AS change_returned,
       notes
     FROM public.collection_batches
     WHERE id = $1`,
    [batchId]
  );

  const header = headerRes.rows[0];
  if (!header) {
    return null;
  }

  const allocRes = await pool.query<{
    payment_id: string;
    receipt_number: string;
    invoice_id: string;
    invoice_number: string;
    invoice_issued_at: string;
    invoice_status: "ISSUED" | "CANCELLED";
    previous_balance_snapshot: string | null;
    amount_applied: string;
    resulting_balance_snapshot: string | null;
    effective_invoice_liability_snapshot: string | null;
    current_balance_due: string;
    adjustment_count: string;
    has_reversal: boolean;
    has_refund: boolean;
    total_adjusted: string;
  }>(
    `SELECT
       p.id::text AS payment_id,
       p.receipt_number,
       i.id::text AS invoice_id,
       i.invoice_number,
       i.issued_at::text AS invoice_issued_at,
       i.status AS invoice_status,
       p.previous_balance_snapshot::numeric(12, 2)::text AS previous_balance_snapshot,
       p.amount::numeric(12, 2)::text AS amount_applied,
       p.resulting_balance_snapshot::numeric(12, 2)::text AS resulting_balance_snapshot,
       p.effective_invoice_liability_snapshot::numeric(12, 2)::text AS effective_invoice_liability_snapshot,
       COALESCE(ilv.balance_due, 0.00)::numeric(12, 2)::text AS current_balance_due,
       COALESCE(adj.cnt, 0)::text AS adjustment_count,
       COALESCE(adj.has_reversal, false) AS has_reversal,
       COALESCE(adj.has_refund, false) AS has_refund,
       COALESCE(adj.total_adjusted, 0.00)::numeric(12, 2)::text AS total_adjusted
     FROM public.payments p
     JOIN public.invoices i ON i.id = p.invoice_id
     LEFT JOIN public.invoice_ledger_view ilv ON ilv.invoice_id = i.id
     LEFT JOIN (
       SELECT
         payment_id,
         COUNT(*) AS cnt,
         BOOL_OR(adjustment_type = 'ENTRY_REVERSAL') AS has_reversal,
         BOOL_OR(adjustment_type = 'CASH_REFUND') AS has_refund,
         SUM(adjustment_amount) AS total_adjusted
       FROM public.payment_adjustments
       GROUP BY payment_id
     ) adj ON adj.payment_id = p.id
     WHERE p.collection_batch_id = $1
     ORDER BY p.id ASC`,
    [batchId]
  );

  const allocations: CombinedCollectionAllocationItem[] = allocRes.rows.map(
    (row) => {
      const cnt = Number(row.adjustment_count);
      let adjustmentStatus: CombinedCollectionAllocationItem["adjustmentStatus"] =
        "NONE";
      if (cnt > 1 || (row.has_reversal && row.has_refund)) {
        adjustmentStatus = "MULTIPLE";
      } else if (row.has_reversal) {
        adjustmentStatus = "ENTRY_REVERSAL";
      } else if (row.has_refund) {
        adjustmentStatus = "CASH_REFUND";
      }

      return {
        paymentId: Number(row.payment_id),
        receiptNumber: row.receipt_number,
        invoiceId: Number(row.invoice_id),
        invoiceNumber: row.invoice_number,
        invoiceIssuedAt: row.invoice_issued_at,
        invoiceStatus: row.invoice_status,
        previousBalanceSnapshot: row.previous_balance_snapshot,
        amountApplied: row.amount_applied,
        resultingBalanceSnapshot: row.resulting_balance_snapshot,
        effectiveInvoiceLiabilitySnapshot:
          row.effective_invoice_liability_snapshot,
        currentInvoiceBalanceDue: row.current_balance_due,
        adjustmentStatus,
        totalAdjustedAmount: row.total_adjusted,
      };
    }
  );

  return {
    collectionBatchId: Number(header.id),
    collectionNumber: header.collection_number,
    paymentIntentId: header.payment_intent_id,
    paidAt: header.paid_at,
    allocationMode: header.allocation_mode,
    paymentMethod: "CASH",
    customerId: Number(header.customer_id),
    customerName: header.customer_name_snapshot,
    customerPhone: header.customer_phone_snapshot,
    receivedByUserId: header.cashier_user_id,
    receivedByName: header.received_by_name_snapshot,
    totalAppliedAmount: header.total_applied_amount,
    cashTendered: header.cash_tendered,
    changeReturned: header.change_returned,
    notes: header.notes,
    allocationCount: allocations.length,
    allocations,
  };
}

export async function insertIntentAuditLog(
  client: PoolClient,
  params: {
    userId: string;
    action: string;
    entityId: string;
    details: Record<string, unknown>;
    ipAddress: string | null;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
     VALUES ($1, $2, 'PAYMENT_INTENT', $3, $4::jsonb, $5)`,
    [
      params.userId,
      params.action,
      params.entityId,
      JSON.stringify(params.details),
      params.ipAddress,
    ]
  );
}
