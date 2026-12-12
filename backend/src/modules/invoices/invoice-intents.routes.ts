import { Router, type RequestHandler } from "express";
import { requireRole } from "../../middleware/auth.middleware.js";
import { InvoiceIntentsController } from "./invoice-intents.controller.js";
import type { InvoiceIntentsService } from "./invoice-intents.service.js";

export function createInvoiceIntentsRouter(
  service: InvoiceIntentsService,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  const controller = new InvoiceIntentsController(service);

  router.post("/preview", requireAuth, requireRole("OWNER", "CASHIER"), controller.preview);
  router.get(
    "/unresolved",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.unresolved
  );
  router.get(
    "/recent-committed",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.recentCommitted
  );
  router.post("/", requireAuth, requireRole("OWNER", "CASHIER"), controller.create);
  router.get("/:id", requireAuth, requireRole("OWNER", "CASHIER"), controller.getById);
  router.patch("/:id", requireAuth, requireRole("OWNER", "CASHIER"), controller.update);
  router.post("/:id/submit", requireAuth, requireRole("OWNER", "CASHIER"), controller.submit);
  router.post("/:id/cancel", requireAuth, requireRole("OWNER", "CASHIER"), controller.cancel);

  return router;
}
