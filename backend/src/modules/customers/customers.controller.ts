import type { Request, Response } from "express";
import { z } from "zod";
import { UnauthorizedError, ValidationError } from "../../errors/appError.js";
import type { CustomersService } from "./customers.service.js";

const createCustomerSchema = z.object({
  name: z
    .string({ error: "Customer name is required." })
    .trim()
    .min(2, "Customer name must be at least 2 characters.")
    .max(150, "Customer name must be at most 150 characters."),
  phone: z
    .string({ error: "Phone number is required." })
    .trim()
    .min(7, "Phone number must be at least 7 characters.")
    .max(20, "Phone number must be at most 20 characters."),
  location: z
    .string({ error: "Location is required." })
    .trim()
    .min(2, "Location must be at least 2 characters.")
    .max(255, "Location must be at most 255 characters."),
  notes: z.string().trim().max(500).optional().nullable(),
});

const updateCustomerSchema = z.object({
  name: z
    .string({ error: "Customer name is required." })
    .trim()
    .min(2, "Customer name must be at least 2 characters.")
    .max(150, "Customer name must be at most 150 characters."),
  phone: z
    .string({ error: "Phone number is required." })
    .trim()
    .min(7, "Phone number must be at least 7 characters.")
    .max(20, "Phone number must be at most 20 characters."),
  location: z
    .string({ error: "Location is required." })
    .trim()
    .min(2, "Location must be at least 2 characters.")
    .max(255, "Location must be at most 255 characters."),
  notes: z.string().trim().max(500).optional().nullable(),
});

const statementQuerySchema = z.object({
  preset: z.string().trim().optional(),
  date: z.string().trim().optional(),
  dateFrom: z.string().trim().optional(),
  dateTo: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

function parsePositiveIntParam(raw: unknown, name: string): number {
  const str = Array.isArray(raw) ? raw[0] : typeof raw === "string" ? raw : undefined;
  const parsed = Number(str);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ValidationError(`Invalid ${name}. Expected a positive integer.`);
  }
  return parsed;
}

export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  search = async (req: Request, res: Response): Promise<void> => {
    const rawQuery = typeof req.query.q === "string" ? req.query.q : "";
    if (rawQuery.length > 100) {
      throw new ValidationError("Search query exceeds 100 characters.");
    }
    const customers = await this.customersService.listOrSearch(rawQuery);
    res.status(200).json({
      success: true,
      data: { customers },
    });
  };

  directory = async (req: Request, res: Response): Promise<void> => {
    const rawQuery = typeof req.query.q === "string" ? req.query.q : "";
    if (rawQuery.length > 100) {
      throw new ValidationError("Search query exceeds 100 characters.");
    }

    const hasBalance =
      req.query.hasBalance === "true" || req.query.hasBalance === "1";

    const page =
      req.query.page !== undefined
        ? Math.max(1, parseInt(String(req.query.page), 10) || 1)
        : 1;

    const limit =
      req.query.limit !== undefined
        ? Math.max(1, Math.min(100, parseInt(String(req.query.limit), 10) || 50))
        : 50;

    const result = await this.customersService.getDirectory({
      q: rawQuery,
      hasBalance,
      page,
      limit,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const customerId = parsePositiveIntParam(req.params.id, "customer ID");
    const detail = await this.customersService.getCustomerDetail(customerId);

    res.status(200).json({
      success: true,
      data: detail,
    });
  };

  create = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError("Authentication required.");
    }
    const parsed = createCustomerSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Invalid customer payload."
      );
    }

    const ipAddress = (req.ip || req.socket.remoteAddress || "unknown").slice(
      0,
      45
    );
    const customer = await this.customersService.create(parsed.data, {
      userId: req.auth.user.id,
      ipAddress,
    });

    res.status(201).json({
      success: true,
      data: { customer },
    });
  };

  update = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError("Authentication required.");
    }
    const customerId = parsePositiveIntParam(req.params.id, "customer ID");

    const parsed = updateCustomerSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Invalid customer payload."
      );
    }

    const ipAddress = (req.ip || req.socket.remoteAddress || "unknown").slice(
      0,
      45
    );
    const customer = await this.customersService.update(customerId, parsed.data, {
      userId: req.auth.user.id,
      ipAddress,
    });

    res.status(200).json({
      success: true,
      data: { customer },
    });
  };

  statement = async (req: Request, res: Response): Promise<void> => {
    const customerId = parsePositiveIntParam(req.params.id, "customer ID");
    const parsed = statementQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid customer statement query parameters.");
    }
    const statement = await this.customersService.getCustomerStatement(
      customerId,
      parsed.data
    );
    res.status(200).json({
      success: true,
      data: { statement },
    });
  };
}
