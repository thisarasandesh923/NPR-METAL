import type { UserRole } from "../auth/auth.types.js";

export interface ManagedUserRecord {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  activeSessionCount: number;
  lastLoginAt: string | null;
}

export interface UserAccountAuditRecord {
  id: number;
  actorUserId: string | null;
  actorUsername: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface UserDetailWithHistory {
  user: ManagedUserRecord;
  history: UserAccountAuditRecord[];
}

export interface CreateCashierInput {
  username: string;
  fullName: string;
  password: string;
  isActive?: boolean;
}

export interface UpdateCashierProfileInput {
  fullName: string;
  reason?: string | null;
}

export interface SetCashierStatusInput {
  isActive: boolean;
  reason: string;
}

export interface ResetCashierPasswordInput {
  newPassword: string;
  reason: string;
}

export interface UserAdminActorContext {
  userId: string;
  username: string;
  fullName: string;
  role: UserRole;
  ipAddress: string;
}
