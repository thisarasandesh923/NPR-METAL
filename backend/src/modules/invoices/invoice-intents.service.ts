import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors/appError.js";
import {
  computeLineTotalCents,
  formatScaledDecimal,
  parseScaledDecimal,
} from "../../utils/money.js";
import { insertAuthAuditLog } from "../auth/auth.repository.js";
import {
  findCustomerById,
  insertCustomer,
} from "../customers/customers.repository.js";
import {
  findActiveMaterialsWithAllVehiclePrices,
  findActiveMaterialsWithVehiclePrices,
  lockMaterialVehicleRatesForBilling,
  type BillingMaterialVehiclePair,
  type MaterialWithVehiclePriceRow,
} from "../materials/materials.repository.js";
import { insertCashPayment } from "../payments/payments.repository.js";
import { findUserSnapshotById } from "../payment-intents/payment-intents.repository.js";
import {
  cancelInvoiceIntentRow,
  findInvoiceIntentByClientKey,
  findInvoiceIntentById,
  findRecentCommittedInvoiceIntents,
  findUnresolvedInvoiceIntents,
  insertInvoiceIntentDraft,
  lockInvoiceIntentById,
  mapInvoiceIntentRowToDto,
  markInvoiceIntentCommitted,
  updateInvoiceIntentDraftOrConfirm,
} from "./invoice-intents.repository.js";
import type {
  CancelInvoiceIntentInput,
  CreateInvoiceIntentInput,
  InvoiceIntentActorContext,
  InvoiceIssuanceIntentDto,
  InvoiceIssuancePreviewResult,
  IssuanceNewCustomerPayload,
  IssuancePayloadItem,
  IssuancePayloadSnapshot,
  PreviewInvoiceIntentInput,
  SubmitInvoiceIntentInput,
  SubmitInvoiceIntentResult,
  UpdateInvoiceIntentInput,
} from "./invoice-intents.types.js";
import {
  finalizeDraftInvoice,
  findInvoiceDetailById,
  insertDraftInvoice,
  insertInvoiceItem,
  lockInvoiceReplacementTarget,
} from "./invoices.repository.js";
import {
  parseLoadQuantityHundredths,
  parsePositiveQuantityMilli,
} from "./invoices.service.js";
import type {
  InvoiceHeaderVehicleCategory,
  VehicleCategory,
} from "./invoices.types.js";

function isPgErrorCode(err: unknown, code: string): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === code
  );
}

export function computeSemanticInvoiceRequestHash(
  input: PreviewInvoiceIntentInput
): string {
  const semantic = {
    customerId: input.customerId ?? null,
    customer: input.customer
      ? {
          name: input.customer.name.trim(),
          phone: input.customer.phone.trim(),
          location: input.customer.location.trim(),
          notes: input.customer.notes?.trim() || null,
        }
      : null,
    items: input.items.map((item) => ({
      materialId: item.materialId,
      vehicleCategory: item.vehicleCategory ?? input.vehicleCategory ?? null,
      pricingUnit: item.pricingUnit ?? null,
      quantity: String(item.quantity).trim(),
    })),
    hasTransport: input.hasTransport,
    transportFee: String(input.transportFee).trim(),
    initialPaymentAmount: String(input.initialPaymentAmount ?? "0.00").trim(),
    initialCashTendered:
      input.initialCashTendered !== undefined &&
      input.initialCashTendered !== null &&
      String(input.initialCashTendered).trim() !== ""
        ? String(input.initialCashTendered).trim()
        : null,
    initialPaymentNotes: input.initialPaymentNotes?.trim() || null,
    remarks: input.remarks?.trim() || null,
    ...(input.replacesInvoiceId !== undefined && input.replacesInvoiceId !== null
      ? { replacesInvoiceId: input.replacesInvoiceId }
      : {}),
  };
  return createHash("sha256").update(JSON.stringify(semantic), "utf8").digest("hex");
}

export function computeConfirmedInvoiceRequestHash(params: {
  customerId: number | null;
  newCustomer: IssuanceNewCustomerPayload | null;
  issuancePayload: IssuancePayloadSnapshot;
  grandTotal: string;
  initialPaymentAmount: string;
  initialCashTendered: string | null;
  initialPaymentNotes: string | null;
  replacesInvoiceId?: number | null;
}): string {
  const canonical = {
    customerId: params.customerId,
    newCustomer: params.newCustomer,
    issuancePayload: params.issuancePayload,
    grandTotal: params.grandTotal,
    initialPaymentAmount: params.initialPaymentAmount,
    initialCashTendered: params.initialCashTendered,
    initialPaymentNotes: params.initialPaymentNotes,
    ...(params.replacesInvoiceId !== undefined && params.replacesInvoiceId !== null
      ? { replacesInvoiceId: params.replacesInvoiceId }
      : {}),
  };
  return createHash("sha256")
    .update(JSON.stringify(canonical), "utf8")
    .digest("hex");
}

export class InvoiceIntentsService {
  constructor(private readonly pool: Pool) {}

  private async computePreviewInTx(
    client: PoolClient,
    input: PreviewInvoiceIntentInput,
    readOnly: boolean
  ): Promise<InvoiceIssuancePreviewResult> {
    if (
      (input.customerId !== undefined && input.customer !== undefined) ||
      (input.customerId === undefined && input.customer === undefined)
    ) {
      throw new ValidationError(
        "Provide either an existing customerId or new customer details."
      );
    }

    let normalizedNewCustomer: IssuanceNewCustomerPayload | null = null;
    if (input.customerId !== undefined) {
      const found = await findCustomerById(client, input.customerId);
      if (!found) {
        throw new NotFoundError("Selected customer was not found.");
      }
    } else if (input.customer) {
      normalizedNewCustomer = {
        name: input.customer.name.trim(),
        phone: input.customer.phone.trim(),
        location: input.customer.location.trim(),
        ...(input.customer.notes?.trim()
          ? { notes: input.customer.notes.trim() }
          : { notes: null }),
      };
    }

    if (!input.items || input.items.length < 1 || input.items.length > 50) {
      throw new ValidationError("Invoice must contain between 1 and 50 items.");
    }

    const normalizedItems = input.items.map((item) => {
      const vehicleCategory: VehicleCategory | undefined =
        item.vehicleCategory ?? input.vehicleCategory;
      if (!vehicleCategory) {
        throw new ValidationError("Vehicle category is required for each item.");
      }
      return {
        materialId: item.materialId,
        rawQuantity: item.quantity,
        vehicleCategory,
        pricingUnit: item.pricingUnit,
      };
    });

    const distinctVehicles = Array.from(
      new Set(normalizedItems.map((i) => i.vehicleCategory))
    ).sort() as VehicleCategory[];

    const uniqueMaterialIds = Array.from(
      new Set(normalizedItems.map((i) => i.materialId))
    ).sort((a, b) => a - b);

    const exactPairs: BillingMaterialVehiclePair[] = normalizedItems.map((i) => ({
      materialId: i.materialId,
      vehicleCategory: i.vehicleCategory,
    }));

    if (!readOnly) {
      await lockMaterialVehicleRatesForBilling(
        client,
        uniqueMaterialIds,
        distinctVehicles,
        { requireLocks: true, exactPairs }
      );
    }

    const materialRows =
      distinctVehicles.length === 1
        ? await findActiveMaterialsWithVehiclePrices(
            client,
            uniqueMaterialIds,
            distinctVehicles[0]
          )
        : await findActiveMaterialsWithAllVehiclePrices(
            client,
            uniqueMaterialIds,
            distinctVehicles
          );

    const activeMaterialsById = new Map<number, MaterialWithVehiclePriceRow>();
    const pricesByCompositeKey = new Map<string, MaterialWithVehiclePriceRow>();
    for (const row of materialRows) {
      if (!activeMaterialsById.has(row.id)) {
        activeMaterialsById.set(row.id, row);
      }
      const rowVehicle =
        row.vehicle_category ??
        (distinctVehicles.length === 1 ? distinctVehicles[0] : undefined);
      if (rowVehicle) {
        pricesByCompositeKey.set(`${row.id}:${rowVehicle}`, row);
      }
    }

    let subtotalCents = 0n;
    const payloadItems: IssuancePayloadItem[] = normalizedItems.map((item) => {
      const mat = activeMaterialsById.get(item.materialId);
      if (!mat) {
        throw new ValidationError(`Material #${item.materialId} is invalid or inactive.`);
      }
      const rateRow = pricesByCompositeKey.get(`${item.materialId}:${item.vehicleCategory}`);
      const isFixed = (mat.pricing_type ?? "VARIABLE") === "FIXED";

      if (isFixed) {
        if (!mat.fixed_price_initialized) {
          throw new ValidationError(
            `Material "${mat.name}" fixed per-load pricing has not been initialized.`
          );
        }
        if (item.pricingUnit !== "LOAD") {
          throw new ValidationError(
            `Material "${mat.name}" requires pricingUnit: "LOAD".`
          );
        }
        if (!rateRow?.price_per_load || rateRow.price_per_load.trim() === "") {
          throw new ValidationError(
            `Material "${mat.name}" lacks an active full-load price for ${item.vehicleCategory}.`
          );
        }
        const unitPriceCents = parseScaledDecimal(rateRow.price_per_load, 2, "Full load price");
        if (unitPriceCents <= 0n) {
          throw new ValidationError(
            `Material "${mat.name}" must have a positive full-load price.`
          );
        }
        const qtyHundredths = parseLoadQuantityHundredths(item.rawQuantity);
        const lineTotalCents = computeLineTotalCents(qtyHundredths * 10n, unitPriceCents);
        subtotalCents += lineTotalCents;
        return {
          materialId: mat.id,
          materialName: mat.name,
          vehicleCategory: item.vehicleCategory,
          pricingUnit: "LOAD",
          quantity: formatScaledDecimal(qtyHundredths, 2),
          unitPrice: formatScaledDecimal(unitPriceCents, 2),
          lineTotal: formatScaledDecimal(lineTotalCents, 2),
        };
      }

      if (item.pricingUnit && item.pricingUnit !== "FT3") {
        throw new ValidationError(
          `Material "${mat.name}" uses variable pricing and cannot use LOAD.`
        );
      }
      if (!rateRow?.price_per_ft3 || rateRow.price_per_ft3.trim() === "") {
        throw new ValidationError(
          `Material "${mat.name}" lacks an active ft³ rate for ${item.vehicleCategory}.`
        );
      }
      const unitPriceCents = parseScaledDecimal(rateRow.price_per_ft3, 2, "Material unit price");
      if (unitPriceCents <= 0n) {
        throw new ValidationError(`Material "${mat.name}" unit price must be positive.`);
      }
      const qtyMilli = parsePositiveQuantityMilli(item.rawQuantity);
      const lineTotalCents = computeLineTotalCents(qtyMilli, unitPriceCents);
      subtotalCents += lineTotalCents;
      return {
        materialId: mat.id,
        materialName: mat.name,
        vehicleCategory: item.vehicleCategory,
        pricingUnit: "FT3",
        quantity: formatScaledDecimal(qtyMilli, 3),
        unitPrice: formatScaledDecimal(unitPriceCents, 2),
        lineTotal: formatScaledDecimal(lineTotalCents, 2),
      };
    });

    const transportFeeCents = parseScaledDecimal(input.transportFee, 2, "Transport fee");
    if (transportFeeCents < 0n || (!input.hasTransport && transportFeeCents !== 0n)) {
      throw new ValidationError("Transport fee must be 0.00 when transport is disabled.");
    }

    const grandTotalCents = subtotalCents + transportFeeCents;
    const initialPaymentCents = parseScaledDecimal(
      input.initialPaymentAmount ?? "0",
      2,
      "Initial payment amount"
    );
    if (initialPaymentCents < 0n || initialPaymentCents > grandTotalCents) {
      throw new ValidationError("Initial payment must be between 0.00 and grand total.");
    }

    let initialCashTendered: string | null = null;
    let initialChangeReturned: string | null = null;
    if (
      input.initialCashTendered !== undefined &&
      input.initialCashTendered !== null &&
      String(input.initialCashTendered).trim() !== ""
    ) {
      if (initialPaymentCents <= 0n) {
        throw new ValidationError(
          "Cash tendered cannot be specified when initial payment is 0.00."
        );
      }
      const tenderedCents = parseScaledDecimal(
        input.initialCashTendered,
        2,
        "Initial cash tendered"
      );
      if (tenderedCents < initialPaymentCents) {
        throw new ValidationError("Cash tendered cannot be less than initial payment.");
      }
      initialCashTendered = formatScaledDecimal(tenderedCents, 2);
      initialChangeReturned = formatScaledDecimal(tenderedCents - initialPaymentCents, 2);
    }

    const issuancePayload: IssuancePayloadSnapshot = {
      items: payloadItems,
      hasTransport: input.hasTransport,
      transportFee: formatScaledDecimal(transportFeeCents, 2),
      remarks: input.remarks?.trim() || null,
    };

    const grandTotal = formatScaledDecimal(grandTotalCents, 2);
    const initialPaymentAmount = formatScaledDecimal(initialPaymentCents, 2);
    const initialPaymentNotes =
      initialPaymentCents > 0n
        ? input.initialPaymentNotes?.trim() || null
        : null;

    const canonicalRequestHash = computeConfirmedInvoiceRequestHash({
      customerId: input.customerId ?? null,
      newCustomer: normalizedNewCustomer,
      issuancePayload,
      grandTotal,
      initialPaymentAmount,
      initialCashTendered,
      initialPaymentNotes,
      replacesInvoiceId: input.replacesInvoiceId ?? null,
    });

    return {
      customerId: input.customerId ?? null,
      newCustomer: normalizedNewCustomer,
      issuancePayload,
      subtotal: formatScaledDecimal(subtotalCents, 2),
      grandTotal,
      initialPaymentAmount,
      initialCashTendered,
      initialChangeReturned,
      initialPaymentNotes,
      canonicalRequestHash,
    };
  }

  async previewIssuance(
    input: PreviewInvoiceIntentInput
  ): Promise<InvoiceIssuancePreviewResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      const preview = await this.computePreviewInTx(client, input, true);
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
    input: CreateInvoiceIntentInput,
    actor: InvoiceIntentActorContext
  ): Promise<{ intent: InvoiceIssuanceIntentDto; recovered: boolean }> {
    const semanticHash = computeSemanticInvoiceRequestHash(input);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const existing = await findInvoiceIntentByClientKey(client, input.clientIntentKey);
      if (existing) {
        if (existing.created_by_user_id !== actor.userId) {
          throw new ConflictError(
            "clientIntentKey belongs to another user.",
            "CLIENT_INTENT_KEY_CONFLICT"
          );
        }
        if (existing.initial_request_hash !== semanticHash) {
          throw new ConflictError(
            "clientIntentKey is already associated with a different semantic invoice request.",
            "CLIENT_INTENT_KEY_CONFLICT"
          );
        }
        await client.query("COMMIT");
        return {
          intent: mapInvoiceIntentRowToDto(existing),
          recovered: true,
        };
      }

      if (input.replacesInvoiceId !== undefined && input.replacesInvoiceId !== null) {
        if (actor.role !== "OWNER") {
          throw new ForbiddenError(
            "Only an OWNER may initiate a linked replacement invoice.",
            "OWNER_ONLY_REPLACEMENT"
          );
        }
        const replTarget = await lockInvoiceReplacementTarget(
          client,
          input.replacesInvoiceId
        );
        if (!replTarget) {
          throw new NotFoundError(
            "Original invoice to replace was not found.",
            "INVOICE_NOT_FOUND"
          );
        }
        if (replTarget.status !== "CANCELLED") {
          throw new ConflictError(
            `Replacement invoice requires ${replTarget.invoiceNumber} to be CANCELLED first.`,
            "INVOICE_NOT_CANCELLED"
          );
        }
        if (replTarget.replacedByInvoiceId !== null) {
          throw new ConflictError(
            `Cancelled invoice ${replTarget.invoiceNumber} already has a linked replacement invoice.`,
            "INVOICE_ALREADY_REPLACED"
          );
        }
      }

      const preview = await this.computePreviewInTx(client, input, false);
      let inserted;
      try {
        inserted = await insertInvoiceIntentDraft(client, {
          clientIntentKey: input.clientIntentKey,
          customerId: preview.customerId,
          newCustomerPayload: preview.newCustomer,
          createdByUserId: actor.userId,
          initialRequestHash: semanticHash,
          requestHash: preview.canonicalRequestHash,
          issuancePayload: preview.issuancePayload,
          grandTotal: preview.grandTotal,
          initialPaymentAmount: preview.initialPaymentAmount,
          initialCashTendered: preview.initialCashTendered,
          initialPaymentNotes: preview.initialPaymentNotes,
          replacesInvoiceId: input.replacesInvoiceId ?? null,
        });
      } catch (insertErr) {
        if (!isPgErrorCode(insertErr, "23505")) {
          throw insertErr;
        }
        await client.query("ROLLBACK");
        await client.query("BEGIN");
        const raced = await findInvoiceIntentByClientKey(client, input.clientIntentKey);
        if (
          !raced ||
          raced.created_by_user_id !== actor.userId ||
          raced.initial_request_hash !== semanticHash
        ) {
          throw new ConflictError(
            "clientIntentKey conflict during concurrent creation.",
            "CLIENT_INTENT_KEY_CONFLICT"
          );
        }
        await client.query("COMMIT");
        return {
          intent: mapInvoiceIntentRowToDto(raced),
          recovered: true,
        };
      }

      await insertAuthAuditLog(client, {
        userId: actor.userId,
        action: "INVOICE_INTENT_CREATED",
        entityType: "INVOICE_ISSUANCE_INTENT",
        entityId: inserted.id,
        details: {
          grandTotal: preview.grandTotal,
          initialPaymentAmount: preview.initialPaymentAmount,
          itemCount: preview.issuancePayload.items.length,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      return {
        intent: mapInvoiceIntentRowToDto(inserted),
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
    input: UpdateInvoiceIntentInput,
    actor: InvoiceIntentActorContext
  ): Promise<InvoiceIssuanceIntentDto> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const existing = await lockInvoiceIntentById(client, intentId);
      if (!existing) {
        throw new NotFoundError("Invoice issuance intent not found.", "INTENT_NOT_FOUND");
      }
      if (actor.role !== "OWNER" && existing.created_by_user_id !== actor.userId) {
        throw new ForbiddenError(
          "You cannot modify another user's invoice issuance intent.",
          "FORBIDDEN"
        );
      }
      if (existing.status !== "DRAFT") {
        throw new ConflictError(
          `Cannot modify invoice intent in status ${existing.status}.`,
          "INTENT_NOT_DRAFT"
        );
      }
      if (Number(existing.revision) !== input.expectedRevision) {
        throw new ConflictError(
          `Revision conflict: expected ${input.expectedRevision}, actual ${existing.revision}.`,
          "REVISION_CONFLICT"
        );
      }
      if (Date.now() >= Date.parse(existing.expires_at)) {
        throw new ConflictError("DRAFT invoice intent has expired.", "INTENT_EXPIRED");
      }

      const mergedInput: PreviewInvoiceIntentInput = {
        customerId:
          input.customer !== undefined
            ? undefined
            : input.customerId ?? (existing.customer_id !== null ? Number(existing.customer_id) : undefined),
        customer:
          input.customerId !== undefined
            ? undefined
            : input.customer ?? existing.new_customer_payload ?? undefined,
        items:
          input.items ??
          existing.issuance_payload.items.map((it) => ({
            materialId: it.materialId,
            quantity: it.quantity,
            vehicleCategory: it.vehicleCategory,
            pricingUnit: it.pricingUnit,
          })),
        hasTransport: input.hasTransport ?? existing.issuance_payload.hasTransport,
        transportFee: input.transportFee ?? existing.issuance_payload.transportFee,
        initialPaymentAmount: input.initialPaymentAmount ?? existing.initial_payment_amount,
        initialCashTendered:
          input.initialCashTendered !== undefined
            ? input.initialCashTendered
            : existing.initial_cash_tendered,
        initialPaymentNotes:
          input.initialPaymentNotes !== undefined
            ? input.initialPaymentNotes
            : existing.initial_payment_notes,
        remarks:
          input.remarks !== undefined ? input.remarks : existing.issuance_payload.remarks,
        replacesInvoiceId:
          existing.replaces_invoice_id !== null &&
          existing.replaces_invoice_id !== undefined
            ? Number(existing.replaces_invoice_id)
            : undefined,
      };

      const preview = await this.computePreviewInTx(client, mergedInput, false);
      const nextStatus = input.confirmReady ? "READY" : "DRAFT";

      const updated = await updateInvoiceIntentDraftOrConfirm(client, {
        intentId: existing.id,
        customerId: preview.customerId,
        newCustomerPayload: preview.newCustomer,
        requestHash: preview.canonicalRequestHash,
        issuancePayload: preview.issuancePayload,
        grandTotal: preview.grandTotal,
        initialPaymentAmount: preview.initialPaymentAmount,
        initialCashTendered: preview.initialCashTendered,
        initialPaymentNotes: preview.initialPaymentNotes,
        nextRevision: Number(existing.revision) + 1,
        nextStatus,
      });

      await client.query("COMMIT");
      return mapInvoiceIntentRowToDto(updated);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async submitReadyIntent(
    intentId: string,
    input: SubmitInvoiceIntentInput,
    actor: InvoiceIntentActorContext
  ): Promise<SubmitInvoiceIntentResult> {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");

        const intent = await lockInvoiceIntentById(client, intentId);
        if (!intent) {
          throw new NotFoundError("Invoice issuance intent not found.", "INTENT_NOT_FOUND");
        }
        if (actor.role !== "OWNER" && intent.created_by_user_id !== actor.userId) {
          throw new ForbiddenError(
            "You cannot submit another user's invoice issuance intent.",
            "FORBIDDEN"
          );
        }

        if (intent.status === "COMMITTED") {
          if (intent.request_hash !== input.requestHash) {
            throw new ConflictError(
              "Submitted requestHash does not match committed invoice intent.",
              "REQUEST_HASH_MISMATCH"
            );
          }
          if (intent.committed_invoice_id === null) {
            throw new ConflictError(
              "Committed invoice intent is missing invoice linkage.",
              "INTERNAL_INCONSISTENCY"
            );
          }
          await client.query("COMMIT");
          const invoice = await findInvoiceDetailById(
            client,
            Number(intent.committed_invoice_id)
          );
          if (!invoice) {
            throw new NotFoundError("Committed invoice not found.", "INVOICE_NOT_FOUND");
          }
          return {
            replayed: true,
            intent: mapInvoiceIntentRowToDto(intent),
            invoice,
          };
        }

        if (intent.status === "CANCELLED") {
          throw new ConflictError("Cannot submit a cancelled invoice intent.", "INTENT_CANCELLED");
        }
        if (intent.status !== "READY") {
          throw new ConflictError(
            "Invoice intent must be confirmed as READY before submission.",
            "INTENT_NOT_READY"
          );
        }
        if (intent.request_hash !== input.requestHash) {
          throw new ConflictError(
            "Submitted requestHash does not match confirmed READY payload.",
            "REQUEST_HASH_MISMATCH"
          );
        }

        const initialPaymentCents = parseScaledDecimal(
          intent.initial_payment_amount,
          2,
          "Initial payment"
        );
        const isCrossUserRecovery = intent.created_by_user_id !== actor.userId;

        let cashReceiverUserId: string | null = null;
        let cashReceiverName: string | null = null;
        let receiverConfirmationReason: string | null = null;

        if (initialPaymentCents > 0n) {
          if (isCrossUserRecovery) {
            if (!input.cashReceiverUserId) {
              throw new ValidationError(
                "Owner recovery with initial payment requires explicit physical cash receiver confirmation.",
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
            const trimmedReason = input.receiverConfirmationReason?.trim() ?? "";
            if (trimmedReason.length < 5) {
              throw new ValidationError(
                "Cross-user recovery requires a receiver confirmation reason (>= 5 chars).",
                "RECEIVER_CONFIRMATION_REASON_REQUIRED"
              );
            }
            const receiver = await findUserSnapshotById(client, input.cashReceiverUserId);
            if (!receiver) {
              throw new NotFoundError("Attributed cash receiver not found.", "USER_NOT_FOUND");
            }
            cashReceiverUserId = receiver.id;
            cashReceiverName = receiver.fullName;
            receiverConfirmationReason = trimmedReason;
          } else {
            cashReceiverUserId = actor.userId;
            cashReceiverName = actor.fullName;
          }
        }

        // Revalidate authoritative material prices with strict exact-pair locks
        const recomputed = await this.computePreviewInTx(
          client,
          {
            customerId: intent.customer_id !== null ? Number(intent.customer_id) : undefined,
            customer: intent.new_customer_payload ?? undefined,
            items: intent.issuance_payload.items.map((it) => ({
              materialId: it.materialId,
              quantity: it.quantity,
              vehicleCategory: it.vehicleCategory,
              pricingUnit: it.pricingUnit,
            })),
            hasTransport: intent.issuance_payload.hasTransport,
            transportFee: intent.issuance_payload.transportFee,
            initialPaymentAmount: intent.initial_payment_amount,
            initialCashTendered: intent.initial_cash_tendered,
            initialPaymentNotes: intent.initial_payment_notes,
            remarks: intent.issuance_payload.remarks,
            replacesInvoiceId:
              intent.replaces_invoice_id !== null &&
              intent.replaces_invoice_id !== undefined
                ? Number(intent.replaces_invoice_id)
                : undefined,
          },
          false
        );

        if (recomputed.canonicalRequestHash !== intent.request_hash) {
          throw new ConflictError(
            "Authoritative material pricing or availability changed since READY confirmation.",
            "STALE_PRICE"
          );
        }

        let resolvedCustomer: {
          id: number;
          name: string;
          phone: string;
          location: string;
        };
        if (intent.customer_id !== null) {
          const found = await findCustomerById(client, Number(intent.customer_id));
          if (!found) {
            throw new NotFoundError("Selected customer was not found.");
          }
          resolvedCustomer = {
            id: Number(found.id),
            name: found.name,
            phone: found.phone,
            location: found.location,
          };
        } else if (intent.new_customer_payload) {
          const created = await insertCustomer(
            client,
            intent.new_customer_payload,
            intent.id
          );
          resolvedCustomer = {
            id: Number(created.id),
            name: created.name,
            phone: created.phone,
            location: created.location,
          };
        } else {
          throw new ValidationError("Missing customer source on issuance intent.");
        }

        const distinctVehicles = Array.from(
          new Set(intent.issuance_payload.items.map((i) => i.vehicleCategory))
        );
        const headerVehicleCategory: InvoiceHeaderVehicleCategory =
          distinctVehicles.length === 1 ? distinctVehicles[0] : "MIXED";

        const hasLoad = intent.issuance_payload.items.some((i) => i.pricingUnit === "LOAD");
        const hasFt3 = intent.issuance_payload.items.some((i) => i.pricingUnit !== "LOAD");
        const headerUnitSnapshot =
          hasLoad && hasFt3 ? "MIXED" : hasLoad ? "LOAD" : "ft³";

        let replacedFromInvoiceId: number | null = null;
        if (
          intent.replaces_invoice_id !== null &&
          intent.replaces_invoice_id !== undefined
        ) {
          if (actor.role !== "OWNER") {
            throw new ForbiddenError(
              "Only an OWNER may submit a linked replacement invoice.",
              "OWNER_ONLY_REPLACEMENT"
            );
          }
          const targetId = Number(intent.replaces_invoice_id);
          const replTarget = await lockInvoiceReplacementTarget(client, targetId);
          if (!replTarget) {
            throw new NotFoundError(
              "Original invoice for replacement not found.",
              "INVOICE_NOT_FOUND"
            );
          }
          if (replTarget.status !== "CANCELLED") {
            throw new ConflictError(
              `Original invoice ${replTarget.invoiceNumber} must be CANCELLED before issuing a replacement.`,
              "INVOICE_NOT_CANCELLED"
            );
          }
          if (replTarget.replacedByInvoiceId !== null) {
            throw new ConflictError(
              `Original invoice ${replTarget.invoiceNumber} already has a linked replacement invoice.`,
              "INVOICE_ALREADY_REPLACED"
            );
          }
          replacedFromInvoiceId = targetId;
        }

        let draft: { id: number; invoiceNumber: string };
        try {
          draft = await insertDraftInvoice(client, {
            customerId: resolvedCustomer.id,
            customerNameSnapshot: resolvedCustomer.name,
            customerPhoneSnapshot: resolvedCustomer.phone,
            customerLocationSnapshot: resolvedCustomer.location,
            hasTransport: intent.issuance_payload.hasTransport,
            transportFee: intent.issuance_payload.transportFee,
            issuedByUserId: actor.userId,
            vehicleCategory: headerVehicleCategory,
            unitSnapshot: headerUnitSnapshot,
            invoiceRemarks: intent.issuance_payload.remarks,
            invoiceIssuanceIntentId: intent.id,
            replacedFromInvoiceId,
          });
        } catch (draftErr) {
          if (isPgErrorCode(draftErr, "23505") && replacedFromInvoiceId !== null) {
            throw new ConflictError(
              "This cancelled invoice already has a linked replacement invoice.",
              "INVOICE_ALREADY_REPLACED"
            );
          }
          throw draftErr;
        }

        for (const line of intent.issuance_payload.items) {
          await insertInvoiceItem(client, {
            invoiceId: draft.id,
            materialId: line.materialId,
            materialNameSnapshot: line.materialName,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            lineTotal: line.lineTotal,
            unitSnapshot: line.pricingUnit === "LOAD" ? "LOAD" : "ft³",
            vehicleCategorySnapshot: line.vehicleCategory,
          });
        }

        await finalizeDraftInvoice(client, {
          invoiceId: draft.id,
          subtotal: recomputed.subtotal,
          grandTotal: intent.grand_total,
        });

        let committedPaymentId: number | null = null;
        if (initialPaymentCents > 0n && cashReceiverUserId && cashReceiverName) {
          const initPayKey = createHash("sha256")
            .update(`issuance-initpay:${intent.id}`, "utf8")
            .digest("hex");
          const createdPay = await insertCashPayment(client, {
            invoiceId: draft.id,
            cashierUserId: cashReceiverUserId,
            amount: intent.initial_payment_amount,
            cashTendered: intent.initial_cash_tendered,
            changeReturned: recomputed.initialChangeReturned,
            idempotencyKey: initPayKey,
            notes:
              intent.initial_payment_notes?.trim() ||
              "Initial cash payment at invoice issue",
            previousBalanceSnapshot: intent.grand_total,
            resultingBalanceSnapshot: formatScaledDecimal(
              parseScaledDecimal(intent.grand_total, 2, "Grand total") -
                initialPaymentCents,
              2
            ),
            effectiveInvoiceLiabilitySnapshot: intent.grand_total,
            receivedByNameSnapshot: cashReceiverName,
            snapshotVersion: 1,
          });
          committedPaymentId = Number(createdPay.id);
        }

        const committedIntent = await markInvoiceIntentCommitted(client, {
          intentId: intent.id,
          committedInvoiceId: draft.id,
          committedPaymentId,
          committedByUserId: actor.userId,
          cashReceiverUserId,
          receiverConfirmationReason,
        });

        await insertAuthAuditLog(client, {
          userId: actor.userId,
          action: isCrossUserRecovery
            ? "INVOICE_INTENT_OWNER_RECOVERY"
            : "INVOICE_INTENT_COMMITTED",
          entityType: "INVOICE_ISSUANCE_INTENT",
          entityId: intent.id,
          details: {
            invoiceId: draft.id,
            invoiceNumber: draft.invoiceNumber,
            committedPaymentId,
            cashReceiverUserId,
            receiverConfirmationReason,
            replacedFromInvoiceId,
          },
          ipAddress: actor.ipAddress,
        });

        await client.query("COMMIT");

        const invoice = await findInvoiceDetailById(client, draft.id);
        if (!invoice) {
          throw new NotFoundError("Committed invoice not found.", "INVOICE_NOT_FOUND");
        }

        return {
          replayed: false,
          intent: mapInvoiceIntentRowToDto(committedIntent),
          invoice,
        };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        if (isPgErrorCode(err, "40P01") && attempt < maxAttempts) {
          continue;
        }
        throw err;
      } finally {
        client.release();
      }
    }

    throw new ConflictError(
      "Invoice issuance could not be committed due to lock contention. Please retry.",
      "CONCURRENT_LOCK_CONTENTION"
    );
  }

  async cancelIntent(
    intentId: string,
    input: CancelInvoiceIntentInput,
    actor: InvoiceIntentActorContext
  ): Promise<InvoiceIssuanceIntentDto> {
    const trimmedReason = input.reason.trim();
    if (trimmedReason.length < 5) {
      throw new ValidationError("Cancellation reason must be at least 5 characters.");
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const intent = await lockInvoiceIntentById(client, intentId);
      if (!intent) {
        throw new NotFoundError("Invoice issuance intent not found.", "INTENT_NOT_FOUND");
      }
      if (intent.status === "COMMITTED" || intent.status === "CANCELLED") {
        throw new ConflictError(
          `Cannot cancel invoice intent in terminal status ${intent.status}.`,
          "INTENT_TERMINAL"
        );
      }

      if (intent.status === "DRAFT") {
        if (actor.role !== "OWNER" && intent.created_by_user_id !== actor.userId) {
          throw new ForbiddenError(
            "Cashiers may only cancel their own DRAFT invoice intents.",
            "FORBIDDEN"
          );
        }
        if (input.cashReconciliationDecision) {
          throw new ValidationError(
            "DRAFT cancellation cannot include cashReconciliationDecision."
          );
        }
      } else if (intent.status === "READY") {
        if (actor.role !== "OWNER") {
          throw new ForbiddenError(
            "Only an OWNER may cancel a READY invoice intent.",
            "OWNER_ONLY_READY_CANCEL"
          );
        }
        const initialPayCents = parseScaledDecimal(
          intent.initial_payment_amount,
          2,
          "Initial payment"
        );
        if (initialPayCents > 0n && !input.cashReconciliationDecision) {
          throw new ValidationError(
            "READY cancellation with initial payment requires cashReconciliationDecision."
          );
        }
        if (initialPayCents === 0n && input.cashReconciliationDecision) {
          throw new ValidationError(
            "Zero-payment READY cancellation cannot include cashReconciliationDecision."
          );
        }
      }

      const cancelled = await cancelInvoiceIntentRow(client, {
        intentId: intent.id,
        cancelledByUserId: actor.userId,
        reason: trimmedReason,
        cashReconciliationDecision: input.cashReconciliationDecision ?? null,
      });

      await insertAuthAuditLog(client, {
        userId: actor.userId,
        action: "INVOICE_INTENT_CANCELLED",
        entityType: "INVOICE_ISSUANCE_INTENT",
        entityId: intent.id,
        details: {
          previousStatus: intent.status,
          reason: trimmedReason,
          cashReconciliationDecision: input.cashReconciliationDecision ?? null,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      return mapInvoiceIntentRowToDto(cancelled);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async getIntentById(
    intentId: string,
    actor: InvoiceIntentActorContext
  ): Promise<InvoiceIssuanceIntentDto> {
    const row = await findInvoiceIntentById(this.pool, intentId);
    if (!row) {
      throw new NotFoundError("Invoice issuance intent not found.", "INTENT_NOT_FOUND");
    }
    if (actor.role !== "OWNER" && row.created_by_user_id !== actor.userId) {
      throw new ForbiddenError(
        "You cannot view another user's invoice issuance intent.",
        "FORBIDDEN"
      );
    }
    return mapInvoiceIntentRowToDto(row);
  }

  async getUnresolvedIntents(
    actor: InvoiceIntentActorContext
  ): Promise<InvoiceIssuanceIntentDto[]> {
    const rows = await findUnresolvedInvoiceIntents(
      this.pool,
      actor.userId,
      actor.role === "OWNER"
    );
    return rows.map((r) => mapInvoiceIntentRowToDto(r));
  }

  async getRecentCommittedIntents(
    actor: InvoiceIntentActorContext
  ): Promise<InvoiceIssuanceIntentDto[]> {
    const rows = await findRecentCommittedInvoiceIntents(
      this.pool,
      actor.userId,
      actor.role === "OWNER"
    );
    return rows.map((r) => mapInvoiceIntentRowToDto(r));
  }
}
