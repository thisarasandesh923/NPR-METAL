import { apiRequest } from "./client.ts";
import type { ManagedUserRecord, UserDetailWithHistory } from "../types/users.ts";

export async function fetchManagedUsers(filters?: {
  search?: string;
  status?: "ALL" | "ACTIVE" | "INACTIVE";
  role?: "ALL" | "CASHIER" | "OWNER";
}): Promise<ManagedUserRecord[]> {
  const sp = new URLSearchParams();
  if (filters?.search?.trim()) sp.set("search", filters.search.trim());
  if (filters?.status) sp.set("status", filters.status);
  if (filters?.role) sp.set("role", filters.role);
  const qs = sp.toString();
  const data = await apiRequest<{ users: ManagedUserRecord[] }>(
    `/api/users${qs ? `?${qs}` : ""}`
  );
  return data.users;
}

export async function fetchManagedUserDetail(
  userId: string
): Promise<UserDetailWithHistory> {
  return apiRequest<UserDetailWithHistory>(`/api/users/${userId}`);
}

export async function createCashierAccount(body: {
  username: string;
  fullName: string;
  password: string;
  isActive?: boolean;
}): Promise<ManagedUserRecord> {
  const data = await apiRequest<{ user: ManagedUserRecord }>("/api/users", {
    method: "POST",
    body,
  });
  return data.user;
}

export async function updateCashierProfile(
  userId: string,
  body: { fullName: string; reason?: string | null }
): Promise<ManagedUserRecord> {
  const data = await apiRequest<{ user: ManagedUserRecord }>(`/api/users/${userId}`, {
    method: "PUT",
    body,
  });
  return data.user;
}

export async function setCashierAccountStatus(
  userId: string,
  body: { isActive: boolean; reason: string }
): Promise<{ user: ManagedUserRecord; revokedSessionCount: number }> {
  return apiRequest<{ user: ManagedUserRecord; revokedSessionCount: number }>(
    `/api/users/${userId}/status`,
    {
      method: "POST",
      body,
    }
  );
}

export async function resetCashierPassword(
  userId: string,
  body: { newPassword: string; reason: string }
): Promise<{ userId: string; username: string; revokedSessionCount: number }> {
  return apiRequest<{ userId: string; username: string; revokedSessionCount: number }>(
    `/api/users/${userId}/reset-password`,
    {
      method: "POST",
      body,
    }
  );
}
