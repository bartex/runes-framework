import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export type RunesDatabase = Database.Database;

export const IN_MEMORY_DATABASE = ":memory:";
export const BUSY_TIMEOUT_MS = 5_000;
export const SCHEMA_VERSION = 3;

const DEFAULT_DATABASE_PATH = path.join(process.cwd(), "data", "runes.sqlite");

const TABLE_NAMES = ["telemetry_points", "records", "graph_versions", "sessions"] as const;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  preset_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS graph_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  graph_json TEXT NOT NULL,
  diff_json TEXT,
  summary TEXT NOT NULL,
  prompt TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (session_id, version)
);

CREATE TABLE IF NOT EXISTS records (
  session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (session_id, id)
);

CREATE INDEX IF NOT EXISTS records_by_entity
  ON records (session_id, entity_id);

CREATE TABLE IF NOT EXISTS telemetry_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL,
  metric_key TEXT NOT NULL,
  ts TEXT NOT NULL,
  value REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS telemetry_by_metric
  ON telemetry_points (session_id, metric_key, ts);
`;

interface TableInfoRow {
  name: string;
}

function readColumns(database: RunesDatabase, table: string): string[] {
  const rows = database.prepare(`PRAGMA table_info(${table})`).all() as TableInfoRow[];

  return rows.map((row) => row.name);
}

function dropLegacyTables(database: RunesDatabase): void {
  for (const table of TABLE_NAMES) {
    database.exec(`DROP TABLE IF EXISTS ${table}`);
  }
}

function addPromptColumn(database: RunesDatabase): void {
  const columns = readColumns(database, "graph_versions");

  if (columns.includes("prompt")) {
    return;
  }

  database.exec("ALTER TABLE graph_versions ADD COLUMN prompt TEXT");
}

function migrate(database: RunesDatabase): void {
  const existingColumns = readColumns(database, "graph_versions");
  const isLegacySchema = existingColumns.includes("status");

  if (isLegacySchema) {
    console.warn("[runes] rebuilding the local database: day 1 schema is not compatible");
    dropLegacyTables(database);
  }

  database.exec(SCHEMA_SQL);
  addPromptColumn(database);
  database.pragma(`user_version = ${SCHEMA_VERSION}`);
}

export function openDatabase(filePath: string): RunesDatabase {
  if (filePath !== IN_MEMORY_DATABASE) {
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, { recursive: true });
  }

  const database = new Database(filePath);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
  migrate(database);

  return database;
}

const databaseCache = globalThis as typeof globalThis & { runesDatabase?: RunesDatabase };

export function getDatabase(): RunesDatabase {
  if (databaseCache.runesDatabase === undefined) {
    const filePath = process.env.RUNES_DB_PATH ?? DEFAULT_DATABASE_PATH;
    databaseCache.runesDatabase = openDatabase(filePath);
  }

  return databaseCache.runesDatabase;
}
