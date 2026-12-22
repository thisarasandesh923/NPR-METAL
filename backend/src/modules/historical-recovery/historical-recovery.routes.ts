import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { UnauthorizedError, ValidationError } from "../../errors/appError.js";
import { requireRole } from "../../middleware/auth.middleware.js";
import type { HistoricalRecoveryService } from "./historical-recovery.service.js";
import {
  ATTRIBUTION_REASON_CODES,
  ATTRIBUTION_STATUSES,
  HISTORICAL_CUSTODY_STATUSES,
  HISTORICAL_ENTITY_TYPES,
  type HistoricalActorContext,
} from "./historical-recovery.types.js";

const entityTypeSchema = z.enum(HISTORICAL_ENTITY_TYPES);

const listRecordsQuerySchema = z.object({
  entityType: z.enum(["ALL", ...HISTORICAL_ENTITY_TYPES]).default("ALL"),
  search: z.string().trim().max(120).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  onlyUnverified: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const attributionItemSchema = z.object({
  entityType: entityTypeSchema,
  entityId: z.coerce.number().int().positive(),
  expectedRevision: z.coerce.number().int().min(0),
  attributionStatus: z.enum(ATTRIBUTION_STATUSES),
  effectiveBusinessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effectiveSecondaryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  effectivePaymentMethod: z
    .enum(["CASH", "BANK_DEPOSIT", "BANK_TRANSFER"])
    .nullable()
    .optional(),
  effectiveExternalReference: z.string().trim().max(120).nullable().optional(),
  effectiveCustodyStatus: z.enum(HISTORICAL_CUSTODY_STATUSES).nullable().optional(),
  effectiveCustodyUserId: z.string().uuid().nullable().optional(),
});

const previewBatchSchema = z.object({
  reasonCode: z.enum(ATTRIBUTION_REASON_CODES),
  ownerReviewNote: z.string().trim().min(10).max(1000),
  items: z.array(attributionItemSchema).min(1).max(50),
});

const commitBatchSchema = previewBatchSchema.extend({
  idempotencyKey: z.string().trim().min(16).max(128),
});

function getOwnerActor(req: Request): HistoricalActorContext {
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

export function createHistoricalRecoveryRouter(
  service: HistoricalRecoveryService,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  const requireOwner = requireRole("OWNER");

  router.get(
    "/records",
    requireAuth,
    requireOwner,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = listRecordsQuerySchema.safeParse(req.query);
        if (!parsed.success) {
          throw new ValidationError(
            parsed.error.issues[0]?.message ?? "Invalid query parameters."
          );
        }
        const actor = getOwnerActor(req);
        const data = await service.listRecords(parsed.data, actor);
        res.status(200).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/records/:entityType/:entityId/history",
    requireAuth,
    requireOwner,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsedType = entityTypeSchema.safeParse(req.params.entityType);
        const entityId = Number(req.params.entityId);
        if (!parsedType.success || !Number.isInteger(entityId) || entityId <= 0) {
          throw new ValidationError("Valid entityType and positive entityId are required.");
        }
        const actor = getOwnerActor(req);
        const data = await service.getRecordHistory(parsedType.data, entityId, actor);
        res.status(200).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/batches",
    requireAuth,
    requireOwner,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = getOwnerActor(req);
        const batches = await service.listBatches(actor);
        res.status(200).json({ success: true, data: { batches } });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/batches/preview",
    requireAuth,
    requireOwner,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = previewBatchSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError(
            parsed.error.issues[0]?.message ?? "Invalid attribution preview payload."
          );
        }
        const actor = getOwnerActor(req);
        const preview = await service.previewBatch(parsed.data, actor);
        res.status(200).json({ success: true, data: preview });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/batches",
    requireAuth,
    requireOwner,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = commitBatchSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError(
            parsed.error.issues[0]?.message ?? "Invalid attribution batch payload."
          );
        }
        const actor = getOwnerActor(req);
        const result = await service.commitBatch(parsed.data, actor);
        res.status(200).json({ success: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
