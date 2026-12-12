import type { Request, Response } from "express";
import { z } from "zod";
import { UnauthorizedError, ValidationError } from "../../errors/appError.js";
import type { InvoicesService } from "./invoices.service.js";

const PAYMENT_STATUS_FILTERS = new Set([
  "UNPAID",
  "PARTIALLY_PAID",
  "PAID",
  "CANCELLED",
  "REFUND_DUE",
]);

const outstandingSearchSchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(["ALL", "UNPAID", "PARTIAL"]).optional(),
  customerId: z.coerce.number().int().positive().optional(),
  dateFrom: z.string().trim().optional(),
  dateTo: z.string().trim().optional(),
  sort: z.enum(["oldest_first", "recent_first"]).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const cancelInvoiceSchema = z.object({
  reason: z
    .string({ error: "Cancellation reason is required." })
    .trim()
    .min(10, "Cancellation reason must be at least 10 characters.")
    .max(500),
  excessCashResolution: z.enum(["NONE", "PENDING_CUSTOMER_REFUND"]).optional(),
  idempotencyKey: z
    .string({ error: "Idempotency key is required." })
    .trim()
    .min(16, "Idempotency key must be at least 16 characters.")
    .max(64, "Idempotency key must be at most 64 characters."),
});

const decimalInputSchema = z.union([
  z.string().trim().min(1),
  z.number().finite(),
]);

const createInvoiceSchema = z
  .object({
    customerId: z.number().int().positive().optional(),
    customer: z
      .object({
        name: z
          .string()
          .trim()
          .min(2, "Customer name must be at least 2 characters.")
          .max(150, "Customer name must be at most 150 characters."),
        phone: z
          .string()
          .trim()
          .min(7, "Phone number must be at least 7 characters.")
          .max(20, "Phone number must be at most 20 characters."),
        location: z
          .string()
          .trim()
          .min(2, "Location must be at least 2 characters.")
          .max(255, "Location must be at most 255 characters."),
        notes: z.string().trim().max(500).optional().nullable(),
      })
      .optional(),
    vehicleCategory: z
      .enum(["TRACTOR", "TIPPER"], {
        error: "Vehicle category must be either TRACTOR or TIPPER.",
      })
      .optional(),
    items: z
      .array(
        z.object({
          materialId: z.number().int().positive(),
          quantity: decimalInputSchema,
          pricingUnit: z.enum(["FT3", "LOAD"]).optional(),
          vehicleCategory: z
            .enum(["TRACTOR", "TIPPER"], {
              error: "Item vehicle category must be either TRACTOR or TIPPER.",
            })
            .optional(),
        })
      )
      .min(1, "At least one material item is required.")
      .max(50, "Cannot exceed 50 items per invoice."),
    hasTransport: z.boolean(),
    transportFee: decimalInputSchema,

    initialPaymentAmount: decimalInputSchema.optional(),
    initialCashTendered: decimalInputSchema.optional(),
    initialPaymentNotes: z.string().trim().max(500).optional().nullable(),
    remarks: z.string().trim().max(1000).optional().nullable(),
    invoiceRemarks: z.string().trim().max(1000).optional().nullable(),

    idempotencyKey: z
      .string({ error: "Idempotency key is required." })
      .trim()
      .min(16, "Idempotency key must be at least 16 characters.")
      .max(64, "Idempotency key must be at most 64 characters."),
  })
  .refine(
    (data) =>
      (data.customerId !== undefined) !== (data.customer !== undefined),
    {
      message:
        "Provide either customerId for an existing customer or customer details for a new customer.",
    }
  )
  .superRefine((data, ctx) => {
    for (let i = 0; i < data.items.length; i += 1) {
      const item = data.items[i];
      if (!item.vehicleCategory && !data.vehicleCategory) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", i, "vehicleCategory"],
          message:
            "Each invoice item must specify a vehicle category (TRACTOR or TIPPER).",
        });
      }
      if (
        data.vehicleCategory &&
        item.vehicleCategory &&
        item.vehicleCategory !== data.vehicleCategory
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", i, "vehicleCategory"],
          message:
            "Item vehicle category cannot conflict with top-level invoice vehicleCategory.",
        });
      }
    }
  });

export class InvoicesController {
  constructor(private readonly invoicesService: InvoicesService) {}

  list = async (req: Request, res: Response): Promise<void> => {
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 100) : undefined;
    const statusRaw =
      typeof req.query.status === "string" ? req.query.status.trim() : undefined;
    if (statusRaw && !PAYMENT_STATUS_FILTERS.has(statusRaw)) {
      throw new ValidationError("Invalid invoice payment status filter.");
    }

    const limitRaw =
      typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? limitRaw : 50;

    const invoices = await this.invoicesService.listInvoices({
      q,
      paymentStatus: statusRaw,
      limit,
    });

    res.status(200).json({
      success: true,
      data: { invoices },
    });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const invoiceId = Number(rawId);
    if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
      throw new ValidationError("Invalid invoice identifier.");
    }

    const invoice = await this.invoicesService.getInvoiceById(invoiceId);
    res.status(200).json({
      success: true,
      data: { invoice },
    });
  };

  create = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError("Authentication required.");
    }

    if (req.body && typeof req.body === "object") {
      const forbiddenKeys = [
        "unitPrice",
        "unit_price",
        "lineTotal",
        "line_total",
        "price",
        "pricePerLoad",
        "price_per_load",
        "pricePerFt3",
        "price_per_ft3",
        "unitSnapshot",
        "unit_snapshot",
        "vehicleCategorySnapshot",
        "vehicle_category_snapshot",
        "pricingType",
        "pricing_type",
        "subtotal",
        "grandTotal",
        "grand_total",
      ];
      const bodyObj = req.body as Record<string, unknown>;
      for (const k of forbiddenKeys) {
        if (k in bodyObj) {
          throw new ValidationError(
            "Prices, line totals, and unit snapshots are server-controlled and cannot be supplied by the client."
          );
        }
      }
      if (Array.isArray(bodyObj.items)) {
        for (const item of bodyObj.items) {
          if (item && typeof item === "object") {
            const itemObj = item as Record<string, unknown>;
            for (const k of forbiddenKeys) {
              if (k in itemObj) {
                throw new ValidationError(
                  "Item prices, line totals, and unit snapshots are server-controlled and cannot be supplied by the client."
                );
              }
            }
          }
        }
      }
    }

    const parsed = createInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Invalid invoice request payload."
      );
    }

    const ipAddress = (req.ip || req.socket.remoteAddress || "unknown").slice(
      0,
      45
    );
    const result = await this.invoicesService.issueInvoice(parsed.data, {
      userId: req.auth.user.id,
      ipAddress,
    });

    res.status(201).json({
      success: true,
      data: {
        invoice: result.invoice,
        replayed: result.replayed,
      },
    });
  };

  listOutstanding = async (req: Request, res: Response): Promise<void> => {
    const parsed = outstandingSearchSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ??
          "Invalid outstanding invoice search parameters."
      );
    }
    const outstanding = await this.invoicesService.listOutstandingForCollection(
      parsed.data
    );
    res.status(200).json({
      success: true,
      data: { outstanding },
    });
  };

  cancel = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError("Authentication required.");
    }
    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const invoiceId = Number(rawId);
    if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
      throw new ValidationError("Valid numeric invoice ID is required.");
    }

    const parsed = cancelInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Invalid invoice cancellation payload."
      );
    }

    const ipAddress = (req.ip || req.socket.remoteAddress || "unknown").slice(
      0,
      45
    );
    const result = await this.invoicesService.cancelInvoice(
      invoiceId,
      parsed.data,
      {
        userId: req.auth.user.id,
        ipAddress,
      }
    );

    res.status(200).json({
      success: true,
      data: {
        creditNote: result.creditNote,
        invoice: result.invoice,
        replayed: result.replayed,
      },
    });
  };
}
