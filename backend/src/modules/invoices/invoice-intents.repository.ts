import type { Pool, PoolClient } from "pg";
import type {
  DateEntryMode,
  DesignatedReceiverStatus,
  LateEntryReasonCode,
  Stage17PaymentMethod,
} from "../../utils/business-date.js";
import type {
  CashReconciliationDecision,
  InvoiceIssuanceIntentDto,
  InvoiceIssuanceIntentRow,
  IssuanceNewCustomerPayload,
  IssuancePayloadSnapshot,
} from "./invoice-intents.types.js";

const AGED_READY_THRESHOLD_HOURS = 2;

const INVOICE_INTENT_SELECT_COLUMNS = `
  id,
  client_intent_key,
  customer_id,
  new_customer_payload,
  created_by_user_id,
  initial_request_hash,
  request_hash,
  issuance_payload,
  grand_total::numeric(12, 2)::text AS grand_total,
  initial_payment_amount::numeric(12, 2)::text AS initial_payment_amount,
  initial_cash_tendered::numeric(12, 2)::text AS initial_cash_tendered,
  initial_payment_notes,
  revision,
  status,
  ready_at::text AS ready_at,
  expires_at::text AS expires_at,
  committed_invoice_id,
  committed_payment_id,
  committed_by_user_id,
  cash_receiver_user_id,
  receiver_confirmation_reason,
  committed_at::text AS committed_at,
  cancelled_by_user_id,
  cancelled_at::text AS cancelled_at,
  cancellation_reason,
  cash_reconciliation_decision,
  replaces_invoice_id,
  intent_hash_version,
  actual_sale_date::text AS actual_sale_date,
  sale_date_entry_mode,
  sale_late_entry_reason_code,
  sale_late_entry_reason_note,
  initial_payment_date::text AS initial_payment_date,
  initial_payment_date_entry_mode,
  initial_payment_method,
  initial_payment_reference,
  initial_payment_late_reason_code,
  initial_payment_late_reason_note,
  designated_receiver_status,
  designated_receiver_user_id,
  created_at::text AS created_at,
  updated_at::text AS updated_at
`;

export function mapInvoiceIntentRowToDto(
  row: InvoiceIssuanceIntentRow,
  nowMs: number = Date.now()
): InvoiceIssuanceIntentDto {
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
    customerId: row.customer_id !== null ? Number(row.customer_id) : null,
    newCustomerPayload: row.new_customer_payload,
    createdByUserId: row.created_by_user_id,
    initialRequestHash: row.initial_request_hash,
    requestHash: row.request_hash,
    issuancePayload: row.issuance_payload,
    grandTotal: row.grand_total,
    initialPaymentAmount: row.initial_payment_amount,
    initialCashTendered: row.initial_cash_tendered,
    initialPaymentNotes: row.initial_payment_notes,
    revision: Number(row.revision),
    status: row.status,
    readyAt: row.ready_at,
    expiresAt: row.expires_at,
    isExpired,
    isAgedReady,
    committedInvoiceId:
      row.committed_invoice_id !== null ? Number(row.committed_invoice_id) : null,
    committedPaymentId:
      row.committed_payment_id !== null ? Number(row.committed_payment_id) : null,
    committedByUserId: row.committed_by_user_id,
    cashReceiverUserId: row.cash_receiver_user_id,
    receiverConfirmationReason: row.receiver_confirmation_reason,
    committedAt: row.committed_at,
    cancelledByUserId: row.cancelled_by_user_id,
    cancelledAt: row.cancelled_at,
    cancellationReason: row.cancellation_reason,
    cashReconciliationDecision: row.cash_reconciliation_decision,
    replacesInvoiceId:
      row.replaces_invoice_id !== null && row.replaces_invoice_id !== undefined
        ? Number(row.replaces_invoice_id)
        : null,
    intentHashVersion: Number(row.intent_hash_version) === 2 ? 2 : 1,
    actualSaleDate: row.actual_sale_date ?? null,
    saleDateEntryMode: row.sale_date_entry_mode ?? "SAME_DAY",
    saleLateEntryReasonCode: row.sale_late_entry_reason_code ?? null,
    saleLateEntryReasonNote: row.sale_late_entry_reason_note ?? null,
    initialPaymentDate: row.initial_payment_date ?? null,
    initialPaymentDateEntryMode: row.initial_payment_date_entry_mode ?? "SAME_DAY",
    initialPaymentMethod: row.initial_payment_method ?? "CASH",
    initialPaymentReference: row.initial_payment_reference ?? null,
    initialPaymentLateReasonCode: row.initial_payment_late_reason_code ?? null,
    initialPaymentLateReasonNote: row.initial_payment_late_reason_note ?? null,
    designatedReceiverStatus: row.designated_receiver_status ?? "ACTOR_SELF",
    designatedReceiverUserId: row.designated_receiver_user_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function findInvoiceIntentById(
  client: Pool | PoolClient,
  intentId: string
): Promise<InvoiceIssuanceIntentRow | null> {
  const res = await client.query<InvoiceIssuanceIntentRow>(
    `SELECT ${INVOICE_INTENT_SELECT_COLUMNS}
     FROM public.invoice_issuance_intents
     WHERE id = $1`,
    [intentId]
  );
  return res.rows[0] ?? null;
}

export async function findInvoiceIntentByClientKey(
  client: PoolClient,
  clientIntentKey: string
): Promise<InvoiceIssuanceIntentRow | null> {
  const res = await client.query<InvoiceIssuanceIntentRow>(
    `SELECT ${INVOICE_INTENT_SELECT_COLUMNS}
     FROM public.invoice_issuance_intents
     WHERE client_intent_key = $1`,
    [clientIntentKey]
  );
  return res.rows[0] ?? null;
}

export async function lockInvoiceIntentById(
  client: PoolClient,
  intentId: string
): Promise<InvoiceIssuanceIntentRow | null> {
  const res = await client.query<InvoiceIssuanceIntentRow>(
    `SELECT ${INVOICE_INTENT_SELECT_COLUMNS}
     FROM public.invoice_issuance_intents
     WHERE id = $1
     FOR UPDATE`,
    [intentId]
  );
  return res.rows[0] ?? null;
}

export async function insertInvoiceIntentDraft(
  client: PoolClient,
  params: {
    clientIntentKey: string;
    customerId: number | null;
    newCustomerPayload: IssuanceNewCustomerPayload | null;
    createdByUserId: string;
    initialRequestHash: string;
    requestHash: string;
    issuancePayload: IssuancePayloadSnapshot;
    grandTotal: string;
    initialPaymentAmount: string;
    initialCashTendered: string | null;
    initialPaymentNotes: string | null;
    replacesInvoiceId?: number | null;
    intentHashVersion?: 1 | 2;
    actualSaleDate?: string | null;
    saleDateEntryMode?: DateEntryMode;
    saleLateEntryReasonCode?: LateEntryReasonCode | null;
    saleLateEntryReasonNote?: string | null;
    initialPaymentDate?: string | null;
    initialPaymentDateEntryMode?: DateEntryMode;
    initialPaymentMethod?: Stage17PaymentMethod;
    initialPaymentReference?: string | null;
    initialPaymentLateReasonCode?: LateEntryReasonCode | null;
    initialPaymentLateReasonNote?: string | null;
    designatedReceiverStatus?: DesignatedReceiverStatus;
    designatedReceiverUserId?: string | null;
  }
): Promise<InvoiceIssuanceIntentRow> {
  const res = await client.query<InvoiceIssuanceIntentRow>(
    `INSERT INTO public.invoice_issuance_intents (
       client_intent_key,
       customer_id,
       new_customer_payload,
       created_by_user_id,
       initial_request_hash,
       request_hash,
       issuance_payload,
       grand_total,
       initial_payment_amount,
       initial_cash_tendered,
       initial_payment_notes,
       replaces_invoice_id,
       intent_hash_version,
       actual_sale_date,
       sale_date_entry_mode,
       sale_late_entry_reason_code,
       sale_late_entry_reason_note,
       initial_payment_date,
       initial_payment_date_entry_mode,
       initial_payment_method,
       initial_payment_reference,
       initial_payment_late_reason_code,
       initial_payment_late_reason_note,
       designated_receiver_status,
       designated_receiver_user_id,
       revision,
       status
     ) VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, 1, 'DRAFT')
     RETURNING ${INVOICE_INTENT_SELECT_COLUMNS}`,
    [
      params.clientIntentKey,
      params.customerId,
      params.newCustomerPayload ? JSON.stringify(params.newCustomerPayload) : null,
      params.createdByUserId,
      params.initialRequestHash,
      params.requestHash,
      JSON.stringify(params.issuancePayload),
      params.grandTotal,
      params.initialPaymentAmount,
      params.initialCashTendered,
      params.initialPaymentNotes,
      params.replacesInvoiceId ?? null,
      params.intentHashVersion ?? 1,
      params.actualSaleDate ?? null,
      params.saleDateEntryMode ?? "SAME_DAY",
      params.saleLateEntryReasonCode ?? null,
      params.saleLateEntryReasonNote ?? null,
      params.initialPaymentDate ?? null,
      params.initialPaymentDateEntryMode ?? "SAME_DAY",
      params.initialPaymentMethod ?? "CASH",
      params.initialPaymentReference ?? null,
      params.initialPaymentLateReasonCode ?? null,
      params.initialPaymentLateReasonNote ?? null,
      params.designatedReceiverStatus ?? "ACTOR_SELF",
      params.designatedReceiverUserId ?? null,
    ]
  );
  return res.rows[0];
}

export async function updateInvoiceIntentDraftOrConfirm(
  client: PoolClient,
  params: {
    intentId: string;
    customerId: number | null;
    newCustomerPayload: IssuanceNewCustomerPayload | null;
    requestHash: string;
    issuancePayload: IssuancePayloadSnapshot;
    grandTotal: string;
    initialPaymentAmount: string;
    initialCashTendered: string | null;
    initialPaymentNotes: string | null;
    nextRevision: number;
    nextStatus: "DRAFT" | "READY";
    actualSaleDate?: string | null;
    saleDateEntryMode?: DateEntryMode;
    saleLateEntryReasonCode?: LateEntryReasonCode | null;
    saleLateEntryReasonNote?: string | null;
    initialPaymentDate?: string | null;
    initialPaymentDateEntryMode?: DateEntryMode;
    initialPaymentMethod?: Stage17PaymentMethod;
    initialPaymentReference?: string | null;
    initialPaymentLateReasonCode?: LateEntryReasonCode | null;
    initialPaymentLateReasonNote?: string | null;
    designatedReceiverStatus?: DesignatedReceiverStatus;
    designatedReceiverUserId?: string | null;
  }
): Promise<InvoiceIssuanceIntentRow> {
  const res = await client.query<InvoiceIssuanceIntentRow>(
    `UPDATE public.invoice_issuance_intents
     SET customer_id = $2,
         new_customer_payload = $3::jsonb,
         request_hash = $4,
         issuance_payload = $5::jsonb,
         grand_total = $6,
         initial_payment_amount = $7,
         initial_cash_tendered = $8,
         initial_payment_notes = $9,
         revision = $10,
         status = $11,
         actual_sale_date = $12,
         sale_date_entry_mode = $13,
         sale_late_entry_reason_code = $14,
         sale_late_entry_reason_note = $15,
         initial_payment_date = $16,
         initial_payment_date_entry_mode = $17,
         initial_payment_method = $18,
         initial_payment_reference = $19,
         initial_payment_late_reason_code = $20,
         initial_payment_late_reason_note = $21,
         designated_receiver_status = $22,
         designated_receiver_user_id = $23
     WHERE id = $1
     RETURNING ${INVOICE_INTENT_SELECT_COLUMNS}`,
    [
      params.intentId,
      params.customerId,
      params.newCustomerPayload ? JSON.stringify(params.newCustomerPayload) : null,
      params.requestHash,
      JSON.stringify(params.issuancePayload),
      params.grandTotal,
      params.initialPaymentAmount,
      params.initialCashTendered,
      params.initialPaymentNotes,
      params.nextRevision,
      params.nextStatus,
      params.actualSaleDate ?? null,
      params.saleDateEntryMode ?? "SAME_DAY",
      params.saleLateEntryReasonCode ?? null,
      params.saleLateEntryReasonNote ?? null,
      params.initialPaymentDate ?? null,
      params.initialPaymentDateEntryMode ?? "SAME_DAY",
      params.initialPaymentMethod ?? "CASH",
      params.initialPaymentReference ?? null,
      params.initialPaymentLateReasonCode ?? null,
      params.initialPaymentLateReasonNote ?? null,
      params.designatedReceiverStatus ?? "ACTOR_SELF",
      params.designatedReceiverUserId ?? null,
    ]
  );
  return res.rows[0];
}

export async function markInvoiceIntentCommitted(
  client: PoolClient,
  params: {
    intentId: string;
    committedInvoiceId: number;
    committedPaymentId: number | null;
    committedByUserId: string;
    cashReceiverUserId: string | null;
    receiverConfirmationReason: string | null;
  }
): Promise<InvoiceIssuanceIntentRow> {
  const res = await client.query<InvoiceIssuanceIntentRow>(
    `UPDATE public.invoice_issuance_intents
     SET status = 'COMMITTED',
         committed_invoice_id = $2,
         committed_payment_id = $3,
         committed_by_user_id = $4,
         cash_receiver_user_id = $5,
         receiver_confirmation_reason = $6
     WHERE id = $1
     RETURNING ${INVOICE_INTENT_SELECT_COLUMNS}`,
    [
      params.intentId,
      params.committedInvoiceId,
      params.committedPaymentId,
      params.committedByUserId,
      params.cashReceiverUserId,
      params.receiverConfirmationReason,
    ]
  );
  return res.rows[0];
}

export async function cancelInvoiceIntentRow(
  client: PoolClient,
  params: {
    intentId: string;
    cancelledByUserId: string;
    reason: string;
    cashReconciliationDecision: CashReconciliationDecision | null;
  }
): Promise<InvoiceIssuanceIntentRow> {
  const res = await client.query<InvoiceIssuanceIntentRow>(
    `UPDATE public.invoice_issuance_intents
     SET status = 'CANCELLED',
         cancelled_by_user_id = $2,
         cancellation_reason = $3,
         cash_reconciliation_decision = $4
     WHERE id = $1
     RETURNING ${INVOICE_INTENT_SELECT_COLUMNS}`,
    [
      params.intentId,
      params.cancelledByUserId,
      params.reason,
      params.cashReconciliationDecision,
    ]
  );
  return res.rows[0];
}

export async function findUnresolvedInvoiceIntents(
  client: Pool | PoolClient,
  actorUserId: string,
  isOwner: boolean
): Promise<InvoiceIssuanceIntentRow[]> {
  const res = await client.query<InvoiceIssuanceIntentRow>(
    `SELECT ${INVOICE_INTENT_SELECT_COLUMNS}
     FROM public.invoice_issuance_intents
     WHERE (
         status = 'READY'
         OR (status = 'DRAFT' AND expires_at > NOW())
       )
       AND ($1::boolean = true OR created_by_user_id = $2)
     ORDER BY
       CASE WHEN status = 'READY' THEN 0 ELSE 1 END,
       updated_at DESC
     LIMIT 50`,
    [isOwner, actorUserId]
  );
  return res.rows;
}

export async function findRecentCommittedInvoiceIntents(
  client: Pool | PoolClient,
  actorUserId: string,
  isOwner: boolean
): Promise<InvoiceIssuanceIntentRow[]> {
  const res = await client.query<InvoiceIssuanceIntentRow>(
    `SELECT ${INVOICE_INTENT_SELECT_COLUMNS}
     FROM public.invoice_issuance_intents
     WHERE status = 'COMMITTED'
       AND committed_at >= NOW() - INTERVAL '24 hours'
       AND ($1::boolean = true OR created_by_user_id = $2)
     ORDER BY committed_at DESC
     LIMIT 20`,
    [isOwner, actorUserId]
  );
  return res.rows;
}
