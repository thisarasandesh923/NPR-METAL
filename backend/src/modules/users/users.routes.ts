import { Router, type RequestHandler } from "express";
import { requireRole } from "../../middleware/auth.middleware.js";
import { UsersController } from "./users.controller.js";
import type { UsersService } from "./users.service.js";

export function createUsersRouter(
  usersService: UsersService,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  const controller = new UsersController(usersService);
  const ownerGuard = requireRole("OWNER");

  router.get("/", requireAuth, ownerGuard, controller.listUsers);
  router.get("/:id", requireAuth, ownerGuard, controller.getUserDetail);
  router.post("/", requireAuth, ownerGuard, controller.createCashier);
  router.put("/:id", requireAuth, ownerGuard, controller.updateCashierProfile);
  router.post("/:id/status", requireAuth, ownerGuard, controller.setCashierStatus);
  router.post("/:id/reset-password", requireAuth, ownerGuard, controller.resetCashierPassword);

  return router;
}
