import { ApiError, apiRequest } from "./client.ts";
import {
  isValidAuthUser,
  type AuthUser,
  type Stage17FeatureFlags,
  type UserRole,
} from "../types/auth.ts";

export interface LoginCredentials {
  username: string;
  password: string;
  portal?: UserRole;
}

interface AuthUserPayload {
  user: unknown;
  features?: unknown;
}

export interface AuthSessionResult {
  user: AuthUser;
  features: Stage17FeatureFlags;
}

export function getDefaultStage17Features(): Stage17FeatureFlags {
  const colomboToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return {
    stage17BusinessDatesEnabled: false,
    stage17NonCashEnabled: false,
    colomboToday,
  };
}

function parseStage17Features(raw: unknown): Stage17FeatureFlags {
  const defaults = getDefaultStage17Features();
  if (!raw || typeof raw !== "object") {
    return defaults;
  }
  const obj = raw as Record<string, unknown>;
  return {
    stage17BusinessDatesEnabled: obj.stage17BusinessDatesEnabled === true,
    stage17NonCashEnabled: obj.stage17NonCashEnabled === true,
    colomboToday:
      typeof obj.colomboToday === "string" && /^\d{4}-\d{2}-\d{2}$/.test(obj.colomboToday)
        ? obj.colomboToday
        : defaults.colomboToday,
  };
}

interface LogoutPayload {
  loggedOut: boolean;
}

function assertValidAuthUser(rawUser: unknown): AuthUser {
  if (!isValidAuthUser(rawUser)) {
    throw new ApiError(
      500,
      "INVALID_USER_PAYLOAD",
      "Server returned an invalid authenticated user record."
    );
  }
  return rawUser;
}

export async function loginWithSessionRequest(
  credentials: LoginCredentials
): Promise<AuthSessionResult> {
  const data = await apiRequest<AuthUserPayload>("/api/auth/login", {
    method: "POST",
    body: {
      username: credentials.username,
      password: credentials.password,
      portal: credentials.portal,
    },
    skipUnauthorizedHandler: true,
  });

  return {
    user: assertValidAuthUser(data.user),
    features: parseStage17Features(data.features),
  };
}

export async function loginRequest(
  credentials: LoginCredentials
): Promise<AuthUser> {
  const res = await loginWithSessionRequest(credentials);
  return res.user;
}

export async function getCurrentSessionWithFeaturesRequest(
  signal?: AbortSignal
): Promise<AuthSessionResult | null> {
  try {
    const data = await apiRequest<AuthUserPayload>("/api/auth/me", {
      method: "GET",
      signal,
      skipUnauthorizedHandler: true,
    });
    return {
      user: assertValidAuthUser(data.user),
      features: parseStage17Features(data.features),
    };
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

export async function getCurrentSessionRequest(
  signal?: AbortSignal
): Promise<AuthUser | null> {
  const res = await getCurrentSessionWithFeaturesRequest(signal);
  return res ? res.user : null;
}

export async function logoutRequest(): Promise<void> {
  try {
    await apiRequest<LogoutPayload>("/api/auth/logout", {
      method: "POST",
      skipUnauthorizedHandler: true,
    });
  } catch (err) {
    // If the session is already gone or expired on the server (401), logout still succeeds cleanly.
    if (err instanceof ApiError && err.status === 401) {
      return;
    }
    throw err;
  }
}
