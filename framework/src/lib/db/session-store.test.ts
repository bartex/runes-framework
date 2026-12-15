import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { industrialPlantPreset } from "@/lib/presets/industrial-plant";
import { workOrdersDiff } from "@/lib/presets/industrial-plant-diffs";
import { apply } from "@/lib/runes/engine";
import { IN_MEMORY_DATABASE, openDatabase, type RunesDatabase } from "./connection";
import { getRecord, insertRecord, listRecords } from "./record-store";
import {
  commitGraphVersion,
  ensureSession,
  getActiveHistory,
  loadSessionState,
  markVersionsRolledBack,
  resetSession,
  VersionConflictError,
} from "./session-store";

const SESSION_A = "11111111-1111-4111-8111-111111111111";
const SESSION_B = "22222222-2222-4222-8222-222222222222";
const SEED_RECORD_COUNT = 6;

let database: RunesDatabase;

function commitWorkOrders(sessionId: string): void {
  const state = loadSessionState(database, sessionId);
  const result = apply(state.graph, workOrdersDiff, state.records);

  if (!result.ok) {
    throw new Error("work order diff should apply");
  }

  commitGraphVersion(database, sessionId, result.graph, result.diff);
}

beforeEach(() => {
  database = openDatabase(IN_MEMORY_DATABASE);
});

afterEach(() => {
  database.close();
});

describe("session store", () => {
  it("seeds a new session with graph v1, records and telemetry", () => {
    const { created } = ensureSession(database, SESSION_A, industrialPlantPreset);
    const state = loadSessionState(database, SESSION_A);

    expect(created).toBe(true);
    expect(state.graph.version).toBe(1);
    expect(state.history).toEqual([{ version: 1, summary: null, createdAt: expect.any(String) }]);
    expect(state.records).toHaveLength(SEED_RECORD_COUNT);
    expect(state.telemetry.length).toBeGreaterThan(0);
  });

  it("does not seed twice", () => {
    ensureSession(database, SESSION_A, industrialPlantPreset);
    const second = ensureSession(database, SESSION_A, industrialPlantPreset);

    expect(second.created).toBe(false);
    expect(listRecords(database, SESSION_A)).toHaveLength(SEED_RECORD_COUNT);
  });

  it("keeps sessions isolated from each other", () => {
    ensureSession(database, SESSION_A, industrialPlantPreset);
    ensureSession(database, SESSION_B, industrialPlantPreset);

    commitWorkOrders(SESSION_A);
    insertRecord(
      database,
      SESSION_A,
      { id: "note-1", entityId: "alarm", data: { title: "only in A" } },
      new Date(),
    );

    expect(loadSessionState(database, SESSION_A).graph.version).toBe(2);
    expect(loadSessionState(database, SESSION_B).graph.version).toBe(1);
    expect(getRecord(database, SESSION_A, "note-1")).toBeDefined();
    expect(getRecord(database, SESSION_B, "note-1")).toBeUndefined();
  });

  it("reset brings one session back to a fresh v1 and leaves others alone", () => {
    ensureSession(database, SESSION_A, industrialPlantPreset);
    ensureSession(database, SESSION_B, industrialPlantPreset);
    commitWorkOrders(SESSION_A);
    commitWorkOrders(SESSION_B);
    insertRecord(database, SESSION_A, { id: "extra", entityId: "alarm", data: {} }, new Date());

    resetSession(database, SESSION_A, industrialPlantPreset);

    const resetState = loadSessionState(database, SESSION_A);
    expect(resetState.graph.version).toBe(1);
    expect(resetState.history).toHaveLength(1);
    expect(resetState.records).toHaveLength(SEED_RECORD_COUNT);
    expect(loadSessionState(database, SESSION_B).graph.version).toBe(2);
  });

  it("refuses a commit that does not follow the current version", () => {
    ensureSession(database, SESSION_A, industrialPlantPreset);
    commitWorkOrders(SESSION_A);

    const staleGraph = { ...industrialPlantPreset.graph, version: 2 };
    const diff = { summary: "stale", ops: [] };
    expect(() => commitGraphVersion(database, SESSION_A, staleGraph, diff)).toThrow(
      VersionConflictError,
    );
  });

  it("rolled back versions leave the active history but stay stored", () => {
    ensureSession(database, SESSION_A, industrialPlantPreset);
    commitWorkOrders(SESSION_A);

    markVersionsRolledBack(database, SESSION_A, [2]);

    const versions = getActiveHistory(database, SESSION_A).map((entry) => entry.version);
    const storedRows = database
      .prepare("SELECT COUNT(*) AS total FROM graph_versions WHERE session_id = ?")
      .get(SESSION_A) as { total: number };

    expect(versions).toEqual([1]);
    expect(storedRows.total).toBe(2);
  });

  it("lets a new version 2 follow a rolled back version 2", () => {
    ensureSession(database, SESSION_A, industrialPlantPreset);
    commitWorkOrders(SESSION_A);
    markVersionsRolledBack(database, SESSION_A, [2]);

    commitWorkOrders(SESSION_A);

    expect(loadSessionState(database, SESSION_A).graph.version).toBe(2);
  });
});
