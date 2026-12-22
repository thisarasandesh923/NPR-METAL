import type { Pool, PoolClient } from "pg";
import { findInvoiceDetailById } from "../invoices/invoices.repository.js";
import type {
  InvoiceDetailDto,
  InvoicePaymentDto,
} from "../invoices/invoices.types.js";
import type {
  CreatedPaymentRow,
  InvoicePaymentBounds,
  LockedPaymentAdjustmentBounds,
} from "./payments.types.js";

export async function lockInvoicePaymentBounds(
  client: PoolClient,
  invoiceId: number
): Promise<InvoicePaymentBounds | null> {
  const invRes = await client.query<{
    id: string | number;
    invoice_number: string;
    status: string;
    grand_total: string;
  }>(
    `SELECT id, invoice_number, status, grand_total::text AS grand_total
     FROM public.invoices
     WHERE id = $1
     FOR UPDATE`,
    [invoiceId]
  );

  const inv = invRes.rows[0];
  if (!inv) {
    return null;
  }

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
    status: inv.status,
    grandTotal: inv.grand_total,
    creditedAmount: credRes.rows[0].total,
    grossPaidAmount: paidRes.rows[0].total,
    adjustedAmount: adjRes.rows[0].total,
  };
}


export async function findUserFullNameById(
  client: PoolClient,
  userId: string
): Promise<string> {
  const res = await client.query<{ full_name: string }>(
    `SELECT full_name FROM public.users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const fullName = res.rows[0]?.full_name;
  if (!fullName) {
    throw new Error(`Authenticated actor user ${userId} not found.`);
  }
  return fullName;
}

export async function insertCashPayment(
  client: PoolClient,
  params: {
    invoiceId: number;
    cashierUserId: string;
    amount: string;
    idempotencyKey: string;
    notes: string | null;
    cashTendered?: string | null;
    changeReturned?: string | null;
    previousBalanceSnapshot: string;
    resultingBalanceSnapshot: string;
    effectiveInvoiceLiabilitySnapshot: string;
    receivedByNameSnapshot: string;
    snapshotVersion?: number;
    collectionBatchId?: number | null;
    paymentMethod?: "CASH" | "BANK_DEPOSIT" | "BANK_TRANSFER";
    externalReference?: string | null;
    recordedPaymentDate?: string | null;
    paymentDateEntryMode?: "LEGACY_INFERRED" | "SAME_DAY" | "LATE_ENTRY";
    actualReceiverStatus?:
      | "LEGACY_UNVERIFIED"
      | "RECORDED_USER"
      | "DESIGNATED_USER"
      | "BANK_ACCOUNT"
      | "PENDING_OWNER_CUSTODY_VERIFICATION"
      | "UNKNOWN_HISTORICAL";
    actualReceiverUserId?: string | null;
    lateEntryReasonCode?: string | null;
    lateEntryReasonNote?: string | null;
  }
): Promise<CreatedPaymentRow> {
  const res = await client.query<CreatedPaymentRow>(
    `INSERT INTO public.payments (
       invoice_id,
       cashier_user_id,
       amount,
       payment_method,
       settlement_status,
       external_reference,
       recorded_payment_date,
       payment_date_entry_mode,
       actual_receiver_status,
       actual_receiver_user_id,
       late_entry_reason_code,
       late_entry_reason_note,
       idempotency_key,
       notes,
       cash_tendered,
       change_returned,
       previous_balance_snapshot,
       resulting_balance_snapshot,
       effective_invoice_liability_snapshot,
       received_by_name_snapshot,
       snapshot_version,
       collection_batch_id
     ) VALUES ($1, $2, $3, $4, 'VERIFIED', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
     RETURNING id, receipt_number, created_at`,
    [
      params.invoiceId,
      params.cashierUserId,
      params.amount,
      params.paymentMethod ?? "CASH",
      params.externalReference ?? null,
      params.recordedPaymentDate ?? null,
      params.paymentDateEntryMode ?? "LEGACY_INFERRED",
      params.actualReceiverStatus ?? "LEGACY_UNVERIFIED",
      params.actualReceiverUserId ?? null,
      params.lateEntryReasonCode ?? null,
      params.lateEntryReasonNote ?? null,
      params.idempotencyKey,
      params.notes,
      params.cashTendered ?? null,
      params.changeReturned ?? null,
      params.previousBalanceSnapshot,
      params.resultingBalanceSnapshot,
      params.effectiveInvoiceLiabilitySnapshot,
      params.receivedByNameSnapshot,
      params.snapshotVersion ?? 1,
      params.collectionBatchId ?? null,
    ]
  );

  return res.rows[0];
}


export async function lockPaymentForAdjustment(
  client: PoolClient,
  paymentId: number
): Promise<LockedPaymentAdjustmentBounds | null> {
  const payRes = await client.query<{
    id: string | number;
    receipt_number: string;
    invoice_id: string | number;
    invoice_number: string;
    invoice_status: string;
    amount: string;
  }>(
    `SELECT
       p.id,
       p.receipt_number,
       p.invoice_id,
       i.invoice_number,
       i.status AS invoice_status,
       p.amount::text AS amount
     FROM public.payments p
     JOIN public.invoices i ON i.id = p.invoice_id
     WHERE p.id = $1`,
    [paymentId]
  );

  const row = payRes.rows[0];
  if (!row) {
    return null;
  }

  const invoiceIdNum = Number(row.invoice_id);
  if (row.invoice_status === "ISSUED") {
    const lockInvRes = await client.query<{ status: string }>(
      `SELECT status FROM public.invoices WHERE id = $1 FOR UPDATE`,
      [invoiceIdNum]
    );
    if (lockInvRes.rows[0]) {
      row.invoice_status = lockInvRes.rows[0].status;
    } else {
      const recheckInvRes = await client.query<{ status: string }>(
        `SELECT status FROM public.invoices WHERE id = $1`,
        [invoiceIdNum]
      );
      if (recheckInvRes.rows[0]) {
        row.invoice_status = recheckInvRes.rows[0].status;
      }
    }
  }

  await client.query(`SELECT pg_advisory_xact_lock(20260901, $1::int)`, [invoiceIdNum]);

  const adjRes = await client.query<{ total: string }>(
    `SELECT COALESCE(SUM(adjustment_amount), 0.00)::NUMERIC(12, 2)::text AS total
     FROM public.payment_adjustments
     WHERE payment_id = $1`,
    [paymentId]
  );

  return {
    paymentId: Number(row.id),
    receiptNumber: row.receipt_number,
    invoiceId: Number(row.invoice_id),
    invoiceNumber: row.invoice_number,
    invoiceStatus: row.invoice_status,
    originalAmount: row.amount,
    priorAdjustedAmount: adjRes.rows[0].total,
  };
}

export async function findActiveStaffActorById(
  client: PoolClient,
  userId: string
): Promise<{ id: string; fullName: string; role: string } | null> {
  const res = await client.query<{ id: string; full_name: string; role: string }>(
    `SELECT id, full_name, role
     FROM public.users
     WHERE id = $1 AND is_active = true AND role IN ('OWNER', 'CASHIER')
     LIMIT 1`,
    [userId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return { id: row.id, fullName: row.full_name, role: row.role };
}

export async function findPaymentAdjustmentByIdempotencyKey(
  client: PoolClient,
  idempotencyKey: string
): Promise<{
  id: number;
  adjustmentNumber: string;
  paymentId: number;
  invoiceId: number;
  authorizedByOwnerId: string;
  performedByUserId: string;
  adjustmentType: "ENTRY_REVERSAL" | "CASH_REFUND";
  adjustmentAmount: string;
  reason: string;
} | null> {
  const res = await client.query<{
    id: string | number;
    adjustment_number: string;
    payment_id: string | number;
    invoice_id: string | number;
    authorized_by_owner_id: string;
    performed_by_user_id: string;
    adjustment_type: "ENTRY_REVERSAL" | "CASH_REFUND";
    adjustment_amount: string;
    reason: string;
  }>(
    `SELECT
       pa.id,
       pa.adjustment_number,
       pa.payment_id,
       py.invoice_id,
       pa.authorized_by_owner_id,
       pa.performed_by_user_id,
       pa.adjustment_type,
       pa.adjustment_amount::text AS adjustment_amount,
       pa.reason
     FROM public.payment_adjustments pa
     JOIN public.payments py ON py.id = pa.payment_id
     WHERE pa.idempotency_key = $1
     LIMIT 1`,
    [idempotencyKey]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    adjustmentNumber: row.adjustment_number,
    paymentId: Number(row.payment_id),
    invoiceId: Number(row.invoice_id),
    authorizedByOwnerId: row.authorized_by_owner_id,
    performedByUserId: row.performed_by_user_id,
    adjustmentType: row.adjustment_type,
    adjustmentAmount: row.adjustment_amount,
    reason: row.reason,
  };
}

export async function insertPaymentAdjustment(
  client: PoolClient,
  params: {
    paymentId: number;
    ownerUserId: string;
    performedByUserId?: string;
    adjustmentType: "ENTRY_REVERSAL" | "CASH_REFUND";
    adjustmentAmount: string;
    reason: string;
    idempotencyKey: string;
  }
): Promise<{ id: number; adjustment_number: string; created_at: Date }> {
  const res = await client.query<{
    id: string | number;
    adjustment_number: string;
    created_at: Date;
  }>(
    `INSERT INTO public.payment_adjustments (
       payment_id,
       authorized_by_owner_id,
       performed_by_user_id,
       adjustment_type,
       adjustment_amount,
       idempotency_key,
       reason
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, adjustment_number, created_at`,
    [
      params.paymentId,
      params.ownerUserId,
      params.performedByUserId ?? params.ownerUserId,
      params.adjustmentType,
      params.adjustmentAmount,
      params.idempotencyKey,
      params.reason,
    ]
  );
  return {
    id: Number(res.rows[0].id),
    adjustment_number: res.rows[0].adjustment_number,
    created_at: res.rows[0].created_at,
  };
}

export interface PaymentReceiptAdjustmentDto {
  id: number;
  adjustmentNumber: string;
  adjustmentType: "ENTRY_REVERSAL" | "CASH_REFUND";
  adjustmentAmount: string;
  reason: string;
  createdAt: string;
}

export interface PaymentReceiptDto {
  paymentId: number;
  receiptNumber: string;
  paidAt: string;
  paymentMethod: "CASH";
  amountReceived: string;
  cashTendered: string | null;
  changeReturned: string | null;
  notes: string | null;
  receivedByUserId: string;
  receivedByName: string;
  invoiceId: number;
  invoiceNumber: string;
  invoiceIssuedAt: string;
  invoiceStatus: "ISSUED" | "CANCELLED";
  customerId: number;
  customerName: string;
  customerPhone: string;
  originalInvoiceTotal: string;
  effectiveInvoiceLiability: string;
  currentInvoiceBalanceDue: string;
  snapshotAvailable: boolean;
  previousBalanceSnapshot: string | null;
  resultingBalanceSnapshot: string | null;
  effectiveInvoiceLiabilitySnapshot: string | null;
  collectionBatch: {
    id: number;
    collectionNumber: string;
    cashTendered: string | null;
    changeReturned: string | null;
  } | null;
  receivedByNameIsSnapshot: boolean;
  snapshotVersion: number | null;
  legacyNotice: string | null;
  adjustmentStatus:
    | "UNADJUSTED"
    | "PARTIALLY_ADJUSTED"
    | "REVERSED"
    | "REFUNDED";
  totalAdjustedAmount: string;
  adjustments: PaymentReceiptAdjustmentDto[];
}

export async function findPaymentReceiptById(
  pool: Pool,
  paymentId: number
): Promise<PaymentReceiptDto | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");

    const payRes = await client.query<{
      payment_id: string;
      receipt_number: string;
      paid_at: string;
      payment_method: "CASH";
      amount: string;
      cash_tendered: string | null;
      change_returned: string | null;
      notes: string | null;
      cashier_user_id: string;
      cashier_name: string;
      invoice_id: string;
      invoice_number: string;
      invoice_issued_at: string;
      invoice_status: "ISSUED" | "CANCELLED";
      customer_id: string;
      customer_name: string;
      customer_phone: string;
      original_invoice_total: string;
      effective_invoice_liability: string;
      current_balance_due: string;
      previous_balance_snapshot: string | null;
      resulting_balance_snapshot: string | null;
      effective_invoice_liability_snapshot: string | null;
      received_by_name_snapshot: string | null;
      snapshot_version: number | null;
      collection_batch_id: string | null;
      collection_number: string | null;
      batch_cash_tendered: string | null;
      batch_change_returned: string | null;
    }>(
      `SELECT
         p.id::text AS payment_id,
         p.receipt_number,
         p.created_at::text AS paid_at,
         p.payment_method,
         p.amount::numeric(12, 2)::text AS amount,
         p.cash_tendered::numeric(12, 2)::text AS cash_tendered,
         p.change_returned::numeric(12, 2)::text AS change_returned,
         p.notes,
         p.cashier_user_id,
         u.full_name AS cashier_name,
         i.id::text AS invoice_id,
         i.invoice_number,
         i.issued_at::text AS invoice_issued_at,
         i.status AS invoice_status,
         i.customer_id::text AS customer_id,
         i.customer_name_snapshot AS customer_name,
         i.customer_phone_snapshot AS customer_phone,
         i.grand_total::numeric(12, 2)::text AS original_invoice_total,
         COALESCE(ilv.effective_grand_total, i.grand_total)::numeric(12, 2)::text AS effective_invoice_liability,
         COALESCE(ilv.balance_due, 0.00)::numeric(12, 2)::text AS current_balance_due,
         p.previous_balance_snapshot::numeric(12, 2)::text AS previous_balance_snapshot,
         p.resulting_balance_snapshot::numeric(12, 2)::text AS resulting_balance_snapshot,
         p.effective_invoice_liability_snapshot::numeric(12, 2)::text AS effective_invoice_liability_snapshot,
         p.received_by_name_snapshot,
         p.snapshot_version,
         p.collection_batch_id::text AS collection_batch_id,
         cb.collection_number,
         cb.cash_tendered::numeric(12, 2)::text AS batch_cash_tendered,
         cb.change_returned::numeric(12, 2)::text AS batch_change_returned
       FROM public.payments p
       JOIN public.invoices i ON i.id = p.invoice_id
       JOIN public.users u ON u.id = p.cashier_user_id
       LEFT JOIN public.invoice_ledger_view ilv ON ilv.invoice_id = i.id
       LEFT JOIN public.collection_batches cb ON cb.id = p.collection_batch_id
       WHERE p.id = $1`,
      [paymentId]
    );

    const row = payRes.rows[0];
    if (!row) {
      await client.query("COMMIT");
      return null;
    }

    const adjRes = await client.query<{
      id: string;
      adjustment_number: string;
      adjustment_type: "ENTRY_REVERSAL" | "CASH_REFUND";
      adjustment_amount: string;
      reason: string;
      created_at: string;
    }>(
      `SELECT
         id::text,
         adjustment_number,
         adjustment_type,
         adjustment_amount::numeric(12, 2)::text,
         reason,
         created_at::text
       FROM public.payment_adjustments
       WHERE payment_id = $1
       ORDER BY created_at ASC, id ASC`,
      [paymentId]
    );

    await client.query("COMMIT");

    let adjustedCents = 0n;
    let hasReversal = false;
    let hasRefund = false;
    const adjustments: PaymentReceiptAdjustmentDto[] = adjRes.rows.map((a) => {
      const [w, f = ""] = a.adjustment_amount.split(".");
      adjustedCents += BigInt(w) * 100n + BigInt((f + "00").slice(0, 2));
      if (a.adjustment_type === "ENTRY_REVERSAL") hasReversal = true;
      if (a.adjustment_type === "CASH_REFUND") hasRefund = true;
      return {
        id: Number(a.id),
        adjustmentNumber: a.adjustment_number,
        adjustmentType: a.adjustment_type,
        adjustmentAmount: a.adjustment_amount,
        reason: a.reason,
        createdAt: a.created_at,
      };
    });

    const [pw, pf = ""] = row.amount.split(".");
    const paidCents = BigInt(pw) * 100n + BigInt((pf + "00").slice(0, 2));

    let adjustmentStatus: PaymentReceiptDto["adjustmentStatus"] = "UNADJUSTED";
    if (adjustedCents > 0n) {
      if (adjustedCents >= paidCents) {
        adjustmentStatus = hasRefund && !hasReversal ? "REFUNDED" : "REVERSED";
      } else {
        adjustmentStatus = "PARTIALLY_ADJUSTED";
      }
    }

    const totalAdjustedAmount = `${(adjustedCents / 100n).toString()}.${String(
      adjustedCents % 100n
    ).padStart(2, "0")}`;

    const snapshotAvailable = row.snapshot_version !== null;

    return {
      paymentId: Number(row.payment_id),
      receiptNumber: row.receipt_number,
      paidAt: row.paid_at,
      paymentMethod: row.payment_method,
      amountReceived: row.amount,
      cashTendered: row.cash_tendered,
      changeReturned: row.change_returned,
      notes: row.notes,
      receivedByUserId: row.cashier_user_id,
      receivedByName: row.received_by_name_snapshot ?? row.cashier_name,
      receivedByNameIsSnapshot: row.received_by_name_snapshot !== null,
      invoiceId: Number(row.invoice_id),
      invoiceNumber: row.invoice_number,
      invoiceIssuedAt: row.invoice_issued_at,
      invoiceStatus: row.invoice_status,
      customerId: Number(row.customer_id),
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      originalInvoiceTotal: row.original_invoice_total,
      effectiveInvoiceLiability: row.effective_invoice_liability,
      currentInvoiceBalanceDue: row.current_balance_due,
      snapshotAvailable,
      previousBalanceSnapshot: snapshotAvailable
        ? row.previous_balance_snapshot
        : null,
      resultingBalanceSnapshot: snapshotAvailable
        ? row.resulting_balance_snapshot
        : null,
      effectiveInvoiceLiabilitySnapshot: snapshotAvailable
        ? row.effective_invoice_liability_snapshot
        : null,
      snapshotVersion:
        row.snapshot_version !== null ? Number(row.snapshot_version) : null,
      collectionBatch:
        row.collection_batch_id !== null && row.collection_number !== null
          ? {
              id: Number(row.collection_batch_id),
              collectionNumber: row.collection_number,
              cashTendered: row.batch_cash_tendered,
              changeReturned: row.batch_change_returned,
            }
          : null,
      legacyNotice: snapshotAvailable
        ? null
        : "Historical payment-time balance snapshots were not persisted on this payment record (pre-023 legacy row). Cashier name reflects current user profile; current invoice balance reflects all activity through today.",
      adjustmentStatus,
      totalAdjustedAmount,
      adjustments,
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export type PaymentRecoveryStatusResult =
  | { status: "UNRESOLVED" }
  | { status: "CONFLICT" }
  | {
      status: "COMMITTED";
      payment: InvoicePaymentDto;
      invoice: InvoiceDetailDto;
    };

export async function findExistingPaymentByIdempotencyKey(
  client: PoolClient,
  idempotencyKey: string
): Promise<{
  id: number;
  invoiceId: number;
  cashierUserId: string;
  amount: string;
  cashTendered: string | null;
  notes: string | null;
} | null> {
  const res = await client.query<{
    id: string | number;
    invoice_id: string | number;
    cashier_user_id: string;
    amount: string;
    cash_tendered: string | null;
    notes: string | null;
  }>(
    `SELECT
       id,
       invoice_id,
       cashier_user_id,
       amount::NUMERIC(12, 2)::text AS amount,
       cash_tendered::NUMERIC(12, 2)::text AS cash_tendered,
       notes
     FROM public.payments
     WHERE idempotency_key = $1
     LIMIT 1`,
    [idempotencyKey]
  );

  const row = res.rows[0];
  if (!row) {
    return null;
  }

  return {
    id: Number(row.id),
    invoiceId: Number(row.invoice_id),
    cashierUserId: row.cashier_user_id,
    amount: row.amount,
    cashTendered: row.cash_tendered,
    notes: row.notes,
  };
}

export async function findPaymentRecoveryStatusByIdempotencyKey(
  pool: Pool,
  params: {
    idempotencyKey: string;
    invoiceId: number;
    actorUserId: string;
  }
): Promise<PaymentRecoveryStatusResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");

    const payRes = await client.query<{
      id: string | number;
      invoice_id: string | number;
      cashier_user_id: string;
    }>(
      `SELECT id, invoice_id, cashier_user_id
       FROM public.payments
       WHERE idempotency_key = $1
       LIMIT 1`,
      [params.idempotencyKey]
    );

    const row = payRes.rows[0];
    if (!row) {
      await client.query("COMMIT");
      return { status: "UNRESOLVED" };
    }

    if (
      Number(row.invoice_id) !== params.invoiceId ||
      row.cashier_user_id !== params.actorUserId
    ) {
      await client.query("COMMIT");
      return { status: "CONFLICT" };
    }

    const invoice = await findInvoiceDetailById(client, params.invoiceId);
    const paymentId = Number(row.id);
    const payment = invoice?.payments.find((p) => p.id === paymentId);
    await client.query("COMMIT");

    if (!invoice || !payment) {
      return { status: "UNRESOLVED" };
    }

    return {
      status: "COMMITTED",
      payment,
      invoice,
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
