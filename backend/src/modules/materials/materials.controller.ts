import type { Request, Response } from "express";
import { z } from "zod";
import {
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from "../../errors/appError.js";
import type { MaterialsService } from "./materials.service.js";
import type { VehicleCategory } from "./materials.types.js";

const createMaterialSchema = z.object({
  name: z
    .string({ error: "Material name is required." })
    .trim()
    .min(1, "Material name is required.")
    .max(100, "Material name must be at most 100 characters."),
  code: z
    .string({ error: "Material code is required." })
    .trim()
    .min(1, "Material code is required.")
    .max(20, "Material code must be at most 20 characters.")
    .regex(
      /^[A-Za-z0-9/_.\- "']+$/,
      "Material code may only contain letters, numbers, spaces, and / _ - . \" ' characters."
    ),
  tractorPricePerFt3: z.union([
    z.string({ error: "Tractor price (Rs./ft³) is required." }).trim().min(1, "Tractor price (Rs./ft³) is required."),
    z.number({ error: "Tractor price (Rs./ft³) must be a valid number." }).finite(),
  ]),
  tipperPricePerFt3: z.union([
    z.string({ error: "Tipper price (Rs./ft³) is required." }).trim().min(1, "Tipper price (Rs./ft³) is required."),
    z.number({ error: "Tipper price (Rs./ft³) must be a valid number." }).finite(),
  ]),
});

const updatePriceSchema = z
  .object({
    vehicleCategory: z.enum(["TRACTOR", "TIPPER"]).optional(),
    pricingUnit: z.enum(["FT3", "LOAD"]).optional(),
    newPrice: z.union([z.string().trim().min(1), z.number().finite()]).optional(),
    newLoadPrice: z.union([z.string().trim().min(1), z.number().finite()]).optional(),
    reason: z
      .string({ error: "Price change reason is required." })
      .trim()
      .min(5, "Reason must be at least 5 characters.")
      .max(500, "Reason must be at most 500 characters."),
    expectedVersion: z
      .number({ error: "expectedVersion is required." })
      .int()
      .positive("expectedVersion must be a positive integer."),
    isActive: z.boolean().optional(),
  })
  .refine(
    (data) => data.newPrice !== undefined || data.newLoadPrice !== undefined,
    { message: "Selling price is required." }
  );

const updateStatusSchema = z.object({
  isActive: z.boolean({ error: "isActive boolean is required." }),
  expectedVersion: z
    .number({ error: "expectedVersion is required." })
    .int()
    .positive("expectedVersion must be a positive integer."),
  reason: z
    .string()
    .trim()
    .min(5, "Reason must be at least 5 characters.")
    .max(500, "Reason must be at most 500 characters.")
    .optional(),
});

const initializeFixedPriceSchema = z.object({
  tractorPricePerLoad: z.union([
    z
      .string({ error: "Full Tractor load price (Rs./Load) is required." })
      .trim()
      .min(1, "Full Tractor load price (Rs./Load) is required."),
    z
      .number({ error: "Full Tractor load price (Rs./Load) must be a valid number." })
      .finite(),
  ]),
  tipperPricePerLoad: z.union([
    z
      .string({ error: "Full Tipper load price (Rs./Load) is required." })
      .trim()
      .min(1, "Full Tipper load price (Rs./Load) is required."),
    z
      .number({ error: "Full Tipper load price (Rs./Load) must be a valid number." })
      .finite(),
  ]),
  reason: z
    .string({ error: "Initialization reason is required." })
    .trim()
    .min(5, "Reason must be at least 5 characters.")
    .max(500, "Reason must be at most 500 characters."),
  activate: z.boolean().optional(),
  expectedMaterialVersion: z.number().int().positive().optional(),
  expectedTractorVersion: z.number().int().positive().optional(),
  expectedTipperVersion: z.number().int().positive().optional(),
});

function rejectClassificationOverride(body: unknown): void {
  if (!body || typeof body !== "object") {
    return;
  }
  const obj = body as Record<string, unknown>;
  if (
    "pricingType" in obj ||
    "pricing_type" in obj ||
    "fixedPriceInitialized" in obj ||
    "fixed_price_initialized" in obj ||
    "fixedPriceInitializedByUserId" in obj ||
    "fixed_price_initialized_by_user_id" in obj ||
    "fixedPriceInitializedAt" in obj ||
    "fixed_price_initialized_at" in obj
  ) {
    throw new ForbiddenError(
      "Material pricing classification and initialization state are server-controlled."
    );
  }
}

export class MaterialsController {
  constructor(private readonly materialsService: MaterialsService) {}

  listMaterials = async (req: Request, res: Response): Promise<void> => {
    const canViewInactive =
      req.auth?.user.role === "OWNER" || req.auth?.user.role === "CASHIER";
    const includeInactive =
      canViewInactive && req.query.includeInactive === "true";
    const materials = await this.materialsService.getMaterials(includeInactive);
    res.status(200).json({
      success: true,
      data: { materials },
    });
  };

  listActive = this.listMaterials;

  createMaterial = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError("Authentication required.");
    }
    if (req.auth.user.role !== "OWNER" && req.auth.user.role !== "CASHIER") {
      throw new ForbiddenError(
        "Only Owner and Cashier accounts are permitted to create new materials."
      );
    }

    rejectClassificationOverride(req.body);

    const parsed = createMaterialSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Invalid material payload."
      );
    }

    const ipAddress = (req.ip || req.socket.remoteAddress || "unknown").slice(
      0,
      45
    );
    const material = await this.materialsService.createMaterial(
      {
        name: parsed.data.name,
        code: parsed.data.code,
        tractorPricePerFt3: parsed.data.tractorPricePerFt3,
        tipperPricePerFt3: parsed.data.tipperPricePerFt3,
      },
      {
        userId: req.auth.user.id,
        username: req.auth.user.username,
        role: req.auth.user.role,
        ipAddress,
      }
    );

    res.status(201).json({
      success: true,
      data: { material },
    });
  };

  listHistory = async (req: Request, res: Response): Promise<void> => {
    if (req.auth && req.auth.user.role !== "OWNER") {
      throw new ForbiddenError(
        "Only Owner accounts are permitted to view material price audit history."
      );
    }

    let materialId: number | undefined;
    if (req.query.materialId !== undefined && req.query.materialId !== "") {
      const parsed = Number(req.query.materialId);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new ValidationError("Invalid materialId filter.");
      }
      materialId = parsed;
    }

    let vehicleCategory: VehicleCategory | "ALL" | undefined;
    if (typeof req.query.vehicleCategory === "string" && req.query.vehicleCategory.trim() !== "") {
      const cat = req.query.vehicleCategory.trim().toUpperCase();
      if (cat === "TRACTOR" || cat === "TIPPER" || cat === "ALL") {
        vehicleCategory = cat as VehicleCategory | "ALL";
      } else {
        throw new ValidationError("Invalid vehicleCategory filter. Must be TRACTOR, TIPPER, or ALL.");
      }
    }

    const userId =
      typeof req.query.userId === "string" && req.query.userId.trim() !== ""
        ? req.query.userId.trim()
        : typeof req.query.cashierId === "string" && req.query.cashierId.trim() !== ""
        ? req.query.cashierId.trim()
        : undefined;

    const dateFrom =
      typeof req.query.dateFrom === "string" && req.query.dateFrom.trim() !== ""
        ? req.query.dateFrom.trim()
        : undefined;

    const dateTo =
      typeof req.query.dateTo === "string" && req.query.dateTo.trim() !== ""
        ? req.query.dateTo.trim()
        : undefined;

    const history = await this.materialsService.getPriceHistory({
      materialId,
      vehicleCategory,
      userId,
      dateFrom,
      dateTo,
    });

    res.status(200).json({
      success: true,
      data: { history },
    });
  };

  listActivity = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError("Authentication required.");
    }
    if (req.auth.user.role !== "OWNER") {
      throw new ForbiddenError(
        "Only Owner accounts are permitted to view material activity audit logs."
      );
    }

    let materialId: number | undefined;
    if (req.query.materialId !== undefined && req.query.materialId !== "") {
      const parsed = Number(req.query.materialId);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new ValidationError("Invalid materialId filter.");
      }
      materialId = parsed;
    }

    const action =
      typeof req.query.action === "string" && req.query.action.trim() !== ""
        ? req.query.action.trim().toUpperCase()
        : undefined;

    const userId =
      typeof req.query.userId === "string" && req.query.userId.trim() !== ""
        ? req.query.userId.trim()
        : undefined;

    const dateFrom =
      typeof req.query.dateFrom === "string" && req.query.dateFrom.trim() !== ""
        ? req.query.dateFrom.trim()
        : undefined;

    const dateTo =
      typeof req.query.dateTo === "string" && req.query.dateTo.trim() !== ""
        ? req.query.dateTo.trim()
        : undefined;

    const activity = await this.materialsService.getMaterialActivity({
      materialId,
      action,
      userId,
      dateFrom,
      dateTo,
    });

    res.status(200).json({
      success: true,
      data: { activity },
    });
  };

  updatePrice = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError("Authentication required.");
    }
    if (req.auth.user.role !== "OWNER" && req.auth.user.role !== "CASHIER") {
      throw new ForbiddenError(
        "Only Owner and Cashier accounts are permitted to update material prices."
      );
    }

    rejectClassificationOverride(req.body);

    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const materialId = Number(rawId);
    if (!Number.isInteger(materialId) || materialId <= 0) {
      throw new ValidationError("Invalid material ID.");
    }

    const parsed = updatePriceSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Invalid price update payload."
      );
    }

    const ipAddress = (req.ip || req.socket.remoteAddress || "unknown").slice(
      0,
      45
    );
    const material = await this.materialsService.updatePrice(
      {
        materialId,
        vehicleCategory: parsed.data.vehicleCategory,
        pricingUnit: parsed.data.pricingUnit,
        newPrice: parsed.data.newPrice,
        newLoadPrice: parsed.data.newLoadPrice,
        reason: parsed.data.reason,
        expectedVersion: parsed.data.expectedVersion,
        isActive: parsed.data.isActive,
      },
      {
        userId: req.auth.user.id,
        username: req.auth.user.username,
        role: req.auth.user.role,
        ipAddress,
      }
    );

    res.status(200).json({
      success: true,
      data: { material },
    });
  };

  updateStatus = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError("Authentication required.");
    }
    if (req.auth.user.role !== "OWNER" && req.auth.user.role !== "CASHIER") {
      throw new ForbiddenError(
        "Only Owner and Cashier accounts are permitted to activate or deactivate materials."
      );
    }

    rejectClassificationOverride(req.body);

    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const materialId = Number(rawId);
    if (!Number.isInteger(materialId) || materialId <= 0) {
      throw new ValidationError("Invalid material ID.");
    }

    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Invalid material status payload."
      );
    }

    const ipAddress = (req.ip || req.socket.remoteAddress || "unknown").slice(
      0,
      45
    );
    const material = await this.materialsService.updateMaterialStatus(
      {
        materialId,
        isActive: parsed.data.isActive,
        expectedVersion: parsed.data.expectedVersion,
        reason: parsed.data.reason,
      },
      {
        userId: req.auth.user.id,
        username: req.auth.user.username,
        role: req.auth.user.role,
        ipAddress,
      }
    );

    res.status(200).json({
      success: true,
      data: { material },
    });
  };

  initializeFixedPrice = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError("Authentication required.");
    }
    if (req.auth.user.role !== "OWNER") {
      throw new ForbiddenError(
        "Only Owner accounts are permitted to initialize fixed material prices."
      );
    }

    rejectClassificationOverride(req.body);

    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const materialId = Number(rawId);
    if (!Number.isInteger(materialId) || materialId <= 0) {
      throw new ValidationError("Invalid material ID.");
    }

    if (
      req.body &&
      typeof req.body === "object" &&
      ("tractorPricePerFt3" in (req.body as Record<string, unknown>) ||
        "tipperPricePerFt3" in (req.body as Record<string, unknown>))
    ) {
      throw new ValidationError(
        "Fixed materials use per-load pricing. Provide tractorPricePerLoad and tipperPricePerLoad (Rs./Load); ft³ initialization fields are not accepted."
      );
    }

    const parsed = initializeFixedPriceSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Invalid fixed-price initialization payload."
      );
    }

    const ipAddress = (req.ip || req.socket.remoteAddress || "unknown").slice(
      0,
      45
    );
    const material = await this.materialsService.initializeFixedMaterial(
      {
        materialId,
        tractorPricePerLoad: parsed.data.tractorPricePerLoad,
        tipperPricePerLoad: parsed.data.tipperPricePerLoad,
        reason: parsed.data.reason,
        activate: parsed.data.activate,
        expectedMaterialVersion: parsed.data.expectedMaterialVersion,
        expectedTractorVersion: parsed.data.expectedTractorVersion,
        expectedTipperVersion: parsed.data.expectedTipperVersion,
      },
      {
        userId: req.auth.user.id,
        username: req.auth.user.username,
        role: req.auth.user.role,
        ipAddress,
      }
    );

    res.status(200).json({
      success: true,
      data: { material },
    });
  };
}
