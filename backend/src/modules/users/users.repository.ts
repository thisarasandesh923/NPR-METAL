import type { Pool, PoolClient } from "pg";
import type {
  ManagedUserRecord,
  UserAccountAuditRecord,
} from "./users.types.js";

export type DbClient = Pool | PoolClient;

interface UserRow {
  id: string;
  username: string;
  full_name: string;
  role: "OWNER" | "CASHIER";
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
  active_session_count: number;
  last_login_at: Date | null;
}

function mapUserRow(row: UserRow): ManagedUserRecord {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    isActive: row.is_active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    activeSessionCount: Number(row.active_session_count ?? 0),
    lastLoginAt: row.last_login_at ? row.last_login_at.toISOString() : null,
  };
}

export async function listManagedUsers(
  client: DbClient,
  filters: {
    search?: string;
    status?: "ALL" | "ACTIVE" | "INACTIVE";
    role?: "ALL" | "CASHIER" | "OWNER";
  }
): Promise<ManagedUserRecord[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.role && filters.role !== "ALL") {
    params.push(filters.role);
    conditions.push(`u.role = $${params.length}`);
  }
  if (filters.status === "ACTIVE") {
    conditions.push(`u.is_active = true`);
  } else if (filters.status === "INACTIVE") {
    conditions.push(`u.is_active = false`);
  }
  if (filters.search && filters.search.trim().length > 0) {
    params.push(`%${filters.search.trim().toLowerCase()}%`);
    conditions.push(
      `(LOWER(u.username) LIKE $${params.length} OR LOWER(u.full_name) LIKE $${params.length})`
    );
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const res = await client.query<UserRow>(
    `SELECT
       u.id,
       u.username,
       u.full_name,
       u.role,
       u.is_active,
       u.created_at,
       u.updated_at,
       (
         SELECT COUNT(*)::int
         FROM public.user_sessions s
         WHERE s.user_id = u.id
           AND s.expires_at > NOW()
       ) AS active_session_count,
       (
         SELECT MAX(al.created_at)
         FROM public.audit_logs al
         WHERE al.user_id = u.id
           AND al.entity_type = 'AUTH_LOGIN'
           AND al.action = 'LOGIN_SUCCEEDED'
       ) AS last_login_at
     FROM public.users u
     ${whereClause}
     ORDER BY
       CASE WHEN u.role = 'OWNER' THEN 0 ELSE 1 END ASC,
       u.is_active DESC,
       LOWER(u.username) ASC`,
    params
  );

  return res.rows.map(mapUserRow);
}

export async function findManagedUserById(
  client: DbClient,
  userId: string,
  options?: { forUpdate?: boolean }
): Promise<ManagedUserRecord | null> {
  const lockClause = options?.forUpdate ? "FOR UPDATE OF u" : "";
  const res = await client.query<UserRow>(
    `SELECT
       u.id,
       u.username,
       u.full_name,
       u.role,
       u.is_active,
       u.created_at,
       u.updated_at,
       (
         SELECT COUNT(*)::int
         FROM public.user_sessions s
         WHERE s.user_id = u.id
           AND s.expires_at > NOW()
       ) AS active_session_count,
       (
         SELECT MAX(al.created_at)
         FROM public.audit_logs al
         WHERE al.user_id = u.id
           AND al.entity_type = 'AUTH_LOGIN'
           AND al.action = 'LOGIN_SUCCEEDED'
       ) AS last_login_at
     FROM public.users u
     WHERE u.id = $1
     LIMIT 1
     ${lockClause}`,
    [userId]
  );
  return res.rows[0] ? mapUserRow(res.rows[0]) : null;
}

export async function findUserByNormalizedUsername(
  client: DbClient,
  normalizedUsername: string
): Promise<{ id: string } | null> {
  const res = await client.query<{ id: string }>(
    `SELECT id FROM public.users WHERE LOWER(username) = $1 LIMIT 1`,
    [normalizedUsername]
  );
  return res.rows[0] ?? null;
}

export async function insertCashierUser(
  client: PoolClient,
  input: {
    actorUserId: string;
    username: string;
    passwordHash: string;
    fullName: string;
    isActive: boolean;
  }
): Promise<ManagedUserRecord> {
  const res = await client.query<UserRow>(
    `SELECT
       id,
       username,
       full_name,
       role,
       is_active,
       created_at,
       updated_at,
       0::int AS active_session_count,
       NULL::timestamptz AS last_login_at
     FROM public.create_cashier_account($1, $2, $3, $4, $5)`,
    [input.actorUserId, input.username, input.passwordHash, input.fullName, input.isActive]
  );
  return mapUserRow(res.rows[0]);
}

export async function updateCashierFullName(
  client: PoolClient,
  userId: string,
  fullName: string
): Promise<ManagedUserRecord> {
  const res = await client.query<UserRow>(
    `UPDATE public.users
     SET full_name = $2,
         updated_at = NOW()
     WHERE id = $1
     RETURNING
       id,
       username,
       full_name,
       role,
       is_active,
       created_at,
       updated_at,
       (
         SELECT COUNT(*)::int
         FROM public.user_sessions s
         WHERE s.user_id = users.id
           AND s.expires_at > NOW()
       ) AS active_session_count,
       (
         SELECT MAX(al.created_at)
         FROM public.audit_logs al
         WHERE al.user_id = users.id
           AND al.entity_type = 'AUTH_LOGIN'
           AND al.action = 'LOGIN_SUCCEEDED'
       ) AS last_login_at`,
    [userId, fullName]
  );
  return mapUserRow(res.rows[0]);
}

export async function updateCashierActiveStatus(
  client: PoolClient,
  userId: string,
  isActive: boolean
): Promise<ManagedUserRecord> {
  const res = await client.query<UserRow>(
    `UPDATE public.users
     SET is_active = $2,
         updated_at = NOW()
     WHERE id = $1
     RETURNING
       id,
       username,
       full_name,
       role,
       is_active,
       created_at,
       updated_at,
       (
         SELECT COUNT(*)::int
         FROM public.user_sessions s
         WHERE s.user_id = users.id
           AND s.expires_at > NOW()
       ) AS active_session_count,
       (
         SELECT MAX(al.created_at)
         FROM public.audit_logs al
         WHERE al.user_id = users.id
           AND al.entity_type = 'AUTH_LOGIN'
           AND al.action = 'LOGIN_SUCCEEDED'
       ) AS last_login_at`,
    [userId, isActive]
  );
  return mapUserRow(res.rows[0]);
}

export async function updateCashierPasswordHash(
  client: PoolClient,
  userId: string,
  passwordHash: string
): Promise<void> {
  await client.query(
    `UPDATE public.users
     SET password_hash = $2,
         updated_at = NOW()
     WHERE id = $1`,
    [userId, passwordHash]
  );
}

export async function revokeAllUserSessions(
  client: PoolClient,
  userId: string
): Promise<number> {
  const res = await client.query(
    `DELETE FROM public.user_sessions WHERE user_id = $1`,
    [userId]
  );
  return res.rowCount ?? 0;
}

export async function insertUserAdminAuditLog(
  client: PoolClient,
  input: {
    actorUserId: string;
    action: string;
    targetUserId: string;
    details: Record<string, unknown>;
    ipAddress: string;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
     VALUES ($1, $2, 'USER_ACCOUNT', $3, $4::jsonb, $5)`,
    [
      input.actorUserId,
      input.action,
      input.targetUserId,
      JSON.stringify(input.details),
      input.ipAddress,
    ]
  );
}

export async function listUserAccountHistory(
  client: DbClient,
  targetUserId: string
): Promise<UserAccountAuditRecord[]> {
  const res = await client.query<{
    id: number;
    actor_user_id: string | null;
    actor_username: string | null;
    actor_name: string | null;
    action: string;
    entity_type: string;
    entity_id: string;
    details: Record<string, unknown> | null;
    ip_address: string | null;
    created_at: Date;
  }>(
    `SELECT
       al.id,
       al.user_id AS actor_user_id,
       actor.username AS actor_username,
       actor.full_name AS actor_name,
       al.action,
       al.entity_type,
       al.entity_id,
       al.details,
       al.ip_address,
       al.created_at
     FROM public.audit_logs al
     LEFT JOIN public.users actor ON actor.id = al.user_id
     WHERE (al.entity_type = 'USER_ACCOUNT' AND al.entity_id = $1)
        OR (al.user_id = $1::uuid AND al.entity_type IN ('AUTH_LOGIN', 'AUTH_SESSION'))
     ORDER BY al.created_at DESC, al.id DESC
     LIMIT 50`,
    [targetUserId]
  );

  return res.rows.map((row) => ({
    id: Number(row.id),
    actorUserId: row.actor_user_id,
    actorUsername: row.actor_username,
    actorName: row.actor_name,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    details: row.details ?? {},
    ipAddress: row.ip_address,
    createdAt: row.created_at.toISOString(),
  }));
}
