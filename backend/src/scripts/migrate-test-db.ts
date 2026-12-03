import path from "node:path";
import { fileURLToPath } from "node:url";
import { runner } from "node-pg-migrate";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, "../../../database/migrations");

function getVerifiedLocalTestUrl(): { testUrl: string; expectedUser: string } {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error(
      "SAFETY ABORT: TEST_DATABASE_URL is not set. This test migration script refuses to run without an explicit local test URL."
    );
  }

  if (testUrl.toLowerCase().includes("supabase")) {
    throw new Error(
      "SAFETY ABORT: TEST_DATABASE_URL references Supabase. Refusing to connect."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(testUrl);
  } catch {
    throw new Error("SAFETY ABORT: TEST_DATABASE_URL is not a valid URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(`SAFETY ABORT: Unsupported protocol "${parsed.protocol}".`);
  }

  if (parsed.search !== "" || parsed.searchParams.toString() !== "") {
    throw new Error(
      "SAFETY ABORT: Query parameters are not permitted on TEST_DATABASE_URL."
    );
  }

  if (parsed.hash !== "") {
    throw new Error(
      "SAFETY ABORT: URL fragments are not permitted on TEST_DATABASE_URL."
    );
  }

  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error(
      `SAFETY ABORT: Host "${parsed.hostname}" is not local (must be 127.0.0.1 or localhost).`
    );
  }

  if (parsed.port !== "55432") {
    throw new Error(
      `SAFETY ABORT: Port "${parsed.port}" is not the isolated test port 55432.`
    );
  }

  if (parsed.pathname !== "/npr_test_db") {
    throw new Error(
      `SAFETY ABORT: Database "${parsed.pathname}" is not /npr_test_db.`
    );
  }

  const expectedUser = decodeURIComponent(parsed.username).trim();
  if (!expectedUser) {
    throw new Error(
      "SAFETY ABORT: TEST_DATABASE_URL must specify an expected database user."
    );
  }
  if (
    expectedUser.toLowerCase() === "npr_app_user" ||
    expectedUser.toLowerCase().startsWith("npr_app_user.")
  ) {
    throw new Error(
      "SAFETY ABORT: Test migrations cannot run as restricted runtime role npr_app_user."
    );
  }

  return { testUrl, expectedUser };
}

async function main(): Promise<void> {
  const { testUrl, expectedUser } = getVerifiedLocalTestUrl();

  console.log(`Applying migrations 001-018 to isolated test database: ${testUrl.replace(/:[^:@]+@/, ":***@")}`);

  // Ensure npr_app_user role exists prior to running migrations with RLS policies granting to it
  const { Client } = await import("pg");
  const initClient = new Client({ connectionString: testUrl });
  if (initClient.port !== 55432) {
    throw new Error(
      `SAFETY ABORT: Resolved client port "${initClient.port}" is not isolated test port 55432.`
    );
  }

  await initClient.connect();
  try {
    const idRes = await initClient.query<{
      db: string;
      usr: string;
      port: number;
    }>(
      "SELECT current_database() AS db, current_user AS usr, inet_server_port() AS port"
    );
    const id = idRes.rows[0];
    if (id?.db !== "npr_test_db") {
      throw new Error(
        `SAFETY ABORT: Connected database "${id?.db}" does not match expected "npr_test_db".`
      );
    }
    if (id?.usr !== expectedUser) {
      throw new Error(
        `SAFETY ABORT: Connected database user "${id?.usr}" does not match expected "${expectedUser}".`
      );
    }
    if (id?.port !== 5432 && id?.port !== 55432) {
      throw new Error(
        `SAFETY ABORT: Connected server port "${id?.port}" is not an expected isolated local test port (5432 inside Docker or 55432).`
      );
    }

    await initClient.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'npr_app_user') THEN
          CREATE ROLE npr_app_user WITH
            NOLOGIN
            NOSUPERUSER
            NOCREATEDB
            NOCREATEROLE
            NOREPLICATION
            NOINHERIT
            NOBYPASSRLS;
        END IF;
      END
      $$;
    `);
  } finally {
    await initClient.end();
  }

  await runner({
    databaseUrl: testUrl,
    dir: migrationsDir,
    migrationsTable: "pgmigrations",
    schema: "public",
    direction: "up",
    checkOrder: true,
    singleTransaction: true,
    verbose: true,
  });

  console.log("Isolated test database migrations 001-018 successfully applied!");
}

main().catch((error: unknown) => {
  console.error(
    "Test migration execution failed:",
    error instanceof Error ? error.message : "Unknown error"
  );
  process.exitCode = 1;
});
