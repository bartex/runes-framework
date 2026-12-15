import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IN_MEMORY_DATABASE, openDatabase, type RunesDatabase } from "@/lib/db/connection";
import { CRITICAL_TURBINE_ALARM_ID, TURBINE_T1_ID } from "@/lib/presets/industrial-plant";
import { workOrdersDiff } from "@/lib/presets/industrial-plant-diffs";
import type { StoredRecord } from "@/lib/runes/schema";
import type { ServiceResult } from "./result";
import {
  applyGraphDiff,
  createRecord,
  openSession,
  resetDemo,
  rollbackGraph,
  runAction,
  verifyGraphDiff,
} from "./runtime-service";

const SESSION = "33333333-3333-4333-8333-333333333333";

let database: RunesDatabase;

function unwrap<T>(result: ServiceResult<T>): T {
  if (!result.ok) {
    throw new Error(`${result.error.code}: ${result.error.message}`);
  }

  return result.data;
}

function errorOf<T>(result: ServiceResult<T>): { status: number; code: string } {
  if (result.ok) {
    throw new Error("expected the call to fail");
  }

  return { status: result.error.status, code: result.error.code };
}

function addWorkOrders(): void {
  unwrap(applyGraphDiff(database, SESSION, { diff: workOrdersDiff, expectedVersion: 1 }));
}

function openWorkOrder(): StoredRecord {
  const payload = { title: "Inspect T1 exhaust", alarm_id: CRITICAL_TURBINE_ALARM_ID };
  const result = runAction(database, SESSION, "open_work_order", { payload });

  return unwrap(result).record;
}

beforeEach(() => {
  database = openDatabase(IN_MEMORY_DATABASE);
});

afterEach(() => {
  database.close();
});

describe("graph endpoints", () => {
  it("verifies without changing the graph", () => {
    const response = unwrap(verifyGraphDiff(database, SESSION, { diff: workOrdersDiff }));

    expect(response.version).toBe(1);
    expect(response.verification.ok).toBe(true);
    expect(unwrap(openSession(database, SESSION)).graph.version).toBe(1);
  });

  it("accepts the same body for verify and apply, including expectedVersion", () => {
    const body = { diff: workOrdersDiff, expectedVersion: 1 };

    expect(unwrap(verifyGraphDiff(database, SESSION, body)).verification.ok).toBe(true);
    expect(unwrap(applyGraphDiff(database, SESSION, body)).graph.version).toBe(2);
    expect(errorOf(verifyGraphDiff(database, SESSION, body))).toEqual({
      status: 409,
      code: "version_conflict",
    });
  });

  it("applies a verified diff as version 2", () => {
    const response = unwrap(applyGraphDiff(database, SESSION, { diff: workOrdersDiff }));
    const state = unwrap(openSession(database, SESSION));

    expect(response.graph.version).toBe(2);
    expect(state.history.map((entry) => entry.summary)).toEqual([null, workOrdersDiff.summary]);
  });

  it("rejects an invalid diff with the verify diagnosis and keeps the version", () => {
    const badDiff = { summary: "bad", ops: [{ op: "remove_dashboard_block", blockId: "nope" }] };
    const result = applyGraphDiff(database, SESSION, { diff: badDiff });

    expect(errorOf(result)).toEqual({ status: 422, code: "diff_rejected" });
    expect(unwrap(openSession(database, SESSION)).graph.version).toBe(1);
  });

  it("rejects a diff prepared for an older version", () => {
    addWorkOrders();
    const diff = {
      summary: "move",
      ops: [{ op: "remove_dashboard_block", blockId: "pressure_kpi" }],
    };
    const result = applyGraphDiff(database, SESSION, { diff, expectedVersion: 1 });

    expect(errorOf(result)).toEqual({ status: 409, code: "version_conflict" });
  });

  it("rejects a malformed request body", () => {
    const result = applyGraphDiff(database, SESSION, { patch: workOrdersDiff });

    expect(errorOf(result)).toEqual({ status: 400, code: "invalid_request" });
  });

  it("rolls back to v1 and removes the actions the diff added", () => {
    addWorkOrders();
    const workOrder = openWorkOrder();

    const response = unwrap(rollbackGraph(database, SESSION, { targetVersion: 1 }));
    const closeAfterRollback = runAction(database, SESSION, "close_work_order", {
      recordId: workOrder.id,
      payload: { root_cause: "Fouled blade" },
    });

    expect(response.graph.version).toBe(1);
    expect(response.discardedVersions).toEqual([2]);
    expect(errorOf(closeAfterRollback)).toEqual({ status: 404, code: "action_not_found" });
  });

  it("refuses rollback to the current or an unknown version", () => {
    expect(errorOf(rollbackGraph(database, SESSION, { targetVersion: 1 }))).toEqual({
      status: 409,
      code: "already_current",
    });
    expect(errorOf(rollbackGraph(database, SESSION, { targetVersion: 9 }))).toEqual({
      status: 404,
      code: "unknown_version",
    });
  });
});

describe("hero flow: work orders with a hard root cause guard", () => {
  beforeEach(() => {
    addWorkOrders();
  });

  it("opens a work order with defaults from the graph", () => {
    const workOrder = openWorkOrder();

    expect(workOrder.entityId).toBe("work_order");
    expect(workOrder.data).toMatchObject({ status: "open", moc_status: "none" });
  });

  it("refuses to close a work order without a root cause", () => {
    const workOrder = openWorkOrder();
    const result = runAction(database, SESSION, "close_work_order", { recordId: workOrder.id });

    expect(errorOf(result)).toEqual({ status: 422, code: "guard_violation" });
  });

  it("escalates to MOC without closing the work order", () => {
    const workOrder = openWorkOrder();
    const result = runAction(database, SESSION, "escalate_moc", { recordId: workOrder.id });

    expect(unwrap(result).record.data).toMatchObject({ status: "open", moc_status: "requested" });
  });

  it("closes the work order once a root cause is given", () => {
    const workOrder = openWorkOrder();
    const result = runAction(database, SESSION, "close_work_order", {
      recordId: workOrder.id,
      payload: { root_cause: "Fouled turbine blade" },
    });

    expect(unwrap(result).record.data.status).toBe("closed");
  });

  it("blocks the same bypass through the plain records endpoint", () => {
    const result = createRecord(database, SESSION, "work_order", {
      data: { title: "Sneaky", alarm_id: CRITICAL_TURBINE_ALARM_ID, status: "closed" },
    });

    expect(errorOf(result)).toEqual({ status: 422, code: "guard_violation" });
  });

  it("rejects references to records that do not exist", () => {
    const result = createRecord(database, SESSION, "work_order", {
      data: { title: "Ghost", alarm_id: "alarm-9999" },
    });

    expect(errorOf(result)).toEqual({ status: 422, code: "invalid_reference" });
  });

  it("rejects payload fields the entity does not have", () => {
    const result = createRecord(database, SESSION, "work_order", {
      data: { title: "Typo", alarm_id: CRITICAL_TURBINE_ALARM_ID, priorty: 1 },
    });

    expect(errorOf(result)).toEqual({ status: 422, code: "invalid_payload" });
  });
});

describe("records and actions", () => {
  it("creates a record and reports missing required fields", () => {
    const created = createRecord(database, SESSION, "asset", {
      data: { name: "Pump-P7", kind: "compressor" },
    });
    const missing = createRecord(database, SESSION, "asset", { data: { name: "No kind" } });

    expect(unwrap(created).data).toMatchObject({ status: "running", load_pct: 80 });
    expect(errorOf(missing)).toEqual({ status: 422, code: "missing_required_fields" });
  });

  it("returns 404 for unknown entities, actions and records", () => {
    expect(errorOf(createRecord(database, SESSION, "ticket", { data: {} })).status).toBe(404);
    expect(errorOf(runAction(database, SESSION, "explode", {})).status).toBe(404);
    expect(
      errorOf(runAction(database, SESSION, "close_alarm", { recordId: TURBINE_T1_ID })).code,
    ).toBe("record_not_found");
  });

  it("enforces numeric guards on asset load", () => {
    const tooHigh = runAction(database, SESSION, "adjust_load", {
      recordId: TURBINE_T1_ID,
      payload: { load_pct: 120 },
    });
    const allowed = runAction(database, SESSION, "adjust_load", {
      recordId: TURBINE_T1_ID,
      payload: { load_pct: 70 },
    });

    expect(errorOf(tooHigh)).toEqual({ status: 422, code: "guard_violation" });
    expect(unwrap(allowed).record.data.load_pct).toBe(70);
  });

  it("needs a closing note before the critical alarm can be closed", () => {
    const withoutNote = runAction(database, SESSION, "close_alarm", {
      recordId: CRITICAL_TURBINE_ALARM_ID,
    });
    const withNote = runAction(database, SESSION, "close_alarm", {
      recordId: CRITICAL_TURBINE_ALARM_ID,
      payload: { note: "Load reduced, temperature back under limit" },
    });

    expect(errorOf(withoutNote).code).toBe("guard_violation");
    expect(unwrap(withNote).record.data.status).toBe("closed");
  });
});

describe("reset demo", () => {
  it("returns the session to the seeded v1 state", () => {
    addWorkOrders();
    openWorkOrder();

    const state = unwrap(resetDemo(database, SESSION));

    expect(state.graph.version).toBe(1);
    expect(state.history).toHaveLength(1);
    expect(state.records.some((record) => record.entityId === "work_order")).toBe(false);
  });
});
