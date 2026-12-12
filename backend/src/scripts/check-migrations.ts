import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultMigrationsDir = path.resolve(__dirname, "../../../database/migrations");

export interface MigrationValidationSummary {
  files: string[];
  tableCount: number;
  indexCount: number;
  viewCount: number;
  triggerCount: number;
}

function stripSqlComments(sql: string): string {
  // Remove /* ... */ block comments and -- ... line comments (outside single-quoted strings)
  let out = "";
  let i = 0;
  let inSingleQuote = false;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") {
        inSingleQuote = false;
      }
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") {
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
        i += 1;
      }
      i += 2;
      out += " ";
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export async function validateMigrationsDirectory(
  migrationsDir: string = defaultMigrationsDir
): Promise<MigrationValidationSummary> {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort();

  if (sqlFiles.length === 0) {
    throw new Error(`No .sql migration files found in ${migrationsDir}`);
  }

  const seenPrefixes = new Set<number>();
  const seenTables = new Set<string>();
  const seenIndexes = new Set<string>();
  const seenViews = new Set<string>();
  const seenTriggers = new Set<string>();

  for (const [idx, filename] of sqlFiles.entries()) {
    const match = /^(\d+)_([a-z0-9_]+)\.sql$/.exec(filename);
    if (!match) {
      throw new Error(
        `Invalid migration filename "${filename}". Expected NNN_snake_case.sql.`
      );
    }

    const prefix = Number(match[1]);
    if (seenPrefixes.has(prefix)) {
      throw new Error(`Duplicate numeric prefix ${prefix} on file "${filename}".`);
    }
    if (prefix !== idx + 1) {
      throw new Error(
        `Non-sequential migration prefix on "${filename}": expected ${String(idx + 1).padStart(3, "0")}.`
      );
    }
    seenPrefixes.add(prefix);

    const content = await readFile(path.join(migrationsDir, filename), "utf8");
    if (!/^\s*--\s*Up\s+Migration/im.test(content)) {
      throw new Error(`Migration "${filename}" is missing "-- Up Migration" header.`);
    }
    if (/^\s*--\s*Down\s+Migration/im.test(content)) {
      throw new Error(
        `Migration "${filename}" contains "-- Down Migration"; forward-only policy prohibits down scripts.`
      );
    }

    const ddlContent = stripSqlComments(content);

    for (const tableMatch of ddlContent.matchAll(
      /CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:[a-z0-9_]+\.)?([a-z0-9_]+)/gi
    )) {
      const tableName = tableMatch[1].toLowerCase();
      if (seenTables.has(tableName)) {
        throw new Error(`Duplicate table definition "${tableName}" in "${filename}".`);
      }
      seenTables.add(tableName);
    }

    for (const indexMatch of ddlContent.matchAll(
      /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:[a-z0-9_]+\.)?([a-z0-9_]+)/gi
    )) {
      const indexName = indexMatch[1].toLowerCase();
      if (seenIndexes.has(indexName)) {
        throw new Error(`Duplicate index definition "${indexName}" in "${filename}".`);
      }
      seenIndexes.add(indexName);
    }

    for (const viewMatch of ddlContent.matchAll(
      /CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+(?:[a-z0-9_]+\.)?([a-z0-9_]+)/gi
    )) {
      const viewName = viewMatch[1].toLowerCase();
      seenViews.add(viewName);
    }

    for (const triggerMatch of ddlContent.matchAll(
      /CREATE\s+(?:CONSTRAINT\s+)?TRIGGER\s+([a-z0-9_]+)/gi
    )) {
      const triggerName = triggerMatch[1].toLowerCase();
      if (seenTriggers.has(triggerName)) {
        throw new Error(`Duplicate trigger definition "${triggerName}" in "${filename}".`);
      }
      seenTriggers.add(triggerName);
    }
  }

  return {
    files: sqlFiles,
    tableCount: seenTables.size,
    indexCount: seenIndexes.size,
    viewCount: seenViews.size,
    triggerCount: seenTriggers.size,
  };
}

async function main(): Promise<void> {
  const summary = await validateMigrationsDirectory(defaultMigrationsDir);
  console.log(`Offline migration check passed (${summary.files.length} SQL files):`);
  for (const file of summary.files) {
    console.log(`  - ${file}`);
  }
  console.log(
    `Discovered: ${summary.tableCount} tables, ${summary.indexCount} explicit indexes, ${summary.viewCount} views, ${summary.triggerCount} triggers.`
  );
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  main().catch((error: unknown) => {
    console.error(
      "Migration check failed:",
      error instanceof Error ? error.message : "Unknown error"
    );
    process.exitCode = 1;
  });
}
