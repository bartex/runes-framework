import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export type RunesDatabase = Database.Database;

export const IN_MEMORY_DATABASE = ":memory:";

const DEFAULT_DATABASE_PATH = path.join(process.cwd(), "data", "runes.sqlite");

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
  status TEXT NOT NULL CHECK (status IN ('active', 'rolled_back')),
  graph_json TEXT NOT NULL,
  diff_json TEXT,
  created_at TEXT NOT NULL,
  rolled_back_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS graph_versions_active_version
  ON graph_versions (session_id, version)
  WHERE status = 'active';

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

export function openDatabase(filePath: string): RunesDatabase {
  if (filePath !== IN_MEMORY_DATABASE) {
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, { recursive: true });
  }

  const database = new Database(filePath);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.exec(SCHEMA_SQL);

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
