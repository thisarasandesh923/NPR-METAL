import type { UserRole } from "./auth.ts";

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
