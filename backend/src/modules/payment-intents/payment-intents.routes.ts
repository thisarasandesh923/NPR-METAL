import { Router, type RequestHandler } from "express";
import { requireRole } from "../../middleware/auth.middleware.js";
import { PaymentIntentsController } from "./payment-intents.controller.js";
import type { PaymentIntentsService } from "./payment-intents.service.js";

export function createPaymentIntentsRouters(
  service: PaymentIntentsService,
  requireAuth: RequestHandler
): {
  paymentIntentsRouter: Router;
  collectionsRouter: Router;
} {
  const controller = new PaymentIntentsController(service);

  const paymentIntentsRouter = Router();
  paymentIntentsRouter.post(
    "/preview",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.preview
  );
  paymentIntentsRouter.get(
    "/unresolved",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.unresolved
  );
  paymentIntentsRouter.get(
    "/recent-committed",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.recentCommitted
  );
  paymentIntentsRouter.post(
    "/",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.create
  );
  paymentIntentsRouter.get(
    "/:id",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.getById
  );
  paymentIntentsRouter.patch(
    "/:id",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.update
  );
  paymentIntentsRouter.post(
    "/:id/submit",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.submit
  );
  paymentIntentsRouter.post(
    "/:id/supersede",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.supersede
  );
  paymentIntentsRouter.post(
    "/:id/cancel",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.cancel
  );

  const collectionsRouter = Router();
  collectionsRouter.get(
    "/:id/receipt",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.collectionReceipt
  );

  return {
    paymentIntentsRouter,
    collectionsRouter,
  };
}
