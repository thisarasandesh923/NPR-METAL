import { Router, type RequestHandler } from "express";
import { requireRole } from "../../middleware/auth.middleware.js";
import { CustomersController } from "./customers.controller.js";
import type { CustomersService } from "./customers.service.js";

export function createCustomersRouter(
  customersService: CustomersService,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  const controller = new CustomersController(customersService);

  // Preserve existing customer search and creation endpoints
  router.get(
    "/",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.search
  );
  router.post(
    "/",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.create
  );

  // Paginated directory with dynamic balance aggregates
  router.get(
    "/directory",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.directory
  );

  // Customer account statement (chronological ledger + running balance)
  router.get(
    "/:id/statement",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.statement
  );

  // Customer details with linked invoice history
  router.get(
    "/:id",
    requireAuth,
    requireRole("OWNER", "CASHIER"),
    controller.getById
  );

  // Owner-only customer update
  router.put(
    "/:id",
    requireAuth,
    requireRole("OWNER"),
    controller.update
  );

  return router;
}
