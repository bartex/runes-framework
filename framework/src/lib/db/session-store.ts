import type { Preset } from "@/lib/presets/types";
import type { TelemetryPoint } from "@/lib/presets/telemetry";
import {
  AppGraphSchema,
  AtomicGraphDiffSchema,
  type AppGraph,
  type AtomicGraphDiff,
  type GraphVersion,
  type StoredRecord,
} from "@/lib/runes/schema";
import type { RunesDatabase } from "./connection";
import { insertRecord, insertTelemetry, listRecords, listTelemetry } from "./record-store";

export interface VersionSummary {
  version: number;
  summary: string;
  prompt: string | null;
  createdAt: string;
  entityIds: string[];
}

export interface StoredGraphVersion extends GraphVersion {
  prompt: string | null;
}

export interface SessionState {
  presetId: string;
  graph: AppGraph;
  history: VersionSummary[];
  records: StoredRecord[];
  telemetry: TelemetryPoint[];
}

interface SessionRow {
  id: string;
  preset_id: string;
}

interface GraphVersionRow {
  version: number;
  graph_json: string;
  diff_json: string | null;
  summary: string;
  prompt: string | null;
  created_at: string;
}

export class SessionNotFoundError extends Error {
  constructor(sessionId: string) {
    super(`Session ${sessionId} does not exist`);
    this.name = "SessionNotFoundError";
  }
}

export class VersionConflictError extends Error {
  readonly currentVersion: number;

  constructor(expectedVersion: number, actualVersion: number) {
    super(`Expected graph version ${expectedVersion} but the session is at ${actualVersion}`);
    this.name = "VersionConflictError";
    this.currentVersion = actualVersion;
  }
}

function findSession(database: RunesDatabase, sessionId: string): SessionRow | undefined {
  const statement = database.prepare<[string], SessionRow>(`
    SELECT id, preset_id
    FROM sessions
    WHERE id = ?
  `);

  return statement.get(sessionId);
}

function toGraphVersion(row: GraphVersionRow): StoredGraphVersion {
  const rawGraph: unknown = JSON.parse(row.graph_json);
  const graph = AppGraphSchema.parse(rawGraph);
  let diff: AtomicGraphDiff | null = null;

  if (row.diff_json !== null) {
    const rawDiff: unknown = JSON.parse(row.diff_json);
    diff = AtomicGraphDiffSchema.parse(rawDiff);
  }

  return {
    version: row.version,
    graph,
    diff,
    summary: row.summary,
    prompt: row.prompt,
    createdAt: row.created_at,
  };
}

function insertGraphVersion(
  database: RunesDatabase,
  sessionId: string,
  graph: AppGraph,
  diff: AtomicGraphDiff | null,
  summary: string,
  now: Date,
  prompt: string | null = null,
): void {
  const statement = database.prepare(`
    INSERT INTO graph_versions
      (session_id, version, graph_json, diff_json, summary, prompt, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const graphJson = JSON.stringify(graph);
  const diffJson = diff === null ? null : JSON.stringify(diff);
  const createdAt = now.toISOString();

  statement.run(sessionId, graph.version, graphJson, diffJson, summary, prompt, createdAt);
}

function seedSession(database: RunesDatabase, sessionId: string, preset: Preset, now: Date): void {
  const timestamp = now.toISOString();
  const seed = preset.buildSeed(now);
  const insertSession = database.prepare(`
    INSERT INTO sessions (id, preset_id, created_at, last_seen_at)
    VALUES (?, ?, ?, ?)
  `);

  insertSession.run(sessionId, preset.id, timestamp, timestamp);
  insertGraphVersion(database, sessionId, preset.graph, null, "Seed graph", now);

  for (const record of seed.records) {
    insertRecord(database, sessionId, record, now);
  }

  insertTelemetry(database, sessionId, seed.telemetry);
}

export function ensureSession(
  database: RunesDatabase,
  sessionId: string,
  preset: Preset,
  now: Date = new Date(),
): { created: boolean } {
  const ensure = database.transaction(() => {
    const existing = findSession(database, sessionId);

    if (existing !== undefined) {
      const touch = database.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?");
      touch.run(now.toISOString(), sessionId);
      return { created: false };
    }

    seedSession(database, sessionId, preset, now);
    return { created: true };
  });

  return ensure();
}

export function resetSession(
  database: RunesDatabase,
  sessionId: string,
  preset: Preset,
  now: Date = new Date(),
): void {
  const reset = database.transaction(() => {
    const removeSession = database.prepare("DELETE FROM sessions WHERE id = ?");
    removeSession.run(sessionId);
    seedSession(database, sessionId, preset, now);
  });

  reset();
}

export function getHistory(database: RunesDatabase, sessionId: string): StoredGraphVersion[] {
  const statement = database.prepare<[string], GraphVersionRow>(`
    SELECT version, graph_json, diff_json, summary, prompt, created_at
    FROM graph_versions
    WHERE session_id = ?
    ORDER BY version
  `);
  const rows = statement.all(sessionId);

  return rows.map(toGraphVersion);
}

export function getCurrentVersion(database: RunesDatabase, sessionId: string): StoredGraphVersion {
  const current = getHistory(database, sessionId).at(-1);

  if (current === undefined) {
    throw new SessionNotFoundError(sessionId);
  }

  return current;
}

export function appendGraphVersion(
  database: RunesDatabase,
  sessionId: string,
  graph: AppGraph,
  diff: AtomicGraphDiff | null,
  summary: string,
  expectedVersion?: number,
  now: Date = new Date(),
  prompt: string | null = null,
): void {
  const append = database.transaction(() => {
    const current = getCurrentVersion(database, sessionId);

    if (expectedVersion !== undefined && current.version !== expectedVersion) {
      throw new VersionConflictError(expectedVersion, current.version);
    }

    if (graph.version !== current.version + 1) {
      throw new VersionConflictError(current.version + 1, graph.version);
    }

    insertGraphVersion(database, sessionId, graph, diff, summary, now, prompt);
  });

  append();
}

export function truncateGraphVersionsAfter(
  database: RunesDatabase,
  sessionId: string,
  targetVersion: number,
  expectedVersion?: number,
  now: Date = new Date(),
): void {
  const truncate = database.transaction(() => {
    const current = getCurrentVersion(database, sessionId);

    if (expectedVersion !== undefined && current.version !== expectedVersion) {
      throw new VersionConflictError(expectedVersion, current.version);
    }

    const removeNewer = database.prepare(
      "DELETE FROM graph_versions WHERE session_id = ? AND version > ?",
    );
    removeNewer.run(sessionId, targetVersion);

    const touch = database.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?");
    touch.run(now.toISOString(), sessionId);
  });

  truncate();
}

export function loadSessionState(database: RunesDatabase, sessionId: string): SessionState {
  const session = findSession(database, sessionId);

  if (session === undefined) {
    throw new SessionNotFoundError(sessionId);
  }

  const history = getHistory(database, sessionId);
  const current = history.at(-1);

  if (current === undefined) {
    throw new SessionNotFoundError(sessionId);
  }

  const versionSummaries = history.map((entry) => ({
    version: entry.version,
    summary: entry.summary,
    prompt: entry.prompt,
    createdAt: entry.createdAt,
    entityIds: entry.graph.entities.map((entity) => entity.id),
  }));

  return {
    presetId: session.preset_id,
    graph: current.graph,
    history: versionSummaries,
    records: listRecords(database, sessionId),
    telemetry: listTelemetry(database, sessionId),
  };
}
