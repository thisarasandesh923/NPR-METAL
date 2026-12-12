import type { Request, Response } from "express";
import { z } from "zod";
import { UnauthorizedError, ValidationError } from "../../errors/appError.js";
import type { UsersService } from "./users.service.js";
import type { UserAdminActorContext } from "./users.types.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const listUsersQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(["ALL", "ACTIVE", "INACTIVE"]).optional(),
  role: z.enum(["ALL", "CASHIER", "OWNER"]).optional(),
});

const createCashierSchema = z
  .object({
    username: z.string().trim().min(3).max(50),
    fullName: z.string().trim().min(2).max(100),
    password: z.string().min(8).max(128),
    isActive: z.boolean().optional(),
    role: z.literal("CASHIER").optional(),
  })
  .strict();

const updateCashierProfileSchema = z
  .object({
    fullName: z.string().trim().min(2).max(100),
    reason: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

const setCashierStatusSchema = z
  .object({
    isActive: z.boolean(),
    reason: z.string().trim().min(5, "Business reason must be at least 5 characters.").max(500),
  })
  .strict();

const resetCashierPasswordSchema = z
  .object({
    newPassword: z.string().min(8).max(128),
    reason: z.string().trim().min(5, "Business reason must be at least 5 characters.").max(500),
  })
  .strict();

function parseUserId(raw: string | string[] | undefined): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val || !UUID_REGEX.test(val)) {
    throw new ValidationError("Invalid user id.");
  }
  return val;
}

function getActor(req: Request): UserAdminActorContext {
  if (!req.auth) {
    throw new UnauthorizedError();
  }
  const ipAddress = (req.ip || req.socket.remoteAddress || "unknown").slice(0, 45);
  return {
    userId: req.auth.user.id,
    username: req.auth.user.username,
    fullName: req.auth.user.fullName,
    role: req.auth.user.role,
    ipAddress,
  };
}

export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  listUsers = async (req: Request, res: Response): Promise<void> => {
    const parsed = listUsersQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid user filter.");
    }
    const users = await this.usersService.listUsers(parsed.data);
    res.status(200).json({ success: true, data: { users } });
  };

  getUserDetail = async (req: Request, res: Response): Promise<void> => {
    const userId = parseUserId(req.params.id);
    const detail = await this.usersService.getUserDetail(userId);
    res.status(200).json({ success: true, data: detail });
  };

  createCashier = async (req: Request, res: Response): Promise<void> => {
    const actor = getActor(req);
    const parsed = createCashierSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid cashier payload.");
    }
    const user = await this.usersService.createCashier(
      {
        username: parsed.data.username,
        fullName: parsed.data.fullName,
        password: parsed.data.password,
        isActive: parsed.data.isActive,
      },
      actor
    );
    res.status(201).json({ success: true, data: { user } });
  };

  updateCashierProfile = async (req: Request, res: Response): Promise<void> => {
    const actor = getActor(req);
    const userId = parseUserId(req.params.id);
    const parsed = updateCashierProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid profile update.");
    }
    const user = await this.usersService.updateCashierProfile(userId, parsed.data, actor);
    res.status(200).json({ success: true, data: { user } });
  };

  setCashierStatus = async (req: Request, res: Response): Promise<void> => {
    const actor = getActor(req);
    const userId = parseUserId(req.params.id);
    const parsed = setCashierStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid status update.");
    }
    const result = await this.usersService.setCashierStatus(userId, parsed.data, actor);
    res.status(200).json({ success: true, data: result });
  };

  resetCashierPassword = async (req: Request, res: Response): Promise<void> => {
    const actor = getActor(req);
    const userId = parseUserId(req.params.id);
    const parsed = resetCashierPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid password reset request.");
    }
    const result = await this.usersService.resetCashierPassword(userId, parsed.data, actor);
    res.status(200).json({ success: true, data: result });
  };
}
