import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors/appError.js";
import { colomboTodayIso, parseStrictIsoDate } from "../reports/reporting-period.js";
import {
  captureMonetaryReconciliationSnapshot,
  captureRowScopedMonetarySnapshot,
  findSingleHistoricalRecord,
  listAttributionHistoryForEntity,
  listHistoricalRecords,
  listRecentAttributionBatches,
} from "./historical-recovery.repository.js";
import type {
  AttributionBatchDto,
  AttributionItemInput,
  CommitAttributionBatchInput,
  HistoricalActorContext,
  HistoricalEntityType,
  HistoricalRecordHistoryItemDto,
  HistoricalRecordItemDto,
  HistoricalRecordsQuery,
  MonetaryReconciliationSnapshot,
  RowScopedMonetarySnapshot,
} from "./historical-recovery.types.js";

function assertOwnerActor(actor: HistoricalActorContext): void {
  if (actor.role !== "OWNER") {
    throw new ForbiddenError(
      "Only an OWNER may access or authorize Historical Data Recovery.",
      "FORBIDDEN"
    );
  }
}

function isPgErrorCode(err: unknown, code: string): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: unknown }).code === code
  );
}

function hashBatchRequest(input: CommitAttributionBatchInput): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        reasonCode: input.reasonCode,
        ownerReviewNote: input.ownerReviewNote.trim(),
        items: input.items.map((it) => ({
          entityType: it.entityType,
          entityId: it.entityId,
          expectedRevision: it.expectedRevision,
          attributionStatus: it.attributionStatus,
          effectiveBusinessDate: it.effectiveBusinessDate,
          effectiveSecondaryDate: it.effectiveSecondaryDate ?? null,
          effectivePaymentMethod: it.effectivePaymentMethod ?? null,
          effectiveExternalReference: it.effectiveExternalReference?.trim() ?? null,
          effectiveCustodyStatus: it.effectiveCustodyStatus ?? null,
          effectiveCustodyUserId: it.effectiveCustodyUserId ?? null,
        })),
      })
    )
    .digest("hex");
}

function rowScopedSnapshotsEqual(
  a: RowScopedMonetarySnapshot,
  b: RowScopedMonetarySnapshot
): boolean {
  if (a.itemCount !== b.itemCount || a.totalAmount !== b.totalAmount || a.rows.length !== b.rows.length) {
    return false;
  }
  for (let i = 0; i < a.rows.length; i += 1) {
    const ra = a.rows[i];
    const rb = b.rows[i];
    if (
      ra.entityType !== rb.entityType ||
      ra.entityId !== rb.entityId ||
      ra.amount !== rb.amount
    ) {
      return false;
    }
  }
  return true;
}

export class HistoricalRecoveryService {
  constructor(private readonly pool: Pool) {}

  async listRecords(
    query: HistoricalRecordsQuery,
    actor: HistoricalActorContext
  ) {
    assertOwnerActor(actor);
    return listHistoricalRecords(this.pool, query);
  }

  async getRecordHistory(
    entityType: HistoricalEntityType,
    entityId: number,
    actor: HistoricalActorContext
  ): Promise<{
    record: HistoricalRecordItemDto;
    history: HistoricalRecordHistoryItemDto[];
  }> {
    assertOwnerActor(actor);
    const record = await findSingleHistoricalRecord(this.pool, entityType, entityId);
    if (!record) {
      throw new NotFoundError(
        `${entityType} #${entityId} was not found.`,
        "RECORD_NOT_FOUND"
      );
    }
    const history = await listAttributionHistoryForEntity(
      this.pool,
      entityType,
      entityId
    );
    return { record, history };
  }

  async listBatches(actor: HistoricalActorContext): Promise<AttributionBatchDto[]> {
    assertOwnerActor(actor);
    return listRecentAttributionBatches(this.pool, 30);
  }

  async previewBatch(
    input: Omit<CommitAttributionBatchInput, "idempotencyKey"> & {
      idempotencyKey?: string;
    },
    actor: HistoricalActorContext
  ): Promise<{
    valid: true;
    itemCount: number;
    preReconciliation: MonetaryReconciliationSnapshot;
    resolvedItems: Array<{
      entityType: HistoricalEntityType;
      entityId: number;
      referenceNumber: string;
      currentRevision: number;
      nextRevision: number;
      previousEffectiveDate: string;
      effectiveBusinessDate: string;
      effectiveSecondaryDate: string | null;
      previousPaymentMethod: string | null;
      effectivePaymentMethod: string | null;
      effectiveExternalReference: string | null;
      effectiveCustodyStatus: string | null;
      effectiveCustodyUserId: string | null;
    }>;
  }> {
    assertOwnerActor(actor);
    const client = await this.pool.connect();
    try {
      const preReconciliation = await captureMonetaryReconciliationSnapshot(client);
      const resolvedItems = await this.validateAndResolveItems(
        client,
        input.items,
        false
      );
      return {
        valid: true,
        itemCount: resolvedItems.length,
        preReconciliation,
        resolvedItems: resolvedItems.map((r) => ({
          entityType: r.item.entityType,
          entityId: r.item.entityId,
          referenceNumber: r.current.referenceNumber,
          currentRevision: r.current.latestRevision,
          nextRevision: r.current.latestRevision + 1,
          previousEffectiveDate: r.current.effectiveBusinessDate,
          effectiveBusinessDate: r.item.effectiveBusinessDate,
          effectiveSecondaryDate: r.resolvedSecondaryDate,
          previousPaymentMethod: r.previousPaymentMethod,
          effectivePaymentMethod: r.resolvedPaymentMethod,
          effectiveExternalReference: r.resolvedExternalReference,
          effectiveCustodyStatus: r.resolvedCustodyStatus,
          effectiveCustodyUserId: r.resolvedCustodyUserId,
        })),
      };
    } finally {
      client.release();
    }
  }

  async commitBatch(
    input: CommitAttributionBatchInput,
    actor: HistoricalActorContext
  ): Promise<{
    replayed: boolean;
    batch: AttributionBatchDto;
    historyItems: HistoricalRecordHistoryItemDto[];
  }> {
    assertOwnerActor(actor);

    const trimmedNote = input.ownerReviewNote.trim();
    if (trimmedNote.length < 10) {
      throw new ValidationError(
        "Owner review note must be at least 10 characters.",
        "REVIEW_NOTE_TOO_SHORT"
      );
    }

    const requestFingerprint = hashBatchRequest(input);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      await client.query(
        "SELECT set_config('app.current_user_id', $1, true), set_config('app.current_user_role', $2, true)",
        [actor.userId, actor.role]
      );

      // Serialize idempotency key checks without requiring UPDATE privilege on append-only table
      await client.query(
        `SELECT pg_advisory_xact_lock(('x' || substr(md5($1), 1, 16))::bit(64)::bigint)`,
        [`fin_attr_batch:${input.idempotencyKey.trim()}`]
      );

      // Idempotency check
      const existingBatchRes = await client.query<{
        id: string;
        batch_number: string;
        authorized_by_owner_id: string;
        reason_code: AttributionBatchDto["reasonCode"];
        owner_review_note: string;
        item_count: number;
        reconciliation_proof: Record<string, unknown>;
        created_at: string;
      }>(
        `SELECT id::text, batch_number, authorized_by_owner_id::text, reason_code,
                owner_review_note, item_count, reconciliation_proof, created_at::text
         FROM public.financial_attribution_batches
         WHERE idempotency_key = $1`,
        [input.idempotencyKey.trim()]
      );

      if (existingBatchRes.rows[0]) {
        const eb = existingBatchRes.rows[0];
        const existingFingerprint =
          typeof eb.reconciliation_proof?.requestFingerprint === "string"
            ? eb.reconciliation_proof.requestFingerprint
            : null;
        if (existingFingerprint && existingFingerprint !== requestFingerprint) {
          throw new ConflictError(
            "This idempotencyKey was already used for a different attribution batch.",
            "IDEMPOTENCY_CONFLICT"
          );
        }
        await client.query("COMMIT");
        const events = await this.fetchBatchEvents(client, Number(eb.id));
        return {
          replayed: true,
          batch: {
            id: Number(eb.id),
            batchNumber: eb.batch_number,
            authorizedByOwnerId: eb.authorized_by_owner_id,
            reasonCode: eb.reason_code,
            ownerReviewNote: eb.owner_review_note,
            itemCount: Number(eb.item_count),
            reconciliationProof: eb.reconciliation_proof,
            createdAt: eb.created_at,
          },
          historyItems: events,
        };
      }

      const resolvedItems = await this.validateAndResolveItems(
        client,
        input.items,
        true
      );
      const targetKeys = resolvedItems.map((r) => ({
        entityType: r.item.entityType,
        entityId: r.item.entityId,
      }));
      const rowScopedPre = await captureRowScopedMonetarySnapshot(client, targetKeys);

      const proofPayload = {
        requestFingerprint,
        scope: "ROW_SCOPED",
        rowScopedPre,
        verifiedZeroDelta: true,
      };

      const batchInsertRes = await client.query<{
        id: string;
        batch_number: string;
        authorized_by_owner_id: string;
        reason_code: AttributionBatchDto["reasonCode"];
        owner_review_note: string;
        item_count: number;
        reconciliation_proof: Record<string, unknown>;
        created_at: string;
      }>(
        `INSERT INTO public.financial_attribution_batches (
           authorized_by_owner_id,
           reason_code,
           owner_review_note,
           item_count,
           idempotency_key,
           reconciliation_proof
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         RETURNING id::text, batch_number, authorized_by_owner_id::text, reason_code,
                   owner_review_note, item_count, reconciliation_proof, created_at::text`,
        [
          actor.userId,
          input.reasonCode,
          trimmedNote,
          resolvedItems.length,
          input.idempotencyKey.trim(),
          JSON.stringify(proofPayload),
        ]
      );

      const batchRow = batchInsertRes.rows[0];
      const batchId = Number(batchRow.id);

      for (const r of resolvedItems) {
        const evidenceSnapshot = {
          referenceNumber: r.current.referenceNumber,
          recordedAt: r.current.recordedAt,
          inferredDate: r.current.inferredDate,
          remarksEvidence: r.current.remarksEvidence,
          amount: r.current.amount,
        };

        await client.query(
          `INSERT INTO public.financial_event_attributions (
             attribution_batch_id,
             entity_type,
             entity_id,
             revision,
             attribution_status,
             previous_effective_date,
             effective_business_date,
             effective_secondary_date,
             previous_payment_method,
             effective_payment_method,
             effective_settlement_status,
             effective_external_reference,
             effective_custody_status,
             effective_custody_user_id,
             evidence_snapshot,
             authorized_by_owner_id
           )
           VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8::date, $9, $10, $11, $12, $13, $14, $15::jsonb, $16)`,
          [
            batchId,
            r.item.entityType,
            r.item.entityId,
            r.current.latestRevision + 1,
            r.item.attributionStatus,
            r.current.effectiveBusinessDate,
            r.item.effectiveBusinessDate,
            r.resolvedSecondaryDate,
            r.previousPaymentMethod,
            r.resolvedPaymentMethod,
            r.resolvedSettlementStatus,
            r.resolvedExternalReference,
            r.resolvedCustodyStatus,
            r.resolvedCustodyUserId,
            JSON.stringify(evidenceSnapshot),
            actor.userId,
          ]
        );
      }

      const rowScopedPost = await captureRowScopedMonetarySnapshot(client, targetKeys);
      if (!rowScopedSnapshotsEqual(rowScopedPre, rowScopedPost)) {
        throw new ConflictError(
          "Monetary reconciliation mismatch detected during attribution commit. Transaction aborted.",
          "MONETARY_RECONCILIATION_MISMATCH"
        );
      }

      await client.query(
        `INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [
          actor.userId,
          "HISTORICAL_ATTRIBUTION_BATCH_COMMITTED",
          "FINANCIAL_ATTRIBUTION_BATCH",
          String(batchId),
          JSON.stringify({
            batchNumber: batchRow.batch_number,
            reasonCode: input.reasonCode,
            itemCount: resolvedItems.length,
            reconciliationZeroDelta: true,
          }),
          actor.ipAddress,
        ]
      );

      await client.query("COMMIT");

      const historyItems = await this.fetchBatchEvents(client, batchId);
      return {
        replayed: false,
        batch: {
          id: batchId,
          batchNumber: batchRow.batch_number,
          authorizedByOwnerId: batchRow.authorized_by_owner_id,
          reasonCode: batchRow.reason_code,
          ownerReviewNote: batchRow.owner_review_note,
          itemCount: Number(batchRow.item_count),
          reconciliationProof: batchRow.reconciliation_proof,
          createdAt: batchRow.created_at,
        },
        historyItems,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (isPgErrorCode(err, "23514")) {
        const msg = err instanceof Error ? err.message : "Database invariant rejected attribution.";
        throw new ConflictError(msg, "ATTRIBUTION_GUARD_REJECTED");
      }
      if (isPgErrorCode(err, "42501")) {
        throw new ForbiddenError(
          err instanceof Error ? err.message : "Owner authorization required.",
          "FORBIDDEN"
        );
      }
      if (isPgErrorCode(err, "23503")) {
        throw new NotFoundError(
          err instanceof Error ? err.message : "Referenced entity or user not found.",
          "ENTITY_NOT_FOUND"
        );
      }
      throw err;
    } finally {
      client.release();
    }
  }

  private async fetchBatchEvents(
    client: PoolClient,
    batchId: number
  ): Promise<HistoricalRecordHistoryItemDto[]> {
    const res = await client.query<{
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
       WHERE fea.attribution_batch_id = $1
       ORDER BY fea.id ASC`,
      [batchId]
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

  private async validateAndResolveItems(
    client: PoolClient,
    items: AttributionItemInput[],
    lockForCommit: boolean
  ) {
    const todayIso = colomboTodayIso();
    const seen = new Set<string>();
    const sorted = [...items].sort((a, b) =>
      a.entityType === b.entityType
        ? a.entityId - b.entityId
        : a.entityType.localeCompare(b.entityType)
    );

    const results: Array<{
      item: AttributionItemInput;
      current: HistoricalRecordItemDto;
      resolvedSecondaryDate: string | null;
      previousPaymentMethod: string | null;
      resolvedPaymentMethod: string | null;
      resolvedSettlementStatus: "VERIFIED" | null;
      resolvedExternalReference: string | null;
      resolvedCustodyStatus: string | null;
      resolvedCustodyUserId: string | null;
    }> = [];

    for (const item of sorted) {
      const key = `${item.entityType}:${item.entityId}`;
      if (seen.has(key)) {
        throw new ValidationError(
          `Duplicate target ${key} in the same attribution batch.`,
          "DUPLICATE_BATCH_ITEM"
        );
      }
      seen.add(key);

      if (!parseStrictIsoDate(item.effectiveBusinessDate)) {
        throw new ValidationError(
          `Invalid effectiveBusinessDate for ${key}.`,
          "INVALID_BUSINESS_DATE"
        );
      }
      if (item.effectiveBusinessDate > todayIso) {
        throw new ValidationError(
          `Effective business date (${item.effectiveBusinessDate}) cannot be in the future (${todayIso}).`,
          "FUTURE_BUSINESS_DATE"
        );
      }

      if (lockForCommit) {
        await client.query(
          `SELECT pg_advisory_xact_lock(('x' || substr(md5($1), 1, 16))::bit(64)::bigint)`,
          [`fin_attr:${item.entityType}:${item.entityId}`]
        );
      }

      const current = await findSingleHistoricalRecord(
        client,
        item.entityType,
        item.entityId
      );
      if (!current) {
        throw new NotFoundError(
          `Target ${item.entityType} #${item.entityId} was not found.`,
          "ENTITY_NOT_FOUND"
        );
      }
      if (current.latestRevision !== item.expectedRevision) {
        throw new ConflictError(
          `Stale revision for ${item.entityType} #${item.entityId}: expected ${item.expectedRevision}, actual ${current.latestRevision}.`,
          "STALE_ATTRIBUTION_REVISION"
        );
      }

      const resolvedSecondaryDate =
        item.effectiveSecondaryDate !== undefined
          ? item.effectiveSecondaryDate
          : current.effectiveSecondaryDate;
      if (resolvedSecondaryDate !== null) {
        if (!parseStrictIsoDate(resolvedSecondaryDate)) {
          throw new ValidationError(
            `Invalid effectiveSecondaryDate for ${key}.`,
            "INVALID_SECONDARY_DATE"
          );
        }
        if (resolvedSecondaryDate > item.effectiveBusinessDate) {
          throw new ValidationError(
            `Secondary occurrence date (${resolvedSecondaryDate}) cannot be later than effective business date (${item.effectiveBusinessDate}).`,
            "INVALID_DATE_ORDER"
          );
        }
      }

      // Invoice <-> Payment date consistency checks
      if (item.entityType === "INVOICE") {
        const minPayRes = await client.query<{ min_pay_date: string | null }>(
          `SELECT MIN(
             COALESCE(
               (SELECT fea.effective_business_date
                FROM public.financial_event_attributions fea
                WHERE fea.entity_type = 'PAYMENT' AND fea.entity_id = p.id
                ORDER BY fea.revision DESC LIMIT 1),
               p.recorded_payment_date,
               (p.created_at AT TIME ZONE 'Asia/Colombo')::date
             )
           )::text AS min_pay_date
           FROM public.payments p
           WHERE p.invoice_id = $1`,
          [item.entityId]
        );
        const minPay = minPayRes.rows[0]?.min_pay_date;
        if (minPay && item.effectiveBusinessDate > minPay) {
          throw new ValidationError(
            `Invoice #${item.entityId} sale date (${item.effectiveBusinessDate}) cannot be later than its earliest payment date (${minPay}).`,
            "INVOICE_SALE_AFTER_PAYMENT"
          );
        }
      }

      if (item.entityType === "PAYMENT") {
        const invDateRes = await client.query<{ sale_date: string }>(
          `SELECT COALESCE(
             (SELECT fea.effective_business_date
              FROM public.financial_event_attributions fea
              WHERE fea.entity_type = 'INVOICE' AND fea.entity_id = i.id
              ORDER BY fea.revision DESC LIMIT 1),
             i.recorded_sale_date,
             (i.issued_at AT TIME ZONE 'Asia/Colombo')::date
           )::text AS sale_date
           FROM public.payments p
           JOIN public.invoices i ON i.id = p.invoice_id
           WHERE p.id = $1`,
          [item.entityId]
        );
        const saleDate = invDateRes.rows[0]?.sale_date;
        if (saleDate && item.effectiveBusinessDate < saleDate) {
          throw new ValidationError(
            `Payment #${item.entityId} effective date (${item.effectiveBusinessDate}) cannot precede its invoice sale date (${saleDate}).`,
            "PAYMENT_PREDATES_INVOICE_SALE_DATE"
          );
        }
      }

      const previousPaymentMethod = current.effectivePaymentMethod ?? current.originalPaymentMethod;
      const resolvedPaymentMethod =
        item.effectivePaymentMethod !== undefined
          ? item.effectivePaymentMethod
          : current.effectivePaymentMethod;
      const resolvedExternalReference =
        item.effectiveExternalReference !== undefined
          ? item.effectiveExternalReference?.trim() || null
          : current.effectiveExternalReference;

      if (
        (resolvedPaymentMethod === "BANK_DEPOSIT" ||
          resolvedPaymentMethod === "BANK_TRANSFER") &&
        (!resolvedExternalReference || resolvedExternalReference.length < 3)
      ) {
        throw new ValidationError(
          `Non-cash payment method (${resolvedPaymentMethod}) requires a bank reference of at least 3 characters.`,
          "EXTERNAL_REFERENCE_REQUIRED"
        );
      }

      const resolvedCustodyStatus =
        item.effectiveCustodyStatus !== undefined
          ? item.effectiveCustodyStatus
          : current.effectiveCustodyStatus;
      let resolvedCustodyUserId =
        item.effectiveCustodyUserId !== undefined
          ? item.effectiveCustodyUserId
          : current.effectiveCustodyUserId;

      if (resolvedCustodyStatus === "DESIGNATED_USER") {
        if (!resolvedCustodyUserId) {
          throw new ValidationError(
            `DESIGNATED_USER custody requires effectiveCustodyUserId for ${key}.`,
            "CUSTODY_USER_REQUIRED"
          );
        }
        const userRes = await client.query<{ is_active: boolean }>(
          "SELECT is_active FROM public.users WHERE id = $1",
          [resolvedCustodyUserId]
        );
        if (!userRes.rows[0] || !userRes.rows[0].is_active) {
          throw new ValidationError(
            `Custody user ${resolvedCustodyUserId} was not found or is inactive.`,
            "INVALID_CUSTODY_USER"
          );
        }
      } else if (
        resolvedCustodyStatus === "BANK_ACCOUNT" ||
        resolvedCustodyStatus === "PENDING_OWNER_CUSTODY_VERIFICATION" ||
        resolvedCustodyStatus === "UNKNOWN_HISTORICAL"
      ) {
        resolvedCustodyUserId = null;
      }

      const resolvedSettlementStatus =
        resolvedPaymentMethod === "BANK_DEPOSIT" ||
        resolvedPaymentMethod === "BANK_TRANSFER"
          ? "VERIFIED"
          : null;

      results.push({
        item,
        current,
        resolvedSecondaryDate,
        previousPaymentMethod,
        resolvedPaymentMethod,
        resolvedSettlementStatus,
        resolvedExternalReference,
        resolvedCustodyStatus,
        resolvedCustodyUserId,
      });
    }

    return results;
  }
}
