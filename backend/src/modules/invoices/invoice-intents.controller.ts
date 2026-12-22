import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { UnauthorizedError, ValidationError } from "../../errors/appError.js";
import type { InvoiceIntentsService } from "./invoice-intents.service.js";
import type { InvoiceIntentActorContext } from "./invoice-intents.types.js";

const vehicleCategorySchema = z.enum(["TRACTOR", "TIPPER"]);
const pricingUnitSchema = z.enum(["FT3", "LOAD"]);

const itemSchema = z.object({
  materialId: z.number().int().positive(),
  quantity: z.union([z.string().trim().min(1), z.number().positive()]),
  vehicleCategory: vehicleCategorySchema.optional(),
  pricingUnit: pricingUnitSchema.optional(),
});

const newCustomerSchema = z.object({
  name: z.string().trim().min(2).max(150),
  phone: z.string().trim().min(7).max(20),
  location: z.string().trim().min(2).max(255),
  notes: z.string().trim().max(500).nullable().optional(),
});

const dateEntryModeSchema = z.enum(["SAME_DAY", "LATE_ENTRY"]);
const stage17FieldsShape = {
  saleDateEntryMode: dateEntryModeSchema.optional(),
  actualSaleDate: z.string().trim().max(20).nullable().optional(),
  saleLateEntryReasonCode: z.string().trim().max(40).nullable().optional(),
  saleLateEntryReasonNote: z.string().trim().max(300).nullable().optional(),
  initialPaymentDateEntryMode: dateEntryModeSchema.optional(),
  initialPaymentDate: z.string().trim().max(20).nullable().optional(),
  initialPaymentMethod: z.string().trim().max(30).optional(),
  initialPaymentReference: z.string().trim().max(120).nullable().optional(),
  initialPaymentLateReasonCode: z.string().trim().max(40).nullable().optional(),
  initialPaymentLateReasonNote: z.string().trim().max(300).nullable().optional(),
  designatedReceiverStatus: z.string().trim().max(40).optional(),
  designatedReceiverUserId: z.string().uuid().nullable().optional(),
};

const previewSchema = z.object({
  customerId: z.number().int().positive().optional(),
  customer: newCustomerSchema.optional(),
  vehicleCategory: vehicleCategorySchema.optional(),
  items: z.array(itemSchema).min(1).max(50),
  hasTransport: z.boolean(),
  transportFee: z.union([z.string().trim().min(1), z.number().nonnegative()]),
  initialPaymentAmount: z.union([z.string().trim().min(1), z.number().nonnegative()]).optional(),
  initialCashTendered: z
    .union([z.string().trim().min(1), z.number().nonnegative()])
    .nullable()
    .optional(),
  initialPaymentNotes: z.string().trim().max(500).nullable().optional(),
  remarks: z.string().trim().max(500).nullable().optional(),
  replacesInvoiceId: z.number().int().positive().nullable().optional(),
  ...stage17FieldsShape,
});

const createSchema = previewSchema.extend({
  clientIntentKey: z.string().trim().min(16).max(64),
});

const updateSchema = z.object({
  expectedRevision: z.number().int().positive(),
  customerId: z.number().int().positive().optional(),
  customer: newCustomerSchema.optional(),
  vehicleCategory: vehicleCategorySchema.optional(),
  items: z.array(itemSchema).min(1).max(50).optional(),
  hasTransport: z.boolean().optional(),
  transportFee: z.union([z.string().trim().min(1), z.number().nonnegative()]).optional(),
  initialPaymentAmount: z.union([z.string().trim().min(1), z.number().nonnegative()]).optional(),
  initialCashTendered: z
    .union([z.string().trim().min(1), z.number().nonnegative()])
    .nullable()
    .optional(),
  initialPaymentNotes: z.string().trim().max(500).nullable().optional(),
  remarks: z.string().trim().max(500).nullable().optional(),
  confirmReady: z.boolean().optional(),
  ...stage17FieldsShape,
});

const submitSchema = z.object({
  requestHash: z.string().trim().regex(/^[0-9a-f]{64}$/),
  cashReceiverUserId: z.string().uuid().optional(),
  receiverConfirmationReason: z.string().trim().min(5).max(500).optional(),
});

const cancelSchema = z.object({
  reason: z.string().trim().min(5).max(500),
  cashReconciliationDecision: z
    .enum(["NOT_COLLECTED", "RETURNED_TO_CUSTOMER"])
    .optional(),
});

const uuidParamSchema = z.string().uuid();

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues[0]?.message ?? "Invalid request payload.",
      "VALIDATION_ERROR"
    );
  }
  return parsed.data;
}

function getActor(req: Request): InvoiceIntentActorContext {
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

function parseUuidParam(req: Request): string {
  const parsed = uuidParamSchema.safeParse(req.params.id);
  if (!parsed.success) {
    throw new ValidationError("Invalid invoice intent ID.", "VALIDATION_ERROR");
  }
  return parsed.data;
}

export class InvoiceIntentsController {
  constructor(private readonly service: InvoiceIntentsService) {}

  preview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(req);
      const input = parseBody(previewSchema, req.body);
      const data = await this.service.previewIssuance(input, actor);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(req);
      const input = parseBody(createSchema, req.body);
      const data = await this.service.createOrRecoverIntent(input, actor);
      res.status(data.recovered ? 200 : 201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(req);
      const intentId = parseUuidParam(req);
      const input = parseBody(updateSchema, req.body);
      const data = await this.service.updateDraftOrConfirmReady(intentId, input, actor);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  submit = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(req);
      const intentId = parseUuidParam(req);
      const input = parseBody(submitSchema, req.body);
      const data = await this.service.submitReadyIntent(intentId, input, actor);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  cancel = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(req);
      const intentId = parseUuidParam(req);
      const input = parseBody(cancelSchema, req.body);
      const data = await this.service.cancelIntent(intentId, input, actor);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(req);
      const intentId = parseUuidParam(req);
      const data = await this.service.getIntentById(intentId, actor);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

  unresolved = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(req);
      const data = await this.service.getUnresolvedIntents(actor);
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
      const actor = getActor(req);
      const data = await this.service.getRecentCommittedIntents(actor);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };
}
