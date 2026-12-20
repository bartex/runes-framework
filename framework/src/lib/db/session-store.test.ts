import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { industrialPlantPreset } from "@/lib/presets/industrial-plant";
import { workOrdersDiff } from "@/lib/presets/industrial-plant-diffs";
import { apply } from "@/lib/runes/engine";
import { IN_MEMORY_DATABASE, openDatabase, type RunesDatabase } from "./connection";
import { getRecord, insertRecord, listRecords } from "./record-store";
import {
  appendGraphVersion,
  ensureSession,
  getHistory,
  loadSessionState,
  resetSession,
  truncateGraphVersionsAfter,
  VersionConflictError,
} from "./session-store";

const SESSION_A = "11111111-1111-4111-8111-111111111111";
const SESSION_B = "22222222-2222-4222-8222-222222222222";
const SEED_RECORD_COUNT = 6;

let database: RunesDatabase;

function appendWorkOrders(sessionId: string): void {
  const state = loadSessionState(database, sessionId);
  const result = apply(state.graph, workOrdersDiff, state.records);

  if (!result.ok) {
    throw new Error("work order diff should apply");
  }

  appendGraphVersion(database, sessionId, result.graph, result.diff, result.diff.summary);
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
    expect(state.history).toEqual([
      {
        version: 1,
        summary: "Seed graph",
        prompt: null,
        createdAt: expect.any(String),
        entityIds: ["asset", "alarm"],
      },
    ]);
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

    appendWorkOrders(SESSION_A);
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
    appendWorkOrders(SESSION_A);
    appendWorkOrders(SESSION_B);
    insertRecord(database, SESSION_A, { id: "extra", entityId: "alarm", data: {} }, new Date());

    resetSession(database, SESSION_A, industrialPlantPreset);

    const resetState = loadSessionState(database, SESSION_A);
    expect(resetState.graph.version).toBe(1);
    expect(resetState.history).toHaveLength(1);
    expect(resetState.records).toHaveLength(SEED_RECORD_COUNT);
    expect(loadSessionState(database, SESSION_B).graph.version).toBe(2);
  });

  it("keeps version numbers unique per session", () => {
    ensureSession(database, SESSION_A, industrialPlantPreset);
    appendWorkOrders(SESSION_A);

    const staleGraph = { ...industrialPlantPreset.graph, version: 2 };
    const staleDiff = { summary: "stale", ops: [] };

    expect(() => appendGraphVersion(database, SESSION_A, staleGraph, staleDiff, "stale")).toThrow(
      VersionConflictError,
    );
  });

  it("refuses a commit prepared against an older version", () => {
    ensureSession(database, SESSION_A, industrialPlantPreset);
    appendWorkOrders(SESSION_A);

    const nextGraph = { ...industrialPlantPreset.graph, version: 3 };
    const nextDiff = { summary: "next", ops: [] };

    expect(() => appendGraphVersion(database, SESSION_A, nextGraph, nextDiff, "next", 1)).toThrow(
      VersionConflictError,
    );
  });

  it("truncates newer versions so the next append reuses the next number", () => {
    ensureSession(database, SESSION_A, industrialPlantPreset);
    appendWorkOrders(SESSION_A);
    const history = getHistory(database, SESSION_A);
    const thirdGraph = { ...history[1].graph, version: 3 };
    appendGraphVersion(database, SESSION_A, thirdGraph, null, "Trim");
    const now = new Date("2026-12-20T12:00:00.000Z");

    truncateGraphVersionsAfter(database, SESSION_A, 1, 3, now);

    const after = getHistory(database, SESSION_A);
    expect(after.map((entry) => entry.version)).toEqual([1]);
    expect(after[0].graph.entities.some((entity) => entity.id === "work_order")).toBe(false);

    const sessionRow = database
      .prepare("SELECT last_seen_at FROM sessions WHERE id = ?")
      .get(SESSION_A) as { last_seen_at: string };
    expect(sessionRow.last_seen_at).toBe(now.toISOString());

    appendWorkOrders(SESSION_A);
    expect(getHistory(database, SESSION_A).map((entry) => entry.version)).toEqual([1, 2]);
  });

  it("refuses to truncate when expectedVersion is stale", () => {
    ensureSession(database, SESSION_A, industrialPlantPreset);
    appendWorkOrders(SESSION_A);

    expect(() => truncateGraphVersionsAfter(database, SESSION_A, 1, 1)).toThrow(
      VersionConflictError,
    );
    expect(getHistory(database, SESSION_A).map((entry) => entry.version)).toEqual([1, 2]);
  });
});
