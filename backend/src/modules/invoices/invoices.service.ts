import { createHash } from "node:crypto";
import type { Pool } from "pg";
import {
  ConflictError,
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
  type MaterialWithVehiclePriceRow,
} from "../materials/materials.repository.js";
import {
  findUserFullNameById,
  insertCashPayment,
} from "../payments/payments.repository.js";
import {
  acquireIdempotencyLock,
  deleteExpiredIdempotencyRecord,
  finalizeDraftInvoice,
  findCreditNoteByIdempotencyKey,
  findIdempotencyRecord,
  findInvoiceDetailById,
  insertCreditNote,
  insertDraftInvoice,
  insertIdempotencyRecord,
  insertInvoiceItem,
  listIssuedInvoices,
  lockInvoiceForCancellation,
  markInvoiceCancelled,
} from "./invoices.repository.js";
import {
  fetchOutstandingInvoicesForCollection,
  type OutstandingInvoicesQuery,
  type OutstandingInvoicesResult,
} from "./outstanding-invoices.repository.js";
import type {
  CancelInvoiceInput,
  CreateInvoiceInput,
  InvoiceCreditNoteDto,
  InvoiceDetailDto,
  InvoiceHeaderVehicleCategory,
  InvoiceSummaryDto,
  VehicleCategory,
} from "./invoices.types.js";

function computeInvoiceRequestHash(
  actorUserId: string,
  input: CreateInvoiceInput
): string {
  const normalizedRemarks =
    (input.remarks ?? input.invoiceRemarks)?.trim() || null;
  const canonical = {
    actorUserId,
    customerId: input.customerId ?? null,
    customer: input.customer
      ? {
          name: input.customer.name.trim(),
          phone: input.customer.phone.trim(),
          location: input.customer.location.trim(),
          notes: input.customer.notes?.trim() ?? null,
        }
      : null,
    vehicleCategory: input.vehicleCategory ?? null,
    items: input.items.map((item) => ({
      materialId: item.materialId,
      quantity: String(item.quantity).trim(),
      ...(item.pricingUnit ? { pricingUnit: item.pricingUnit } : {}),
      ...(item.vehicleCategory ? { vehicleCategory: item.vehicleCategory } : {}),
    })),
    hasTransport: input.hasTransport,
    transportFee: String(input.transportFee).trim(),
    initialPaymentAmount: String(input.initialPaymentAmount ?? "0").trim(),
    ...(input.initialCashTendered !== undefined
      ? { initialCashTendered: String(input.initialCashTendered).trim() }
      : {}),
    initialPaymentNotes: input.initialPaymentNotes?.trim() ?? null,
    ...(normalizedRemarks ? { remarks: normalizedRemarks } : {}),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function parsePositiveQuantityMilli(raw: string | number): bigint {
  let qtyMilli: bigint;
  try {
    qtyMilli = parseScaledDecimal(raw, 3, "Quantity");
  } catch (err) {
    throw new ValidationError(
      err instanceof Error ? err.message : "Invalid material quantity."
    );
  }
  if (qtyMilli <= 0n || qtyMilli > 100_000_000n) {
    throw new ValidationError(
      "Quantity must be greater than 0.000 and at most 100,000.000."
    );
  }
  return qtyMilli;
}

export function parseLoadQuantityHundredths(raw: string | number): bigint {
  let qtyHundredths: bigint;
  try {
    qtyHundredths = parseScaledDecimal(raw, 2, "Load quantity");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid load quantity.";
    throw new ValidationError(msg);
  }
  if (qtyHundredths < 1n || qtyHundredths > 10_000n) {
    throw new ValidationError(
      "Load quantity must be between 0.01 and 100.00 loads (at most 2 decimal places)."
    );
  }
  return qtyHundredths;
}

function parseMoneyCents(
  raw: string | number,
  fieldName: string
): bigint {
  let cents: bigint;
  try {
    cents = parseScaledDecimal(raw, 2, fieldName);
  } catch (err) {
    throw new ValidationError(
      err instanceof Error ? err.message : `Invalid ${fieldName}.`
    );
  }
  if (cents > 9_999_999_999_99n) {
    throw new ValidationError(`${fieldName} exceeds maximum allowed amount.`);
  }
  return cents;
}

export class InvoicesService {
  constructor(private readonly pool: Pool) {}

  async listInvoices(filters: {
    q?: string;
    paymentStatus?: string;
    limit?: number;
  }): Promise<InvoiceSummaryDto[]> {
    return listIssuedInvoices(this.pool, {
      q: filters.q,
      paymentStatus: filters.paymentStatus,
      limit: Math.min(Math.max(filters.limit ?? 50, 1), 100),
    });
  }

  async getInvoiceById(invoiceId: number): Promise<InvoiceDetailDto> {
    const detail = await findInvoiceDetailById(this.pool, invoiceId);
    if (!detail) {
      throw new NotFoundError("Invoice not found.");
    }
    return detail;
  }

  async issueInvoice(
    input: CreateInvoiceInput,
    actor: { userId: string; ipAddress: string }
  ): Promise<{ invoice: InvoiceDetailDto; replayed: boolean }> {
    const enforceDurableCutover =
      process.env.DURABLE_INTENTS_ENFORCE_CUTOVER === "true" ||
      (process.env.NODE_ENV?.trim().toLowerCase() === "production" &&
        process.env.DURABLE_INTENTS_ENFORCE_CUTOVER !== "false");
    if (enforceDurableCutover) {
      throw new ConflictError(
        "Direct legacy invoice issuance is disabled; use durable /api/invoice-intents.",
        "LEGACY_WRITE_DEPRECATED_USE_INTENTS"
      );
    }

    if (
      input.vehicleCategory !== undefined &&
      input.vehicleCategory !== "TRACTOR" &&
      input.vehicleCategory !== "TIPPER"
    ) {
      throw new ValidationError(
        "Vehicle category (TRACTOR or TIPPER) is required."
      );
    }

    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new ValidationError("At least one material item is required.");
    }

    const transportFeeCents = input.hasTransport
      ? parseMoneyCents(input.transportFee, "Transport fee")
      : (() => {
          const submittedFee = parseMoneyCents(
            input.transportFee,
            "Transport fee"
          );
          if (submittedFee !== 0n) {
            throw new ValidationError(
              "Transport fee must be 0.00 when Without Transport is selected."
            );
          }
          return 0n;
        })();

    const initialPaymentCents =
      input.initialPaymentAmount !== undefined
        ? parseMoneyCents(input.initialPaymentAmount, "Initial payment")
        : 0n;

    const initialCashTenderedCents =
      input.initialCashTendered !== undefined
        ? parseMoneyCents(input.initialCashTendered, "Initial cash tendered")
        : null;

    if (initialCashTenderedCents !== null) {
      if (initialPaymentCents <= 0n) {
        throw new ValidationError(
          "Cash tendered requires a positive initial payment."
        );
      }

      if (initialCashTenderedCents < initialPaymentCents) {
        throw new ValidationError(
          "Cash tendered cannot be less than the initial payment."
        );
      }
    }

    const initialChangeReturnedCents =
      initialCashTenderedCents === null
        ? null
        : initialCashTenderedCents - initialPaymentCents;

    const normalizedItems = input.items.map((item) => {
      if (
        item.vehicleCategory !== undefined &&
        item.vehicleCategory !== "TRACTOR" &&
        item.vehicleCategory !== "TIPPER"
      ) {
        throw new ValidationError(
          "Item vehicle category must be either TRACTOR or TIPPER."
        );
      }
      if (
        input.vehicleCategory !== undefined &&
        item.vehicleCategory !== undefined &&
        item.vehicleCategory !== input.vehicleCategory
      ) {
        throw new ValidationError(
          "Item vehicle category cannot conflict with top-level invoice vehicleCategory."
        );
      }
      const effectiveVehicleCategory =
        item.vehicleCategory ?? input.vehicleCategory;
      if (!effectiveVehicleCategory) {
        throw new ValidationError(
          "Each invoice item must specify a vehicle category (TRACTOR or TIPPER)."
        );
      }
      return {
        materialId: item.materialId,
        rawQuantity: item.quantity,
        pricingUnit: item.pricingUnit,
        vehicleCategory: effectiveVehicleCategory,
      };
    });

    const distinctVehicles = Array.from(
      new Set(normalizedItems.map((i) => i.vehicleCategory))
    ) as VehicleCategory[];
    const derivedHeaderVehicleCategory: InvoiceHeaderVehicleCategory =
      distinctVehicles.length === 1 ? distinctVehicles[0] : "MIXED";

    const requestHash = computeInvoiceRequestHash(actor.userId, input);

    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      await acquireIdempotencyLock(client, "ISSUE_INVOICE", input.idempotencyKey);
      const existingIdem = await findIdempotencyRecord(
        client,
        input.idempotencyKey
      );
      if (existingIdem) {
        if (existingIdem.expires_at.getTime() <= Date.now()) {
          await deleteExpiredIdempotencyRecord(client, input.idempotencyKey);
        } else {
          if (
            existingIdem.operation_type !== "ISSUE_INVOICE" ||
            existingIdem.actor_user_id !== actor.userId ||
            existingIdem.request_hash !== requestHash
          ) {
            throw new ConflictError(
              "Idempotency key has already been used for a different request.",
              "IDEMPOTENCY_CONFLICT"
            );
          }
          const payload = existingIdem.response_payload as {
            invoice: InvoiceDetailDto;
          };
          await client.query("COMMIT");
          inTx = false;
          return { invoice: payload.invoice, replayed: true };
        }
      }

      // Resolve customer snapshot cleanly inside transaction
      let resolvedCustomer: {
        id: number;
        name: string;
        phone: string;
        location: string;
      };
      if (input.customerId !== undefined) {
        const found = await findCustomerById(client, input.customerId);
        if (!found) {
          throw new NotFoundError("Selected customer was not found.");
        }
        resolvedCustomer = {
          id: Number(found.id),
          name: found.name,
          phone: found.phone,
          location: found.location,
        };
      } else if (input.customer) {
        const created = await insertCustomer(client, input.customer);
        resolvedCustomer = {
          id: Number(created.id),
          name: created.name,
          phone: created.phone,
          location: created.location,
        };
      } else {
        throw new ValidationError(
          "Either an existing customer or new customer details must be provided."
        );
      }

      // Lock and load authoritative server-side material prices per item vehicle category
      const uniqueMaterialIds = Array.from(
        new Set(normalizedItems.map((i) => i.materialId))
      ).sort((a, b) => a - b);

      await lockMaterialVehicleRatesForBilling(
        client,
        uniqueMaterialIds,
        distinctVehicles
      );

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
      const computedLines = normalizedItems.map((item) => {
        const mat = activeMaterialsById.get(item.materialId);
        if (!mat) {
          throw new ValidationError(
            `Material #${item.materialId} is invalid or inactive.`
          );
        }
        const rateRow = pricesByCompositeKey.get(
          `${item.materialId}:${item.vehicleCategory}`
        );
        const isFixedMaterial = (mat.pricing_type ?? "VARIABLE") === "FIXED";

        if (isFixedMaterial) {
          if (!mat.fixed_price_initialized) {
            throw new ValidationError(
              `Material "${mat.name}" fixed per-load pricing has not been initialized by the Owner yet.`
            );
          }
          if (item.pricingUnit !== "LOAD") {
            throw new ValidationError(
              `Material "${mat.name}" uses fixed per-load pricing and requires pricingUnit: "LOAD". Legacy ft³ requests are rejected.`
            );
          }
          if (
            !rateRow ||
            rateRow.price_per_load === null ||
            rateRow.price_per_load === undefined ||
            rateRow.price_per_load.trim() === ""
          ) {
            throw new ValidationError(
              `Material "${mat.name}" does not have an active full-load price configured for ${item.vehicleCategory}.`
            );
          }

          const unitPriceCents = parseScaledDecimal(
            rateRow.price_per_load,
            2,
            "Full load price"
          );
          if (unitPriceCents <= 0n) {
            throw new ValidationError(
              `Material "${mat.name}" must have a positive full-load price configured for ${item.vehicleCategory}.`
            );
          }

          const qtyHundredths = parseLoadQuantityHundredths(item.rawQuantity);
          const lineTotalCents = computeLineTotalCents(
            qtyHundredths * 10n,
            unitPriceCents
          );
          subtotalCents += lineTotalCents;

          return {
            materialId: mat.id,
            materialName: mat.name,
            quantity: formatScaledDecimal(qtyHundredths, 2),
            unitPrice: formatScaledDecimal(unitPriceCents, 2),
            lineTotal: formatScaledDecimal(lineTotalCents, 2),
            unitSnapshot: "LOAD",
            vehicleCategorySnapshot: item.vehicleCategory,
          };
        }

        if (item.pricingUnit === "LOAD") {
          throw new ValidationError(
            `Material "${mat.name}" is priced per ft³ and does not accept per-load pricing.`
          );
        }

        if (
          !rateRow ||
          rateRow.price_per_ft3 === null ||
          rateRow.price_per_ft3 === undefined ||
          rateRow.price_per_ft3.trim() === ""
        ) {
          throw new ValidationError(
            `Material "${mat.name}" does not have an active price configured for ${item.vehicleCategory}. Please set the price before issuing invoices.`
          );
        }
        const unitPriceCents = parseScaledDecimal(
          rateRow.price_per_ft3,
          2,
          "Material unit price"
        );
        if (unitPriceCents <= 0n) {
          throw new ValidationError(
            `Material "${mat.name}" must have a positive price configured for ${item.vehicleCategory}.`
          );
        }
        const qtyMilli = parsePositiveQuantityMilli(item.rawQuantity);
        const lineTotalCents = computeLineTotalCents(qtyMilli, unitPriceCents);
        subtotalCents += lineTotalCents;

        return {
          materialId: mat.id,
          materialName: mat.name,
          quantity: formatScaledDecimal(qtyMilli, 3),
          unitPrice: formatScaledDecimal(unitPriceCents, 2),
          lineTotal: formatScaledDecimal(lineTotalCents, 2),
          unitSnapshot: "ft³",
          vehicleCategorySnapshot: item.vehicleCategory,
        };
      });

      const hasLoadLine = computedLines.some((l) => l.unitSnapshot === "LOAD");
      const hasFt3Line = computedLines.some((l) => l.unitSnapshot !== "LOAD");
      const headerUnitSnapshot =
        hasLoadLine && hasFt3Line ? "MIXED" : hasLoadLine ? "LOAD" : "ft³";

      const grandTotalCents = subtotalCents + transportFeeCents;
      if (initialPaymentCents > grandTotalCents) {
        throw new ValidationError(
          `Initial payment (Rs. ${formatScaledDecimal(initialPaymentCents, 2)}) cannot exceed grand total (Rs. ${formatScaledDecimal(grandTotalCents, 2)}).`
        );
      }

      const normalizedRemarks =
        (input.remarks ?? input.invoiceRemarks)?.trim() || null;

      const draft = await insertDraftInvoice(client, {
        customerId: resolvedCustomer.id,
        customerNameSnapshot: resolvedCustomer.name,
        customerPhoneSnapshot: resolvedCustomer.phone,
        customerLocationSnapshot: resolvedCustomer.location,
        hasTransport: input.hasTransport,
        transportFee: formatScaledDecimal(transportFeeCents, 2),
        issuedByUserId: actor.userId,
        vehicleCategory: derivedHeaderVehicleCategory,
        unitSnapshot: headerUnitSnapshot,
        invoiceRemarks: normalizedRemarks,
      });

      for (const line of computedLines) {
        await insertInvoiceItem(client, {
          invoiceId: draft.id,
          materialId: line.materialId,
          materialNameSnapshot: line.materialName,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          lineTotal: line.lineTotal,
          unitSnapshot: line.unitSnapshot,
          vehicleCategorySnapshot: line.vehicleCategorySnapshot,
        });
      }

      await finalizeDraftInvoice(client, {
        invoiceId: draft.id,
        subtotal: formatScaledDecimal(subtotalCents, 2),
        grandTotal: formatScaledDecimal(grandTotalCents, 2),
      });

      let initialReceiptNumber: string | null = null;
      if (initialPaymentCents > 0n) {
        const initPayKey = createHash("sha256")
          .update(`initpay:${input.idempotencyKey}`)
          .digest("hex");
        const receivedByNameSnapshot = await findUserFullNameById(
          client,
          actor.userId
        );
        const createdPayment = await insertCashPayment(client, {
          invoiceId: draft.id,
          cashierUserId: actor.userId,
          amount: formatScaledDecimal(initialPaymentCents, 2),
          cashTendered:
            initialCashTenderedCents === null
              ? null
              : formatScaledDecimal(initialCashTenderedCents, 2),
          changeReturned:
            initialChangeReturnedCents === null
              ? null
              : formatScaledDecimal(initialChangeReturnedCents, 2),
          idempotencyKey: initPayKey,
          notes:
            input.initialPaymentNotes?.trim() || "Initial cash payment at invoice issue",
          previousBalanceSnapshot: formatScaledDecimal(grandTotalCents, 2),
          resultingBalanceSnapshot: formatScaledDecimal(
            grandTotalCents - initialPaymentCents,
            2
          ),
          effectiveInvoiceLiabilitySnapshot: formatScaledDecimal(
            grandTotalCents,
            2
          ),
          receivedByNameSnapshot,
          snapshotVersion: 1,
        });
        initialReceiptNumber = createdPayment.receipt_number;
      }

      await insertAuthAuditLog(client, {
        userId: actor.userId,
        action: "ISSUE_INVOICE",
        entityType: "INVOICE",
        entityId: String(draft.id),
        details: {
          invoiceNumber: draft.invoiceNumber,
          customerId: resolvedCustomer.id,
          vehicleCategory: input.vehicleCategory,
          unitSnapshot: "ft³",
          grandTotal: formatScaledDecimal(grandTotalCents, 2),
          initialPayment: formatScaledDecimal(initialPaymentCents, 2),
          initialCashTendered:
            initialCashTenderedCents === null
              ? null
              : formatScaledDecimal(initialCashTenderedCents, 2),
          initialChangeReturned:
            initialChangeReturnedCents === null
              ? null
              : formatScaledDecimal(initialChangeReturnedCents, 2),
          initialReceiptNumber,
          itemCount: computedLines.length,
        },
        ipAddress: actor.ipAddress,
      });

      const persistedInvoice = await findInvoiceDetailById(client, draft.id);
      if (!persistedInvoice) {
        throw new Error("Persisted invoice could not be reloaded after issuance.");
      }

      await insertIdempotencyRecord(client, {
        idempotencyKey: input.idempotencyKey,
        operationType: "ISSUE_INVOICE",
        requestHash,
        actorUserId: actor.userId,
        responseStatus: 201,
        responsePayload: { invoice: persistedInvoice },
      });

      await client.query("COMMIT");
      inTx = false;
      return { invoice: persistedInvoice, replayed: false };
    } catch (err) {
      if (inTx) {
        await client.query("ROLLBACK").catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async listOutstandingForCollection(
    query: OutstandingInvoicesQuery
  ): Promise<OutstandingInvoicesResult> {
    return fetchOutstandingInvoicesForCollection(this.pool, query);
  }

  async cancelInvoice(
    invoiceId: number,
    input: CancelInvoiceInput,
    actor: { userId: string; ipAddress: string }
  ): Promise<{
    creditNote: InvoiceCreditNoteDto;
    invoice: InvoiceDetailDto;
    replayed: boolean;
  }> {
    if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
      throw new ValidationError("Valid invoice ID is required.");
    }
    const trimmedReason = input.reason.trim();
    if (trimmedReason.length < 10) {
      throw new ValidationError(
        "Cancellation reason must be at least 10 characters."
      );
    }
    const trimmedKey = input.idempotencyKey.trim();
    if (trimmedKey.length < 16 || trimmedKey.length > 64) {
      throw new ValidationError(
        "Idempotency key must be between 16 and 64 characters."
      );
    }

    const requestHash = createHash("sha256")
      .update(
        JSON.stringify({
          actorUserId: actor.userId,
          invoiceId,
          reason: trimmedReason,
          excessCashResolution: input.excessCashResolution ?? null,
        })
      )
      .digest("hex");

    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      await acquireIdempotencyLock(client, "CANCEL_INVOICE", trimmedKey);
      const existingIdem = await findIdempotencyRecord(client, trimmedKey);
      if (existingIdem) {
        if (existingIdem.expires_at.getTime() <= Date.now()) {
          await deleteExpiredIdempotencyRecord(client, trimmedKey);
        } else {
          if (
            existingIdem.operation_type !== "CANCEL_INVOICE" ||
            existingIdem.actor_user_id !== actor.userId ||
            existingIdem.request_hash !== requestHash
          ) {
            throw new ConflictError(
              "Idempotency key has already been used for a different invoice cancellation.",
              "IDEMPOTENCY_CONFLICT"
            );
          }
          const payload = existingIdem.response_payload as {
            creditNote: InvoiceCreditNoteDto;
            invoice: InvoiceDetailDto;
          };
          await client.query("COMMIT");
          inTx = false;
          return { ...payload, replayed: true };
        }
      }

      // Permanent idempotency fallback after idempotency_records cache expiry
      const existingCreditNote = await findCreditNoteByIdempotencyKey(
        client,
        trimmedKey
      );
      if (existingCreditNote) {
        const matchesResolution =
          input.excessCashResolution === undefined ||
          input.excessCashResolution === existingCreditNote.excess_cash_resolution;
        if (
          existingCreditNote.invoice_id !== invoiceId ||
          existingCreditNote.authorized_by_owner_id !== actor.userId ||
          existingCreditNote.reason.trim() !== trimmedReason ||
          !matchesResolution
        ) {
          throw new ConflictError(
            "Idempotency key has already been used for a different credit note.",
            "IDEMPOTENCY_CONFLICT"
          );
        }
        const replayedInvoice = await findInvoiceDetailById(client, invoiceId);
        const replayedCredit = replayedInvoice?.creditNotes?.find(
          (cn) => cn.id === existingCreditNote.id
        );
        if (!replayedInvoice || !replayedCredit) {
          throw new Error("Persisted credit note could not be loaded for replay.");
        }
        await client.query("COMMIT");
        inTx = false;
        return {
          creditNote: replayedCredit,
          invoice: replayedInvoice,
          replayed: true,
        };
      }

      const locked = await lockInvoiceForCancellation(client, invoiceId);
      if (!locked) {
        throw new NotFoundError("Invoice not found.");
      }
      if (locked.status === "CANCELLED") {
        throw new ConflictError(
          `Invoice ${locked.invoiceNumber} is already cancelled.`,
          "INVOICE_ALREADY_CANCELLED"
        );
      }
      if (locked.status !== "ISSUED") {
        throw new ConflictError(
          `Invoice ${locked.invoiceNumber} cannot be cancelled in status ${locked.status}.`
        );
      }

      const grandTotalCents = parseScaledDecimal(
        locked.grandTotal,
        2,
        "Grand total"
      );
      const priorCreditedCents = parseScaledDecimal(
        locked.priorCredited,
        2,
        "Prior credited"
      );
      const grossPaidCents = parseScaledDecimal(locked.grossPaid, 2, "Gross paid");
      const adjustedCents = parseScaledDecimal(
        locked.adjustedAmount,
        2,
        "Adjusted amount"
      );
      const effectivePaidCents = grossPaidCents - adjustedCents;
      const creditAmountCents = grandTotalCents - priorCreditedCents;

      if (creditAmountCents <= 0n) {
        throw new ConflictError(
          `Invoice ${locked.invoiceNumber} has no remaining creditable commercial balance.`
        );
      }

      let resolvedExcessPolicy: "NONE" | "PENDING_CUSTOMER_REFUND";
      if (effectivePaidCents > 0n) {
        if (input.excessCashResolution === "NONE") {
          throw new ValidationError(
            `Invoice ${locked.invoiceNumber} has Rs. ${formatScaledDecimal(effectivePaidCents, 2)} in collected cash. Cancellation must explicitly record PENDING_CUSTOMER_REFUND rather than NONE.`
          );
        }
        resolvedExcessPolicy = "PENDING_CUSTOMER_REFUND";
      } else {
        if (input.excessCashResolution === "PENDING_CUSTOMER_REFUND") {
          throw new ValidationError(
            `Invoice ${locked.invoiceNumber} has zero effective cash collected; excessCashResolution must be NONE.`
          );
        }
        resolvedExcessPolicy = "NONE";
      }

      const creditAmountStr = formatScaledDecimal(creditAmountCents, 2);
      const createdCn = await insertCreditNote(client, {
        invoiceId: locked.id,
        authorizedByOwnerId: actor.userId,
        creditAmount: creditAmountStr,
        excessCashResolution: resolvedExcessPolicy,
        idempotencyKey: trimmedKey,
        reason: trimmedReason,
      });

      await markInvoiceCancelled(client, locked.id);

      await insertAuthAuditLog(client, {
        userId: actor.userId,
        action: "CANCEL_INVOICE",
        entityType: "INVOICE",
        entityId: String(locked.id),
        details: {
          invoiceNumber: locked.invoiceNumber,
          creditNoteId: createdCn.id,
          creditNoteNumber: createdCn.creditNoteNumber,
          creditAmount: creditAmountStr,
          effectivePaidOnInvoice: formatScaledDecimal(effectivePaidCents, 2),
          excessCashResolution: resolvedExcessPolicy,
          reason: trimmedReason,
        },
        ipAddress: actor.ipAddress,
      });

      const updatedInvoice = await findInvoiceDetailById(client, locked.id);
      if (!updatedInvoice) {
        throw new Error("Cancelled invoice could not be reloaded.");
      }
      const createdCreditNoteDto = updatedInvoice.creditNotes?.find(
        (cn) => cn.id === createdCn.id
      );
      if (!createdCreditNoteDto) {
        throw new Error("Created credit note missing from reloaded invoice.");
      }

      const responsePayload = {
        creditNote: createdCreditNoteDto,
        invoice: updatedInvoice,
      };

      await insertIdempotencyRecord(client, {
        idempotencyKey: trimmedKey,
        operationType: "CANCEL_INVOICE",
        requestHash,
        actorUserId: actor.userId,
        responseStatus: 200,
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
}
