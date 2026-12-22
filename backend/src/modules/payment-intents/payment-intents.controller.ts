import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { UnauthorizedError, ValidationError } from "../../errors/appError.js";
import type { PaymentIntentsService } from "./payment-intents.service.js";
import type { IntentActorContext } from "./payment-intents.types.js";

const moneyStringSchema = z
  .union([z.string(), z.number()])
  .transform((val) => String(val).trim())
  .refine((val) => /^\d+(\.\d{1,2})?$/.test(val), {
    message: "Monetary amount must be a positive decimal with up to 2 decimal places.",
  });

const allocationModeSchema = z.enum(["SINGLE", "FIFO", "MANUAL"]);

const manualAllocationItemSchema = z.object({
  invoiceId: z.number().int().positive(),
  amount: moneyStringSchema,
});

const dateEntryModeSchema = z.enum(["SAME_DAY", "LATE_ENTRY"]);
const stage17PaymentFieldsShape = {
  paymentDateEntryMode: dateEntryModeSchema.optional(),
  actualPaymentDate: z.string().trim().max(20).nullable().optional(),
  paymentMethod: z.string().trim().max(30).optional(),
  externalReference: z.string().trim().max(120).nullable().optional(),
  lateEntryReasonCode: z.string().trim().max(40).nullable().optional(),
  lateEntryReasonNote: z.string().trim().max(300).nullable().optional(),
  designatedReceiverStatus: z.string().trim().max(40).optional(),
  designatedReceiverUserId: z.string().uuid().nullable().optional(),
};

const previewSchema = z.object({
  customerId: z.number().int().positive(),
  allocationMode: allocationModeSchema,
  paymentAmount: moneyStringSchema,
  cashTendered: moneyStringSchema.nullable().optional(),
  manualAllocations: z.array(manualAllocationItemSchema).min(1).max(50).optional(),
  singleInvoiceId: z.number().int().positive().optional(),
  ...stage17PaymentFieldsShape,
});

const createIntentSchema = previewSchema.extend({
  clientIntentKey: z.string().trim().min(8).max(64),
});

const updateIntentSchema = z.object({
  expectedRevision: z.number().int().positive(),
  allocationMode: allocationModeSchema.optional(),
  paymentAmount: moneyStringSchema.optional(),
  cashTendered: moneyStringSchema.nullable().optional(),
  manualAllocations: z.array(manualAllocationItemSchema).min(1).max(50).optional(),
  singleInvoiceId: z.number().int().positive().optional(),
  confirmReady: z.boolean().optional(),
  acknowledgeConcurrentReadyIntent: z.boolean().optional(),
  ...stage17PaymentFieldsShape,
});

const submitIntentSchema = z.object({
  requestHash: z.string().trim().regex(/^[0-9a-f]{64}$/),
  notes: z.string().trim().max(500).nullable().optional(),
  cashReceiverUserId: z.string().uuid().optional(),
  receiverConfirmationReason: z.string().trim().min(5).max(500).optional(),
});

const cancelIntentSchema = z.object({
  reason: z.string().trim().min(5).max(500),
  cashReconciliationDecision: z
    .enum(["NOT_COLLECTED", "RETURNED_TO_CUSTOMER"])
    .optional(),
});

const supersedeIntentSchema = z.object({
  clientIntentKey: z.string().trim().min(8).max(64),
  allocationMode: allocationModeSchema.optional(),
  manualAllocations: z.array(manualAllocationItemSchema).min(1).max(50).optional(),
  singleInvoiceId: z.number().int().positive().optional(),
  confirmReady: z.boolean().optional(),
});

const uuidParamSchema = z.string().uuid();
const positiveIntParamSchema = z.coerce.number().int().positive();

function parseZodBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues[0]?.message ?? "Invalid request payload.",
      "VALIDATION_ERROR"
    );
  }
  return parsed.data;
}

function getActorContext(req: Request): IntentActorContext {
  const auth = req.auth;
  if (!auth) {
    throw new UnauthorizedError("Authentication required.", "UNAUTHORIZED");
  }
  return {
    userId: auth.user.id,
    role: auth.user.role,
    fullName: auth.user.fullName,
    ipAddress: req.ip ?? null,
  };
}

function parseOptionalCustomerIdQuery(req: Request): number | undefined {
  const raw = req.query.customerId;
  if (raw === undefined || raw === "") {
    return undefined;
  }
  const parsed = positiveIntParamSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Invalid customerId query parameter.", "VALIDATION_ERROR");
  }
  return parsed.data;
}

function parseUuidIdParam(req: Request): string {
  const parsed = uuidParamSchema.safeParse(req.params.id);
  if (!parsed.success) {
    throw new ValidationError("Invalid payment intent UUID.", "VALIDATION_ERROR");
  }
  return parsed.data;
}

export class PaymentIntentsController {
  constructor(private readonly service: PaymentIntentsService) {}

  preview = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActorContext(req);
      const input = parseZodBody(previewSchema, req.body);
      const data = await this.service.previewAllocation(input, actor);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  create = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActorContext(req);
      const input = parseZodBody(createIntentSchema, req.body);
      const result = await this.service.createOrRecoverIntent(input, actor);
      res.status(result.recovered ? 200 : 201).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  };

  update = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActorContext(req);
      const intentId = parseUuidIdParam(req);
      const input = parseZodBody(updateIntentSchema, req.body);
      const data = await this.service.updateDraftOrConfirmReady(
        intentId,
        input,
        actor
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  submit = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActorContext(req);
      const intentId = parseUuidIdParam(req);
      const input = parseZodBody(submitIntentSchema, req.body);
      const data = await this.service.submitReadyIntent(intentId, input, actor);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  supersede = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActorContext(req);
      const intentId = parseUuidIdParam(req);
      const input = parseZodBody(supersedeIntentSchema, req.body);
      const data = await this.service.supersedeStaleReadyIntent(
        intentId,
        input,
        actor
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  cancel = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActorContext(req);
      const intentId = parseUuidIdParam(req);
      const input = parseZodBody(cancelIntentSchema, req.body);
      const data = await this.service.cancelIntent(intentId, input, actor);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  getById = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActorContext(req);
      const intentId = parseUuidIdParam(req);
      const data = await this.service.getIntentById(intentId, actor);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  unresolved = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActorContext(req);
      const customerId = parseOptionalCustomerIdQuery(req);
      const data = await this.service.getUnresolvedIntents(actor, customerId);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  recentCommitted = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActorContext(req);
      const customerId = parseOptionalCustomerIdQuery(req);
      const data = await this.service.getRecentCommittedIntents(
        actor,
        customerId
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  collectionReceipt = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      getActorContext(req);
      const parsed = positiveIntParamSchema.safeParse(req.params.id);
      if (!parsed.success) {
        throw new ValidationError("Invalid collection batch id.", "VALIDATION_ERROR");
      }
      const data = await this.service.getCombinedCollectionReceipt(parsed.data);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };
}
