import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const DEFAULT_APPROVED_TEST_DB_NAMES = [
  "npr_test_db",
  "npr_lock_test_db",
] as const;

export interface VerifiedDisposableTestDbConfig {
  url: string;
  databaseName: string;
  host: string;
  port: number;
  username: string;
  password: string;
}

export interface DisposableDbQueryClient {
  query: <T extends Record<string, unknown>>(
    sql: string
  ) => Promise<{ rows: T[] }>;
}

/**
 * Validates that a database connection string points strictly to an approved
 * isolated local disposable test database on 127.0.0.1/localhost:55432 without
 * query-string/fragment connection overrides or restricted/remote credentials.
 */
export function parseApprovedDisposableTestDatabaseUrl(
  rawUrl: string | undefined,
  options: {
    envVarName?: string;
    allowedDatabaseNames?: readonly string[];
  } = {}
): VerifiedDisposableTestDbConfig {
  const envVarName = options.envVarName ?? "TEST_DATABASE_URL";
  const allowedDatabaseNames =
    options.allowedDatabaseNames ?? DEFAULT_APPROVED_TEST_DB_NAMES;

  if (!rawUrl || rawUrl.trim() === "") {
    throw new Error(
      `SAFETY ABORT: ${envVarName} is not set. This test suite refuses to run without an explicit disposable local test URL.`
    );
  }

  const trimmed = rawUrl.trim();
  if (trimmed.toLowerCase().includes("supabase")) {
    throw new Error(
      `SAFETY ABORT: ${envVarName} references Supabase. Refusing to connect.`
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`SAFETY ABORT: ${envVarName} is not a valid URL.`);
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(
      `SAFETY ABORT: Unsupported protocol "${parsed.protocol}" in ${envVarName}.`
    );
  }

  if (parsed.search !== "" || parsed.searchParams.toString() !== "") {
    throw new Error(
      `SAFETY ABORT: Query parameter overrides are not permitted on ${envVarName}.`
    );
  }

  if (parsed.hash !== "") {
    throw new Error(
      `SAFETY ABORT: URL fragments are not permitted on ${envVarName}.`
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(
      `SAFETY ABORT: Host "${parsed.hostname}" is not an approved local loopback host (127.0.0.1 or localhost).`
    );
  }

  if (parsed.port !== "55432") {
    throw new Error(
      `SAFETY ABORT: Port "${parsed.port}" is not the approved isolated local test port 55432.`
    );
  }

  const rawPath = parsed.pathname;
  if (!rawPath.startsWith("/") || rawPath.length <= 1 || rawPath.slice(1).includes("/")) {
    throw new Error(
      `SAFETY ABORT: ${envVarName} must target a single explicit database name (got "${rawPath}").`
    );
  }

  const databaseName = decodeURIComponent(rawPath.slice(1));
  if (
    databaseName === "postgres" ||
    databaseName === "template0" ||
    databaseName === "template1" ||
    !allowedDatabaseNames.includes(databaseName)
  ) {
    throw new Error(
      `SAFETY ABORT: Database "${databaseName}" is not an approved disposable local test database (${allowedDatabaseNames.join(", ")}).`
    );
  }

  const username = decodeURIComponent(parsed.username).trim();
  if (!username) {
    throw new Error(
      `SAFETY ABORT: ${envVarName} must specify a database username.`
    );
  }
  if (
    username.toLowerCase() === "npr_app_user" ||
    username.toLowerCase().startsWith("npr_app_user.")
  ) {
    throw new Error(
      `SAFETY ABORT: ${envVarName} must use a privileged test role rather than npr_app_user.`
    );
  }

  return {
    url: trimmed,
    databaseName,
    host: parsed.hostname,
    port: 55432,
    username,
    password: decodeURIComponent(parsed.password),
  };
}

/**
 * Verifies against PostgreSQL directly that the active session targets the
 * expected disposable local test database before any DDL or privilege mutations.
 */
export async function assertConnectedToApprovedDisposableTestDatabase(
  client: DisposableDbQueryClient,
  expectedDatabaseName: string,
  allowedDatabaseNames: readonly string[] = DEFAULT_APPROVED_TEST_DB_NAMES
): Promise<{ databaseName: string; serverAddr: string | null; serverPort: number | null }> {
  const res = await client.query<{
    db: string;
    addr: string | null;
    port: number | null;
  }>(
    "SELECT current_database() AS db, inet_server_addr()::text AS addr, inet_server_port() AS port"
  );
  const row = res.rows[0];
  const actualDb = row?.db;
  if (
    !actualDb ||
    actualDb !== expectedDatabaseName ||
    !allowedDatabaseNames.includes(actualDb)
  ) {
    throw new Error(
      `SAFETY ABORT: Live session database "${actualDb ?? "unknown"}" does not match expected disposable test database "${expectedDatabaseName}".`
    );
  }

  const serverAddr = row?.addr ?? null;
  if (
    serverAddr !== null &&
    serverAddr !== "127.0.0.1" &&
    serverAddr !== "::1" &&
    !serverAddr.startsWith("127.0.0.1/") &&
    !serverAddr.startsWith("::1/")
  ) {
    throw new Error(
      `SAFETY ABORT: Live database server address "${serverAddr}" is not loopback.`
    );
  }

  const serverPort = row?.port ?? null;
  if (serverPort !== 55432 && serverPort !== 5432) {
    throw new Error(
      `SAFETY ABORT: Live database server port "${String(serverPort)}" is not an isolated test port.`
    );
  }

  return { databaseName: actualDb, serverAddr, serverPort };
}

/**
 * Resolves the `psql` executable path portably via optional `PSQL_PATH`
 * environment variable or `"psql"` on PATH. Throws explicitly if missing.
 */
export function resolvePsqlExecutable(
  env: NodeJS.ProcessEnv = process.env,
  probeExecutable: (exe: string) => void = (exe) => {
    execFileSync(exe, ["--version"], { stdio: "pipe", shell: false, env });
  }
): string {
  const configured = env.PSQL_PATH;
  const candidate =
    configured !== undefined && configured.trim() !== ""
      ? configured.trim()
      : "psql";

  if (/[\0\r\n;|&$`<>!]/.test(candidate)) {
    throw new Error(
      `PSQL_PATH contains unsafe or invalid characters: "${candidate}".`
    );
  }

  if (configured !== undefined && configured.trim() !== "") {
    const resolved = path.resolve(candidate);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(
        `Configured PSQL_PATH does not point to an existing file: "${resolved}". Failing loudly instead of skipping.`
      );
    }
    probeExecutable(resolved);
    return resolved;
  }

  try {
    probeExecutable(candidate);
    return candidate;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Portable PostgreSQL CLI "psql" was not found on PATH and PSQL_PATH is not configured (${detail}). Failing loudly instead of skipping.`
    );
  }
}
