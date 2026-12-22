import { Router, type RequestHandler } from "express";
import { requireRole } from "../../middleware/auth.middleware.js";
import { ReportsController } from "./reports.controller.js";
import type { ReportsService } from "./reports.service.js";

export function createReportsRouter(
  reportsService: ReportsService,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  const controller = new ReportsController(reportsService);

  router.get(
    "/overview",
    requireAuth,
    requireRole("OWNER"),
    controller.overview
  );

  router.get(
    "/financial",
    requireAuth,
    requireRole("OWNER"),
    controller.financial
  );

  router.get(
    "/financial/trends",
    requireAuth,
    requireRole("OWNER"),
    controller.financialTrends
  );

  router.get(
    "/financial/stage17",
    requireAuth,
    requireRole("OWNER"),
    controller.stage17Financial
  );

  router.get(
    "/financial/lifetime-summary",
    requireAuth,
    requireRole("OWNER"),
    controller.stage17LifetimeSummary
  );

  router.get(
    "/financial/stage17/drill-down/:topic",
    requireAuth,
    requireRole("OWNER"),
    controller.stage17DrillDown
  );

  router.get(
    "/financial/drill-down/sales",
    requireAuth,
    requireRole("OWNER"),
    controller.salesDrillDown
  );

  router.get(
    "/financial/drill-down/receipts",
    requireAuth,
    requireRole("OWNER"),
    controller.receiptsDrillDown
  );

  router.get(
    "/financial/drill-down/outstanding",
    requireAuth,
    requireRole("OWNER"),
    controller.outstandingDrillDown
  );

  router.get(
    "/financial/drill-down/expenses",
    requireAuth,
    requireRole("OWNER"),
    controller.expensesDrillDown
  );

  router.get(
    "/financial/drill-down/cash-flow",
    requireAuth,
    requireRole("OWNER"),
    controller.cashFlowDrillDown
  );

  router.get(
    "/operations",
    requireAuth,
    requireRole("OWNER"),
    controller.operations
  );

  router.get(
    "/export",
    requireAuth,
    requireRole("OWNER"),
    controller.exportGeneral
  );

  router.get(
    "/export/payroll",
    requireAuth,
    requireRole("OWNER"),
    controller.exportPayroll
  );

  return router;
}
