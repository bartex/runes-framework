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
  summary: string | null;
  createdAt: string;
}

export interface SessionState {
  sessionId: string;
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
  created_at: string;
}

export class SessionNotFoundError extends Error {
  constructor(sessionId: string) {
    super(`Session ${sessionId} does not exist`);
    this.name = "SessionNotFoundError";
  }
}

export class VersionConflictError extends Error {
  constructor(expectedVersion: number, actualVersion: number) {
    super(`Expected graph version ${expectedVersion} but the session is at ${actualVersion}`);
    this.name = "VersionConflictError";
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

function toGraphVersion(row: GraphVersionRow): GraphVersion {
  const rawGraph: unknown = JSON.parse(row.graph_json);
  const graph = AppGraphSchema.parse(rawGraph);
  let diff: AtomicGraphDiff | null = null;

  if (row.diff_json !== null) {
    const rawDiff: unknown = JSON.parse(row.diff_json);
    diff = AtomicGraphDiffSchema.parse(rawDiff);
  }

  return { version: row.version, graph, diff, createdAt: row.created_at };
}

function insertGraphVersion(
  database: RunesDatabase,
  sessionId: string,
  graph: AppGraph,
  diff: AtomicGraphDiff | null,
  now: Date,
): void {
  const statement = database.prepare(`
    INSERT INTO graph_versions (session_id, version, status, graph_json, diff_json, created_at)
    VALUES (?, ?, 'active', ?, ?, ?)
  `);
  const graphJson = JSON.stringify(graph);
  const diffJson = diff === null ? null : JSON.stringify(diff);

  statement.run(sessionId, graph.version, graphJson, diffJson, now.toISOString());
}

function seedSession(database: RunesDatabase, sessionId: string, preset: Preset, now: Date): void {
  const timestamp = now.toISOString();
  const seed = preset.buildSeed(now);
  const insertSession = database.prepare(`
    INSERT INTO sessions (id, preset_id, created_at, last_seen_at)
    VALUES (?, ?, ?, ?)
  `);

  insertSession.run(sessionId, preset.id, timestamp, timestamp);
  insertGraphVersion(database, sessionId, preset.graph, null, now);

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

export function getActiveHistory(database: RunesDatabase, sessionId: string): GraphVersion[] {
  const statement = database.prepare<[string], GraphVersionRow>(`
    SELECT version, graph_json, diff_json, created_at
    FROM graph_versions
    WHERE session_id = ?
      AND status = 'active'
    ORDER BY version
  `);
  const rows = statement.all(sessionId);

  return rows.map(toGraphVersion);
}

export function getCurrentVersion(database: RunesDatabase, sessionId: string): GraphVersion {
  const history = getActiveHistory(database, sessionId);
  const current = history.at(-1);

  if (current === undefined) {
    throw new SessionNotFoundError(sessionId);
  }

  return current;
}

export function commitGraphVersion(
  database: RunesDatabase,
  sessionId: string,
  graph: AppGraph,
  diff: AtomicGraphDiff,
  now: Date = new Date(),
): void {
  const commit = database.transaction(() => {
    const current = getCurrentVersion(database, sessionId);
    const expectedVersion = graph.version - 1;

    if (current.version !== expectedVersion) {
      throw new VersionConflictError(expectedVersion, current.version);
    }

    insertGraphVersion(database, sessionId, graph, diff, now);
  });

  commit();
}

export function markVersionsRolledBack(
  database: RunesDatabase,
  sessionId: string,
  versions: readonly number[],
  now: Date = new Date(),
): void {
  const statement = database.prepare(`
    UPDATE graph_versions
    SET status = 'rolled_back',
        rolled_back_at = ?
    WHERE session_id = ?
      AND version = ?
      AND status = 'active'
  `);
  const markAll = database.transaction(() => {
    for (const version of versions) {
      statement.run(now.toISOString(), sessionId, version);
    }
  });

  markAll();
}

export function loadSessionState(database: RunesDatabase, sessionId: string): SessionState {
  const session = findSession(database, sessionId);

  if (session === undefined) {
    throw new SessionNotFoundError(sessionId);
  }

  const history = getActiveHistory(database, sessionId);
  const current = history.at(-1);

  if (current === undefined) {
    throw new SessionNotFoundError(sessionId);
  }

  const versionSummaries = history.map((entry) => ({
    version: entry.version,
    summary: entry.diff?.summary ?? null,
    createdAt: entry.createdAt,
  }));

  return {
    sessionId,
    presetId: session.preset_id,
    graph: current.graph,
    history: versionSummaries,
    records: listRecords(database, sessionId),
    telemetry: listTelemetry(database, sessionId),
  };
}
