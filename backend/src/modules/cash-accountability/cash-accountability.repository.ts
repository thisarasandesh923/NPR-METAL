import type { Pool, PoolClient } from "pg";
import type {
  CashCustodyMovementDto,
  CashCustodyType,
  CashDrilldownItemDto,
  CashReconciliationRecordDto,
  CashUserOptionDto,
  PendingCustodyPaymentDto,
} from "./cash-accountability.types.js";

export type Queryable = Pool | PoolClient;

export function parseCents(value: string | number | null | undefined): bigint {
  if (value === null || value === undefined) return 0n;
  const trimmed = String(value).trim();
  if (!trimmed) return 0n;
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholePart, fracPart = ""] = unsigned.split(".");
  const cents =
    BigInt(wholePart || "0") * 100n + BigInt((fracPart + "00").slice(0, 2));
  return negative ? -cents : cents;
}

export function formatCents(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = abs / 100n;
  const frac = abs % 100n;
  return `${negative ? "-" : ""}${whole.toString()}.${frac
    .toString()
    .padStart(2, "0")}`;
}

export async function listCashUsers(db: Queryable): Promise<CashUserOptionDto[]> {
  const res = await db.query<{
    id: string;
    full_name: string;
    role: "OWNER" | "CASHIER";
    is_active: boolean;
  }>(
    `SELECT id::text, full_name, role, is_active
     FROM public.users
     ORDER BY CASE WHEN role = 'OWNER' THEN 0 ELSE 1 END, full_name ASC`
  );
  return res.rows.map((r) => ({
    id: r.id,
    fullName: r.full_name,
    role: r.role,
    isActive: r.is_active,
  }));
}

export interface EffectivePaymentRow {
  paymentId: number;
  receiptNumber: string;
  invoiceNumber: string;
  customerName: string;
  amount: string;
  effectiveDate: string;
  recordedAt: string;
  recordedByUserId: string;
  recordedByUserName: string;
  effectiveMethod: string;
  effectiveCustodyStatus: string;
  effectiveCustodyUserId: string | null;
  effectiveCustodyUserName: string | null;
  effectiveCustodyUserRole: string | null;
  latestRevision: number;
  remarks: string | null;
}

export async function queryEffectivePaymentsInRange(
  db: Queryable,
  dateFrom: string,
  dateTo: string
): Promise<EffectivePaymentRow[]> {
  const res = await db.query<{
    payment_id: string;
    receipt_number: string;
    invoice_number: string;
    customer_name: string;
    amount: string;
    effective_date: string;
    recorded_at: string;
    recorded_by_user_id: string;
    recorded_by_user_name: string;
    effective_method: string;
    effective_custody_status: string;
    effective_custody_user_id: string | null;
    effective_custody_user_name: string | null;
    effective_custody_user_role: string | null;
    latest_revision: number;
    remarks: string | null;
  }>(
    `WITH latest_attr AS (
       SELECT DISTINCT ON (fea.entity_id)
         fea.entity_id,
         fea.revision,
         fea.effective_business_date,
         fea.effective_payment_method,
         fea.effective_custody_status,
         fea.effective_custody_user_id
       FROM public.financial_event_attributions fea
       WHERE fea.entity_type = 'PAYMENT'
       ORDER BY fea.entity_id, fea.revision DESC
     ),
     resolved AS (
       SELECT
         p.id AS payment_id,
         p.receipt_number::text,
         i.invoice_number::text,
         i.customer_name_snapshot::text AS customer_name,
         p.amount::numeric(12,2)::text AS amount,
         COALESCE(la.effective_business_date, p.recorded_payment_date, (p.created_at AT TIME ZONE 'Asia/Colombo')::date) AS effective_date,
         p.created_at::text AS recorded_at,
         p.cashier_user_id::text AS recorded_by_user_id,
         ru.full_name AS recorded_by_user_name,
         COALESCE(la.effective_payment_method, p.payment_method)::text AS effective_method,
         COALESCE(la.effective_custody_status, p.actual_receiver_status)::text AS effective_custody_status,
         COALESCE(
           la.effective_custody_user_id,
           p.actual_receiver_user_id,
           CASE
             WHEN COALESCE(la.effective_custody_status, p.actual_receiver_status) = 'RECORDED_USER'
             THEN p.cashier_user_id
             ELSE NULL
           END
         ) AS resolved_custody_user_id,
         COALESCE(la.revision, 0) AS latest_revision,
         p.notes AS remarks
       FROM public.payments p
       JOIN public.invoices i ON i.id = p.invoice_id
       JOIN public.users ru ON ru.id = p.cashier_user_id
       LEFT JOIN latest_attr la ON la.entity_id = p.id
     )
     SELECT
       r.payment_id::text,
       r.receipt_number,
       r.invoice_number,
       r.customer_name,
       r.amount,
       r.effective_date::text,
       r.recorded_at,
       r.recorded_by_user_id,
       r.recorded_by_user_name,
       r.effective_method,
       r.effective_custody_status,
       r.resolved_custody_user_id::text AS effective_custody_user_id,
       cu.full_name AS effective_custody_user_name,
       cu.role AS effective_custody_user_role,
       r.latest_revision,
       r.remarks
     FROM resolved r
     LEFT JOIN public.users cu ON cu.id = r.resolved_custody_user_id
     WHERE r.effective_date >= $1::date
       AND r.effective_date <= $2::date
     ORDER BY r.effective_date DESC, r.payment_id DESC`,
    [dateFrom, dateTo]
  );

  return res.rows.map((r) => ({
    paymentId: Number(r.payment_id),
    receiptNumber: r.receipt_number,
    invoiceNumber: r.invoice_number,
    customerName: r.customer_name,
    amount: r.amount,
    effectiveDate: r.effective_date,
    recordedAt: r.recorded_at,
    recordedByUserId: r.recorded_by_user_id,
    recordedByUserName: r.recorded_by_user_name,
    effectiveMethod: r.effective_method,
    effectiveCustodyStatus: r.effective_custody_status,
    effectiveCustodyUserId: r.effective_custody_user_id,
    effectiveCustodyUserName: r.effective_custody_user_name,
    effectiveCustodyUserRole: r.effective_custody_user_role,
    latestRevision: Number(r.latest_revision),
    remarks: r.remarks,
  }));
}

export async function queryPendingBankTotalInRange(
  db: Queryable,
  dateFrom: string,
  dateTo: string
): Promise<string> {
  const res = await db.query<{ total: string }>(
    `SELECT COALESCE(SUM(payment_amount), 0.00)::numeric(12,2)::text AS total
     FROM public.payment_intents
     WHERE bank_verification_status = 'PENDING_BANK_VERIFICATION'
       AND status = 'READY'
       AND COALESCE(actual_payment_date, (created_at AT TIME ZONE 'Asia/Colombo')::date) >= $1::date
       AND COALESCE(actual_payment_date, (created_at AT TIME ZONE 'Asia/Colombo')::date) <= $2::date`,
    [dateFrom, dateTo]
  );
  return res.rows[0]?.total ?? "0.00";
}

export async function queryCashOutflowsInRange(
  db: Queryable,
  dateFrom: string,
  dateTo: string
): Promise<CashDrilldownItemDto[]> {
  const res = await db.query<{
    category: CashDrilldownItemDto["category"];
    entity_id: string;
    reference_number: string;
    party_name: string;
    effective_date: string;
    amount: string;
    payment_method: string;
    custody_user_id: string | null;
    custody_user_name: string | null;
    custody_user_role: string | null;
  }>(
    `WITH latest_attr AS (
       SELECT DISTINCT ON (fea.entity_type, fea.entity_id)
         fea.entity_type,
         fea.entity_id,
         fea.effective_business_date,
         fea.effective_payment_method,
         fea.effective_custody_user_id
       FROM public.financial_event_attributions fea
       WHERE fea.entity_type IN ('OPERATIONAL_EXPENSE', 'WORKER_ADVANCE', 'SALARY_PAYMENT', 'PAYMENT_ADJUSTMENT')
       ORDER BY fea.entity_type, fea.entity_id, fea.revision DESC
     ),
     outflows AS (
       SELECT
         'CASH_EXPENSE'::text AS category,
         oe.id AS entity_id,
         oe.expense_number::text AS reference_number,
         oe.description::text AS party_name,
         COALESCE(la.effective_business_date, oe.actual_paid_date, oe.expense_date) AS effective_date,
         oe.amount::numeric(12,2)::text AS amount,
         'CASH'::text AS payment_method,
         COALESCE(la.effective_custody_user_id, oe.actual_payer_user_id, oe.recorded_by_owner_id) AS custody_user_id
       FROM public.operational_expenses oe
       LEFT JOIN latest_attr la
         ON la.entity_type = 'OPERATIONAL_EXPENSE' AND la.entity_id = oe.id

       UNION ALL

       SELECT
         'CASH_ADVANCE'::text AS category,
         wa.id AS entity_id,
         ('ADV-' || wa.id::text) AS reference_number,
         w.full_name::text AS party_name,
         COALESCE(la.effective_business_date, wa.advance_date) AS effective_date,
         wa.amount::numeric(12,2)::text AS amount,
         'CASH'::text AS payment_method,
         COALESCE(la.effective_custody_user_id, wa.actual_payer_user_id, wa.authorized_by_owner_id) AS custody_user_id
       FROM public.worker_advances wa
       JOIN public.workers w ON w.id = wa.worker_id
       LEFT JOIN latest_attr la
         ON la.entity_type = 'WORKER_ADVANCE' AND la.entity_id = wa.id

       UNION ALL

       SELECT
         'CASH_SALARY'::text AS category,
         sp.id AS entity_id,
         sp.salary_receipt_number::text AS reference_number,
         w.full_name::text AS party_name,
         COALESCE(la.effective_business_date, sp.actual_paid_date, sp.payment_date) AS effective_date,
         sp.amount::numeric(12,2)::text AS amount,
         sp.payment_method::text AS payment_method,
         COALESCE(la.effective_custody_user_id, sp.actual_payer_user_id, sp.paid_by_owner_id) AS custody_user_id
       FROM public.salary_payments sp
       JOIN public.payroll_entries pe ON pe.id = sp.payroll_entry_id
       JOIN public.workers w ON w.id = pe.worker_id
       LEFT JOIN latest_attr la
         ON la.entity_type = 'SALARY_PAYMENT' AND la.entity_id = sp.id

       UNION ALL

       SELECT
         'CASH_REFUND'::text AS category,
         pa.id AS entity_id,
         ('PADJ-' || pa.id::text) AS reference_number,
         i.customer_name_snapshot::text AS party_name,
         COALESCE(la.effective_business_date, pa.actual_effective_date, (pa.created_at AT TIME ZONE 'Asia/Colombo')::date) AS effective_date,
         pa.adjustment_amount::numeric(12,2)::text AS amount,
         COALESCE(la.effective_payment_method, pa.refund_method, 'CASH')::text AS payment_method,
         COALESCE(la.effective_custody_user_id, pa.performed_by_user_id) AS custody_user_id
       FROM public.payment_adjustments pa
       JOIN public.payments p ON p.id = pa.payment_id
       JOIN public.invoices i ON i.id = p.invoice_id
       LEFT JOIN latest_attr la
         ON la.entity_type = 'PAYMENT_ADJUSTMENT' AND la.entity_id = pa.id
       WHERE pa.adjustment_type = 'CASH_REFUND'
         AND COALESCE(la.effective_payment_method, pa.refund_method, 'CASH') = 'CASH'
     )
     SELECT
       o.category,
       o.entity_id::text,
       o.reference_number,
       o.party_name,
       o.effective_date::text,
       o.amount,
       o.payment_method,
       o.custody_user_id::text,
       u.full_name AS custody_user_name,
       u.role AS custody_user_role
     FROM outflows o
     LEFT JOIN public.users u ON u.id = o.custody_user_id
     WHERE o.effective_date >= $1::date
       AND o.effective_date <= $2::date
     ORDER BY o.effective_date DESC, o.entity_id DESC`,
    [dateFrom, dateTo]
  );

  return res.rows.map((r) => ({
    category: r.category,
    entityId: Number(r.entity_id),
    referenceNumber: r.reference_number,
    partyName: r.party_name,
    effectiveDate: r.effective_date,
    amount: r.amount,
    paymentMethod: r.payment_method,
    custodyType:
      r.custody_user_role === "CASHIER" ? "CASHIER_DRAWER" : "OWNER_SAFE",
    custodyUserId: r.custody_user_id,
    custodyUserName: r.custody_user_name,
    custodyStatus: "RECORDED_USER",
  }));
}

export async function listMovementsInRange(
  db: Queryable,
  dateFrom: string,
  dateTo: string
): Promise<CashCustodyMovementDto[]> {
  const res = await db.query<{
    id: string;
    movement_number: string;
    business_date: string;
    movement_type: CashCustodyMovementDto["movementType"];
    from_custody_type: string;
    from_user_id: string | null;
    from_user_name: string | null;
    to_custody_type: string;
    to_user_id: string | null;
    to_user_name: string | null;
    amount: string;
    bank_reference: string | null;
    notes: string;
    reverses_movement_id: string | null;
    is_reversed: boolean;
    recorded_by_user_id: string;
    recorded_by_user_name: string;
    created_at: string;
  }>(
    `SELECT
       m.id::text,
       m.movement_number,
       m.business_date::text,
       m.movement_type,
       m.from_custody_type,
       m.from_user_id::text,
       fu.full_name AS from_user_name,
       m.to_custody_type,
       m.to_user_id::text,
       tu.full_name AS to_user_name,
       m.amount::numeric(12,2)::text AS amount,
       m.bank_reference,
       m.notes,
       m.reverses_movement_id::text,
       EXISTS (
         SELECT 1 FROM public.cash_custody_movements rev
         WHERE rev.reverses_movement_id = m.id
       ) AS is_reversed,
       m.recorded_by_user_id::text,
       ru.full_name AS recorded_by_user_name,
       m.created_at::text
     FROM public.cash_custody_movements m
     JOIN public.users ru ON ru.id = m.recorded_by_user_id
     LEFT JOIN public.users fu ON fu.id = m.from_user_id
     LEFT JOIN public.users tu ON tu.id = m.to_user_id
     WHERE m.business_date >= $1::date
       AND m.business_date <= $2::date
     ORDER BY m.business_date DESC, m.id DESC`,
    [dateFrom, dateTo]
  );

  return res.rows.map((r) => ({
    id: Number(r.id),
    movementNumber: r.movement_number,
    businessDate: r.business_date,
    movementType: r.movement_type,
    fromCustodyType: r.from_custody_type,
    fromUserId: r.from_user_id,
    fromUserName: r.from_user_name,
    toCustodyType: r.to_custody_type,
    toUserId: r.to_user_id,
    toUserName: r.to_user_name,
    amount: r.amount,
    bankReference: r.bank_reference,
    notes: r.notes,
    reversesMovementId: r.reverses_movement_id
      ? Number(r.reverses_movement_id)
      : null,
    isReversed: Boolean(r.is_reversed),
    recordedByUserId: r.recorded_by_user_id,
    recordedByUserName: r.recorded_by_user_name,
    createdAt: r.created_at,
  }));
}

export async function listReconciliationsInRange(
  db: Queryable,
  dateFrom: string,
  dateTo: string
): Promise<CashReconciliationRecordDto[]> {
  const res = await db.query<{
    id: string;
    business_date: string;
    custody_type: CashCustodyType;
    custody_user_id: string | null;
    custody_user_name: string | null;
    revision: number;
    expected_opening_cash: string | null;
    computed_net_cash_movement: string;
    expected_closing_cash: string | null;
    actual_counted_cash: string | null;
    variance_amount: string | null;
    variance_classification: CashReconciliationRecordDto["varianceClassification"];
    cashier_explanation: string | null;
    owner_resolution_status: CashReconciliationRecordDto["ownerResolutionStatus"];
    owner_resolution_note: string | null;
    recorded_by_owner_id: string;
    recorded_by_owner_name: string;
    created_at: string;
  }>(
    `SELECT
       r.id::text,
       r.business_date::text,
       r.custody_type,
       r.custody_user_id::text,
       cu.full_name AS custody_user_name,
       r.revision,
       r.expected_opening_cash::numeric(12,2)::text,
       r.computed_net_cash_movement::numeric(12,2)::text,
       r.expected_closing_cash::numeric(12,2)::text,
       r.actual_counted_cash::numeric(12,2)::text,
       r.variance_amount::numeric(12,2)::text,
       r.variance_classification,
       r.cashier_explanation,
       r.owner_resolution_status,
       r.owner_resolution_note,
       r.recorded_by_owner_id::text,
       ou.full_name AS recorded_by_owner_name,
       r.created_at::text
     FROM public.cash_reconciliation_records r
     JOIN public.users ou ON ou.id = r.recorded_by_owner_id
     LEFT JOIN public.users cu ON cu.id = r.custody_user_id
     WHERE r.business_date >= $1::date
       AND r.business_date <= $2::date
     ORDER BY r.business_date DESC, r.custody_type ASC, r.revision DESC`,
    [dateFrom, dateTo]
  );

  return res.rows.map((r) => ({
    id: Number(r.id),
    businessDate: r.business_date,
    custodyType: r.custody_type,
    custodyUserId: r.custody_user_id,
    custodyUserName: r.custody_user_name,
    revision: Number(r.revision),
    expectedOpeningCash: r.expected_opening_cash,
    computedNetCashMovement: r.computed_net_cash_movement,
    expectedClosingCash: r.expected_closing_cash,
    actualCountedCash: r.actual_counted_cash,
    varianceAmount: r.variance_amount,
    varianceClassification: r.variance_classification,
    cashierExplanation: r.cashier_explanation,
    ownerResolutionStatus: r.owner_resolution_status,
    ownerResolutionNote: r.owner_resolution_note,
    recordedByOwnerId: r.recorded_by_owner_id,
    recordedByOwnerName: r.recorded_by_owner_name,
    createdAt: r.created_at,
  }));
}

export async function findPriorDayCountedClosing(
  db: Queryable,
  dateFrom: string,
  custodyType: CashCustodyType,
  custodyUserId: string | null
): Promise<string | null> {
  const res = await db.query<{ actual_counted_cash: string | null }>(
    `SELECT actual_counted_cash::numeric(12,2)::text
     FROM public.cash_reconciliation_records
     WHERE business_date = ($1::date - INTERVAL '1 day')::date
       AND custody_type = $2
       AND custody_user_id IS NOT DISTINCT FROM $3::uuid
       AND actual_counted_cash IS NOT NULL
     ORDER BY revision DESC
     LIMIT 1`,
    [dateFrom, custodyType, custodyUserId]
  );
  return res.rows[0]?.actual_counted_cash ?? null;
}

export async function listPendingCustodyItems(
  db: Queryable,
  dateFrom: string,
  dateTo: string
): Promise<PendingCustodyPaymentDto[]> {
  const payments = await queryEffectivePaymentsInRange(db, dateFrom, dateTo);
  return payments
    .filter(
      (p) =>
        p.effectiveMethod === "CASH" &&
        (p.effectiveCustodyStatus === "PENDING_OWNER_CUSTODY_VERIFICATION" ||
          p.effectiveCustodyStatus === "UNKNOWN_HISTORICAL" ||
          p.effectiveCustodyStatus === "LEGACY_UNVERIFIED")
    )
    .map((p) => ({
      paymentId: p.paymentId,
      receiptNumber: p.receiptNumber,
      invoiceNumber: p.invoiceNumber,
      customerName: p.customerName,
      amount: p.amount,
      effectiveDate: p.effectiveDate,
      recordedAt: p.recordedAt,
      recordedByUserId: p.recordedByUserId,
      recordedByUserName: p.recordedByUserName,
      custodyStatus: p.effectiveCustodyStatus,
      custodyUserId: p.effectiveCustodyUserId,
      latestRevision: p.latestRevision,
      remarks: p.remarks,
    }));
}
