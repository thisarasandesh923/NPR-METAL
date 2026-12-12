import { createHash } from "node:crypto";
import type { Pool } from "pg";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../errors/appError.js";
import { formatScaledDecimal, parseScaledDecimal } from "../../utils/money.js";
import { insertAuthAuditLog } from "../auth/auth.repository.js";
import {
  acquireIdempotencyLock,
  deleteExpiredIdempotencyRecord,
  findIdempotencyRecord,
  findInvoiceDetailById,
  insertIdempotencyRecord,
} from "../invoices/invoices.repository.js";
import type {
  InvoiceDetailDto,
  InvoicePaymentAdjustmentDto,
  InvoicePaymentDto,
} from "../invoices/invoices.types.js";
import {
  findActiveStaffActorById,
  findExistingPaymentByIdempotencyKey,
  findPaymentAdjustmentByIdempotencyKey,
  findPaymentReceiptById,
  findPaymentRecoveryStatusByIdempotencyKey,
  findUserFullNameById,
  insertCashPayment,
  insertPaymentAdjustment,
  lockInvoicePaymentBounds,
  lockPaymentForAdjustment,
  type PaymentReceiptDto,
  type PaymentRecoveryStatusResult,
} from "./payments.repository.js";
import type {
  AdjustPaymentInput,
  RecordPaymentInput,
} from "./payments.types.js";

function computeAdjustmentRequestHash(
  actorUserId: string,
  input: AdjustPaymentInput,
  normalizedAmount: string
): string {
  const canonical = {
    actorUserId,
    paymentId: input.paymentId,
    adjustmentType: input.adjustmentType,
    amount: normalizedAmount,
    reason: input.reason.trim(),
    performedByUserId: input.performedByUserId ?? actorUserId,
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function computePaymentRequestHash(
  actorUserId: string,
  input: RecordPaymentInput
): string {
  const canonical = {
    actorUserId,
    invoiceId: input.invoiceId,
    amount: String(input.amount).trim(),
    notes: input.notes?.trim() ?? null,
    ...(input.cashTendered !== undefined
      ? { cashTendered: String(input.cashTendered).trim() }
      : {}),
  };

  return createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");
}

function parsePositivePaymentCents(raw: string | number): bigint {
  let cents: bigint;
  try {
    cents = parseScaledDecimal(raw, 2, "Payment amount");
  } catch (err) {
    throw new ValidationError(
      err instanceof Error ? err.message : "Invalid payment amount."
    );
  }
  if (cents <= 0n || cents > 9_999_999_999_99n) {
    throw new ValidationError(
      "Payment amount must be greater than Rs. 0.00."
    );
  }
  return cents;
}

function calculateCashChange(
  paymentAmount: string | number,
  cashTendered?: string | number
): {
  cashTendered: string | null;
  changeReturned: string | null;
} {
  // Keep legacy payment requests compatible.
  if (cashTendered === undefined) {
    return {
      cashTendered: null,
      changeReturned: null,
    };
  }

  let tenderedCents: bigint;

  try {
    tenderedCents = parseScaledDecimal(
      cashTendered,
      2,
      "Cash tendered"
    );
  } catch (error) {
    throw new ValidationError(
      error instanceof Error
        ? error.message
        : "Invalid cash tendered amount."
    );
  }

  const paymentCents = parsePositivePaymentCents(paymentAmount);

  if (tenderedCents < paymentCents) {
    throw new ValidationError(
      "Cash tendered cannot be less than the payment amount."
    );
  }

  if (tenderedCents > 999999999999n) {
    throw new ValidationError(
      "Cash tendered exceeds the maximum allowed amount."
    );
  }

  return {
    cashTendered: formatScaledDecimal(tenderedCents, 2),
    changeReturned: formatScaledDecimal(
      tenderedCents - paymentCents,
      2
    ),
  };
}

export class PaymentsService {
  constructor(private readonly pool: Pool) {}

  async recordCashPayment(
    input: RecordPaymentInput,
    actor: { userId: string; ipAddress: string }
  ): Promise<{
    payment: InvoicePaymentDto;
    invoice: InvoiceDetailDto;
    replayed: boolean;
  }> {
    const enforceDurableCutover =
      process.env.DURABLE_INTENTS_ENFORCE_CUTOVER === "true" ||
      (process.env.NODE_ENV?.trim().toLowerCase() === "production" &&
        process.env.DURABLE_INTENTS_ENFORCE_CUTOVER !== "false");
    if (enforceDurableCutover) {
      throw new ConflictError(
        "Direct legacy cash payment recording is disabled; use durable /api/payment-intents.",
        "LEGACY_WRITE_DEPRECATED_USE_INTENTS"
      );
    }

    const amountCents = parsePositivePaymentCents(input.amount);
    const cashChange = calculateCashChange(input.amount, input.cashTendered);
    const requestHash = computePaymentRequestHash(actor.userId, input);

    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      await acquireIdempotencyLock(
        client,
        "RECORD_PAYMENT",
        input.idempotencyKey
      );
      const existingIdem = await findIdempotencyRecord(
        client,
        input.idempotencyKey
      );

      if (existingIdem) {
        if (existingIdem.expires_at.getTime() <= Date.now()) {
          await deleteExpiredIdempotencyRecord(client, input.idempotencyKey);
        } else {
          if (
            existingIdem.operation_type !== "RECORD_PAYMENT" ||
            existingIdem.actor_user_id !== actor.userId ||
            existingIdem.request_hash !== requestHash
          ) {
            throw new ConflictError(
              "Idempotency key has already been used for a different payment.",
              "IDEMPOTENCY_CONFLICT"
            );
          }
          const payload = existingIdem.response_payload as {
            payment: InvoicePaymentDto;
            invoice: InvoiceDetailDto;
          };
          await client.query("COMMIT");
          inTx = false;
          return {
            payment: payload.payment,
            invoice: payload.invoice,
            replayed: true,
          };
        }
      }

      const amountFormatted = formatScaledDecimal(amountCents, 2);

      // Permanent idempotency fallback when idempotency_records expired or was evicted
      const permanentPayment = await findExistingPaymentByIdempotencyKey(
        client,
        input.idempotencyKey
      );
      if (permanentPayment) {
        const normalizedNotes = input.notes?.trim() || null;
        if (
          permanentPayment.cashierUserId !== actor.userId ||
          permanentPayment.invoiceId !== input.invoiceId ||
          permanentPayment.amount !== amountFormatted ||
          permanentPayment.cashTendered !== cashChange.cashTendered ||
          (permanentPayment.notes ?? null) !== normalizedNotes
        ) {
          throw new ConflictError(
            "Idempotency key has already been used for a different payment.",
            "IDEMPOTENCY_CONFLICT"
          );
        }

        const existingInvoice = await findInvoiceDetailById(
          client,
          permanentPayment.invoiceId
        );
        const existingPayment = existingInvoice?.payments.find(
          (p) => p.id === permanentPayment.id
        );
        if (!existingInvoice || !existingPayment) {
          throw new Error(
            "Existing payment receipt could not be loaded during idempotent replay."
          );
        }
        await client.query("COMMIT");
        inTx = false;
        return {
          payment: existingPayment,
          invoice: existingInvoice,
          replayed: true,
        };
      }

      const bounds = await lockInvoicePaymentBounds(client, input.invoiceId);
      if (!bounds) {
        throw new NotFoundError("Invoice not found.");
      }

      if (bounds.status !== "ISSUED") {
        throw new ConflictError(
          `Payments cannot be recorded on an invoice with status ${bounds.status}.`
        );
      }

      const grandTotalCents = parseScaledDecimal(
        bounds.grandTotal,
        2,
        "Grand total"
      );
      const creditedCents = parseScaledDecimal(
        bounds.creditedAmount,
        2,
        "Credited total"
      );
      const grossPaidCents = parseScaledDecimal(
        bounds.grossPaidAmount,
        2,
        "Paid total"
      );
      const adjustedCents = parseScaledDecimal(
        bounds.adjustedAmount,
        2,
        "Adjusted total"
      );

      const effectiveTotalCents = grandTotalCents - creditedCents;
      const effectivePaidCents = grossPaidCents - adjustedCents;
      const remainingCents = effectiveTotalCents - effectivePaidCents;

      if (remainingCents <= 0n) {
        throw new ConflictError(
          `Invoice ${bounds.invoiceNumber} has no remaining balance due.`
        );
      }

      if (amountCents > remainingCents) {
        throw new ValidationError(
          `Payment amount exceeds remaining balance due (Rs. ${formatScaledDecimal(remainingCents, 2)}).`
        );
      }

      const receivedByNameSnapshot = await findUserFullNameById(
        client,
        actor.userId
      );
      const created = await insertCashPayment(client, {
        invoiceId: bounds.id,
        cashierUserId: actor.userId,
        amount: amountFormatted,
        idempotencyKey: input.idempotencyKey,
        notes: input.notes?.trim() || null,
        cashTendered: cashChange.cashTendered,
        changeReturned: cashChange.changeReturned,
        previousBalanceSnapshot: formatScaledDecimal(remainingCents, 2),
        resultingBalanceSnapshot: formatScaledDecimal(
          remainingCents - amountCents,
          2
        ),
        effectiveInvoiceLiabilitySnapshot: formatScaledDecimal(
          effectiveTotalCents,
          2
        ),
        receivedByNameSnapshot,
        snapshotVersion: 1,
      });

      await insertAuthAuditLog(client, {
        userId: actor.userId,
        action: "RECORD_PAYMENT",
        entityType: "PAYMENT",
        entityId: String(created.id),
        details: {
          invoiceId: bounds.id,
          invoiceNumber: bounds.invoiceNumber,
          receiptNumber: created.receipt_number,
          amount: amountFormatted,
          cashTendered: cashChange.cashTendered,
          changeReturned: cashChange.changeReturned,
        },
        ipAddress: actor.ipAddress,
      });

      const updatedInvoice = await findInvoiceDetailById(client, bounds.id);
      if (!updatedInvoice) {
        throw new Error("Updated invoice could not be loaded after payment.");
      }

      const createdPayment = updatedInvoice.payments.find(
        (p) => p.id === Number(created.id)
      );
      if (!createdPayment) {
        throw new Error("Created payment receipt missing from reloaded invoice.");
      }

      const responsePayload = {
        payment: createdPayment,
        invoice: updatedInvoice,
      };

      await insertIdempotencyRecord(client, {
        idempotencyKey: input.idempotencyKey,
        operationType: "RECORD_PAYMENT",
        requestHash,
        actorUserId: actor.userId,
        responseStatus: 201,
        responsePayload,
      });

      await client.query("COMMIT");
      inTx = false;
      return { ...responsePayload, replayed: false };
    } catch (err) {
      if (inTx) {
        await client.query("ROLLBACK").catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async adjustPaymentEntryReversal(
    input: AdjustPaymentInput,
    actor: { userId: string; ipAddress: string }
  ): Promise<{
    adjustment: InvoicePaymentAdjustmentDto;
    invoice: InvoiceDetailDto;
    replayed: boolean;
  }> {
    return this.adjustPayment(input, actor);
  }

  async adjustPayment(
    input: AdjustPaymentInput,
    actor: { userId: string; ipAddress: string }
  ): Promise<{
    adjustment: InvoicePaymentAdjustmentDto;
    invoice: InvoiceDetailDto;
    replayed: boolean;
  }> {
    if (
      input.adjustmentType !== "ENTRY_REVERSAL" &&
      input.adjustmentType !== "CASH_REFUND"
    ) {
      throw new ValidationError(
        "Adjustment type must be either ENTRY_REVERSAL or CASH_REFUND."
      );
    }

    const amountCents = parsePositivePaymentCents(input.amount);
    const amountFormatted = formatScaledDecimal(amountCents, 2);
    const trimmedReason = input.reason.trim();
    if (trimmedReason.length < 10) {
      throw new ValidationError(
        "Adjustment reason must be at least 10 characters."
      );
    }
    const performedByUserId = input.performedByUserId ?? actor.userId;
    const requestHash = computeAdjustmentRequestHash(
      actor.userId,
      input,
      amountFormatted
    );

    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      await acquireIdempotencyLock(
        client,
        "PAYMENT_ADJUSTMENT",
        input.idempotencyKey
      );
      const existingIdem = await findIdempotencyRecord(
        client,
        input.idempotencyKey
      );

      if (existingIdem) {
        if (existingIdem.expires_at.getTime() <= Date.now()) {
          await deleteExpiredIdempotencyRecord(client, input.idempotencyKey);
        } else {
          if (
            existingIdem.operation_type !== "PAYMENT_ADJUSTMENT" ||
            existingIdem.actor_user_id !== actor.userId ||
            existingIdem.request_hash !== requestHash
          ) {
            throw new ConflictError(
              "Idempotency key has already been used for a different payment adjustment.",
              "IDEMPOTENCY_CONFLICT"
            );
          }
          const payload = existingIdem.response_payload as {
            adjustment: InvoicePaymentAdjustmentDto;
            invoice: InvoiceDetailDto;
          };
          await client.query("COMMIT");
          inTx = false;
          return { ...payload, replayed: true };
        }
      }

      // Permanent idempotency fallback after idempotency_records cache expiry
      const existingAdjustment = await findPaymentAdjustmentByIdempotencyKey(
        client,
        input.idempotencyKey
      );
      if (existingAdjustment) {
        if (
          existingAdjustment.paymentId !== input.paymentId ||
          existingAdjustment.authorizedByOwnerId !== actor.userId ||
          existingAdjustment.performedByUserId !== performedByUserId ||
          existingAdjustment.adjustmentType !== input.adjustmentType ||
          existingAdjustment.adjustmentAmount !== amountFormatted ||
          existingAdjustment.reason.trim() !== trimmedReason
        ) {
          throw new ConflictError(
            "Idempotency key has already been used for a different payment adjustment.",
            "IDEMPOTENCY_CONFLICT"
          );
        }

        const replayedInvoice = await findInvoiceDetailById(
          client,
          existingAdjustment.invoiceId
        );
        const replayedAdjustment = replayedInvoice?.adjustments?.find(
          (a) => a.id === existingAdjustment.id
        );
        if (!replayedInvoice || !replayedAdjustment) {
          throw new Error(
            "Persisted payment adjustment could not be reloaded for replay."
          );
        }
        await client.query("COMMIT");
        inTx = false;
        return {
          adjustment: replayedAdjustment,
          invoice: replayedInvoice,
          replayed: true,
        };
      }

      if (performedByUserId !== actor.userId) {
        const staffActor = await findActiveStaffActorById(
          client,
          performedByUserId
        );
        if (!staffActor) {
          throw new ValidationError(
            "Selected adjustment performer must be an active OWNER or CASHIER."
          );
        }
      }

      const bounds = await lockPaymentForAdjustment(client, input.paymentId);
      if (!bounds) {
        throw new NotFoundError("Payment receipt not found.");
      }

      const originalCents = parseScaledDecimal(
        bounds.originalAmount,
        2,
        "Original payment amount"
      );
      const priorAdjustedCents = parseScaledDecimal(
        bounds.priorAdjustedAmount,
        2,
        "Prior adjusted amount"
      );
      const reversibleCents = originalCents - priorAdjustedCents;

      if (reversibleCents <= 0n) {
        throw new ConflictError(
          `Receipt ${bounds.receiptNumber} has already been fully adjusted.`
        );
      }

      if (amountCents > reversibleCents) {
        throw new ValidationError(
          `Adjustment amount exceeds remaining adjustable balance on receipt ${bounds.receiptNumber} (Rs. ${formatScaledDecimal(reversibleCents, 2)}).`
        );
      }

      const created = await insertPaymentAdjustment(client, {
        paymentId: bounds.paymentId,
        ownerUserId: actor.userId,
        performedByUserId,
        adjustmentType: input.adjustmentType,
        adjustmentAmount: amountFormatted,
        reason: trimmedReason,
        idempotencyKey: input.idempotencyKey,
      });

      await insertAuthAuditLog(client, {
        userId: actor.userId,
        action: "ADJUST_PAYMENT",
        entityType: "PAYMENT_ADJUSTMENT",
        entityId: String(created.id),
        details: {
          paymentId: bounds.paymentId,
          receiptNumber: bounds.receiptNumber,
          invoiceId: bounds.invoiceId,
          invoiceNumber: bounds.invoiceNumber,
          adjustmentNumber: created.adjustment_number,
          adjustmentType: input.adjustmentType,
          performedByUserId,
          amount: amountFormatted,
          reason: trimmedReason,
        },
        ipAddress: actor.ipAddress,
      });

      const updatedInvoice = await findInvoiceDetailById(client, bounds.invoiceId);
      if (!updatedInvoice) {
        throw new Error("Updated invoice could not be loaded after adjustment.");
      }

      const createdAdjustment = updatedInvoice.adjustments?.find(
        (a) => a.id === created.id
      );
      if (!createdAdjustment) {
        throw new Error("Created payment adjustment missing from invoice.");
      }

      const responsePayload = {
        adjustment: createdAdjustment,
        invoice: updatedInvoice,
      };

      await insertIdempotencyRecord(client, {
        idempotencyKey: input.idempotencyKey,
        operationType: "PAYMENT_ADJUSTMENT",
        requestHash,
        actorUserId: actor.userId,
        responseStatus: 201,
        responsePayload,
      });

      await client.query("COMMIT");
      inTx = false;
      return { ...responsePayload, replayed: false };
    } catch (err) {
      if (inTx) {
        await client.query("ROLLBACK").catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async getPaymentReceipt(paymentId: number): Promise<PaymentReceiptDto> {
    if (!Number.isInteger(paymentId) || paymentId <= 0) {
      throw new ValidationError("Valid payment ID is required.");
    }
    const receipt = await findPaymentReceiptById(this.pool, paymentId);
    if (!receipt) {
      throw new NotFoundError("Payment receipt not found.");
    }
    return receipt;
  }

  async getPaymentRecoveryStatus(params: {
    idempotencyKey: string;
    invoiceId: number;
    actorUserId: string;
  }): Promise<Exclude<PaymentRecoveryStatusResult, { status: "CONFLICT" }>> {
    const key = params.idempotencyKey.trim();
    if (key.length < 16 || key.length > 128) {
      throw new ValidationError("Valid idempotency key is required.");
    }
    if (!Number.isInteger(params.invoiceId) || params.invoiceId <= 0) {
      throw new ValidationError("Valid invoice ID is required.");
    }

    const result = await findPaymentRecoveryStatusByIdempotencyKey(this.pool, {
      idempotencyKey: key,
      invoiceId: params.invoiceId,
      actorUserId: params.actorUserId,
    });

    if (result.status === "CONFLICT") {
      throw new ConflictError(
        "Idempotency key belongs to a different invoice or user.",
        "IDEMPOTENCY_CONFLICT"
      );
    }

    return result;
  }
}

