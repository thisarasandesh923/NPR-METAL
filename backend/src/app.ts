import express, { type Express, type RequestHandler } from "express";
import type { Pool } from "pg";
import {
  resolveSecurityConfig,
  type SecurityConfig,
} from "./config/securityConfig.js";
import { requireRole } from "./middleware/auth.middleware.js";
import { errorHandler, notFoundHandler } from "./middleware/error.middleware.js";
import {
  createCorsAndOriginMiddleware,
  requireCsrfHeaderMiddleware,
  securityHeadersMiddleware,
} from "./middleware/security.middleware.js";
import { createApprovalsRouter } from "./modules/approvals/approvals.routes.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import type { UserRole } from "./modules/auth/auth.types.js";
import { createCustomersRouter } from "./modules/customers/customers.routes.js";
import { CustomersService } from "./modules/customers/customers.service.js";
import { createInvoicesRouter } from "./modules/invoices/invoices.routes.js";
import { InvoicesService } from "./modules/invoices/invoices.service.js";
import { createInvoiceIntentsRouter } from "./modules/invoices/invoice-intents.routes.js";
import { InvoiceIntentsService } from "./modules/invoices/invoice-intents.service.js";
import { createMachinesRouters } from "./modules/machines/machines.routes.js";
import { MachinesService } from "./modules/machines/machines.service.js";
import { createMaterialsRouter } from "./modules/materials/materials.routes.js";
import { MaterialsService } from "./modules/materials/materials.service.js";
import { createPaymentsRouter } from "./modules/payments/payments.routes.js";
import { PaymentsService } from "./modules/payments/payments.service.js";
import { createPaymentIntentsRouters } from "./modules/payment-intents/payment-intents.routes.js";
import { createBankVerificationsRouter } from "./modules/payment-intents/bank-verifications.routes.js";
import { createHistoricalRecoveryRouter } from "./modules/historical-recovery/historical-recovery.routes.js";
import { HistoricalRecoveryService } from "./modules/historical-recovery/historical-recovery.service.js";
import { createCashAccountabilityRouter } from "./modules/cash-accountability/cash-accountability.routes.js";
import { CashAccountabilityService } from "./modules/cash-accountability/cash-accountability.service.js";
import { PaymentIntentsService } from "./modules/payment-intents/payment-intents.service.js";
import { createPayrollRouters } from "./modules/payroll/payroll.routes.js";
import { PayrollService } from "./modules/payroll/payroll.service.js";
import { createProductionRouter } from "./modules/production/production.routes.js";
import { ProductionService } from "./modules/production/production.service.js";
import { createReportsRouter } from "./modules/reports/reports.routes.js";
import { ReportsService } from "./modules/reports/reports.service.js";
import { createUsersRouter } from "./modules/users/users.routes.js";
import { UsersService } from "./modules/users/users.service.js";
import { createWorkersRouters } from "./modules/workers/workers.routes.js";
import { WorkersService } from "./modules/workers/workers.service.js";

export interface AppDependencies {
  pool: Pool;
  securityConfig?: SecurityConfig;
  registerExtraRoutes?: (
    app: Express,
    guards: {
      requireAuth: RequestHandler;
      requireRole: (...roles: UserRole[]) => RequestHandler;
    }
  ) => void;
}

export function createApp(deps: AppDependencies): Express {
  const securityConfig = deps.securityConfig ?? resolveSecurityConfig();
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", securityConfig.trustProxy);

  app.use(securityHeadersMiddleware);
  app.use(
    createCorsAndOriginMiddleware(
      securityConfig.allowedOrigins,
      securityConfig.isProduction
    )
  );
  app.use(express.json({ limit: "64kb" }));
  app.use("/api", requireCsrfHeaderMiddleware);

  app.get("/api/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "NPR Metal Crusher API",
      timestamp: new Date().toISOString(),
    });
  });

  const authService = new AuthService(deps.pool, securityConfig);
  const { router: authRouter, requireAuth } = createAuthRouter(
    authService,
    securityConfig
  );
  app.use("/api/auth", authRouter);

  app.use(
    "/api/materials",
    createMaterialsRouter(new MaterialsService(deps.pool), requireAuth)
  );
  app.use(
    "/api/customers",
    createCustomersRouter(new CustomersService(deps.pool), requireAuth)
  );
  app.use(
    "/api/invoices",
    createInvoicesRouter(new InvoicesService(deps.pool), requireAuth)
  );
  app.use(
    "/api/invoice-intents",
    createInvoiceIntentsRouter(new InvoiceIntentsService(deps.pool), requireAuth)
  );
  app.use(
    "/api/payments",
    createPaymentsRouter(new PaymentsService(deps.pool), requireAuth)
  );
  const paymentIntentsService = new PaymentIntentsService(deps.pool);
  const { paymentIntentsRouter, collectionsRouter } =
    createPaymentIntentsRouters(paymentIntentsService, requireAuth);
  app.use("/api/payment-intents", paymentIntentsRouter);
  app.use("/api/collections", collectionsRouter);
  app.use(
    "/api/owner/bank-verifications",
    createBankVerificationsRouter(paymentIntentsService, requireAuth)
  );
  const historicalRecoveryService = new HistoricalRecoveryService(deps.pool);
  app.use(
    "/api/owner/historical-recovery",
    createHistoricalRecoveryRouter(
      historicalRecoveryService,
      requireAuth
    )
  );
  app.use(
    "/api/owner/cash-accountability",
    createCashAccountabilityRouter(
      new CashAccountabilityService(deps.pool, historicalRecoveryService),
      requireAuth
    )
  );
  app.use(
    "/api/reports",
    createReportsRouter(new ReportsService(deps.pool), requireAuth)
  );

  const { workersRouter, attendanceRouter } = createWorkersRouters(
    new WorkersService(deps.pool),
    requireAuth
  );
  app.use("/api/workers", workersRouter);
  app.use("/api/attendance", attendanceRouter);

  const { machinesRouter, machineLogsRouter } = createMachinesRouters(
    new MachinesService(deps.pool),
    requireAuth
  );
  app.use("/api/machines", machinesRouter);
  app.use("/api/machine-logs", machineLogsRouter);

  app.use(
    "/api/production",
    createProductionRouter(new ProductionService(deps.pool), requireAuth)
  );
  app.use("/api/approvals", createApprovalsRouter(deps.pool, requireAuth));

  const { payrollRouter, expensesRouter } = createPayrollRouters(
    new PayrollService(deps.pool),
    requireAuth
  );
  app.use("/api/payroll", payrollRouter);
  app.use("/api/expenses", expensesRouter);
  app.use("/api/users", createUsersRouter(new UsersService(deps.pool), requireAuth));

  if (deps.registerExtraRoutes) {
    if (
      securityConfig.isProduction ||
      process.env.NODE_ENV?.trim().toLowerCase() === "production"
    ) {
      throw new Error(
        "Test-only registerExtraRoutes hook cannot be registered in production."
      );
    }
    deps.registerExtraRoutes(app, { requireAuth, requireRole });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}