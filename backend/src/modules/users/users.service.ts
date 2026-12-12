import type { Pool } from "pg";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors/appError.js";
import { hashPassword } from "../auth/password.js";
import {
  findManagedUserById,
  findUserByNormalizedUsername,
  insertCashierUser,
  insertUserAdminAuditLog,
  listManagedUsers,
  listUserAccountHistory,
  revokeAllUserSessions,
  updateCashierActiveStatus,
  updateCashierFullName,
  updateCashierPasswordHash,
} from "./users.repository.js";
import type {
  CreateCashierInput,
  ManagedUserRecord,
  ResetCashierPasswordInput,
  SetCashierStatusInput,
  UpdateCashierProfileInput,
  UserAdminActorContext,
  UserDetailWithHistory,
} from "./users.types.js";

export function validatePasswordStrength(password: string): void {
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    throw new ValidationError(
      "Password must be between 8 and 128 characters long."
    );
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new ValidationError(
      "Password must contain at least one uppercase letter, one lowercase letter, and one number."
    );
  }
}

export class UsersService {
  constructor(private readonly pool: Pool) {}

  async listUsers(filters: {
    search?: string;
    status?: "ALL" | "ACTIVE" | "INACTIVE";
    role?: "ALL" | "CASHIER" | "OWNER";
  }): Promise<ManagedUserRecord[]> {
    return listManagedUsers(this.pool, filters);
  }

  async getUserDetail(userId: string): Promise<UserDetailWithHistory> {
    const user = await findManagedUserById(this.pool, userId);
    if (!user) {
      throw new NotFoundError("User account not found.");
    }
    const history = await listUserAccountHistory(this.pool, userId);
    return { user, history };
  }

  async createCashier(
    input: CreateCashierInput,
    actor: UserAdminActorContext
  ): Promise<ManagedUserRecord> {
    if (actor.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can create cashier accounts.");
    }

    const username = input.username.trim();
    const fullName = input.fullName.trim();
    const normalizedUsername = username.toLowerCase();

    if (username.length < 3 || username.length > 50 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
      throw new ValidationError(
        "Username must be 3-50 characters and contain only letters, numbers, '.', '_' or '-'."
      );
    }
    if (fullName.length < 2 || fullName.length > 100) {
      throw new ValidationError("Full name must be between 2 and 100 characters.");
    }
    validatePasswordStrength(input.password);

    const passwordHash = await hashPassword(input.password);
    const isActive = input.isActive ?? true;

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const existing = await findUserByNormalizedUsername(client, normalizedUsername);
      if (existing) {
        throw new ConflictError(`Username "${username}" is already registered.`);
      }

      const created = await insertCashierUser(client, {
        actorUserId: actor.userId,
        username,
        passwordHash,
        fullName,
        isActive,
      });

      await insertUserAdminAuditLog(client, {
        actorUserId: actor.userId,
        action: "CASHIER_CREATED",
        targetUserId: created.id,
        details: {
          username: created.username,
          fullName: created.fullName,
          role: "CASHIER",
          isActive: created.isActive,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      return created;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      const pgCode = (err as { code?: string })?.code;
      if (pgCode === "23505") {
        throw new ConflictError(`Username "${username}" is already registered.`);
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async updateCashierProfile(
    userId: string,
    input: UpdateCashierProfileInput,
    actor: UserAdminActorContext
  ): Promise<ManagedUserRecord> {
    if (actor.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can update cashier accounts.");
    }
    const fullName = input.fullName.trim();
    if (fullName.length < 2 || fullName.length > 100) {
      throw new ValidationError("Full name must be between 2 and 100 characters.");
    }
    const reason = input.reason?.trim() || null;

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const existing = await findManagedUserById(client, userId, { forUpdate: true });
      if (!existing) {
        throw new NotFoundError("Cashier account not found.");
      }
      if (existing.role !== "CASHIER") {
        throw new ForbiddenError(
          "Owner accounts cannot be modified through cashier administration."
        );
      }

      const updated = await updateCashierFullName(client, userId, fullName);

      await insertUserAdminAuditLog(client, {
        actorUserId: actor.userId,
        action: "CASHIER_UPDATED",
        targetUserId: userId,
        details: {
          username: existing.username,
          previous: { fullName: existing.fullName },
          next: { fullName: updated.fullName },
          reason,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      return updated;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async setCashierStatus(
    userId: string,
    input: SetCashierStatusInput,
    actor: UserAdminActorContext
  ): Promise<{ user: ManagedUserRecord; revokedSessionCount: number }> {
    if (actor.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can activate or deactivate cashiers.");
    }
    if (userId === actor.userId) {
      throw new ForbiddenError("You cannot deactivate your own Owner account.");
    }
    const reason = input.reason.trim();
    if (reason.length < 5) {
      throw new ValidationError("Business reason must be at least 5 characters.");
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const existing = await findManagedUserById(client, userId, { forUpdate: true });
      if (!existing) {
        throw new NotFoundError("Cashier account not found.");
      }
      if (existing.role !== "CASHIER") {
        throw new ForbiddenError(
          "Owner accounts cannot be deactivated or modified here."
        );
      }

      let revokedSessionCount = 0;
      if (!input.isActive) {
        revokedSessionCount = await revokeAllUserSessions(client, userId);
      }

      const updated = await updateCashierActiveStatus(client, userId, input.isActive);

      await insertUserAdminAuditLog(client, {
        actorUserId: actor.userId,
        action: input.isActive ? "CASHIER_REACTIVATED" : "CASHIER_DEACTIVATED",
        targetUserId: userId,
        details: {
          username: existing.username,
          previousIsActive: existing.isActive,
          newIsActive: updated.isActive,
          revokedSessionCount,
          reason,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      return { user: updated, revokedSessionCount };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async resetCashierPassword(
    userId: string,
    input: ResetCashierPasswordInput,
    actor: UserAdminActorContext
  ): Promise<{ userId: string; username: string; revokedSessionCount: number }> {
    if (actor.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can reset cashier passwords.");
    }
    const reason = input.reason.trim();
    if (reason.length < 5) {
      throw new ValidationError("Business reason must be at least 5 characters.");
    }
    validatePasswordStrength(input.newPassword);

    const passwordHash = await hashPassword(input.newPassword);

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const existing = await findManagedUserById(client, userId, { forUpdate: true });
      if (!existing) {
        throw new NotFoundError("Cashier account not found.");
      }
      if (existing.role !== "CASHIER") {
        throw new ForbiddenError(
          "Owner password resets are restricted to the hardened offline CLI recovery tool."
        );
      }

      await updateCashierPasswordHash(client, userId, passwordHash);
      const revokedSessionCount = await revokeAllUserSessions(client, userId);

      await insertUserAdminAuditLog(client, {
        actorUserId: actor.userId,
        action: "CASHIER_PASSWORD_RESET",
        targetUserId: userId,
        details: {
          username: existing.username,
          revokedSessionCount,
          reason,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      return {
        userId: existing.id,
        username: existing.username,
        revokedSessionCount,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
