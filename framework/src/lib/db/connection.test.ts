import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, SCHEMA_VERSION } from "./connection";

const VERSION_TWO_SCHEMA = `
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  preset_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE TABLE graph_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  graph_json TEXT NOT NULL,
  diff_json TEXT,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (session_id, version)
);
CREATE TABLE records (
  session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (session_id, id)
);
`;

const SESSION = "44444444-4444-4444-8444-444444444444";
const CREATED_AT = "2026-12-20T10:00:00.000Z";

interface ColumnRow {
  name: string;
}

let directory: string;
let filePath: string;

function seedVersionTwoFile(): void {
  const legacy = new Database(filePath);
  legacy.exec(VERSION_TWO_SCHEMA);
  legacy
    .prepare("INSERT INTO sessions VALUES (?, ?, ?, ?)")
    .run(SESSION, "industrial_plant", CREATED_AT, CREATED_AT);
  legacy
    .prepare(
      "INSERT INTO graph_versions (session_id, version, graph_json, diff_json, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(SESSION, 1, "{}", null, "Seed graph", CREATED_AT);
  legacy
    .prepare("INSERT INTO records VALUES (?, ?, ?, ?, ?, ?)")
    .run(SESSION, "asset-t1", "asset", '{"name":"Turbine-T1"}', CREATED_AT, CREATED_AT);
  legacy.pragma("user_version = 2");
  legacy.close();
}

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "runes-migrate-"));
  filePath = path.join(directory, "runes.sqlite");
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

describe("database migration", () => {
  it("adds the prompt column to an existing database without losing rows", () => {
    seedVersionTwoFile();

    const database = openDatabase(filePath);
    const columns = database
      .prepare<[], ColumnRow>("PRAGMA table_info(graph_versions)")
      .all()
      .map((row) => row.name);
    const version = database
      .prepare<[], { summary: string; prompt: string | null }>(
        "SELECT summary, prompt FROM graph_versions",
      )
      .get();
    const recordCount = database
      .prepare<[], { count: number }>("SELECT count(*) AS count FROM records")
      .get();

    expect(columns).toContain("prompt");
    expect(version).toEqual({ summary: "Seed graph", prompt: null });
    expect(recordCount?.count).toBe(1);
    expect(database.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);

    database.close();
  });

  it("opens an already migrated database again without errors", () => {
    seedVersionTwoFile();
    openDatabase(filePath).close();

    const reopened = openDatabase(filePath);
    const count = reopened
      .prepare<[], { count: number }>("SELECT count(*) AS count FROM graph_versions")
      .get();

    expect(count?.count).toBe(1);

    reopened.close();
  });
});
