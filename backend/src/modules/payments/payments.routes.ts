import { Router, type RequestHandler } from "express";
import { requireRole } from "../../middleware/auth.middleware.js";
import { PaymentsController } from "./payments.controller.js";
import type { PaymentsService } from "./payments.service.js";

export function createPaymentsRouter(
  paymentsService: PaymentsService,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  const controller = new PaymentsController(paymentsService);

  router.post(
    "/",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.record
  );

  router.get(
    "/idempotency/:key",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.recoveryStatus
  );

  router.get(
    "/:id/receipt",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.receipt
  );

  router.post(
    "/:id/adjust",
    requireAuth,
    requireRole("OWNER"),
    controller.adjust
  );

  return router;
}
