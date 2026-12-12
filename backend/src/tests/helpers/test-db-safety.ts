import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const PRODUCTION_RESTORE_REHEARSAL_DB_NAME = "npr_restore_rehearsal_db";

export const DEFAULT_APPROVED_TEST_DB_NAMES = [
  "npr_test_db",
  "npr_lock_test_db",
  "npr_upgrade016_test_db",
] as const;

export const SYNTHETIC_REHEARSAL_DB_REGEX = /^npr_synth_rehearsal_[0-9a-f]{8,}$/;
export const SYNTHETIC_SCOPED_TEST_DB_REGEX =
  /^npr_(?:synth_rehearsal|lock_test|upgrade016_test)_[0-9a-f]{8,}$/;
export const SYNTHETIC_TEST_ROLE_REGEX = /^synth_bak_role_[0-9a-f]{6,}$/;

export const FORBIDDEN_TEST_DB_NAMES = new Set([
  "postgres",
  "template0",
  "template1",
  PRODUCTION_RESTORE_REHEARSAL_DB_NAME,
]);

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
    sql: string,
    values?: readonly unknown[]
  ) => Promise<{ rows: T[] }>;
}

function assertApprovedSyntheticDatabaseName(
  databaseName: string,
  allowedDatabaseNames: readonly string[] = DEFAULT_APPROVED_TEST_DB_NAMES
): void {
  const lower = databaseName.toLowerCase();
  if (
    FORBIDDEN_TEST_DB_NAMES.has(lower) ||
    lower.startsWith("npr_restore_rehearsal")
  ) {
    throw new Error(
      `SAFETY ABORT: Database "${databaseName}" is permanently forbidden for automated test operations (cannot target system or production-rehearsal databases).`
    );
  }
  if (!/^[a-z0-9_]+$/.test(databaseName)) {
    throw new Error(
      `SAFETY ABORT: Database "${databaseName}" contains invalid identifier characters.`
    );
  }
  const isExplicitStatic = allowedDatabaseNames.includes(databaseName);
  const isUniqueSynthetic =
    SYNTHETIC_REHEARSAL_DB_REGEX.test(lower) ||
    SYNTHETIC_SCOPED_TEST_DB_REGEX.test(lower);
  if (!isExplicitStatic && !isUniqueSynthetic) {
    throw new Error(
      `SAFETY ABORT: Database "${databaseName}" is not an approved disposable local test database (${allowedDatabaseNames.join(", ")} or ${SYNTHETIC_SCOPED_TEST_DB_REGEX.source}).`
    );
  }
}

/**
 * Validates that a database connection string points strictly to an approved
 * isolated local disposable test database on 127.0.0.1/localhost:55432 without
 * query-string/fragment connection overrides, restricted runtime credentials, or
 * access to production/restore-rehearsal databases.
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

  const approvedPorts = new Set(["55432"]);
  if (process.env.NPR_TEST_APPROVED_PORT?.trim()) {
    approvedPorts.add(process.env.NPR_TEST_APPROVED_PORT.trim());
  }
  if (!approvedPorts.has(parsed.port)) {
    throw new Error(
      `SAFETY ABORT: Port "${parsed.port}" is not an approved isolated local test port (${[...approvedPorts].join(", ")}).`
    );
  }

  const rawPath = parsed.pathname;
  if (!rawPath.startsWith("/") || rawPath.length <= 1 || rawPath.slice(1).includes("/")) {
    throw new Error(
      `SAFETY ABORT: ${envVarName} must target a single explicit database name (got "${rawPath}").`
    );
  }

  const databaseName = decodeURIComponent(rawPath.slice(1));
  assertApprovedSyntheticDatabaseName(databaseName, allowedDatabaseNames);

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
    port: Number(parsed.port),
    username,
    password: decodeURIComponent(parsed.password),
  };
}

/**
 * Verifies against PostgreSQL directly that the active session targets the
 * expected disposable local test database on port 55432 before any DDL or privilege mutations.
 */
export async function assertConnectedToApprovedDisposableTestDatabase(
  client: DisposableDbQueryClient,
  expectedDatabaseName: string,
  options: {
    allowedDatabaseNames?: readonly string[];
    allowContainerPortMapping?: boolean;
  } = {}
): Promise<{ databaseName: string; serverAddr: string | null; serverPort: number | null }> {
  const allowedDatabaseNames =
    options.allowedDatabaseNames ?? DEFAULT_APPROVED_TEST_DB_NAMES;
  const allowMapped =
    options.allowContainerPortMapping ??
    process.env.ALLOW_TEST_CONTAINER_PORT_MAPPING === "true";

  assertApprovedSyntheticDatabaseName(expectedDatabaseName, allowedDatabaseNames);

  const res = await client.query<{
    db: string;
    addr: string | null;
    port: number | null;
  }>(
    "SELECT current_database() AS db, inet_server_addr()::text AS addr, inet_server_port() AS port"
  );
  const row = res.rows[0];
  const actualDb = row?.db;
  if (!actualDb || actualDb !== expectedDatabaseName) {
    throw new Error(
      `SAFETY ABORT: Live session database "${actualDb ?? "unknown"}" does not match expected disposable test database "${expectedDatabaseName}".`
    );
  }
  assertApprovedSyntheticDatabaseName(actualDb, allowedDatabaseNames);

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

  const approvedPortNums = new Set([55432]);
  if (process.env.NPR_TEST_APPROVED_PORT?.trim()) {
    approvedPortNums.add(Number(process.env.NPR_TEST_APPROVED_PORT.trim()));
  }
  const serverPort = row?.port ?? null;
  if ((serverPort === null || !approvedPortNums.has(serverPort)) && !(allowMapped && serverPort === 5432)) {
    throw new Error(
      `SAFETY ABORT: Live database server port "${String(serverPort)}" does not match strict isolated test ports (${[...approvedPortNums].join(", ")}).`
    );
  }

  return { databaseName: actualDb, serverAddr, serverPort };
}

/**
 * Creates a brand-new disposable synthetic test database after verifying live
 * cluster isolation and confirming no database with `targetDbName` already exists.
 * Never executes DROP before creation and records ownership strictly after CREATE succeeds.
 */
export async function createOwnedDisposableTestDatabase(
  client: DisposableDbQueryClient,
  targetDbName: string,
  primaryTestDbName: string,
  ownedDbNames: Set<string>
): Promise<void> {
  await assertConnectedToApprovedDisposableTestDatabase(client, primaryTestDbName);
  assertApprovedSyntheticDatabaseName(targetDbName);

  if (ownedDbNames.has(targetDbName)) {
    throw new Error(
      `SAFETY ABORT: Database "${targetDbName}" is already registered as owned in the current test execution; call dropOwnedDisposableTestDatabase first before recreating.`
    );
  }

  const existing = await client.query<{ exists: number }>(
    "SELECT 1 AS exists FROM pg_database WHERE datname = $1",
    [targetDbName]
  );
  if (existing.rows.length > 0) {
    throw new Error(
      `SAFETY ABORT: Database "${targetDbName}" already exists; refusing to drop or overwrite pre-existing database.`
    );
  }

  await client.query(`CREATE DATABASE "${targetDbName}"`);
  ownedDbNames.add(targetDbName);
}

/**
 * Drops ONLY a synthetic test database that was created and registered in `ownedDbNames`
 * during the current test execution. Always refuses system and production-rehearsal DBs.
 */
export async function dropOwnedDisposableTestDatabase(
  client: DisposableDbQueryClient,
  targetDbName: string,
  primaryTestDbName: string,
  ownedDbNames: Set<string>
): Promise<void> {
  await assertConnectedToApprovedDisposableTestDatabase(client, primaryTestDbName);
  assertApprovedSyntheticDatabaseName(targetDbName);

  if (!ownedDbNames.has(targetDbName)) {
    throw new Error(
      `SAFETY ABORT: Refusing to drop database "${targetDbName}" because it is not owned by this test execution.`
    );
  }

  await client.query(`DROP DATABASE IF EXISTS "${targetDbName}" WITH (FORCE)`);
  ownedDbNames.delete(targetDbName);
}

/**
 * Creates a brand-new temporary synthetic role (strictly `synth_bak_role_*`) after
 * confirming no pre-existing role shares the name, and registers `ownedRoles` only on success.
 */
export async function createOwnedDisposableTestRole(
  client: DisposableDbQueryClient,
  roleName: string,
  rawPassword: string,
  primaryTestDbName: string,
  ownedRoles: Set<string>
): Promise<void> {
  await assertConnectedToApprovedDisposableTestDatabase(client, primaryTestDbName);
  if (!SYNTHETIC_TEST_ROLE_REGEX.test(roleName)) {
    throw new Error(
      `SAFETY ABORT: Role "${roleName}" does not match synthetic test role pattern ${SYNTHETIC_TEST_ROLE_REGEX.source}.`
    );
  }

  if (ownedRoles.has(roleName)) {
    throw new Error(
      `SAFETY ABORT: Role "${roleName}" is already registered as owned in the current test execution.`
    );
  }

  const existing = await client.query<{ exists: number }>(
    "SELECT 1 AS exists FROM pg_roles WHERE rolname = $1",
    [roleName]
  );
  if (existing.rows.length > 0) {
    throw new Error(
      `SAFETY ABORT: Role "${roleName}" already exists; refusing to drop or overwrite pre-existing role.`
    );
  }

  await client.query(
    `CREATE ROLE "${roleName}" WITH LOGIN SUPERUSER PASSWORD '${rawPassword.replace(/'/g, "''")}'`
  );
  ownedRoles.add(roleName);
}

/**
 * Drops ONLY synthetic test roles owned by the current test run.
 */
export async function dropOwnedDisposableTestRole(
  client: DisposableDbQueryClient,
  roleName: string,
  primaryTestDbName: string,
  ownedRoles: Set<string>
): Promise<void> {
  await assertConnectedToApprovedDisposableTestDatabase(client, primaryTestDbName);
  if (!SYNTHETIC_TEST_ROLE_REGEX.test(roleName) || !ownedRoles.has(roleName)) {
    throw new Error(
      `SAFETY ABORT: Refusing to drop role "${roleName}" (either protected or not owned by this test execution).`
    );
  }
  await client.query(`DROP ROLE IF EXISTS "${roleName}"`);
  ownedRoles.delete(roleName);
}

/**
 * Resolves a PostgreSQL CLI executable (`psql`, `pg_dump`, `pg_restore`) portably
 * via optional env override (`PSQL_PATH`, `PG_DUMP_PATH`, `PG_RESTORE_PATH`) or
 * PATH lookup. Throws explicitly if missing or unsafe rather than skipping.
 */
export function resolvePostgresToolExecutable(
  toolName: "psql" | "pg_dump" | "pg_restore",
  envVarName: string,
  env: NodeJS.ProcessEnv = process.env,
  probeExecutable: (exe: string) => void = (exe) => {
    execFileSync(exe, ["--version"], { stdio: "pipe", shell: false, env });
  }
): string {
  const configured = env[envVarName];
  const candidate =
    configured !== undefined && configured.trim() !== ""
      ? configured.trim()
      : toolName;

  if (/[\0\r\n;|&$`<>!]/.test(candidate)) {
    throw new Error(
      `${envVarName} contains unsafe or invalid characters: "${candidate}".`
    );
  }

  if (configured !== undefined && configured.trim() !== "") {
    const resolved = path.resolve(candidate);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(
        `Configured ${envVarName} does not point to an existing file: "${resolved}". Failing loudly instead of skipping.`
      );
    }
    probeExecutable(resolved);
    return resolved;
  }

  // If PSQL_PATH is set to a directory-qualified binary, sibling pg_dump/pg_restore often live beside it
  if (toolName !== "psql" && env.PSQL_PATH && env.PSQL_PATH.trim() !== "") {
    const sibling = path.join(
      path.dirname(path.resolve(env.PSQL_PATH.trim())),
      `${toolName}${path.extname(env.PSQL_PATH.trim())}`
    );
    if (fs.existsSync(sibling) && fs.statSync(sibling).isFile()) {
      probeExecutable(sibling);
      return sibling;
    }
  }

  try {
    probeExecutable(candidate);
    return candidate;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Portable PostgreSQL CLI "${toolName}" was not found on PATH and ${envVarName} is not configured (${detail}). Failing loudly instead of skipping.`
    );
  }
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
  return resolvePostgresToolExecutable("psql", "PSQL_PATH", env, probeExecutable);
}
