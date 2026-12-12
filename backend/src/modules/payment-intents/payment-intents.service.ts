import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors/appError.js";
import { insertCashPayment } from "../payments/payments.repository.js";
import { centsToDecimal, decimalToCents } from "../reports/money.js";
import {
  cancelPaymentIntentRow,
  countOtherCashierReadyIntents,
  findCombinedCollectionReceiptById,
  findCustomerSnapshotById,
  findEligibleFifoInvoices,
  findInvoicesByIdsReadOnly,
  findPaymentIntentByClientKey,
  findPaymentIntentById,
  findRecentCommittedIntents,
  findUnresolvedIntents,
  findUserSnapshotById,
  insertCollectionBatch,
  insertIntentAuditLog,
  insertPaymentIntentDraft,
  lockCustomerForCollection,
  lockInvoicesByIdsAsc,
  lockPaymentIntentById,
  mapIntentRowToDto,
  markPaymentIntentCommitted,
  updatePaymentIntentDraftOrConfirm,
  type EligibleInvoiceBalanceRow,
} from "./payment-intents.repository.js";
import type {
  AllocationMode,
  AllocationPreviewInvoice,
  AllocationPreviewResult,
  CancelPaymentIntentInput,
  CombinedCollectionReceiptDto,
  CreatePaymentIntentInput,
  IntentActorContext,
  PaymentIntentDto,
  PlannedAllocationItem,
  PreviewPaymentIntentInput,
  SubmitPaymentIntentInput,
  SupersedePaymentIntentInput,
  UnresolvedIntentsResponseDto,
  UpdatePaymentIntentInput,
} from "./payment-intents.types.js";

const MAX_ALLOCATIONS_PER_BATCH = 50;
const MAX_MONETARY_CENTS = 999999999999n; // 9,999,999,999.99

function parsePositiveCents(value: string | number, fieldName: string): bigint {
  const str = String(value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    throw new ValidationError(
      `${fieldName} must be a valid decimal amount with up to 2 decimal places.`,
      "VALIDATION_ERROR"
    );
  }
  const cents = decimalToCents(str);
  if (cents <= 0n || cents > MAX_MONETARY_CENTS) {
    throw new ValidationError(
      `${fieldName} must be greater than 0.00 and within system limits.`,
      "VALIDATION_ERROR"
    );
  }
  return cents;
}

function computeCashTenderedAndChange(
  paymentCents: bigint,
  cashTendered?: string | null
): { cashTendered: string | null; changeReturned: string | null } {
  if (cashTendered === undefined || cashTendered === null || cashTendered.trim() === "") {
    return { cashTendered: null, changeReturned: null };
  }
  const tenderedCents = parsePositiveCents(cashTendered, "cashTendered");
  if (tenderedCents < paymentCents) {
    throw new ValidationError(
      "Cash tendered cannot be less than payment amount.",
      "INSUFFICIENT_CASH_TENDERED"
    );
  }
  return {
    cashTendered: centsToDecimal(tenderedCents),
    changeReturned: centsToDecimal(tenderedCents - paymentCents),
  };
}

export function computeSemanticCreationHash(params: {
  customerId: number;
  allocationMode: AllocationMode;
  paymentAmount: string;
  cashTendered?: string | null;
  singleInvoiceId?: number;
  manualAllocations?: Array<{ invoiceId: number; amount: string }>;
}): string {
  const paymentCents = parsePositiveCents(params.paymentAmount, "paymentAmount");
  const normalizedCashTendered =
    params.cashTendered !== undefined &&
    params.cashTendered !== null &&
    params.cashTendered.trim() !== ""
      ? centsToDecimal(parsePositiveCents(params.cashTendered, "cashTendered"))
      : null;

  const normalizedManual =
    params.allocationMode === "MANUAL" && params.manualAllocations
      ? [...params.manualAllocations]
          .map((item) => ({
            invoiceId: item.invoiceId,
            amount: centsToDecimal(parsePositiveCents(item.amount, "allocation.amount")),
          }))
          .sort((a, b) => a.invoiceId - b.invoiceId)
      : null;

  const semantic = JSON.stringify({
    customerId: params.customerId,
    allocationMode: params.allocationMode,
    paymentAmount: centsToDecimal(paymentCents),
    cashTendered: normalizedCashTendered,
    singleInvoiceId:
      params.allocationMode === "SINGLE"
        ? params.singleInvoiceId ?? params.manualAllocations?.[0]?.invoiceId ?? null
        : null,
    manualAllocations: normalizedManual,
  });
  return createHash("sha256").update(semantic, "utf8").digest("hex");
}

export function computeCanonicalRequestHash(params: {
  customerId: number;
  allocationMode: AllocationMode;
  paymentAmount: string;
  cashTendered: string | null;
  plannedAllocations: PlannedAllocationItem[];
}): string {
  const canonical = JSON.stringify({
    customerId: params.customerId,
    allocationMode: params.allocationMode,
    paymentAmount: params.paymentAmount,
    cashTendered: params.cashTendered,
    plannedAllocations: params.plannedAllocations.map((a) => ({
      invoiceId: a.invoiceId,
      amount: a.amount,
      expectedBalanceDue: a.expectedBalanceDue,
    })),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function buildChildPaymentIdempotencyKey(intentId: string, invoiceId: number): string {
  return createHash("sha256")
    .update(`batch:${intentId}:${invoiceId}`, "utf8")
    .digest("hex")
    .slice(0, 64);
}

function isPgErrorCode(err: unknown, code: string): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === code
  );
}

export class PaymentIntentsService {
  constructor(private readonly pool: Pool) {}

  private async computeAllocationPreviewInTx(
    client: PoolClient,
    input: PreviewPaymentIntentInput,
    readOnly: boolean = false
  ): Promise<AllocationPreviewResult> {
    const paymentCents = parsePositiveCents(input.paymentAmount, "paymentAmount");
    const { cashTendered, changeReturned } = computeCashTenderedAndChange(
      paymentCents,
      input.cashTendered
    );

    const customer = await findCustomerSnapshotById(client, input.customerId);
    if (!customer) {
      throw new NotFoundError("Customer not found.", "CUSTOMER_NOT_FOUND");
    }

    const previewInvoices: AllocationPreviewInvoice[] = [];
    const plannedAllocations: PlannedAllocationItem[] = [];

    if (input.allocationMode === "FIFO") {
      const eligible = await findEligibleFifoInvoices(client, input.customerId);
      let remainingCents = paymentCents;
      let totalEligibleCents = 0n;

      for (const inv of eligible) {
        const balCents = decimalToCents(inv.balanceDue);
        if (balCents <= 0n) {
          continue;
        }
        totalEligibleCents += balCents;
        if (remainingCents <= 0n) {
          continue;
        }

        const allocCents = remainingCents < balCents ? remainingCents : balCents;
        remainingCents -= allocCents;

        if (plannedAllocations.length >= MAX_ALLOCATIONS_PER_BATCH) {
          throw new ValidationError(
            `Collection exceeds maximum ${MAX_ALLOCATIONS_PER_BATCH} invoices per batch. Split into smaller collections or use Manual allocation.`,
            "MAX_BATCH_INVOICES_EXCEEDED"
          );
        }

        plannedAllocations.push({
          invoiceId: inv.invoiceId,
          amount: centsToDecimal(allocCents),
          expectedBalanceDue: inv.balanceDue,
        });
        previewInvoices.push({
          invoiceId: inv.invoiceId,
          invoiceNumber: inv.invoiceNumber,
          issuedAt: inv.issuedAt,
          effectiveGrandTotal: inv.effectiveGrandTotal,
          balanceDue: inv.balanceDue,
          allocatedAmount: centsToDecimal(allocCents),
          remainingBalanceAfter: centsToDecimal(balCents - allocCents),
        });
      }

      if (remainingCents > 0n) {
        throw new ValidationError(
          `Payment amount (${centsToDecimal(paymentCents)}) exceeds total collectible customer balance (${centsToDecimal(totalEligibleCents)}).`,
          "PAYMENT_EXCEEDS_CUSTOMER_BALANCE"
        );
      }
    } else if (input.allocationMode === "SINGLE") {
      let targetInvoiceId = input.singleInvoiceId;
      if (
        targetInvoiceId === undefined &&
        input.manualAllocations &&
        input.manualAllocations.length === 1
      ) {
        targetInvoiceId = input.manualAllocations[0].invoiceId;
      }
      if (!targetInvoiceId || !Number.isInteger(targetInvoiceId) || targetInvoiceId <= 0) {
        throw new ValidationError(
          "SINGLE mode requires a valid singleInvoiceId.",
          "VALIDATION_ERROR"
        );
      }

      const lockedMap = readOnly
        ? await findInvoicesByIdsReadOnly(client, [targetInvoiceId])
        : await lockInvoicesByIdsAsc(client, [targetInvoiceId]);
      const inv = lockedMap.get(targetInvoiceId);
      if (!inv || inv.customerId !== input.customerId) {
        throw new ValidationError(
          "Selected invoice does not belong to this customer.",
          "CROSS_CUSTOMER_ALLOCATION"
        );
      }
      if (inv.status !== "ISSUED") {
        throw new ValidationError(
          `Invoice ${inv.invoiceNumber} is ${inv.status} and cannot accept cash payments.`,
          "INVOICE_NOT_ISSUED"
        );
      }
      const balCents = decimalToCents(inv.balanceDue);
      if (balCents <= 0n || paymentCents > balCents) {
        throw new ValidationError(
          `Payment amount (${centsToDecimal(paymentCents)}) exceeds invoice ${inv.invoiceNumber} balance due (${inv.balanceDue}).`,
          "PAYMENT_EXCEEDS_INVOICE_BALANCE"
        );
      }

      plannedAllocations.push({
        invoiceId: inv.invoiceId,
        amount: centsToDecimal(paymentCents),
        expectedBalanceDue: inv.balanceDue,
      });
      previewInvoices.push({
        invoiceId: inv.invoiceId,
        invoiceNumber: inv.invoiceNumber,
        issuedAt: inv.issuedAt,
        effectiveGrandTotal: inv.effectiveGrandTotal,
        balanceDue: inv.balanceDue,
        allocatedAmount: centsToDecimal(paymentCents),
        remainingBalanceAfter: centsToDecimal(balCents - paymentCents),
      });
    } else {
      // MANUAL mode
      const items = input.manualAllocations ?? [];
      if (items.length < 1 || items.length > MAX_ALLOCATIONS_PER_BATCH) {
        throw new ValidationError(
          `Manual allocation must include between 1 and ${MAX_ALLOCATIONS_PER_BATCH} invoices.`,
          "VALIDATION_ERROR"
        );
      }

      const seenIds = new Set<number>();
      let sumCents = 0n;
      for (const item of items) {
        if (!Number.isInteger(item.invoiceId) || item.invoiceId <= 0) {
          throw new ValidationError("Invalid invoiceId in manualAllocations.", "VALIDATION_ERROR");
        }
        if (seenIds.has(item.invoiceId)) {
          throw new ValidationError(
            `Duplicate invoiceId ${item.invoiceId} in manualAllocations.`,
            "DUPLICATE_ALLOCATION_INVOICE"
          );
        }
        seenIds.add(item.invoiceId);
        sumCents += parsePositiveCents(item.amount, "allocation.amount");
      }

      if (sumCents !== paymentCents) {
        throw new ValidationError(
          `Sum of manual allocations (${centsToDecimal(sumCents)}) must equal paymentAmount (${centsToDecimal(paymentCents)}).`,
          "ALLOCATION_SUM_MISMATCH"
        );
      }

      const lockedMap = readOnly
        ? await findInvoicesByIdsReadOnly(client, [...seenIds])
        : await lockInvoicesByIdsAsc(client, [...seenIds]);
      for (const item of items) {
        const inv = lockedMap.get(item.invoiceId);
        if (!inv || inv.customerId !== input.customerId) {
          throw new ValidationError(
            `Invoice ${item.invoiceId} does not belong to customer ${input.customerId}.`,
            "CROSS_CUSTOMER_ALLOCATION"
          );
        }
        if (inv.status !== "ISSUED") {
          throw new ValidationError(
            `Invoice ${inv.invoiceNumber} is ${inv.status} and cannot accept cash payments.`,
            "INVOICE_NOT_ISSUED"
          );
        }
        const allocCents = parsePositiveCents(item.amount, "allocation.amount");
        const balCents = decimalToCents(inv.balanceDue);
        if (balCents <= 0n || allocCents > balCents) {
          throw new ValidationError(
            `Allocated amount (${centsToDecimal(allocCents)}) exceeds invoice ${inv.invoiceNumber} balance due (${inv.balanceDue}).`,
            "PAYMENT_EXCEEDS_INVOICE_BALANCE"
          );
        }

        plannedAllocations.push({
          invoiceId: inv.invoiceId,
          amount: centsToDecimal(allocCents),
          expectedBalanceDue: inv.balanceDue,
        });
        previewInvoices.push({
          invoiceId: inv.invoiceId,
          invoiceNumber: inv.invoiceNumber,
          issuedAt: inv.issuedAt,
          effectiveGrandTotal: inv.effectiveGrandTotal,
          balanceDue: inv.balanceDue,
          allocatedAmount: centsToDecimal(allocCents),
          remainingBalanceAfter: centsToDecimal(balCents - allocCents),
        });
      }
    }

    const formattedPaymentAmount = centsToDecimal(paymentCents);
    const canonicalRequestHash = computeCanonicalRequestHash({
      customerId: input.customerId,
      allocationMode: input.allocationMode,
      paymentAmount: formattedPaymentAmount,
      cashTendered,
      plannedAllocations,
    });

    return {
      customerId: input.customerId,
      allocationMode: input.allocationMode,
      paymentAmount: formattedPaymentAmount,
      cashTendered,
      changeReturned,
      allocations: plannedAllocations,
      invoices: previewInvoices,
      canonicalRequestHash,
    };
  }

  async previewAllocation(
    input: PreviewPaymentIntentInput
  ): Promise<AllocationPreviewResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      const preview = await this.computeAllocationPreviewInTx(client, input, true);
      await client.query("COMMIT");
      return preview;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async createOrRecoverIntent(
    input: CreatePaymentIntentInput,
    actor: IntentActorContext
  ): Promise<{ intent: PaymentIntentDto; recovered: boolean }> {
    const semanticHash = computeSemanticCreationHash(input);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      // Customer coordination lock prevents concurrent create/confirm race
      const customer = await lockCustomerForCollection(client, input.customerId);
      if (!customer) {
        throw new NotFoundError("Customer not found.", "CUSTOMER_NOT_FOUND");
      }

      const existing = await findPaymentIntentByClientKey(
        client,
        input.clientIntentKey
      );
      if (existing) {
        if (
          existing.created_by_user_id !== actor.userId ||
          Number(existing.customer_id) !== input.customerId
        ) {
          throw new ConflictError(
            "clientIntentKey is already associated with a different customer or user.",
            "CLIENT_INTENT_KEY_CONFLICT"
          );
        }

        if (existing.initial_request_hash === null) {
          throw new ConflictError(
            "Historical payment intent lacks a creation fingerprint and cannot be replayed via creation.",
            "UNPROVABLE_HISTORICAL_REPLAY"
          );
        }

        if (existing.initial_request_hash !== semanticHash) {
          throw new ConflictError(
            "clientIntentKey is already associated with a different semantic payment request.",
            "CLIENT_INTENT_KEY_CONFLICT"
          );
        }

        await client.query("COMMIT");
        return {
          intent: mapIntentRowToDto(existing),
          recovered: true,
        };
      }

      const preview = await this.computeAllocationPreviewInTx(client, input);
      let inserted;
      try {
        inserted = await insertPaymentIntentDraft(client, {
          clientIntentKey: input.clientIntentKey,
          customerId: input.customerId,
          createdByUserId: actor.userId,
          allocationMode: preview.allocationMode,
          paymentAmount: preview.paymentAmount,
          cashTendered: preview.cashTendered,
          plannedAllocations: preview.allocations,
          initialRequestHash: semanticHash,
          requestHash: preview.canonicalRequestHash,
        });
      } catch (insertErr) {
        if (!isPgErrorCode(insertErr, "23505")) {
          throw insertErr;
        }
        await client.query("ROLLBACK");
        await client.query("BEGIN");
        const raced = await findPaymentIntentByClientKey(client, input.clientIntentKey);
        if (!raced) {
          throw insertErr;
        }
        if (
          raced.created_by_user_id !== actor.userId ||
          Number(raced.customer_id) !== input.customerId ||
          raced.initial_request_hash === null ||
          raced.initial_request_hash !== semanticHash
        ) {
          throw new ConflictError(
            "clientIntentKey is already associated with a different request or actor.",
            "CLIENT_INTENT_KEY_CONFLICT"
          );
        }
        await client.query("COMMIT");
        return {
          intent: mapIntentRowToDto(raced),
          recovered: true,
        };
      }

      await insertIntentAuditLog(client, {
        userId: actor.userId,
        action: "PAYMENT_INTENT_CREATED",
        entityId: inserted.id,
        details: {
          customerId: input.customerId,
          allocationMode: preview.allocationMode,
          paymentAmount: preview.paymentAmount,
          allocationCount: preview.allocations.length,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      return {
        intent: mapIntentRowToDto(inserted),
        recovered: false,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async updateDraftOrConfirmReady(
    intentId: string,
    input: UpdatePaymentIntentInput,
    actor: IntentActorContext
  ): Promise<{
    intent: PaymentIntentDto;
    otherCashierReadyWarning: {
      hasOtherCashierReadyIntent: boolean;
      count: number;
      oldestReadyAt: string | null;
    };
  }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const current = await lockPaymentIntentById(client, intentId);
      if (!current) {
        throw new NotFoundError("Payment intent not found.", "INTENT_NOT_FOUND");
      }

      if (actor.role !== "OWNER" && current.created_by_user_id !== actor.userId) {
        throw new ForbiddenError(
          "You are not authorized to modify another user's payment intent.",
          "FORBIDDEN"
        );
      }

      if (current.status !== "DRAFT") {
        throw new ConflictError(
          `Cannot modify payment intent in ${current.status} status.`,
          "INTENT_NOT_DRAFT"
        );
      }

      if (Date.now() >= Date.parse(current.expires_at)) {
        throw new ConflictError(
          "Payment intent draft has expired (24h limit). Cancel and create a new intent.",
          "INTENT_EXPIRED"
        );
      }

      if (Number(current.revision) !== input.expectedRevision) {
        throw new ConflictError(
          `Draft revision conflict (expected ${current.revision}, got ${input.expectedRevision}). Reload intent and retry.`,
          "STALE_DRAFT_REVISION"
        );
      }

      const customerId = Number(current.customer_id);
      await lockCustomerForCollection(client, customerId);

      const otherReady = await countOtherCashierReadyIntents(
        client,
        customerId,
        actor.userId
      );
      if (
        input.confirmReady &&
        otherReady.count > 0 &&
        !input.acknowledgeConcurrentReadyIntent
      ) {
        throw new ConflictError(
          "Another cashier has an unresolved READY payment intent for this customer. Acknowledge warning before confirming.",
          "CONCURRENT_READY_INTENT_WARNING"
        );
      }

      const nextMode = input.allocationMode ?? current.allocation_mode;
      const nextAmount = input.paymentAmount ?? current.payment_amount;
      const nextCashTendered =
        input.cashTendered !== undefined ? input.cashTendered : current.cash_tendered;

      const previewInput: PreviewPaymentIntentInput = {
        customerId,
        allocationMode: nextMode,
        paymentAmount: nextAmount,
        cashTendered: nextCashTendered,
        manualAllocations:
          input.manualAllocations ??
          (nextMode === "MANUAL"
            ? current.planned_allocations.map((a) => ({
                invoiceId: a.invoiceId,
                amount: a.amount,
              }))
            : undefined),
        singleInvoiceId:
          input.singleInvoiceId ??
          (nextMode === "SINGLE" && current.planned_allocations[0]
            ? current.planned_allocations[0].invoiceId
            : undefined),
      };

      const preview = await this.computeAllocationPreviewInTx(client, previewInput);
      const nextStatus: "DRAFT" | "READY" = input.confirmReady ? "READY" : "DRAFT";

      const updated = await updatePaymentIntentDraftOrConfirm(client, {
        intentId: current.id,
        nextRevision: Number(current.revision) + 1,
        nextStatus,
        allocationMode: preview.allocationMode,
        paymentAmount: preview.paymentAmount,
        cashTendered: preview.cashTendered,
        plannedAllocations: preview.allocations,
        requestHash: preview.canonicalRequestHash,
      });

      await insertIntentAuditLog(client, {
        userId: actor.userId,
        action:
          nextStatus === "READY"
            ? "PAYMENT_INTENT_CONFIRMED_READY"
            : "PAYMENT_INTENT_DRAFT_UPDATED",
        entityId: updated.id,
        details: {
          revision: updated.revision,
          allocationMode: updated.allocation_mode,
          paymentAmount: updated.payment_amount,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      return {
        intent: mapIntentRowToDto(updated),
        otherCashierReadyWarning: {
          hasOtherCashierReadyIntent: otherReady.count > 0,
          count: otherReady.count,
          oldestReadyAt: otherReady.oldestReadyAt,
        },
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async submitReadyIntent(
    intentId: string,
    input: SubmitPaymentIntentInput,
    actor: IntentActorContext
  ): Promise<{
    replayed: boolean;
    intent: PaymentIntentDto;
    receipt: CombinedCollectionReceiptDto;
  }> {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");

        const intent = await lockPaymentIntentById(client, intentId);
        if (!intent) {
          throw new NotFoundError("Payment intent not found.", "INTENT_NOT_FOUND");
        }

        if (actor.role !== "OWNER" && intent.created_by_user_id !== actor.userId) {
          throw new ForbiddenError(
            "You are not authorized to submit another user's payment intent.",
            "FORBIDDEN"
          );
        }

        if (intent.status === "COMMITTED") {
          if (intent.request_hash !== input.requestHash) {
            throw new ConflictError(
              "Submitted requestHash does not match committed intent payload.",
              "REQUEST_HASH_MISMATCH"
            );
          }
          if (intent.committed_batch_id === null) {
            throw new ConflictError(
              "Committed intent is missing collection batch linkage.",
              "INTERNAL_INCONSISTENCY"
            );
          }
          await client.query("COMMIT");
          const receipt = await findCombinedCollectionReceiptById(
            client,
            Number(intent.committed_batch_id)
          );
          if (!receipt) {
            throw new NotFoundError(
              "Collection receipt not found for committed intent.",
              "RECEIPT_NOT_FOUND"
            );
          }
          return {
            replayed: true,
            intent: mapIntentRowToDto(intent),
            receipt,
          };
        }

        if (intent.status === "CANCELLED") {
          throw new ConflictError(
            "Cannot submit a cancelled payment intent.",
            "INTENT_CANCELLED"
          );
        }

        if (intent.status !== "READY") {
          throw new ConflictError(
            "Payment intent must be confirmed as READY before submission.",
            "INTENT_NOT_READY"
          );
        }

        if (intent.request_hash !== input.requestHash) {
          throw new ConflictError(
            "Submitted requestHash does not match confirmed READY payload.",
            "REQUEST_HASH_MISMATCH"
          );
        }

        const customerId = Number(intent.customer_id);
        const customer = await lockCustomerForCollection(client, customerId);
        if (!customer) {
          throw new NotFoundError("Customer not found.", "CUSTOMER_NOT_FOUND");
        }

        // Option B physical cash receiver attribution
        const isCrossUserRecovery = intent.created_by_user_id !== actor.userId;
        let cashReceiverUserId = actor.userId;
        let cashReceiverName = actor.fullName;
        let receiverConfirmationReason: string | null = null;

        if (isCrossUserRecovery) {
          if (!input.cashReceiverUserId) {
            throw new ValidationError(
              "Owner recovery of another cashier's intent requires explicit physical cash receiver confirmation.",
              "CASH_RECEIVER_REQUIRED"
            );
          }
          if (
            input.cashReceiverUserId !== actor.userId &&
            input.cashReceiverUserId !== intent.created_by_user_id
          ) {
            throw new ForbiddenError(
              "Physical cash receiver must be either the submitting Owner or the originating Cashier.",
              "INVALID_CASH_RECEIVER"
            );
          }
          const trimmedConfReason = input.receiverConfirmationReason?.trim() ?? "";
          if (trimmedConfReason.length < 5) {
            throw new ValidationError(
              "Cross-user recovery requires a receiver confirmation reason of at least 5 characters.",
              "RECEIVER_CONFIRMATION_REASON_REQUIRED"
            );
          }
          const receiver = await findUserSnapshotById(client, input.cashReceiverUserId);
          if (!receiver) {
            throw new NotFoundError("Attributed cash receiver user not found.", "USER_NOT_FOUND");
          }
          cashReceiverUserId = receiver.id;
          cashReceiverName = receiver.fullName;
          receiverConfirmationReason = trimmedConfReason;
        }

        const invoiceIds = intent.planned_allocations.map((a) => a.invoiceId);
        const lockedInvoices = await lockInvoicesByIdsAsc(client, invoiceIds);

        // Verify exact authoritative balances match confirmed snapshot
        let isStale = false;
        const staleReasons: string[] = [];

        if (intent.allocation_mode === "FIFO") {
          const eligibleFifo = await findEligibleFifoInvoices(client, customerId);
          const allFifoIds = [...new Set([...invoiceIds, ...eligibleFifo.map((e) => e.invoiceId)])];
          const reLockedFifo = await lockInvoicesByIdsAsc(client, allFifoIds);
          let remainingCents = decimalToCents(intent.payment_amount);
          const recomputed: PlannedAllocationItem[] = [];
          for (const inv of eligibleFifo) {
            if (remainingCents <= 0n) break;
            const lockedInv = reLockedFifo.get(inv.invoiceId);
            if (!lockedInv || lockedInv.status !== "ISSUED") continue;
            const balCents = decimalToCents(lockedInv.balanceDue);
            if (balCents <= 0n) continue;
            const allocCents = remainingCents < balCents ? remainingCents : balCents;
            remainingCents -= allocCents;
            recomputed.push({
              invoiceId: lockedInv.invoiceId,
              amount: centsToDecimal(allocCents),
              expectedBalanceDue: lockedInv.balanceDue,
            });
          }
          const sameFifo =
            remainingCents === 0n &&
            recomputed.length === intent.planned_allocations.length &&
            recomputed.every((r, idx) => {
              const p = intent.planned_allocations[idx];
              return (
                p &&
                r.invoiceId === p.invoiceId &&
                r.amount === p.amount &&
                r.expectedBalanceDue === p.expectedBalanceDue
              );
            });
          if (!sameFifo) {
            isStale = true;
            staleReasons.push("FIFO eligible invoices or outstanding balances have changed.");
          }
        }

        for (const alloc of intent.planned_allocations) {
          const inv = lockedInvoices.get(alloc.invoiceId);
          if (!inv || inv.customerId !== customerId) {
            isStale = true;
            staleReasons.push(`Invoice ${alloc.invoiceId} missing or customer changed.`);
            continue;
          }
          if (inv.status !== "ISSUED") {
            isStale = true;
            staleReasons.push(`Invoice ${inv.invoiceNumber} is now ${inv.status}.`);
            continue;
          }
          if (
            decimalToCents(inv.balanceDue) !== decimalToCents(alloc.expectedBalanceDue) ||
            decimalToCents(alloc.amount) > decimalToCents(inv.balanceDue)
          ) {
            isStale = true;
            staleReasons.push(
              `Invoice ${inv.invoiceNumber} balance changed from ${alloc.expectedBalanceDue} to ${inv.balanceDue}.`
            );
          }
        }

        if (isStale) {
          throw new ConflictError(
            `Confirmed allocation preview is stale: ${staleReasons.join(" ")}`,
            "STALE_PREVIEW"
          );
        }

        const totalAppliedCents = decimalToCents(intent.payment_amount);
        const { cashTendered, changeReturned } = computeCashTenderedAndChange(
          totalAppliedCents,
          intent.cash_tendered
        );

        const batch = await insertCollectionBatch(client, {
          paymentIntentId: intent.id,
          customerId,
          customerNameSnapshot: customer.fullName,
          customerPhoneSnapshot: customer.phone,
          allocationMode: intent.allocation_mode,
          totalAppliedAmount: intent.payment_amount,
          cashTendered,
          changeReturned,
          cashierUserId: cashReceiverUserId,
          submittedByUserId: actor.userId,
          receiverConfirmationReason,
          receivedByNameSnapshot: cashReceiverName,
          idempotencyKey: `col:${intent.id}`,
          notes: input.notes?.trim() ? input.notes.trim() : null,
        });

        for (const alloc of intent.planned_allocations) {
          const inv = lockedInvoices.get(alloc.invoiceId) as EligibleInvoiceBalanceRow;
          const prevBalCents = decimalToCents(inv.balanceDue);
          const allocCents = decimalToCents(alloc.amount);
          const resBalCents = prevBalCents - allocCents;

          await insertCashPayment(client, {
            invoiceId: alloc.invoiceId,
            cashierUserId: cashReceiverUserId,
            amount: alloc.amount,
            idempotencyKey: buildChildPaymentIdempotencyKey(intent.id, alloc.invoiceId),
            notes: input.notes?.trim() ? input.notes.trim() : null,
            cashTendered: null,
            changeReturned: null,
            previousBalanceSnapshot: centsToDecimal(prevBalCents),
            resultingBalanceSnapshot: centsToDecimal(resBalCents),
            effectiveInvoiceLiabilitySnapshot: inv.effectiveGrandTotal,
            receivedByNameSnapshot: cashReceiverName,
            snapshotVersion: 1,
            collectionBatchId: batch.id,
          });
        }

        const committedIntent = await markPaymentIntentCommitted(client, {
          intentId: intent.id,
          committedBatchId: batch.id,
        });

        await insertIntentAuditLog(client, {
          userId: actor.userId,
          action: isCrossUserRecovery
            ? "PAYMENT_INTENT_OWNER_RECOVERY"
            : "PAYMENT_INTENT_COMMITTED",
          entityId: intent.id,
          details: {
            collectionBatchId: batch.id,
            collectionNumber: batch.collectionNumber,
            totalAppliedAmount: intent.payment_amount,
            allocationCount: intent.planned_allocations.length,
            createdByUserId: intent.created_by_user_id,
            submittedByUserId: actor.userId,
            cashReceiverUserId,
            receiverConfirmationReason,
          },
          ipAddress: actor.ipAddress,
        });

        await client.query("COMMIT");

        const receipt = await findCombinedCollectionReceiptById(client, batch.id);
        if (!receipt) {
          throw new NotFoundError(
            "Collection receipt not found after commit.",
            "RECEIPT_NOT_FOUND"
          );
        }

        return {
          replayed: false,
          intent: mapIntentRowToDto(committedIntent),
          receipt,
        };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        // Bounded retry ONLY on transient deadlock before commit, preserving exact intentId
        if (isPgErrorCode(err, "40P01") && attempt < maxAttempts) {
          continue;
        }
        throw err;
      } finally {
        client.release();
      }
    }

    throw new ConflictError(
      "Collection could not be committed due to concurrent lock contention. Please retry.",
      "CONCURRENT_LOCK_CONTENTION"
    );
  }

  async supersedeStaleReadyIntent(
    intentId: string,
    input: SupersedePaymentIntentInput,
    actor: IntentActorContext
  ): Promise<{
    cancelledIntent: PaymentIntentDto;
    replacementIntent: PaymentIntentDto;
  }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const original = await lockPaymentIntentById(client, intentId);
      if (!original) {
        throw new NotFoundError("Payment intent not found.", "INTENT_NOT_FOUND");
      }

      if (actor.role !== "OWNER" && original.created_by_user_id !== actor.userId) {
        throw new ForbiddenError(
          "You are not authorized to supersede another user's payment intent.",
          "FORBIDDEN"
        );
      }

      if (
        original.status === "CANCELLED" &&
        original.superseded_by_intent_id !== null
      ) {
        const existingSuccessor = await findPaymentIntentById(
          client,
          original.superseded_by_intent_id
        );
        if (
          existingSuccessor &&
          existingSuccessor.client_intent_key === input.clientIntentKey
        ) {
          await client.query("COMMIT");
          return {
            cancelledIntent: mapIntentRowToDto(original),
            replacementIntent: mapIntentRowToDto(existingSuccessor),
          };
        }
      }

      if (original.status !== "READY") {
        throw new ConflictError(
          `Only READY intents can be superseded (current status: ${original.status}).`,
          "INTENT_NOT_READY"
        );
      }

      const existingByKey = await findPaymentIntentByClientKey(
        client,
        input.clientIntentKey
      );
      if (existingByKey) {
        throw new ConflictError(
          "Replacement clientIntentKey already exists.",
          "CLIENT_INTENT_KEY_CONFLICT"
        );
      }

      const customerId = Number(original.customer_id);
      await lockCustomerForCollection(client, customerId);

      // Verify original READY intent is genuinely stale before allowing supersede
      const lockedOriginalInvoices = await lockInvoicesByIdsAsc(
        client,
        original.planned_allocations.map((a) => a.invoiceId)
      );
      let isStale = false;
      for (const alloc of original.planned_allocations) {
        const inv = lockedOriginalInvoices.get(alloc.invoiceId);
        if (
          !inv ||
          inv.customerId !== customerId ||
          inv.status !== "ISSUED" ||
          decimalToCents(inv.balanceDue) !== decimalToCents(alloc.expectedBalanceDue) ||
          decimalToCents(alloc.amount) > decimalToCents(inv.balanceDue)
        ) {
          isStale = true;
          break;
        }
      }
      if (!isStale) {
        throw new ConflictError(
          "Original READY intent is still valid and cannot be superseded as stale.",
          "INTENT_NOT_STALE"
        );
      }

      const nextMode = input.allocationMode ?? original.allocation_mode;
      const preview = await this.computeAllocationPreviewInTx(client, {
        customerId,
        allocationMode: nextMode,
        paymentAmount: original.payment_amount,
        cashTendered: original.cash_tendered,
        manualAllocations: input.manualAllocations,
        singleInvoiceId: input.singleInvoiceId,
      });

      const successorSemanticHash = computeSemanticCreationHash({
        customerId,
        allocationMode: nextMode,
        paymentAmount: original.payment_amount,
        cashTendered: original.cash_tendered,
        singleInvoiceId: input.singleInvoiceId,
        manualAllocations: input.manualAllocations,
      });

      const createdDraft = await insertPaymentIntentDraft(client, {
        clientIntentKey: input.clientIntentKey,
        customerId,
        createdByUserId: original.created_by_user_id,
        allocationMode: preview.allocationMode,
        paymentAmount: preview.paymentAmount,
        cashTendered: preview.cashTendered,
        plannedAllocations: preview.allocations,
        initialRequestHash: successorSemanticHash,
        requestHash: preview.canonicalRequestHash,
      });

      // Migration 025 Section 8A requires a confirmed READY successor.
      const successor = await updatePaymentIntentDraftOrConfirm(client, {
        intentId: createdDraft.id,
        nextRevision: 2,
        nextStatus: "READY",
        allocationMode: preview.allocationMode,
        paymentAmount: preview.paymentAmount,
        cashTendered: preview.cashTendered,
        plannedAllocations: preview.allocations,
        requestHash: preview.canonicalRequestHash,
      });

      const cancelledOriginal = await cancelPaymentIntentRow(client, {
        intentId: original.id,
        cancelledByUserId: actor.userId,
        reason: "STALE_PREVIEW_SUPERSEDED",
        cashReconciliationDecision: null,
        supersededByIntentId: successor.id,
      });

      await insertIntentAuditLog(client, {
        userId: actor.userId,
        action: "PAYMENT_INTENT_SUPERSEDED",
        entityId: original.id,
        details: {
          supersededByIntentId: successor.id,
          successorStatus: successor.status,
          paymentAmount: original.payment_amount,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      return {
        cancelledIntent: mapIntentRowToDto(cancelledOriginal),
        replacementIntent: mapIntentRowToDto(successor),
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async cancelIntent(
    intentId: string,
    input: CancelPaymentIntentInput,
    actor: IntentActorContext
  ): Promise<PaymentIntentDto> {
    const trimmedReason = input.reason.trim();
    if (trimmedReason.length < 5) {
      throw new ValidationError(
        "Cancellation reason must be at least 5 characters.",
        "VALIDATION_ERROR"
      );
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const intent = await lockPaymentIntentById(client, intentId);
      if (!intent) {
        throw new NotFoundError("Payment intent not found.", "INTENT_NOT_FOUND");
      }

      if (intent.status === "COMMITTED" || intent.status === "CANCELLED") {
        throw new ConflictError(
          `Cannot cancel payment intent in terminal status ${intent.status}.`,
          "INTENT_TERMINAL"
        );
      }

      if (intent.status === "DRAFT") {
        if (actor.role !== "OWNER" && intent.created_by_user_id !== actor.userId) {
          throw new ForbiddenError(
            "Cashiers may only cancel their own DRAFT payment intents.",
            "FORBIDDEN"
          );
        }
        if (input.cashReconciliationDecision) {
          throw new ValidationError(
            "cashReconciliationDecision applies only to READY intent cancellations.",
            "VALIDATION_ERROR"
          );
        }

        const cancelled = await cancelPaymentIntentRow(client, {
          intentId: intent.id,
          cancelledByUserId: actor.userId,
          reason: trimmedReason,
          cashReconciliationDecision: null,
        });

        await insertIntentAuditLog(client, {
          userId: actor.userId,
          action: "PAYMENT_INTENT_DRAFT_CANCELLED",
          entityId: intent.id,
          details: { reason: trimmedReason },
          ipAddress: actor.ipAddress,
        });

        await client.query("COMMIT");
        return mapIntentRowToDto(cancelled);
      }

      // intent.status === "READY"
      if (actor.role !== "OWNER") {
        throw new ForbiddenError(
          "Only an OWNER may cancel a READY payment intent.",
          "OWNER_REQUIRED"
        );
      }

      if (
        input.cashReconciliationDecision !== "NOT_COLLECTED" &&
        input.cashReconciliationDecision !== "RETURNED_TO_CUSTOMER"
      ) {
        throw new ValidationError(
          "READY intent cancellation requires cashReconciliationDecision ('NOT_COLLECTED' or 'RETURNED_TO_CUSTOMER').",
          "CASH_DECISION_REQUIRED"
        );
      }

      const cancelled = await cancelPaymentIntentRow(client, {
        intentId: intent.id,
        cancelledByUserId: actor.userId,
        reason: trimmedReason,
        cashReconciliationDecision: input.cashReconciliationDecision,
      });

      await insertIntentAuditLog(client, {
        userId: actor.userId,
        action: "PAYMENT_INTENT_READY_CANCELLED_BY_OWNER",
        entityId: intent.id,
        details: {
          reason: trimmedReason,
          cashReconciliationDecision: input.cashReconciliationDecision,
          createdByUserId: intent.created_by_user_id,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      return mapIntentRowToDto(cancelled);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async getIntentById(
    intentId: string,
    actor: IntentActorContext
  ): Promise<PaymentIntentDto> {
    const row = await findPaymentIntentById(this.pool, intentId);
    if (!row) {
      throw new NotFoundError("Payment intent not found.", "INTENT_NOT_FOUND");
    }
    if (actor.role !== "OWNER" && row.created_by_user_id !== actor.userId) {
      throw new ForbiddenError(
        "You are not authorized to view another user's payment intent.",
        "FORBIDDEN"
      );
    }
    return mapIntentRowToDto(row);
  }

  async getUnresolvedIntents(
    actor: IntentActorContext,
    customerId?: number
  ): Promise<UnresolvedIntentsResponseDto> {
    const result = await findUnresolvedIntents(this.pool, {
      actorUserId: actor.userId,
      isOwner: actor.role === "OWNER",
      customerId,
    });

    const nowMs = Date.now();
    return {
      intents: result.rows.map((r) => mapIntentRowToDto(r, nowMs)),
      otherCashierReadyWarning: {
        hasOtherCashierReadyIntent: result.otherCashierReadyCount > 0,
        count: result.otherCashierReadyCount,
        oldestReadyAt: result.otherCashierOldestReadyAt,
      },
    };
  }

  async getRecentCommittedIntents(
    actor: IntentActorContext,
    customerId?: number
  ): Promise<PaymentIntentDto[]> {
    const rows = await findRecentCommittedIntents(this.pool, {
      actorUserId: actor.userId,
      isOwner: actor.role === "OWNER",
      customerId,
    });
    const nowMs = Date.now();
    return rows.map((r) => mapIntentRowToDto(r, nowMs));
  }

  async getCombinedCollectionReceipt(
    batchId: number
  ): Promise<CombinedCollectionReceiptDto> {
    const receipt = await findCombinedCollectionReceiptById(this.pool, batchId);
    if (!receipt) {
      throw new NotFoundError(
        "Collection batch receipt not found.",
        "COLLECTION_NOT_FOUND"
      );
    }
    return receipt;
  }
}
