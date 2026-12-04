import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runner } from "node-pg-migrate";
import pg from "pg";
import {
  getMigrationDatabaseUrl,
  getMigrationTimeouts,
  resolvePoolDatabaseUrl,
} from "../db/config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultMigrationsDir = path.resolve(__dirname, "../../../database/migrations");

export interface RunMigrationsOptions {
  dryRun?: boolean;
  env?: NodeJS.ProcessEnv;
  dir?: string;
  count?: number;
  verbose?: boolean;
}

/**
 * Executes forward-only PostgreSQL schema migrations inside a single transaction
 * using a dedicated privileged client configured with bounded session-only
 * `lock_timeout` and `statement_timeout`. Applies the same bounded session
 * timeouts in both normal and `--dry-run` modes, never terminates blocking
 * sessions, and never retries automatically on failure or timeout.
 *
 * IMPORTANT DRY-RUN LIMITATION (`node-pg-migrate` v9):
 * When `dryRun: true`, `node-pg-migrate` skips executing the migration body SQL
 * statements and `INSERT INTO pgmigrations`, **but it is NOT strictly read-only**:
 * it acquires/releases session advisory lock `PG_MIGRATE_LOCK_ID` (unless `noLock`),
 * executes `SET search_path`, opens/commits a transaction when `singleTransaction: true`,
 * and calls `ensureMigrationsTable()` which may execute `CREATE TABLE` or
 * `ALTER TABLE ... ADD PRIMARY KEY` if `public.pgmigrations` is missing or lacks
 * a primary key. Never run `migrate:dry-run` against live production outside an
 * approved maintenance window.
 */
export async function runMigrations(
  options: RunMigrationsOptions = {}
): Promise<void> {
  const env = options.env ?? process.env;
  const dryRun = options.dryRun ?? false;
  const dir = options.dir ?? defaultMigrationsDir;
  const migrationUrl = getMigrationDatabaseUrl(env);
  const timeouts = getMigrationTimeouts(env);

  console.log(
    dryRun
      ? `Running forward-only migrations in DRY-RUN mode with bounded timeouts: lock_timeout=${timeouts.lockTimeoutMs}ms, statement_timeout=${timeouts.statementTimeoutMs}ms`
      : `Configuring migration session timeouts: lock_timeout=${timeouts.lockTimeoutMs}ms, statement_timeout=${timeouts.statementTimeoutMs}ms`
  );

  const client = new pg.Client({
    connectionString: resolvePoolDatabaseUrl(migrationUrl),
  });
  await client.connect();

  try {
    // Apply bounded timeouts exclusively to this migration session via parameterized set_config
    await client.query(
      "SELECT set_config('lock_timeout', $1, false), set_config('statement_timeout', $2, false)",
      [`${timeouts.lockTimeoutMs}ms`, `${timeouts.statementTimeoutMs}ms`]
    );

    if (dryRun) {
      await runner({
        dbClient: client,
        dir,
        migrationsTable: "pgmigrations",
        schema: "public",
        direction: "up",
        checkOrder: true,
        singleTransaction: true,
        dryRun: true,
        verbose: options.verbose ?? true,
        ...(options.count !== undefined ? { count: options.count } : {}),
      });
      console.log("Dry-run complete!");
      return;
    }

    // Pre-flight check: Ensure restricted npr_app_user exists prior to migrations that reference it in RLS policies
    try {
      await client.query(`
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
    } catch {
      // Continue gracefully if user lacks CREATEROLE or role already exists
    }

    await runner({
      dbClient: client,
      dir,
      migrationsTable: "pgmigrations",
      schema: "public",
      direction: "up",
      checkOrder: true,
      singleTransaction: true,
      dryRun: false,
      verbose: options.verbose ?? true,
      ...(options.count !== undefined ? { count: options.count } : {}),
    });

    console.log("Migrations complete!");
  } finally {
    await client.end().catch(() => {});
  }
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const args = new Set(process.argv.slice(2));
  runMigrations({ dryRun: args.has("--dry-run") }).catch((error: unknown) => {
    console.error(
      "Migration execution failed:",
      error instanceof Error ? error.message : "Unknown error"
    );
    process.exitCode = 1;
  });
}
