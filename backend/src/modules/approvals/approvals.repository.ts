import type { Pool, PoolClient } from "pg";

export type DbClient = Pool | PoolClient;

export type OperationalRecordType =
  | "ATTENDANCE"
  | "MACHINE_LOG"
  | "PRODUCTION_LOG";

export type OperationalApprovalStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "APPROVED"
  | "RETURNED_FOR_CORRECTION"
  | "CANCELLED";

export interface OperationalHistoryDto {
  id: number;
  recordType: OperationalRecordType;
  recordId: number;
  action: string;
  fromStatus: string | null;
  toStatus: string;
  actorUserId: string;
  actorName: string;
  reason: string | null;
  snapshot: unknown;
  createdAt: string;
}

interface OperationalHistoryRow {
  id: string | number;
  record_type: OperationalRecordType;
  record_id: string | number;
  action: string;
  from_status: string | null;
  to_status: string;
  actor_user_id: string;
  actor_name: string;
  reason: string | null;
  snapshot: unknown;
  created_at: Date;
}

export async function insertOperationalHistory(
  client: PoolClient,
  params: {
    recordType: OperationalRecordType;
    recordId: number;
    action:
      | "CREATED"
      | "UPDATED_DRAFT"
      | "SUBMITTED"
      | "APPROVED"
      | "RETURNED_FOR_CORRECTION"
      | "CANCELLED"
      | "VOIDED"
      | "CORRECTED";
    fromStatus: string | null;
    toStatus: string;
    actorUserId: string;
    reason?: string | null;
    snapshot: Record<string, unknown>;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO public.operational_approval_history (
       record_type,
       record_id,
       action,
       from_status,
       to_status,
       actor_user_id,
       reason,
       snapshot
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      params.recordType,
      params.recordId,
      params.action,
      params.fromStatus,
      params.toStatus,
      params.actorUserId,
      params.reason ?? null,
      JSON.stringify(params.snapshot),
    ]
  );
}

export async function listOperationalHistory(
  client: DbClient,
  params: {
    recordType?: OperationalRecordType;
    recordId?: number;
    limit?: number;
  }
): Promise<OperationalHistoryDto[]> {
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (params.recordType) {
    values.push(params.recordType);
    conditions.push(`h.record_type = $${values.length}`);
  }
  if (params.recordId !== undefined) {
    values.push(params.recordId);
    conditions.push(`h.record_id = $${values.length}`);
  }

  values.push(Math.min(Math.max(params.limit ?? 100, 1), 200));
  const whereSql =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const res = await client.query<OperationalHistoryRow>(
    `SELECT
       h.id,
       h.record_type,
       h.record_id,
       h.action,
       h.from_status,
       h.to_status,
       h.actor_user_id,
       u.full_name AS actor_name,
       h.reason,
       h.snapshot,
       h.created_at
     FROM public.operational_approval_history h
     JOIN public.users u ON u.id = h.actor_user_id
     ${whereSql}
     ORDER BY h.created_at DESC, h.id DESC
     LIMIT $${values.length}`,
    values
  );

  return res.rows.map((r) => ({
    id: Number(r.id),
    recordType: r.record_type,
    recordId: Number(r.record_id),
    action: r.action,
    fromStatus: r.from_status,
    toStatus: r.to_status,
    actorUserId: r.actor_user_id,
    actorName: r.actor_name,
    reason: r.reason,
    snapshot: r.snapshot,
    createdAt: r.created_at.toISOString(),
  }));
}

export type OperationalCorrectionType = "VOID" | "REPLACEMENT";

export interface OperationalRecordCorrectionDto {
  id: number;
  correctionNumber: string;
  recordType: OperationalRecordType;
  originalRecordId: number;
  correctionType: OperationalCorrectionType;
  replacementRecordId: number | null;
  authorizedByOwnerId: string;
  authorizedByName: string;
  reason: string;
  idempotencyKey: string;
  createdAt: string;
}

interface OperationalCorrectionRow {
  id: string | number;
  correction_number: string;
  record_type: OperationalRecordType;
  original_record_id: string | number;
  correction_type: OperationalCorrectionType;
  replacement_record_id: string | number | null;
  authorized_by_owner_id: string;
  authorized_by_name: string;
  reason: string;
  idempotency_key: string;
  created_at: Date;
}

function mapOperationalCorrectionRow(
  r: OperationalCorrectionRow
): OperationalRecordCorrectionDto {
  return {
    id: Number(r.id),
    correctionNumber: r.correction_number,
    recordType: r.record_type,
    originalRecordId: Number(r.original_record_id),
    correctionType: r.correction_type,
    replacementRecordId:
      r.replacement_record_id !== null && r.replacement_record_id !== undefined
        ? Number(r.replacement_record_id)
        : null,
    authorizedByOwnerId: r.authorized_by_owner_id,
    authorizedByName: r.authorized_by_name,
    reason: r.reason,
    idempotencyKey: r.idempotency_key,
    createdAt: r.created_at.toISOString(),
  };
}

export async function findOperationalCorrectionByIdempotencyKey(
  client: DbClient,
  idempotencyKey: string
): Promise<OperationalRecordCorrectionDto | null> {
  const res = await client.query<OperationalCorrectionRow>(
    `SELECT
       c.id, c.correction_number, c.record_type, c.original_record_id,
       c.correction_type, c.replacement_record_id, c.authorized_by_owner_id,
       u.full_name AS authorized_by_name, c.reason, c.idempotency_key, c.created_at
     FROM public.operational_record_corrections c
     JOIN public.users u ON u.id = c.authorized_by_owner_id
     WHERE c.idempotency_key = $1
     LIMIT 1`,
    [idempotencyKey]
  );
  return res.rows[0] ? mapOperationalCorrectionRow(res.rows[0]) : null;
}

export async function findOperationalCorrectionByOriginal(
  client: DbClient,
  recordType: OperationalRecordType,
  originalRecordId: number
): Promise<OperationalRecordCorrectionDto | null> {
  const res = await client.query<OperationalCorrectionRow>(
    `SELECT
       c.id, c.correction_number, c.record_type, c.original_record_id,
       c.correction_type, c.replacement_record_id, c.authorized_by_owner_id,
       u.full_name AS authorized_by_name, c.reason, c.idempotency_key, c.created_at
     FROM public.operational_record_corrections c
     JOIN public.users u ON u.id = c.authorized_by_owner_id
     WHERE c.record_type = $1 AND c.original_record_id = $2
     LIMIT 1`,
    [recordType, originalRecordId]
  );
  return res.rows[0] ? mapOperationalCorrectionRow(res.rows[0]) : null;
}

export async function insertOperationalRecordCorrection(
  client: PoolClient,
  params: {
    recordType: OperationalRecordType;
    originalRecordId: number;
    correctionType: OperationalCorrectionType;
    replacementRecordId: number | null;
    authorizedByOwnerId: string;
    reason: string;
    idempotencyKey: string;
  }
): Promise<OperationalRecordCorrectionDto> {
  const insRes = await client.query<{ id: string | number }>(
    `INSERT INTO public.operational_record_corrections (
       record_type, original_record_id, correction_type, replacement_record_id,
       authorized_by_owner_id, reason, idempotency_key
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [
      params.recordType,
      params.originalRecordId,
      params.correctionType,
      params.replacementRecordId,
      params.authorizedByOwnerId,
      params.reason,
      params.idempotencyKey,
    ]
  );
  const res = await client.query<OperationalCorrectionRow>(
    `SELECT
       c.id, c.correction_number, c.record_type, c.original_record_id,
       c.correction_type, c.replacement_record_id, c.authorized_by_owner_id,
       u.full_name AS authorized_by_name, c.reason, c.idempotency_key, c.created_at
     FROM public.operational_record_corrections c
     JOIN public.users u ON u.id = c.authorized_by_owner_id
     WHERE c.id = $1`,
    [insRes.rows[0].id]
  );
  return mapOperationalCorrectionRow(res.rows[0]);
}

export async function findApprovedPayrollPeriodCoveringWorkerDate(
  client: DbClient,
  workerId: number,
  workDate: string
): Promise<{ periodId: number; periodLabel: string } | null> {
  const res = await client.query<{ id: string | number; period_label: string }>(
    `SELECT pp.id, pp.period_label
     FROM public.payroll_entries pe
     JOIN public.payroll_periods pp ON pp.id = pe.payroll_period_id
     WHERE pe.worker_id = $1
       AND pe.status = 'APPROVED'
       AND $2::date >= pp.start_date
       AND $2::date <= pp.end_date
     LIMIT 1`,
    [workerId, workDate]
  );
  if (!res.rows[0]) return null;
  return { periodId: Number(res.rows[0].id), periodLabel: res.rows[0].period_label };
}

