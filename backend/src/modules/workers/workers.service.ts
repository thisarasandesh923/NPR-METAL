import { createHash } from "node:crypto";
import type { Pool } from "pg";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors/appError.js";
import { formatScaledDecimal, parseScaledDecimal } from "../../utils/money.js";
import {
  computeIntervalSpanMinutes,
  minutesToDecimalHours,
  normalizeTimeString,
  rangesOverlap,
  toAbsoluteMinuteRange,
} from "../../utils/time.js";
import {
  findApprovedPayrollPeriodCoveringWorkerDate,
  findOperationalCorrectionByIdempotencyKey,
  findOperationalCorrectionByOriginal,
  insertOperationalHistory,
  insertOperationalRecordCorrection,
  type OperationalApprovalStatus,
} from "../approvals/approvals.repository.js";
import {
  acquireIdempotencyLock,
  deleteExpiredIdempotencyRecord,
  findIdempotencyRecord,
  insertIdempotencyRecord,
} from "../invoices/invoices.repository.js";
import { insertAuthAuditLog } from "../auth/auth.repository.js";
import type { UserRole } from "../auth/auth.types.js";
import {
  findAdjacentWorkerAttendanceIntervals,
  findAttendanceById,
  findWorkerById,
  insertAttendanceDraft,
  listAttendanceRecords,
  listWorkers,
  transitionAttendanceStatus,
  updateAttendanceDraftRow,
  insertWorker,
  updateWorkerRow,
} from "./workers.repository.js";
import type {
  AttendanceInput,
  CorrectApprovedAttendanceInput,
  CorrectApprovedAttendanceResult,
  EmploymentStatus,
  WorkerAttendanceDto,
  WorkerDto,
  WorkerHistoryDto,
} from "./workers.types.js";

function parseOvertimeHoursStr(
  raw: string | number,
  workedHoursStr: string
): string {
  let otHundredths: bigint;
  try {
    otHundredths = parseScaledDecimal(raw, 2, "Overtime hours");
  } catch (err) {
    throw new ValidationError(
      err instanceof Error ? err.message : "Invalid overtime hours."
    );
  }
  const workedHundredths = parseScaledDecimal(workedHoursStr, 2, "Hours worked");
  if (otHundredths < 0n || otHundredths > workedHundredths) {
    throw new ValidationError(
      "Overtime hours cannot exceed total hours worked."
    );
  }
  return formatScaledDecimal(otHundredths, 2);
}

export class WorkersService {
  constructor(private readonly pool: Pool) {}

  async getWorkers(
    options: boolean | { includeInactive?: boolean; search?: string; status?: EmploymentStatus } = false
  ): Promise<WorkerDto[]> {
    return listWorkers(this.pool, options);
  }

  async getWorkerHistory(workerId: number): Promise<WorkerHistoryDto> {
    if (!Number.isInteger(workerId) || workerId <= 0) {
      throw new ValidationError("Valid worker ID is required.");
    }
    const worker = await findWorkerById(this.pool, workerId);
    if (!worker) throw new NotFoundError("Worker not found.");

    const [compRes, recentAttendance, advRes, payRes] = await Promise.all([
      this.pool.query<{
        pay_arrangement: string;
        base_rate: string | null;
        overtime_hourly_rate: string | null;
        effective_from: string;
        notes: string | null;
      }>(
        `SELECT pay_arrangement, base_rate::text AS base_rate,
                overtime_hourly_rate::text AS overtime_hourly_rate,
                effective_from::text AS effective_from, notes
         FROM public.worker_compensation_profiles
         WHERE worker_id = $1
         LIMIT 1`,
        [workerId]
      ),
      listAttendanceRecords(this.pool, { workerId, limit: 50 }),
      this.pool.query<{
        id: string | number;
        advance_number: string;
        advance_date: string;
        amount: string;
        effective_amount: string;
        reason: string;
        created_at: Date;
      }>(
        `SELECT
           wa.id, wa.advance_number, wa.advance_date::text AS advance_date,
           wa.amount::text AS amount,
           COALESCE(
             (SELECT waa.corrected_amount::text
              FROM public.worker_advance_adjustments waa
              WHERE waa.worker_advance_id = wa.id
              ORDER BY waa.id DESC LIMIT 1),
             wa.amount::text
           ) AS effective_amount,
           wa.reason, wa.created_at
         FROM public.worker_advances wa
         WHERE wa.worker_id = $1
         ORDER BY wa.advance_date DESC, wa.id DESC
         LIMIT 50`,
        [workerId]
      ),
      this.pool.query<{
        id: string | number;
        payroll_period_id: string | number;
        period_label: string;
        start_date: string;
        end_date: string;
        gross_pay: string;
        advance_deduction: string;
        net_payable: string;
        status: string;
      }>(
        `SELECT
           pe.id, pe.payroll_period_id, pp.period_label,
           pp.start_date::text AS start_date, pp.end_date::text AS end_date,
           pe.gross_pay::text AS gross_pay, pe.advance_deduction::text AS advance_deduction,
           pe.net_payable::text AS net_payable, pe.status
         FROM public.payroll_entries pe
         JOIN public.payroll_periods pp ON pp.id = pe.payroll_period_id
         WHERE pe.worker_id = $1
         ORDER BY pp.start_date DESC, pe.id DESC
         LIMIT 50`,
        [workerId]
      ),
    ]);

    return {
      worker,
      compensationProfile: compRes.rows[0]
        ? {
            payArrangement: compRes.rows[0].pay_arrangement,
            baseRate: compRes.rows[0].base_rate,
            overtimeHourlyRate: compRes.rows[0].overtime_hourly_rate,
            effectiveFrom: compRes.rows[0].effective_from,
            notes: compRes.rows[0].notes,
          }
        : null,
      recentAttendance,
      advances: advRes.rows.map((r) => ({
        id: Number(r.id),
        advanceNumber: r.advance_number,
        advanceDate: r.advance_date,
        amount: r.amount,
        effectiveAmount: r.effective_amount,
        reason: r.reason,
        createdAt: r.created_at.toISOString(),
      })),
      payrollEntries: payRes.rows.map((r) => ({
        id: Number(r.id),
        payrollPeriodId: Number(r.payroll_period_id),
        periodLabel: r.period_label,
        startDate: r.start_date,
        endDate: r.end_date,
        grossPay: r.gross_pay,
        advanceDeduction: r.advance_deduction,
        netPayable: r.net_payable,
        status: r.status,
      })),
    };
  }

  async createWorker(
    input: {
      workerCode: string;
      fullName: string;
      phone?: string | null;
      designation: string;
      joinedDate?: string | null;
      employmentStatus?: EmploymentStatus;
      notes?: string | null;
    },
    actor: { ownerUserId: string; ipAddress: string }
  ): Promise<WorkerDto> {
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;
      const created = await insertWorker(client, {
        workerCode: input.workerCode.trim().toUpperCase(),
        fullName: input.fullName.trim(),
        phone: input.phone?.trim() || null,
        designation: input.designation.trim(),
        joinedDate: input.joinedDate || null,
        employmentStatus: input.employmentStatus ?? "ACTIVE",
        notes: input.notes?.trim() || null,
        createdByUserId: actor.ownerUserId,
      });

      await insertAuthAuditLog(client, {
        userId: actor.ownerUserId,
        action: "CREATE_WORKER",
        entityType: "WORKER",
        entityId: String(created.id),
        details: { workerCode: created.workerCode, fullName: created.fullName },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      inTx = false;
      return created;
    } catch (err) {
      if (inTx) await client.query("ROLLBACK").catch(() => {});
      if ((err as { code?: string })?.code === "23505") {
        throw new ConflictError("Worker code already exists.");
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async updateWorker(
    workerId: number,
    input: {
      fullName: string;
      phone?: string | null;
      designation: string;
      joinedDate?: string | null;
      employmentStatus: EmploymentStatus;
      notes?: string | null;
    },
    actor: { ownerUserId: string; ipAddress: string }
  ): Promise<WorkerDto> {
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;
      const updated = await updateWorkerRow(client, workerId, {
        fullName: input.fullName.trim(),
        phone: input.phone?.trim() || null,
        designation: input.designation.trim(),
        joinedDate: input.joinedDate || null,
        employmentStatus: input.employmentStatus,
        notes: input.notes?.trim() || null,
      });
      if (!updated) {
        throw new NotFoundError("Worker not found.");
      }

      await insertAuthAuditLog(client, {
        userId: actor.ownerUserId,
        action: "UPDATE_WORKER",
        entityType: "WORKER",
        entityId: String(workerId),
        details: { employmentStatus: updated.employmentStatus },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      inTx = false;
      return updated;
    } catch (err) {
      if (inTx) await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async listAttendance(filters: {
    dateFrom?: string;
    dateTo?: string;
    workerId?: number;
    status?: OperationalApprovalStatus;
  }): Promise<WorkerAttendanceDto[]> {
    return listAttendanceRecords(this.pool, filters);
  }

  private validateAndComputeAttendance(input: AttendanceInput) {
    let spanMin: number;
    try {
      spanMin = computeIntervalSpanMinutes(
        input.startTime,
        input.endTime,
        input.crossesMidnight
      );
    } catch (err) {
      throw new ValidationError(
        err instanceof Error ? err.message : "Invalid shift times."
      );
    }

    if (input.breakMinutes < 0 || input.breakMinutes >= spanMin) {
      throw new ValidationError(
        "Break duration must be non-negative and strictly less than total shift length."
      );
    }

    const netMin = spanMin - input.breakMinutes;
    const hoursWorked = minutesToDecimalHours(netMin);
    const overtimeHours = parseOvertimeHoursStr(
      input.overtimeHours,
      hoursWorked
    );

    return {
      startTime: normalizeTimeString(input.startTime, "Start time"),
      endTime: normalizeTimeString(input.endTime, "End time"),
      hoursWorked,
      overtimeHours,
      absRange: toAbsoluteMinuteRange(
        input.workDate,
        input.startTime,
        input.endTime,
        input.crossesMidnight
      ),
    };
  }

  async createAttendanceDraft(
    input: AttendanceInput,
    actor: { userId: string; ipAddress: string }
  ): Promise<WorkerAttendanceDto> {
    const computed = this.validateAndComputeAttendance(input);
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [`worker_att:${input.workerId}`]
      );

      const worker = await findWorkerById(client, input.workerId);
      if (!worker || worker.employmentStatus !== "ACTIVE") {
        throw new ValidationError("Selected worker is missing or not active.");
      }

      const existing = await findAdjacentWorkerAttendanceIntervals(
        client,
        input.workerId,
        input.workDate
      );
      for (const row of existing) {
        const otherRange = toAbsoluteMinuteRange(
          row.workDate,
          row.startTime,
          row.endTime,
          row.crossesMidnight
        );
        if (rangesOverlap(computed.absRange, otherRange)) {
          throw new ConflictError(
            `Worker already has an overlapping attendance record (#${row.id} on ${row.workDate}).`
          );
        }
      }

      const newId = await insertAttendanceDraft(client, {
        workDate: input.workDate,
        workerId: input.workerId,
        startTime: computed.startTime,
        endTime: computed.endTime,
        crossesMidnight: input.crossesMidnight,
        breakMinutes: input.breakMinutes,
        hoursWorked: computed.hoursWorked,
        overtimeHours: computed.overtimeHours,
        remarks: input.remarks?.trim() || null,
        enteredByUserId: actor.userId,
      });

      const created = await findAttendanceById(client, newId);
      if (!created) throw new Error("Inserted attendance record missing.");

      await insertOperationalHistory(client, {
        recordType: "ATTENDANCE",
        recordId: created.id,
        action: "CREATED",
        fromStatus: null,
        toStatus: "DRAFT",
        actorUserId: actor.userId,
        snapshot: created as unknown as Record<string, unknown>,
      });

      await client.query("COMMIT");
      inTx = false;
      return created;
    } catch (err) {
      if (inTx) await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async updateAttendanceDraft(
    id: number,
    expectedVersion: number,
    input: AttendanceInput,
    actor: { userId: string; role: UserRole }
  ): Promise<WorkerAttendanceDto> {
    const computed = this.validateAndComputeAttendance(input);
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      const current = await findAttendanceById(client, id, true);
      if (!current) {
        throw new NotFoundError("Attendance record not found.");
      }

      if (
        current.approvalStatus !== "DRAFT" &&
        current.approvalStatus !== "RETURNED_FOR_CORRECTION"
      ) {
        throw new ConflictError(
          `Cannot edit attendance record in ${current.approvalStatus} status.`
        );
      }

      if (
        actor.role !== "OWNER" &&
        current.enteredByUserId !== actor.userId
      ) {
        throw new ForbiddenError(
          "Cashiers can only edit their own attendance drafts."
        );
      }

      if (current.version !== expectedVersion) {
        throw new ConflictError(
          "Attendance record was modified concurrently. Reload and retry."
        );
      }

      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [`worker_att:${input.workerId}`]
      );

      const worker = await findWorkerById(client, input.workerId);
      if (!worker || worker.employmentStatus !== "ACTIVE") {
        throw new ValidationError("Selected worker is missing or not active.");
      }

      const existing = await findAdjacentWorkerAttendanceIntervals(
        client,
        input.workerId,
        input.workDate,
        id
      );
      for (const row of existing) {
        const otherRange = toAbsoluteMinuteRange(
          row.workDate,
          row.startTime,
          row.endTime,
          row.crossesMidnight
        );
        if (rangesOverlap(computed.absRange, otherRange)) {
          throw new ConflictError(
            `Worker already has an overlapping attendance record (#${row.id} on ${row.workDate}).`
          );
        }
      }

      const ok = await updateAttendanceDraftRow(client, id, expectedVersion, {
        workDate: input.workDate,
        workerId: input.workerId,
        startTime: computed.startTime,
        endTime: computed.endTime,
        crossesMidnight: input.crossesMidnight,
        breakMinutes: input.breakMinutes,
        hoursWorked: computed.hoursWorked,
        overtimeHours: computed.overtimeHours,
        remarks: input.remarks?.trim() || null,
      });
      if (!ok) {
        throw new ConflictError("Concurrent attendance update detected.");
      }

      const updated = (await findAttendanceById(client, id))!;
      await insertOperationalHistory(client, {
        recordType: "ATTENDANCE",
        recordId: id,
        action: "UPDATED_DRAFT",
        fromStatus: current.approvalStatus,
        toStatus: updated.approvalStatus,
        actorUserId: actor.userId,
        snapshot: updated as unknown as Record<string, unknown>,
      });

      await client.query("COMMIT");
      inTx = false;
      return updated;
    } catch (err) {
      if (inTx) await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async submitAttendance(
    id: number,
    expectedVersion: number,
    actor: { userId: string; role: UserRole; ipAddress: string }
  ): Promise<WorkerAttendanceDto> {
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      const current = await findAttendanceById(client, id, true);
      if (!current) throw new NotFoundError("Attendance record not found.");

      if (
        current.approvalStatus !== "DRAFT" &&
        current.approvalStatus !== "RETURNED_FOR_CORRECTION"
      ) {
        throw new ConflictError(
          `Attendance record #${id} cannot be submitted from ${current.approvalStatus}.`
        );
      }

      if (
        actor.role !== "OWNER" &&
        current.enteredByUserId !== actor.userId
      ) {
        throw new ForbiddenError(
          "Cashiers can only submit their own attendance entries."
        );
      }

      if (current.version !== expectedVersion) {
        throw new ConflictError("Concurrent update detected. Reload first.");
      }

      const ok = await transitionAttendanceStatus(client, {
        id,
        expectedVersion,
        nextStatus: "SUBMITTED",
      });
      if (!ok) throw new ConflictError("Concurrent update detected.");

      const updated = (await findAttendanceById(client, id))!;
      await insertOperationalHistory(client, {
        recordType: "ATTENDANCE",
        recordId: id,
        action: "SUBMITTED",
        fromStatus: current.approvalStatus,
        toStatus: "SUBMITTED",
        actorUserId: actor.userId,
        snapshot: updated as unknown as Record<string, unknown>,
      });

      await insertAuthAuditLog(client, {
        userId: actor.userId,
        action: "SUBMIT_ATTENDANCE",
        entityType: "ATTENDANCE",
        entityId: String(id),
        details: { workDate: updated.workDate, workerId: updated.workerId },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      inTx = false;
      return updated;
    } catch (err) {
      if (inTx) await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async cancelAttendanceDraft(
    id: number,
    expectedVersion: number,
    actor: { userId: string; role: UserRole }
  ): Promise<WorkerAttendanceDto> {
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      const current = await findAttendanceById(client, id, true);
      if (!current) throw new NotFoundError("Attendance record not found.");
      if (
        current.approvalStatus !== "DRAFT" &&
        current.approvalStatus !== "RETURNED_FOR_CORRECTION"
      ) {
        throw new ConflictError(
          `Cannot cancel record in ${current.approvalStatus} status.`
        );
      }
      if (actor.role !== "OWNER" && current.enteredByUserId !== actor.userId) {
        throw new ForbiddenError("Cannot cancel another staff member's draft.");
      }
      if (current.version !== expectedVersion) {
        throw new ConflictError("Concurrent update detected.");
      }

      await transitionAttendanceStatus(client, {
        id,
        expectedVersion,
        nextStatus: "CANCELLED",
      });
      const updated = (await findAttendanceById(client, id))!;
      await insertOperationalHistory(client, {
        recordType: "ATTENDANCE",
        recordId: id,
        action: "CANCELLED",
        fromStatus: current.approvalStatus,
        toStatus: "CANCELLED",
        actorUserId: actor.userId,
        snapshot: updated as unknown as Record<string, unknown>,
      });

      await client.query("COMMIT");
      inTx = false;
      return updated;
    } catch (err) {
      if (inTx) await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async reviewAttendance(
    id: number,
    input: {
      decision: "APPROVED" | "RETURNED_FOR_CORRECTION";
      reason?: string | null;
      expectedVersion: number;
    },
    actor: { ownerUserId: string; ipAddress: string }
  ): Promise<WorkerAttendanceDto> {
    if (
      input.decision === "RETURNED_FOR_CORRECTION" &&
      (!input.reason || input.reason.trim().length < 5)
    ) {
      throw new ValidationError(
        "A reason (min 5 characters) is required when returning attendance for correction."
      );
    }

    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      const current = await findAttendanceById(client, id, true);
      if (!current) throw new NotFoundError("Attendance record not found.");

      if (current.approvalStatus !== "SUBMITTED") {
        throw new ConflictError(
          `Attendance record #${id} must be SUBMITTED before review (current: ${current.approvalStatus}).`
        );
      }
      if (current.version !== input.expectedVersion) {
        throw new ConflictError(
          "Attendance record was already reviewed or changed concurrently."
        );
      }

      const ok = await transitionAttendanceStatus(client, {
        id,
        expectedVersion: input.expectedVersion,
        nextStatus: input.decision,
        reviewerOwnerId: actor.ownerUserId,
        reason: input.reason?.trim() || null,
      });
      if (!ok) {
        throw new ConflictError("Concurrent review conflict.");
      }

      const updated = (await findAttendanceById(client, id))!;
      await insertOperationalHistory(client, {
        recordType: "ATTENDANCE",
        recordId: id,
        action: input.decision,
        fromStatus: "SUBMITTED",
        toStatus: input.decision,
        actorUserId: actor.ownerUserId,
        reason: input.reason?.trim() || null,
        snapshot: updated as unknown as Record<string, unknown>,
      });

      await insertAuthAuditLog(client, {
        userId: actor.ownerUserId,
        action:
          input.decision === "APPROVED"
            ? "APPROVE_ATTENDANCE"
            : "RETURN_ATTENDANCE",
        entityType: "ATTENDANCE",
        entityId: String(id),
        details: { reason: input.reason?.trim() || null },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      inTx = false;
      return updated;
    } catch (err) {
      if (inTx) await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async correctApprovedAttendance(
    id: number,
    input: CorrectApprovedAttendanceInput,
    actor: { ownerUserId: string; ipAddress: string }
  ): Promise<CorrectApprovedAttendanceResult> {
    if (!Number.isInteger(id) || id <= 0) {
      throw new ValidationError("Valid attendance ID is required.");
    }
    const trimmedReason = input.reason.trim();
    if (trimmedReason.length < 10) {
      throw new ValidationError("Correction reason must be at least 10 characters.");
    }
    const trimmedKey = input.idempotencyKey.trim();
    if (trimmedKey.length < 16 || trimmedKey.length > 64) {
      throw new ValidationError("Idempotency key must be between 16 and 64 characters.");
    }
    if (input.correctionType !== "VOID" && input.correctionType !== "REPLACEMENT") {
      throw new ValidationError("correctionType must be VOID or REPLACEMENT.");
    }
    if (input.correctionType === "REPLACEMENT" && !input.replacement) {
      throw new ValidationError("Replacement attendance payload is required for REPLACEMENT.");
    }
    if (input.correctionType === "VOID" && input.replacement) {
      throw new ValidationError("Replacement payload is not allowed for VOID.");
    }

    const computedRepl = input.replacement
      ? this.validateAndComputeAttendance(input.replacement)
      : null;

    const reqHash = createHash("sha256")
      .update(
        JSON.stringify({
          actor: actor.ownerUserId,
          recordType: "ATTENDANCE",
          id,
          correctionType: input.correctionType,
          reason: trimmedReason,
          replacement: input.replacement ?? null,
        })
      )
      .digest("hex");

    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      await acquireIdempotencyLock(client, "CORRECT_OPERATIONAL_RECORD", trimmedKey);
      const existingIdem = await findIdempotencyRecord(client, trimmedKey);
      if (existingIdem) {
        if (existingIdem.expires_at.getTime() <= Date.now()) {
          await deleteExpiredIdempotencyRecord(client, trimmedKey);
        } else {
          if (
            existingIdem.operation_type !== "CORRECT_OPERATIONAL_RECORD" ||
            existingIdem.actor_user_id !== actor.ownerUserId ||
            existingIdem.request_hash !== reqHash
          ) {
            throw new ConflictError("Idempotency key conflict.", "IDEMPOTENCY_CONFLICT");
          }
          const payload = existingIdem.response_payload as CorrectApprovedAttendanceResult;
          await client.query("COMMIT");
          inTx = false;
          return { ...payload, replayed: true };
        }
      }

      const existingCorr = await findOperationalCorrectionByIdempotencyKey(client, trimmedKey);
      if (existingCorr) {
        if (
          existingCorr.recordType !== "ATTENDANCE" ||
          existingCorr.originalRecordId !== id ||
          existingCorr.authorizedByOwnerId !== actor.ownerUserId ||
          existingCorr.correctionType !== input.correctionType ||
          existingCorr.reason.trim() !== trimmedReason
        ) {
          throw new ConflictError("Idempotency key conflict.", "IDEMPOTENCY_CONFLICT");
        }
        const orig = (await findAttendanceById(client, id))!;
        const repl = existingCorr.replacementRecordId
          ? await findAttendanceById(client, existingCorr.replacementRecordId)
          : null;
        await client.query("COMMIT");
        inTx = false;
        return {
          correction: existingCorr,
          originalAttendance: orig,
          replacementAttendance: repl,
          replayed: true,
        };
      }

      const current = await findAttendanceById(client, id, true);
      if (!current) throw new NotFoundError("Attendance record not found.");
      if (current.approvalStatus !== "APPROVED") {
        throw new ConflictError(
          `Only APPROVED attendance records can be Owner-corrected (current status: ${current.approvalStatus}).`
        );
      }

      await client.query(
        `SELECT pg_advisory_xact_lock(('x' || substr(md5($1), 1, 16))::bit(64)::bigint)`,
        [`worker_payroll_adv_lock:${current.workerId}`]
      );
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [`worker_att:${current.workerId}`]
      );

      const alreadyCorrected = await findOperationalCorrectionByOriginal(
        client,
        "ATTENDANCE",
        id
      );
      if (alreadyCorrected) {
        throw new ConflictError(
          `Attendance record #${id} has already been corrected (${alreadyCorrected.correctionNumber}).`
        );
      }

      const settledPeriod = await findApprovedPayrollPeriodCoveringWorkerDate(
        client,
        current.workerId,
        current.workDate
      );
      if (settledPeriod) {
        throw new ConflictError(
          `Cannot modify approved attendance #${id} because it is already incorporated into APPROVED payroll "${settledPeriod.periodLabel}".`,
          "ATTENDANCE_SETTLED_IN_APPROVED_PAYROLL"
        );
      }

      let replacementRecord: WorkerAttendanceDto | null = null;
      if (input.correctionType === "REPLACEMENT" && input.replacement && computedRepl) {
        const replInput = input.replacement;
        const worker = await findWorkerById(client, replInput.workerId);
        if (!worker || worker.employmentStatus !== "ACTIVE") {
          throw new ValidationError("Replacement worker is missing or not active.");
        }
        if (replInput.workerId !== current.workerId || replInput.workDate !== current.workDate) {
          const replSettled = await findApprovedPayrollPeriodCoveringWorkerDate(
            client,
            replInput.workerId,
            replInput.workDate
          );
          if (replSettled) {
            throw new ConflictError(
              `Replacement date falls inside APPROVED payroll "${replSettled.periodLabel}".`,
              "ATTENDANCE_SETTLED_IN_APPROVED_PAYROLL"
            );
          }
        }

        const existing = await findAdjacentWorkerAttendanceIntervals(
          client,
          replInput.workerId,
          replInput.workDate,
          id
        );
        for (const row of existing) {
          const otherRange = toAbsoluteMinuteRange(
            row.workDate,
            row.startTime,
            row.endTime,
            row.crossesMidnight
          );
          if (rangesOverlap(computedRepl.absRange, otherRange)) {
            throw new ConflictError(
              `Replacement attendance overlaps existing record (#${row.id} on ${row.workDate}).`
            );
          }
        }

        const replId = await insertAttendanceDraft(client, {
          workDate: replInput.workDate,
          workerId: replInput.workerId,
          startTime: computedRepl.startTime,
          endTime: computedRepl.endTime,
          crossesMidnight: replInput.crossesMidnight,
          breakMinutes: replInput.breakMinutes,
          hoursWorked: computedRepl.hoursWorked,
          overtimeHours: computedRepl.overtimeHours,
          remarks: replInput.remarks?.trim() || null,
          enteredByUserId: actor.ownerUserId,
        });
        await transitionAttendanceStatus(client, {
          id: replId,
          expectedVersion: 1,
          nextStatus: "SUBMITTED",
        });
        await transitionAttendanceStatus(client, {
          id: replId,
          expectedVersion: 2,
          nextStatus: "APPROVED",
          reviewerOwnerId: actor.ownerUserId,
          reason: `Replacement for #${id}: ${trimmedReason}`,
        });
        replacementRecord = (await findAttendanceById(client, replId))!;
        await insertOperationalHistory(client, {
          recordType: "ATTENDANCE",
          recordId: replId,
          action: "APPROVED",
          fromStatus: "DRAFT",
          toStatus: "APPROVED",
          actorUserId: actor.ownerUserId,
          reason: `Approved replacement for attendance #${id}: ${trimmedReason}`,
          snapshot: replacementRecord as unknown as Record<string, unknown>,
        });
      }

      const correction = await insertOperationalRecordCorrection(client, {
        recordType: "ATTENDANCE",
        originalRecordId: id,
        correctionType: input.correctionType,
        replacementRecordId: replacementRecord ? replacementRecord.id : null,
        authorizedByOwnerId: actor.ownerUserId,
        reason: trimmedReason,
        idempotencyKey: trimmedKey,
      });

      const updatedOriginal = (await findAttendanceById(client, id))!;
      await insertOperationalHistory(client, {
        recordType: "ATTENDANCE",
        recordId: id,
        action: input.correctionType === "VOID" ? "VOIDED" : "CORRECTED",
        fromStatus: "APPROVED",
        toStatus: "APPROVED",
        actorUserId: actor.ownerUserId,
        reason: `${correction.correctionNumber}: ${trimmedReason}`,
        snapshot: updatedOriginal as unknown as Record<string, unknown>,
      });

      await insertAuthAuditLog(client, {
        userId: actor.ownerUserId,
        action: "CORRECT_APPROVED_ATTENDANCE",
        entityType: "ATTENDANCE",
        entityId: String(id),
        details: {
          correctionNumber: correction.correctionNumber,
          correctionType: input.correctionType,
          replacementRecordId: replacementRecord?.id ?? null,
          reason: trimmedReason,
        },
        ipAddress: actor.ipAddress,
      });

      const responsePayload: CorrectApprovedAttendanceResult = {
        correction,
        originalAttendance: updatedOriginal,
        replacementAttendance: replacementRecord,
        replayed: false,
      };

      await insertIdempotencyRecord(client, {
        idempotencyKey: trimmedKey,
        operationType: "CORRECT_OPERATIONAL_RECORD",
        requestHash: reqHash,
        responseStatus: 201,
        responsePayload,
        actorUserId: actor.ownerUserId,
      });

      await client.query("COMMIT");
      inTx = false;
      return responsePayload;
    } catch (err) {
      if (inTx) await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}

