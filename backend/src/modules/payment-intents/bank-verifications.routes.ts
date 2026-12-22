import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { UnauthorizedError, ValidationError } from "../../errors/appError.js";
import { requireRole } from "../../middleware/auth.middleware.js";
import type { PaymentIntentsService } from "./payment-intents.service.js";
import type { IntentActorContext } from "./payment-intents.types.js";

const uuidParamSchema = z.string().uuid();

const verifyBankSchema = z.object({
  idempotencyKey: z.string().trim().min(16).max(128),
  notes: z.string().trim().max(500).nullable().optional(),
});

const rejectBankSchema = z.object({
  idempotencyKey: z.string().trim().min(16).max(128),
  reason: z.string().trim().min(5).max(300),
});

function getOwnerActor(req: Request): IntentActorContext {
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

export function createBankVerificationsRouter(
  paymentIntentsService: PaymentIntentsService,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  const ownerGuard = requireRole("OWNER");

  router.get(
    "/pending",
    requireAuth,
    ownerGuard,
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const actor = getOwnerActor(req);
        const data = await paymentIntentsService.listPendingBankVerifications(actor);
        res.status(200).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:intentId/verify",
    requireAuth,
    ownerGuard,
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const actor = getOwnerActor(req);
        const idParsed = uuidParamSchema.safeParse(req.params.intentId);
        if (!idParsed.success) {
          throw new ValidationError("Invalid payment intent UUID.", "VALIDATION_ERROR");
        }
        const bodyParsed = verifyBankSchema.safeParse(req.body);
        if (!bodyParsed.success) {
          throw new ValidationError(
            bodyParsed.error.issues[0]?.message ?? "Invalid verification payload.",
            "VALIDATION_ERROR"
          );
        }
        const data = await paymentIntentsService.verifyBankPaymentIntent(
          idParsed.data,
          bodyParsed.data,
          actor
        );
        res.status(200).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:intentId/reject",
    requireAuth,
    ownerGuard,
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const actor = getOwnerActor(req);
        const idParsed = uuidParamSchema.safeParse(req.params.intentId);
        if (!idParsed.success) {
          throw new ValidationError("Invalid payment intent UUID.", "VALIDATION_ERROR");
        }
        const bodyParsed = rejectBankSchema.safeParse(req.body);
        if (!bodyParsed.success) {
          throw new ValidationError(
            bodyParsed.error.issues[0]?.message ?? "Invalid rejection payload.",
            "VALIDATION_ERROR"
          );
        }
        const data = await paymentIntentsService.rejectBankPaymentIntent(
          idParsed.data,
          bodyParsed.data,
          actor
        );
        res.status(200).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
