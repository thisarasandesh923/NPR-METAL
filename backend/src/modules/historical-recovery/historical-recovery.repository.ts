import type { Pool, PoolClient } from "pg";
import type {
  AttributionBatchDto,
  HistoricalEntityType,
  HistoricalRecordHistoryItemDto,
  HistoricalRecordItemDto,
  HistoricalRecordsQuery,
  MonetaryReconciliationSnapshot,
  RowScopedMonetarySnapshot,
} from "./historical-recovery.types.js";

type Queryable = Pool | PoolClient;

const UNIFIED_RECORDS_CTE = `
WITH latest_attr AS (
  SELECT DISTINCT ON (fea.entity_type, fea.entity_id)
    fea.entity_type,
    fea.entity_id,
    fea.revision,
    fea.attribution_status,
    fea.effective_business_date,
    fea.effective_secondary_date,
    fea.effective_payment_method,
    fea.effective_external_reference,
    fea.effective_custody_status,
    fea.effective_custody_user_id,
    fea.created_at AS authorized_at,
    fab.batch_number
  FROM public.financial_event_attributions fea
  JOIN public.financial_attribution_batches fab ON fab.id = fea.attribution_batch_id
  ORDER BY fea.entity_type, fea.entity_id, fea.revision DESC
),
unified AS (
  SELECT
    'INVOICE'::text AS entity_type,
    i.id AS entity_id,
    i.invoice_number::text AS reference_number,
    i.customer_name_snapshot::text AS party_name,
    i.grand_total::numeric(12,2)::text AS amount,
    i.issued_at::text AS recorded_at,
    (i.issued_at AT TIME ZONE 'Asia/Colombo')::date::text AS inferred_date,
    i.recorded_sale_date::text AS recorded_business_date,
    COALESCE(la.effective_business_date, i.recorded_sale_date, (i.issued_at AT TIME ZONE 'Asia/Colombo')::date)::text AS effective_business_date,
    la.effective_secondary_date::text AS effective_secondary_date,
    i.sale_date_entry_mode::text AS date_entry_mode,
    NULL::text AS original_payment_method,
    la.effective_payment_method::text AS effective_payment_method,
    la.effective_external_reference::text AS effective_external_reference,
    la.effective_custody_status::text AS effective_custody_status,
    la.effective_custody_user_id::text AS effective_custody_user_id,
    i.invoice_remarks::text AS remarks_evidence,
    COALESCE(la.revision, 0) AS latest_revision,
    la.attribution_status::text AS latest_attribution_status,
    la.batch_number::text AS latest_batch_number,
    la.authorized_at::text AS latest_authorized_at
  FROM public.invoices i
  LEFT JOIN latest_attr la ON la.entity_type = 'INVOICE' AND la.entity_id = i.id
  WHERE i.status IN ('ISSUED', 'CANCELLED')

  UNION ALL

  SELECT
    'PAYMENT'::text AS entity_type,
    p.id AS entity_id,
    p.receipt_number::text AS reference_number,
    COALESCE(i.customer_name_snapshot, 'Customer')::text AS party_name,
    p.amount::numeric(12,2)::text AS amount,
    p.created_at::text AS recorded_at,
    (p.created_at AT TIME ZONE 'Asia/Colombo')::date::text AS inferred_date,
    p.recorded_payment_date::text AS recorded_business_date,
    COALESCE(la.effective_business_date, p.recorded_payment_date, (p.created_at AT TIME ZONE 'Asia/Colombo')::date)::text AS effective_business_date,
    la.effective_secondary_date::text AS effective_secondary_date,
    p.payment_date_entry_mode::text AS date_entry_mode,
    p.payment_method::text AS original_payment_method,
    COALESCE(la.effective_payment_method, p.payment_method)::text AS effective_payment_method,
    COALESCE(la.effective_external_reference, p.external_reference)::text AS effective_external_reference,
    COALESCE(la.effective_custody_status, p.actual_receiver_status)::text AS effective_custody_status,
    COALESCE(la.effective_custody_user_id, p.actual_receiver_user_id)::text AS effective_custody_user_id,
    p.notes::text AS remarks_evidence,
    COALESCE(la.revision, 0) AS latest_revision,
    la.attribution_status::text AS latest_attribution_status,
    la.batch_number::text AS latest_batch_number,
    la.authorized_at::text AS latest_authorized_at
  FROM public.payments p
  LEFT JOIN public.invoices i ON i.id = p.invoice_id
  LEFT JOIN latest_attr la ON la.entity_type = 'PAYMENT' AND la.entity_id = p.id

  UNION ALL

  SELECT
    'OPERATIONAL_EXPENSE'::text AS entity_type,
    oe.id AS entity_id,
    oe.expense_number::text AS reference_number,
    oe.category::text AS party_name,
    oe.amount::numeric(12,2)::text AS amount,
    oe.created_at::text AS recorded_at,
    oe.expense_date::text AS inferred_date,
    oe.actual_paid_date::text AS recorded_business_date,
    COALESCE(la.effective_business_date, oe.actual_paid_date, oe.expense_date)::text AS effective_business_date,
    COALESCE(la.effective_secondary_date, oe.expense_occurrence_date)::text AS effective_secondary_date,
    oe.date_entry_mode::text AS date_entry_mode,
    NULL::text AS original_payment_method,
    la.effective_payment_method::text AS effective_payment_method,
    la.effective_external_reference::text AS effective_external_reference,
    COALESCE(la.effective_custody_status, CASE WHEN oe.paid_from_custody = 'LEGACY_UNVERIFIED' THEN 'LEGACY_UNVERIFIED' ELSE NULL END)::text AS effective_custody_status,
    COALESCE(la.effective_custody_user_id, oe.actual_payer_user_id)::text AS effective_custody_user_id,
    oe.description::text AS remarks_evidence,
    COALESCE(la.revision, 0) AS latest_revision,
    la.attribution_status::text AS latest_attribution_status,
    la.batch_number::text AS latest_batch_number,
    la.authorized_at::text AS latest_authorized_at
  FROM public.operational_expenses oe
  LEFT JOIN latest_attr la ON la.entity_type = 'OPERATIONAL_EXPENSE' AND la.entity_id = oe.id

  UNION ALL

  SELECT
    'WORKER_ADVANCE'::text AS entity_type,
    wa.id AS entity_id,
    ('ADV-' || wa.id::text) AS reference_number,
    COALESCE(w.full_name, 'Worker')::text AS party_name,
    wa.amount::numeric(12,2)::text AS amount,
    wa.created_at::text AS recorded_at,
    wa.advance_date::text AS inferred_date,
    wa.advance_date::text AS recorded_business_date,
    COALESCE(la.effective_business_date, wa.advance_date)::text AS effective_business_date,
    la.effective_secondary_date::text AS effective_secondary_date,
    wa.date_entry_mode::text AS date_entry_mode,
    NULL::text AS original_payment_method,
    la.effective_payment_method::text AS effective_payment_method,
    la.effective_external_reference::text AS effective_external_reference,
    la.effective_custody_status::text AS effective_custody_status,
    COALESCE(la.effective_custody_user_id, wa.actual_payer_user_id)::text AS effective_custody_user_id,
    wa.reason::text AS remarks_evidence,
    COALESCE(la.revision, 0) AS latest_revision,
    la.attribution_status::text AS latest_attribution_status,
    la.batch_number::text AS latest_batch_number,
    la.authorized_at::text AS latest_authorized_at
  FROM public.worker_advances wa
  LEFT JOIN public.workers w ON w.id = wa.worker_id
  LEFT JOIN latest_attr la ON la.entity_type = 'WORKER_ADVANCE' AND la.entity_id = wa.id

  UNION ALL

  SELECT
    'SALARY_PAYMENT'::text AS entity_type,
    sp.id AS entity_id,
    sp.salary_receipt_number::text AS reference_number,
    COALESCE(w.full_name, 'Employee')::text AS party_name,
    sp.amount::numeric(12,2)::text AS amount,
    sp.created_at::text AS recorded_at,
    sp.payment_date::text AS inferred_date,
    sp.actual_paid_date::text AS recorded_business_date,
    COALESCE(la.effective_business_date, sp.actual_paid_date, sp.payment_date)::text AS effective_business_date,
    la.effective_secondary_date::text AS effective_secondary_date,
    sp.date_entry_mode::text AS date_entry_mode,
    sp.payment_method::text AS original_payment_method,
    COALESCE(la.effective_payment_method, sp.payment_method)::text AS effective_payment_method,
    COALESCE(la.effective_external_reference, sp.external_reference)::text AS effective_external_reference,
    la.effective_custody_status::text AS effective_custody_status,
    COALESCE(la.effective_custody_user_id, sp.actual_payer_user_id)::text AS effective_custody_user_id,
    sp.reference_note::text AS remarks_evidence,
    COALESCE(la.revision, 0) AS latest_revision,
    la.attribution_status::text AS latest_attribution_status,
    la.batch_number::text AS latest_batch_number,
    la.authorized_at::text AS latest_authorized_at
  FROM public.salary_payments sp
  LEFT JOIN public.payroll_entries pe ON pe.id = sp.payroll_entry_id
  LEFT JOIN public.workers w ON w.id = pe.worker_id
  LEFT JOIN latest_attr la ON la.entity_type = 'SALARY_PAYMENT' AND la.entity_id = sp.id

  UNION ALL

  SELECT
    'PAYMENT_ADJUSTMENT'::text AS entity_type,
    pa.id AS entity_id,
    ('PADJ-' || pa.id::text) AS reference_number,
    pa.adjustment_type::text AS party_name,
    pa.adjustment_amount::numeric(12,2)::text AS amount,
    pa.created_at::text AS recorded_at,
    (pa.created_at AT TIME ZONE 'Asia/Colombo')::date::text AS inferred_date,
    pa.actual_effective_date::text AS recorded_business_date,
    COALESCE(la.effective_business_date, pa.actual_effective_date, (pa.created_at AT TIME ZONE 'Asia/Colombo')::date)::text AS effective_business_date,
    la.effective_secondary_date::text AS effective_secondary_date,
    pa.date_entry_mode::text AS date_entry_mode,
    pa.refund_method::text AS original_payment_method,
    COALESCE(la.effective_payment_method, pa.refund_method)::text AS effective_payment_method,
    COALESCE(la.effective_external_reference, pa.external_reference)::text AS effective_external_reference,
    la.effective_custody_status::text AS effective_custody_status,
    la.effective_custody_user_id::text AS effective_custody_user_id,
    pa.reason::text AS remarks_evidence,
    COALESCE(la.revision, 0) AS latest_revision,
    la.attribution_status::text AS latest_attribution_status,
    la.batch_number::text AS latest_batch_number,
    la.authorized_at::text AS latest_authorized_at
  FROM public.payment_adjustments pa
  LEFT JOIN latest_attr la ON la.entity_type = 'PAYMENT_ADJUSTMENT' AND la.entity_id = pa.id

  UNION ALL

  SELECT
    'CREDIT_NOTE'::text AS entity_type,
    cn.id AS entity_id,
    cn.credit_note_number::text AS reference_number,
    COALESCE(i.customer_name_snapshot, 'Credit Note')::text AS party_name,
    cn.credit_amount::numeric(12,2)::text AS amount,
    cn.created_at::text AS recorded_at,
    (cn.created_at AT TIME ZONE 'Asia/Colombo')::date::text AS inferred_date,
    cn.effective_credit_date::text AS recorded_business_date,
    COALESCE(la.effective_business_date, cn.effective_credit_date, (cn.created_at AT TIME ZONE 'Asia/Colombo')::date)::text AS effective_business_date,
    la.effective_secondary_date::text AS effective_secondary_date,
    cn.date_entry_mode::text AS date_entry_mode,
    NULL::text AS original_payment_method,
    la.effective_payment_method::text AS effective_payment_method,
    la.effective_external_reference::text AS effective_external_reference,
    la.effective_custody_status::text AS effective_custody_status,
    la.effective_custody_user_id::text AS effective_custody_user_id,
    cn.reason::text AS remarks_evidence,
    COALESCE(la.revision, 0) AS latest_revision,
    la.attribution_status::text AS latest_attribution_status,
    la.batch_number::text AS latest_batch_number,
    la.authorized_at::text AS latest_authorized_at
  FROM public.credit_notes cn
  LEFT JOIN public.invoices i ON i.id = cn.invoice_id
  LEFT JOIN latest_attr la ON la.entity_type = 'CREDIT_NOTE' AND la.entity_id = cn.id
)
`;

export async function listHistoricalRecords(
  db: Queryable,
  query: HistoricalRecordsQuery
): Promise<{
  items: HistoricalRecordItemDto[];
  totalItems: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (query.entityType && query.entityType !== "ALL") {
    params.push(query.entityType);
    conditions.push(`u.entity_type = $${params.length}`);
  }
  if (query.search && query.search.trim().length > 0) {
    params.push(`%${query.search.trim()}%`);
    conditions.push(
      `(u.reference_number ILIKE $${params.length} OR u.party_name ILIKE $${params.length} OR COALESCE(u.remarks_evidence, '') ILIKE $${params.length})`
    );
  }
  if (query.dateFrom) {
    params.push(query.dateFrom);
    conditions.push(`u.effective_business_date::date >= $${params.length}::date`);
  }
  if (query.dateTo) {
    params.push(query.dateTo);
    conditions.push(`u.effective_business_date::date <= $${params.length}::date`);
  }
  if (query.onlyUnverified) {
    conditions.push(`u.latest_revision = 0`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const countRes = await db.query<{ cnt: string }>(
    `${UNIFIED_RECORDS_CTE}
     SELECT COUNT(*)::text AS cnt FROM unified u ${whereClause}`,
    params
  );
  const totalItems = Number(countRes.rows[0]?.cnt ?? "0");
  const totalPages = Math.max(1, Math.ceil(totalItems / query.pageSize));
  const offset = (query.page - 1) * query.pageSize;

  const listParams = [...params, query.pageSize, offset];
  const rowsRes = await db.query<{
    entity_type: HistoricalEntityType;
    entity_id: string;
    reference_number: string;
    party_name: string;
    amount: string;
    recorded_at: string;
    inferred_date: string;
    recorded_business_date: string | null;
    effective_business_date: string;
    effective_secondary_date: string | null;
    date_entry_mode: string;
    original_payment_method: string | null;
    effective_payment_method: string | null;
    effective_external_reference: string | null;
    effective_custody_status: string | null;
    effective_custody_user_id: string | null;
    effective_custody_user_name: string | null;
    remarks_evidence: string | null;
    latest_revision: number;
    latest_attribution_status: "OWNER_VERIFIED" | "OWNER_CORRECTED" | null;
    latest_batch_number: string | null;
    latest_authorized_at: string | null;
  }>(
    `${UNIFIED_RECORDS_CTE}
     SELECT
       u.*,
       usr.full_name AS effective_custody_user_name
     FROM unified u
     LEFT JOIN public.users usr ON usr.id::text = u.effective_custody_user_id
     ${whereClause}
     ORDER BY u.recorded_at DESC, u.entity_type ASC, u.entity_id DESC
     LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );

  return {
    items: rowsRes.rows.map((r) => ({
      entityType: r.entity_type,
      entityId: Number(r.entity_id),
      referenceNumber: r.reference_number,
      partyName: r.party_name,
      amount: r.amount,
      recordedAt: r.recorded_at,
      inferredDate: r.inferred_date,
      recordedBusinessDate: r.recorded_business_date,
      effectiveBusinessDate: r.effective_business_date,
      effectiveSecondaryDate: r.effective_secondary_date,
      dateEntryMode: r.date_entry_mode,
      originalPaymentMethod: r.original_payment_method,
      effectivePaymentMethod: r.effective_payment_method,
      effectiveExternalReference: r.effective_external_reference,
      effectiveCustodyStatus: r.effective_custody_status,
      effectiveCustodyUserId: r.effective_custody_user_id,
      effectiveCustodyUserName: r.effective_custody_user_name,
      remarksEvidence: r.remarks_evidence,
      latestRevision: Number(r.latest_revision),
      latestAttributionStatus: r.latest_attribution_status,
      latestBatchNumber: r.latest_batch_number,
      latestAuthorizedAt: r.latest_authorized_at,
    })),
    totalItems,
    page: query.page,
    pageSize: query.pageSize,
    totalPages,
  };
}

export async function findSingleHistoricalRecord(
  db: Queryable,
  entityType: HistoricalEntityType,
  entityId: number
): Promise<HistoricalRecordItemDto | null> {
  const res = await db.query<{
    entity_type: HistoricalEntityType;
    entity_id: string;
    reference_number: string;
    party_name: string;
    amount: string;
    recorded_at: string;
    inferred_date: string;
    recorded_business_date: string | null;
    effective_business_date: string;
    effective_secondary_date: string | null;
    date_entry_mode: string;
    original_payment_method: string | null;
    effective_payment_method: string | null;
    effective_external_reference: string | null;
    effective_custody_status: string | null;
    effective_custody_user_id: string | null;
    effective_custody_user_name: string | null;
    remarks_evidence: string | null;
    latest_revision: number;
    latest_attribution_status: "OWNER_VERIFIED" | "OWNER_CORRECTED" | null;
    latest_batch_number: string | null;
    latest_authorized_at: string | null;
  }>(
    `${UNIFIED_RECORDS_CTE}
     SELECT u.*, usr.full_name AS effective_custody_user_name
     FROM unified u
     LEFT JOIN public.users usr ON usr.id::text = u.effective_custody_user_id
     WHERE u.entity_type = $1 AND u.entity_id = $2`,
    [entityType, entityId]
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    entityType: r.entity_type,
    entityId: Number(r.entity_id),
    referenceNumber: r.reference_number,
    partyName: r.party_name,
    amount: r.amount,
    recordedAt: r.recorded_at,
    inferredDate: r.inferred_date,
    recordedBusinessDate: r.recorded_business_date,
    effectiveBusinessDate: r.effective_business_date,
    effectiveSecondaryDate: r.effective_secondary_date,
    dateEntryMode: r.date_entry_mode,
    originalPaymentMethod: r.original_payment_method,
    effectivePaymentMethod: r.effective_payment_method,
    effectiveExternalReference: r.effective_external_reference,
    effectiveCustodyStatus: r.effective_custody_status,
    effectiveCustodyUserId: r.effective_custody_user_id,
    effectiveCustodyUserName: r.effective_custody_user_name,
    remarksEvidence: r.remarks_evidence,
    latestRevision: Number(r.latest_revision),
    latestAttributionStatus: r.latest_attribution_status,
    latestBatchNumber: r.latest_batch_number,
    latestAuthorizedAt: r.latest_authorized_at,
  };
}

export async function listAttributionHistoryForEntity(
  db: Queryable,
  entityType: HistoricalEntityType,
  entityId: number
): Promise<HistoricalRecordHistoryItemDto[]> {
  const res = await db.query<{
    id: string;
    attribution_batch_id: string;
    batch_number: string;
    reason_code: HistoricalRecordHistoryItemDto["reasonCode"];
    owner_review_note: string;
    revision: number;
    attribution_status: HistoricalRecordHistoryItemDto["attributionStatus"];
    previous_effective_date: string;
    effective_business_date: string;
    effective_secondary_date: string | null;
    previous_payment_method: string | null;
    effective_payment_method: string | null;
    effective_settlement_status: string | null;
    effective_external_reference: string | null;
    effective_custody_status: string | null;
    effective_custody_user_id: string | null;
    effective_custody_user_name: string | null;
    authorized_by_owner_id: string;
    authorized_by_owner_name: string;
    created_at: string;
  }>(
    `SELECT
       fea.id::text,
       fea.attribution_batch_id::text,
       fab.batch_number,
       fab.reason_code,
       fab.owner_review_note,
       fea.revision,
       fea.attribution_status,
       fea.previous_effective_date::text,
       fea.effective_business_date::text,
       fea.effective_secondary_date::text,
       fea.previous_payment_method,
       fea.effective_payment_method,
       fea.effective_settlement_status,
       fea.effective_external_reference,
       fea.effective_custody_status,
       fea.effective_custody_user_id::text,
       cu.full_name AS effective_custody_user_name,
       fea.authorized_by_owner_id::text,
       ou.full_name AS authorized_by_owner_name,
       fea.created_at::text
     FROM public.financial_event_attributions fea
     JOIN public.financial_attribution_batches fab ON fab.id = fea.attribution_batch_id
     JOIN public.users ou ON ou.id = fea.authorized_by_owner_id
     LEFT JOIN public.users cu ON cu.id = fea.effective_custody_user_id
     WHERE fea.entity_type = $1 AND fea.entity_id = $2
     ORDER BY fea.revision DESC`,
    [entityType, entityId]
  );

  return res.rows.map((r) => ({
    id: Number(r.id),
    attributionBatchId: Number(r.attribution_batch_id),
    batchNumber: r.batch_number,
    reasonCode: r.reason_code,
    ownerReviewNote: r.owner_review_note,
    revision: Number(r.revision),
    attributionStatus: r.attribution_status,
    previousEffectiveDate: r.previous_effective_date,
    effectiveBusinessDate: r.effective_business_date,
    effectiveSecondaryDate: r.effective_secondary_date,
    previousPaymentMethod: r.previous_payment_method,
    effectivePaymentMethod: r.effective_payment_method,
    effectiveSettlementStatus: r.effective_settlement_status,
    effectiveExternalReference: r.effective_external_reference,
    effectiveCustodyStatus: r.effective_custody_status,
    effectiveCustodyUserId: r.effective_custody_user_id,
    effectiveCustodyUserName: r.effective_custody_user_name,
    authorizedByOwnerId: r.authorized_by_owner_id,
    authorizedByOwnerName: r.authorized_by_owner_name,
    createdAt: r.created_at,
  }));
}

export async function listRecentAttributionBatches(
  db: Queryable,
  limit = 20
): Promise<AttributionBatchDto[]> {
  const res = await db.query<{
    id: string;
    batch_number: string;
    authorized_by_owner_id: string;
    reason_code: AttributionBatchDto["reasonCode"];
    owner_review_note: string;
    item_count: number;
    reconciliation_proof: Record<string, unknown>;
    created_at: string;
  }>(
    `SELECT
       id::text,
       batch_number,
       authorized_by_owner_id::text,
       reason_code,
       owner_review_note,
       item_count,
       reconciliation_proof,
       created_at::text
     FROM public.financial_attribution_batches
     ORDER BY id DESC
     LIMIT $1`,
    [limit]
  );

  return res.rows.map((r) => ({
    id: Number(r.id),
    batchNumber: r.batch_number,
    authorizedByOwnerId: r.authorized_by_owner_id,
    reasonCode: r.reason_code,
    ownerReviewNote: r.owner_review_note,
    itemCount: Number(r.item_count),
    reconciliationProof: r.reconciliation_proof,
    createdAt: r.created_at,
  }));
}

export async function captureMonetaryReconciliationSnapshot(
  db: Queryable
): Promise<MonetaryReconciliationSnapshot> {
  const res = await db.query<{
    invoices_total: string;
    payments_total: string;
    expenses_total: string;
    advances_total: string;
    salary_payments_total: string;
    credit_notes_total: string;
    payment_adjustments_total: string;
  }>(`
    SELECT
      (SELECT COALESCE(SUM(grand_total), 0.00)::numeric(14,2)::text FROM public.invoices WHERE status IN ('ISSUED', 'CANCELLED')) AS invoices_total,
      (SELECT COALESCE(SUM(amount), 0.00)::numeric(14,2)::text FROM public.payments) AS payments_total,
      (SELECT COALESCE(SUM(amount), 0.00)::numeric(14,2)::text FROM public.operational_expenses) AS expenses_total,
      (SELECT COALESCE(SUM(amount), 0.00)::numeric(14,2)::text FROM public.worker_advances) AS advances_total,
      (SELECT COALESCE(SUM(amount), 0.00)::numeric(14,2)::text FROM public.salary_payments) AS salary_payments_total,
      (SELECT COALESCE(SUM(credit_amount), 0.00)::numeric(14,2)::text FROM public.credit_notes) AS credit_notes_total,
      (SELECT COALESCE(SUM(adjustment_amount), 0.00)::numeric(14,2)::text FROM public.payment_adjustments) AS payment_adjustments_total
  `);
  const r = res.rows[0];
  return {
    invoicesTotal: r.invoices_total,
    paymentsTotal: r.payments_total,
    expensesTotal: r.expenses_total,
    advancesTotal: r.advances_total,
    salaryPaymentsTotal: r.salary_payments_total,
    creditNotesTotal: r.credit_notes_total,
    paymentAdjustmentsTotal: r.payment_adjustments_total,
  };
}

function parseNumericCents(value: string): bigint {
  const trimmed = value.trim();
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholePart, fracPart = ""] = unsigned.split(".");
  const cents = BigInt(wholePart || "0") * 100n + BigInt((fracPart + "00").slice(0, 2));
  return negative ? -cents : cents;
}

function formatCents(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = abs / 100n;
  const frac = abs % 100n;
  return `${negative ? "-" : ""}${whole.toString()}.${frac.toString().padStart(2, "0")}`;
}

export async function captureRowScopedMonetarySnapshot(
  db: Queryable,
  targets: Array<{ entityType: HistoricalEntityType; entityId: number }>
): Promise<RowScopedMonetarySnapshot> {
  const grouped = new Map<HistoricalEntityType, number[]>();
  for (const t of targets) {
    const list = grouped.get(t.entityType) ?? [];
    list.push(t.entityId);
    grouped.set(t.entityType, list);
  }

  const queries: Array<{
    entityType: HistoricalEntityType;
    sql: string;
  }> = [
    {
      entityType: "INVOICE",
      sql: `SELECT id::bigint AS entity_id, grand_total::numeric(12,2)::text AS amount FROM public.invoices WHERE id = ANY($1::bigint[])`,
    },
    {
      entityType: "PAYMENT",
      sql: `SELECT id::bigint AS entity_id, amount::numeric(12,2)::text AS amount FROM public.payments WHERE id = ANY($1::bigint[])`,
    },
    {
      entityType: "OPERATIONAL_EXPENSE",
      sql: `SELECT id::bigint AS entity_id, amount::numeric(12,2)::text AS amount FROM public.operational_expenses WHERE id = ANY($1::bigint[])`,
    },
    {
      entityType: "WORKER_ADVANCE",
      sql: `SELECT id::bigint AS entity_id, amount::numeric(12,2)::text AS amount FROM public.worker_advances WHERE id = ANY($1::bigint[])`,
    },
    {
      entityType: "SALARY_PAYMENT",
      sql: `SELECT id::bigint AS entity_id, amount::numeric(12,2)::text AS amount FROM public.salary_payments WHERE id = ANY($1::bigint[])`,
    },
    {
      entityType: "CREDIT_NOTE",
      sql: `SELECT id::bigint AS entity_id, credit_amount::numeric(12,2)::text AS amount FROM public.credit_notes WHERE id = ANY($1::bigint[])`,
    },
    {
      entityType: "PAYMENT_ADJUSTMENT",
      sql: `SELECT id::bigint AS entity_id, adjustment_amount::numeric(12,2)::text AS amount FROM public.payment_adjustments WHERE id = ANY($1::bigint[])`,
    },
  ];

  const rows: RowScopedMonetarySnapshot["rows"] = [];
  for (const q of queries) {
    const ids = grouped.get(q.entityType);
    if (!ids || ids.length === 0) continue;
    const res = await db.query<{ entity_id: string; amount: string }>(q.sql, [ids]);
    for (const r of res.rows) {
      rows.push({
        entityType: q.entityType,
        entityId: Number(r.entity_id),
        amount: r.amount,
      });
    }
  }

  rows.sort((a, b) =>
    a.entityType === b.entityType
      ? a.entityId - b.entityId
      : a.entityType.localeCompare(b.entityType)
  );

  let totalCents = 0n;
  for (const r of rows) {
    totalCents += parseNumericCents(r.amount);
  }

  return {
    scope: "ROW_SCOPED",
    itemCount: rows.length,
    rows,
    totalAmount: formatCents(totalCents),
  };
}
