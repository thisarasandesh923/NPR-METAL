import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { z } from "zod";
import { UnauthorizedError, ValidationError } from "../../errors/appError.js";
import { requireRole } from "../../middleware/auth.middleware.js";
import { ATTRIBUTION_REASON_CODES } from "../historical-recovery/historical-recovery.types.js";
import type { CashAccountabilityService } from "./cash-accountability.service.js";
import {
  CASH_CUSTODY_TYPES,
  CASH_MOVEMENT_TYPES,
  OWNER_RESOLUTION_STATUSES,
  type CashAccountabilityActor,
} from "./cash-accountability.types.js";

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const summaryQuerySchema = z.object({
  dateFrom: isoDateSchema,
  dateTo: isoDateSchema,
  custodyType: z.enum(["ALL", ...CASH_CUSTODY_TYPES]).default("ALL"),
  custodyUserId: z.string().uuid().optional(),
});

const movementSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(128),
  businessDate: isoDateSchema,
  movementType: z.enum(CASH_MOVEMENT_TYPES),
  custodyType: z.enum(CASH_CUSTODY_TYPES).optional(),
  custodyUserId: z.string().uuid().nullable().optional(),
  fromCustodyType: z.enum(CASH_CUSTODY_TYPES).optional(),
  fromUserId: z.string().uuid().nullable().optional(),
  amount: z.union([z.string(), z.number()]).transform((v) => String(v)),
  bankReference: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().min(5).max(500),
  reversesMovementId: z.coerce.number().int().positive().optional(),
});

const reconciliationSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(128),
  businessDate: isoDateSchema,
  custodyType: z.enum(CASH_CUSTODY_TYPES),
  custodyUserId: z.string().uuid().nullable().optional(),
  actualCountedCash: z
    .union([z.string(), z.number()])
    .nullable()
    .transform((v) => (v === null ? null : String(v))),
  cashierExplanation: z.string().trim().max(500).nullable().optional(),
  ownerResolutionStatus: z.enum(OWNER_RESOLUTION_STATUSES),
  ownerResolutionNote: z.string().trim().max(500).nullable().optional(),
});

const custodyVerifySchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(128),
  paymentId: z.coerce.number().int().positive(),
  expectedRevision: z.coerce.number().int().min(0),
  custodyStatus: z.enum([
    "RECORDED_USER",
    "DESIGNATED_USER",
    "UNKNOWN_HISTORICAL",
  ]),
  custodyUserId: z.string().uuid().nullable().optional(),
  effectiveBusinessDate: isoDateSchema.optional(),
  reasonCode: z.enum(ATTRIBUTION_REASON_CODES),
  ownerReviewNote: z.string().trim().min(10).max(500),
});

function getActor(req: Request): CashAccountabilityActor {
  if (!req.auth) {
    throw new UnauthorizedError("Authentication required.", "UNAUTHORIZED");
  }
  return {
    userId: req.auth.user.id,
    role: req.auth.user.role,
    fullName: req.auth.user.fullName,
    ipAddress: req.ip ?? null,
  };
}

function parseOrThrow<T>(schema: z.ZodSchema<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join("; "),
      "VALIDATION_ERROR"
    );
  }
  return parsed.data;
}

export function createCashAccountabilityRouter(
  service: CashAccountabilityService,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  const ownerOnly = [requireAuth, requireRole("OWNER")];

  router.get(
    "/summary",
    ...ownerOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const query = parseOrThrow(summaryQuerySchema, req.query);
        const summary = await service.getSummary(query, getActor(req));
        res.status(200).json({ success: true, data: summary });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/movements",
    ...ownerOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = parseOrThrow(movementSchema, req.body);
        const result = await service.recordMovement(body, getActor(req));
        res.status(200).json({ success: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/reconciliations",
    ...ownerOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = parseOrThrow(reconciliationSchema, req.body);
        const result = await service.recordReconciliation(body, getActor(req));
        res.status(200).json({ success: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/custody-verifications",
    ...ownerOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = parseOrThrow(custodyVerifySchema, req.body);
        const result = await service.verifyHistoricalCustody(body, getActor(req));
        res.status(200).json({ success: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
