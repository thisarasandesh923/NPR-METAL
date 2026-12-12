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
import { findMachineById } from "../machines/machines.repository.js";
import { findActiveMaterialsByIds } from "../materials/materials.repository.js";
import { findWorkerById } from "../workers/workers.repository.js";
import {
  findDuplicateActiveProductionLog,
  findProductionLogById,
  insertProductionDraft,
  listProductionLogs,
  transitionProductionStatus,
  updateProductionDraftRow,
} from "./production.repository.js";
import type {
  CorrectApprovedProductionLogInput,
  CorrectApprovedProductionLogResult,
  ProductionLogDto,
  ProductionLogInput,
} from "./production.types.js";

function parseQuantityProducedStr(raw: string | number): string {
  let milli: bigint;
  try {
    milli = parseScaledDecimal(raw, 3, "Quantity produced");
  } catch (err) {
    throw new ValidationError(
      err instanceof Error ? err.message : "Invalid production quantity."
    );
  }
  if (milli <= 0n || milli > 1_000_000_000n) {
    throw new ValidationError(
      "Quantity produced must be greater than 0.000 m³."
    );
  }
  return formatScaledDecimal(milli, 3);
}

export class ProductionService {
  constructor(private readonly pool: Pool) {}

  async listLogs(filters: {
    dateFrom?: string;
    dateTo?: string;
    materialId?: number;
    machineId?: number;
    status?: OperationalApprovalStatus;
  }): Promise<ProductionLogDto[]> {
    return listProductionLogs(this.pool, filters);
  }

  private async validateReferences(
    client: import("pg").PoolClient,
    input: ProductionLogInput
  ): Promise<void> {
    const mats = await findActiveMaterialsByIds(client, [input.materialId]);
    if (mats.length === 0) {
      throw new ValidationError("Selected material is invalid or inactive.");
    }
    if (input.machineId) {
      const m = await findMachineById(client, input.machineId);
      if (!m || !m.isActive) {
        throw new ValidationError("Selected machine is invalid or inactive.");
      }
    }
    if (input.operatorWorkerId) {
      const w = await findWorkerById(client, input.operatorWorkerId);
      if (!w) {
        throw new ValidationError("Selected worker does not exist.");
      }
    }
  }

  async createDraft(
    input: ProductionLogInput,
    actor: { userId: string }
  ): Promise<ProductionLogDto> {
    const qtyStr = parseQuantityProducedStr(input.quantityProduced);
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;
      await this.validateReferences(client, input);

      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [`prod_dup:${input.productionDate}:${input.materialId}`]
      );
      const dupId = await findDuplicateActiveProductionLog(client, {
        productionDate: input.productionDate,
        materialId: input.materialId,
        machineId: input.machineId ?? null,
        shiftLabel: input.shiftLabel?.trim() || null,
      });
      if (dupId !== null) {
        throw new ConflictError(
          `Duplicate production log exists (#${dupId}) for this date, material, machine, and shift.`
        );
      }

      const newId = await insertProductionDraft(client, {
        productionDate: input.productionDate,
        materialId: input.materialId,
        machineId: input.machineId ?? null,
        operatorWorkerId: input.operatorWorkerId ?? null,
        shiftLabel: input.shiftLabel?.trim() || null,
        quantityProduced: qtyStr,
        remarks: input.remarks?.trim() || null,
        enteredByUserId: actor.userId,
      });

      const created = (await findProductionLogById(client, newId))!;
      await insertOperationalHistory(client, {
        recordType: "PRODUCTION_LOG",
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

  async updateDraft(
    id: number,
    expectedVersion: number,
    input: ProductionLogInput,
    actor: { userId: string; role: UserRole }
  ): Promise<ProductionLogDto> {
    const qtyStr = parseQuantityProducedStr(input.quantityProduced);
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      const current = await findProductionLogById(client, id, true);
      if (!current) throw new NotFoundError("Production log not found.");
      if (
        current.approvalStatus !== "DRAFT" &&
        current.approvalStatus !== "RETURNED_FOR_CORRECTION"
      ) {
        throw new ConflictError(
          `Cannot edit production log in ${current.approvalStatus} status.`
        );
      }
      if (actor.role !== "OWNER" && current.enteredByUserId !== actor.userId) {
        throw new ForbiddenError("Cashiers can only edit their own drafts.");
      }
      if (current.version !== expectedVersion) {
        throw new ConflictError("Concurrent update detected. Reload first.");
      }

      await this.validateReferences(client, input);

      const ok = await updateProductionDraftRow(client, id, expectedVersion, {
        productionDate: input.productionDate,
        materialId: input.materialId,
        machineId: input.machineId ?? null,
        operatorWorkerId: input.operatorWorkerId ?? null,
        shiftLabel: input.shiftLabel?.trim() || null,
        quantityProduced: qtyStr,
        remarks: input.remarks?.trim() || null,
      });
      if (!ok) throw new ConflictError("Concurrent update detected.");

      const updated = (await findProductionLogById(client, id))!;
      await insertOperationalHistory(client, {
        recordType: "PRODUCTION_LOG",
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

  async submit(
    id: number,
    expectedVersion: number,
    actor: { userId: string; role: UserRole; ipAddress: string }
  ): Promise<ProductionLogDto> {
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;
      const current = await findProductionLogById(client, id, true);
      if (!current) throw new NotFoundError("Production log not found.");
      if (
        current.approvalStatus !== "DRAFT" &&
        current.approvalStatus !== "RETURNED_FOR_CORRECTION"
      ) {
        throw new ConflictError(
          `Production log #${id} cannot be submitted from ${current.approvalStatus}.`
        );
      }
      if (actor.role !== "OWNER" && current.enteredByUserId !== actor.userId) {
        throw new ForbiddenError("Cashiers can only submit their own drafts.");
      }
      if (current.version !== expectedVersion) {
        throw new ConflictError("Concurrent update detected.");
      }

      const ok = await transitionProductionStatus(client, {
        id,
        expectedVersion,
        nextStatus: "SUBMITTED",
      });
      if (!ok) throw new ConflictError("Concurrent update detected.");

      const updated = (await findProductionLogById(client, id))!;
      await insertOperationalHistory(client, {
        recordType: "PRODUCTION_LOG",
        recordId: id,
        action: "SUBMITTED",
        fromStatus: current.approvalStatus,
        toStatus: "SUBMITTED",
        actorUserId: actor.userId,
        snapshot: updated as unknown as Record<string, unknown>,
      });

      await insertAuthAuditLog(client, {
        userId: actor.userId,
        action: "SUBMIT_PRODUCTION_LOG",
        entityType: "PRODUCTION_LOG",
        entityId: String(id),
        details: {
          productionDate: updated.productionDate,
          materialId: updated.materialId,
          quantityProduced: updated.quantityProduced,
        },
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

  async cancelDraft(
    id: number,
    expectedVersion: number,
    actor: { userId: string; role: UserRole }
  ): Promise<ProductionLogDto> {
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;
      const current = await findProductionLogById(client, id, true);
      if (!current) throw new NotFoundError("Production log not found.");
      if (
        current.approvalStatus !== "DRAFT" &&
        current.approvalStatus !== "RETURNED_FOR_CORRECTION"
      ) {
        throw new ConflictError("Cannot cancel non-draft production log.");
      }
      if (actor.role !== "OWNER" && current.enteredByUserId !== actor.userId) {
        throw new ForbiddenError("Cannot cancel another user's draft.");
      }
      if (current.version !== expectedVersion) {
        throw new ConflictError("Concurrent update detected.");
      }

      await transitionProductionStatus(client, {
        id,
        expectedVersion,
        nextStatus: "CANCELLED",
      });
      const updated = (await findProductionLogById(client, id))!;
      await insertOperationalHistory(client, {
        recordType: "PRODUCTION_LOG",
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

  async review(
    id: number,
    input: {
      decision: "APPROVED" | "RETURNED_FOR_CORRECTION";
      reason?: string | null;
      expectedVersion: number;
    },
    actor: { ownerUserId: string; ipAddress: string }
  ): Promise<ProductionLogDto> {
    if (
      input.decision === "RETURNED_FOR_CORRECTION" &&
      (!input.reason || input.reason.trim().length < 5)
    ) {
      throw new ValidationError(
        "A reason (min 5 characters) is required when returning a production log."
      );
    }

    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;
      const current = await findProductionLogById(client, id, true);
      if (!current) throw new NotFoundError("Production log not found.");
      if (current.approvalStatus !== "SUBMITTED") {
        throw new ConflictError("Production log must be SUBMITTED before review.");
      }
      if (current.version !== input.expectedVersion) {
        throw new ConflictError("Concurrent review conflict.");
      }

      const ok = await transitionProductionStatus(client, {
        id,
        expectedVersion: input.expectedVersion,
        nextStatus: input.decision,
        reviewerOwnerId: actor.ownerUserId,
        reason: input.reason?.trim() || null,
      });
      if (!ok) throw new ConflictError("Concurrent review conflict.");

      const updated = (await findProductionLogById(client, id))!;
      await insertOperationalHistory(client, {
        recordType: "PRODUCTION_LOG",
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
            ? "APPROVE_PRODUCTION_LOG"
            : "RETURN_PRODUCTION_LOG",
        entityType: "PRODUCTION_LOG",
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

  async correctApprovedLog(
    id: number,
    input: CorrectApprovedProductionLogInput,
    actor: { ownerUserId: string; ipAddress: string }
  ): Promise<CorrectApprovedProductionLogResult> {
    if (!Number.isInteger(id) || id <= 0) {
      throw new ValidationError("Valid production log ID is required.");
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
      throw new ValidationError("Replacement production payload is required for REPLACEMENT.");
    }
    if (input.correctionType === "VOID" && input.replacement) {
      throw new ValidationError("Replacement payload is not allowed for VOID.");
    }

    const replQtyStr = input.replacement
      ? parseQuantityProducedStr(input.replacement.quantityProduced)
      : null;

    const reqHash = createHash("sha256")
      .update(
        JSON.stringify({
          actor: actor.ownerUserId,
          recordType: "PRODUCTION_LOG",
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
          const payload = existingIdem.response_payload as CorrectApprovedProductionLogResult;
          await client.query("COMMIT");
          inTx = false;
          return { ...payload, replayed: true };
        }
      }

      const existingCorr = await findOperationalCorrectionByIdempotencyKey(client, trimmedKey);
      if (existingCorr) {
        if (
          existingCorr.recordType !== "PRODUCTION_LOG" ||
          existingCorr.originalRecordId !== id ||
          existingCorr.authorizedByOwnerId !== actor.ownerUserId ||
          existingCorr.correctionType !== input.correctionType ||
          existingCorr.reason.trim() !== trimmedReason
        ) {
          throw new ConflictError("Idempotency key conflict.", "IDEMPOTENCY_CONFLICT");
        }
        const orig = (await findProductionLogById(client, id))!;
        const repl = existingCorr.replacementRecordId
          ? await findProductionLogById(client, existingCorr.replacementRecordId)
          : null;
        await client.query("COMMIT");
        inTx = false;
        return {
          correction: existingCorr,
          originalProductionLog: orig,
          replacementProductionLog: repl,
          replayed: true,
        };
      }

      const current = await findProductionLogById(client, id, true);
      if (!current) throw new NotFoundError("Production log not found.");
      if (current.approvalStatus !== "APPROVED") {
        throw new ConflictError(
          `Only APPROVED production logs can be Owner-corrected (current status: ${current.approvalStatus}).`
        );
      }

      const alreadyCorrected = await findOperationalCorrectionByOriginal(
        client,
        "PRODUCTION_LOG",
        id
      );
      if (alreadyCorrected) {
        throw new ConflictError(
          `Production log #${id} has already been corrected (${alreadyCorrected.correctionNumber}).`
        );
      }

      let replacementRecord: ProductionLogDto | null = null;
      if (input.correctionType === "REPLACEMENT" && input.replacement && replQtyStr) {
        const replInput = input.replacement;
        await this.validateReferences(client, replInput);
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`prod_dup:${replInput.productionDate}:${replInput.materialId}`]
        );
        const dupId = await findDuplicateActiveProductionLog(client, {
          productionDate: replInput.productionDate,
          materialId: replInput.materialId,
          machineId: replInput.machineId ?? null,
          shiftLabel: replInput.shiftLabel?.trim() || null,
          excludeId: id,
        });
        if (dupId !== null) {
          throw new ConflictError(
            `Duplicate replacement production log exists (#${dupId}) for this date, material, machine, and shift.`
          );
        }

        const replId = await insertProductionDraft(client, {
          productionDate: replInput.productionDate,
          materialId: replInput.materialId,
          machineId: replInput.machineId ?? null,
          operatorWorkerId: replInput.operatorWorkerId ?? null,
          shiftLabel: replInput.shiftLabel?.trim() || null,
          quantityProduced: replQtyStr,
          remarks: replInput.remarks?.trim() || null,
          enteredByUserId: actor.ownerUserId,
        });
        await transitionProductionStatus(client, {
          id: replId,
          expectedVersion: 1,
          nextStatus: "SUBMITTED",
        });
        await transitionProductionStatus(client, {
          id: replId,
          expectedVersion: 2,
          nextStatus: "APPROVED",
          reviewerOwnerId: actor.ownerUserId,
          reason: `Replacement for #${id}: ${trimmedReason}`,
        });
        replacementRecord = (await findProductionLogById(client, replId))!;
        await insertOperationalHistory(client, {
          recordType: "PRODUCTION_LOG",
          recordId: replId,
          action: "APPROVED",
          fromStatus: "DRAFT",
          toStatus: "APPROVED",
          actorUserId: actor.ownerUserId,
          reason: `Approved replacement for production log #${id}: ${trimmedReason}`,
          snapshot: replacementRecord as unknown as Record<string, unknown>,
        });
      }

      const correction = await insertOperationalRecordCorrection(client, {
        recordType: "PRODUCTION_LOG",
        originalRecordId: id,
        correctionType: input.correctionType,
        replacementRecordId: replacementRecord ? replacementRecord.id : null,
        authorizedByOwnerId: actor.ownerUserId,
        reason: trimmedReason,
        idempotencyKey: trimmedKey,
      });

      const updatedOriginal = (await findProductionLogById(client, id))!;
      await insertOperationalHistory(client, {
        recordType: "PRODUCTION_LOG",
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
        action: "CORRECT_APPROVED_PRODUCTION_LOG",
        entityType: "PRODUCTION_LOG",
        entityId: String(id),
        details: {
          correctionNumber: correction.correctionNumber,
          correctionType: input.correctionType,
          replacementRecordId: replacementRecord?.id ?? null,
          reason: trimmedReason,
        },
        ipAddress: actor.ipAddress,
      });

      const responsePayload: CorrectApprovedProductionLogResult = {
        correction,
        originalProductionLog: updatedOriginal,
        replacementProductionLog: replacementRecord,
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

