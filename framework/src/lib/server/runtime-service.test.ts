import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IN_MEMORY_DATABASE, openDatabase, type RunesDatabase } from "@/lib/db/connection";
import { listRecords } from "@/lib/db/record-store";
import { CRITICAL_TURBINE_ALARM_ID, TURBINE_T1_ID } from "@/lib/presets/industrial-plant";
import { workOrdersDiff } from "@/lib/presets/industrial-plant-diffs";
import type { StoredRecord } from "@/lib/runes/schema";
import type { ServiceResult } from "./result";
import {
  applyGraphDiff,
  createRecord,
  MAX_STORED_PROMPT_LENGTH,
  normalizeStoredPrompt,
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

function errorOf<T>(result: ServiceResult<T>): { status: number; code: string; details?: unknown } {
  if (result.ok) {
    throw new Error("expected the call to fail");
  }

  return {
    status: result.error.status,
    code: result.error.code,
    details: result.error.details,
  };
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

describe("session payload", () => {
  it("reports the hosting mode of the model router", () => {
    const saved = {
      key: process.env.FIREWORKS_API_KEY,
      runesKey: process.env.RUNES_MODEL_API_KEY,
      url: process.env.RUNES_MODEL_BASE_URL,
    };
    delete process.env.FIREWORKS_API_KEY;
    delete process.env.RUNES_MODEL_API_KEY;

    try {
      process.env.RUNES_MODEL_BASE_URL = "http://localhost:8000/v1";
      const selfHosted = unwrap(openSession(database, SESSION)).runtime;

      delete process.env.RUNES_MODEL_BASE_URL;
      const offline = unwrap(openSession(database, SESSION)).runtime;

      expect(selfHosted).toMatchObject({ liveInference: true, hostingMode: "self-hosted" });
      expect(offline).toMatchObject({ liveInference: false, hostingMode: "offline-preset" });
    } finally {
      for (const [name, value] of [
        ["FIREWORKS_API_KEY", saved.key],
        ["RUNES_MODEL_API_KEY", saved.runesKey],
        ["RUNES_MODEL_BASE_URL", saved.url],
      ] as const) {
        if (value === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = value;
        }
      }
    }
  });

  it("reports Voice STT metadata without credentials", () => {
    vi.stubEnv("RUNES_STT_BASE_URL", "https://user:pass@stt.example.test/path?token=abc");
    const configured = unwrap(openSession(database, SESSION)).runtime;

    vi.stubEnv("RUNES_STT_BASE_URL", "");
    const missing = unwrap(openSession(database, SESSION)).runtime;

    vi.unstubAllEnvs();

    expect(configured).toMatchObject({
      sttConfigured: true,
      sttModel: "Systran/faster-whisper-small.en",
      sttEndpoint: "https://stt.example.test/path",
    });
    expect(JSON.stringify(configured)).not.toContain("pass");
    expect(JSON.stringify(configured)).not.toContain("token=abc");
    expect(missing).toMatchObject({ sttConfigured: false, sttModel: null, sttEndpoint: null });
  });

  it("does not echo the session id inside the body", () => {
    const state = unwrap(openSession(database, SESSION));

    expect(state).not.toHaveProperty("sessionId");
    expect(state.presetId).toBe("industrial_plant");
    expect(state.graph.version).toBe(1);
  });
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
    expect(errorOf(verifyGraphDiff(database, SESSION, body))).toMatchObject({
      status: 409,
      code: "version_conflict",
      details: { currentVersion: 2 },
    });
  });

  it("rejects an invalid diff with the verify diagnosis and keeps the version", () => {
    const badDiff = { summary: "bad", ops: [{ op: "remove_dashboard_block", blockId: "nope" }] };
    const result = applyGraphDiff(database, SESSION, { diff: badDiff });

    expect(errorOf(result)).toMatchObject({ status: 422, code: "diff_rejected" });
    expect(unwrap(openSession(database, SESSION)).graph.version).toBe(1);
  });

  it("rejects a malformed request body", () => {
    const result = applyGraphDiff(database, SESSION, { patch: workOrdersDiff });

    expect(errorOf(result)).toMatchObject({ status: 400, code: "invalid_request" });
  });
});

describe("version prompts", () => {
  it("stores the trimmed prompt with the new version and returns it in history", () => {
    const body = {
      diff: workOrdersDiff,
      expectedVersion: 1,
      prompt: "  Add a Work Orders module  ",
    };

    unwrap(applyGraphDiff(database, SESSION, body));
    const history = unwrap(openSession(database, SESSION)).history;

    expect(history.map((entry) => entry.prompt)).toEqual([null, "Add a Work Orders module"]);
  });

  it("stores null for a missing or blank prompt and caps long prompts", () => {
    unwrap(applyGraphDiff(database, SESSION, { diff: workOrdersDiff, prompt: "   " }));

    expect(unwrap(openSession(database, SESSION)).history[1].prompt).toBeNull();
    expect(normalizeStoredPrompt(undefined)).toBeNull();
    expect(normalizeStoredPrompt("x".repeat(MAX_STORED_PROMPT_LENGTH + 50))).toHaveLength(
      MAX_STORED_PROMPT_LENGTH,
    );
  });

  it("drops the prompt together with a rolled-back version", () => {
    unwrap(
      applyGraphDiff(database, SESSION, {
        diff: workOrdersDiff,
        expectedVersion: 1,
        prompt: "Add work orders",
      }),
    );
    unwrap(rollbackGraph(database, SESSION, { targetVersion: 1, expectedVersion: 2 }));

    const history = unwrap(openSession(database, SESSION)).history;

    expect(history.map((entry) => entry.prompt)).toEqual([null]);
  });
});

describe("schema upgrades on existing records", () => {
  it("backfills a new required field into existing records in the same transaction", () => {
    const diff = {
      summary: "Tag every alarm with a shift",
      ops: [
        {
          op: "add_field",
          entityId: "alarm",
          field: { id: "shift", label: "Shift", type: "string", required: true, defaultValue: "A" },
        },
      ],
    };

    unwrap(applyGraphDiff(database, SESSION, { diff, expectedVersion: 1 }));

    const alarms = listRecords(database, SESSION).filter((record) => record.entityId === "alarm");
    expect(alarms.length).toBeGreaterThan(0);
    expect(alarms.every((record) => record.data.shift === "A")).toBe(true);
  });
});

describe("rollback", () => {
  it("returns to the target version, truncates newer ones and prunes removed records", () => {
    addWorkOrders();
    const workOrder = openWorkOrder();

    const response = unwrap(rollbackGraph(database, SESSION, { targetVersion: 1 }));
    const state = unwrap(openSession(database, SESSION));

    expect(response.newVersion).toBe(1);
    expect(response.targetVersion).toBe(1);
    expect(response.graph.version).toBe(1);
    expect(state.graph.version).toBe(1);
    expect(state.history.map((entry) => entry.version)).toEqual([1]);
    expect(state.records.some((record) => record.id === workOrder.id)).toBe(false);
    expect(
      errorOf(runAction(database, SESSION, "close_work_order", { recordId: workOrder.id })),
    ).toMatchObject({ status: 404, code: "action_not_found" });
  });

  it("makes the next applied diff version 2 after rolling back from v3 to v1", () => {
    addWorkOrders();
    const trimDiff = {
      summary: "Remove pressure KPI",
      ops: [{ op: "remove_dashboard_block", blockId: "pressure_kpi" }],
    };
    unwrap(applyGraphDiff(database, SESSION, { diff: trimDiff, expectedVersion: 2 }));

    const rolledBack = unwrap(rollbackGraph(database, SESSION, { targetVersion: 1 }));
    expect(rolledBack.newVersion).toBe(1);

    const next = unwrap(
      applyGraphDiff(database, SESSION, { diff: workOrdersDiff, expectedVersion: 1 }),
    );
    const state = unwrap(openSession(database, SESSION));

    expect(next.graph.version).toBe(2);
    expect(state.history.map((entry) => entry.version)).toEqual([1, 2]);
    expect(state.graph.entities.some((entity) => entity.id === "work_order")).toBe(true);
  });

  it("refuses a stale expectedVersion and reports the current one", () => {
    addWorkOrders();

    expect(
      errorOf(rollbackGraph(database, SESSION, { targetVersion: 1, expectedVersion: 1 })),
    ).toMatchObject({ status: 409, code: "version_conflict", details: { currentVersion: 2 } });
  });

  it("refuses rollback to the current or an unknown version", () => {
    expect(errorOf(rollbackGraph(database, SESSION, { targetVersion: 1 }))).toMatchObject({
      status: 409,
      code: "already_current",
    });
    expect(errorOf(rollbackGraph(database, SESSION, { targetVersion: 9 }))).toMatchObject({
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
    expect(openWorkOrder().data).toMatchObject({ status: "open", moc_status: "none" });
  });

  it("refuses to close a work order without a root cause", () => {
    const workOrder = openWorkOrder();
    const result = runAction(database, SESSION, "close_work_order", { recordId: workOrder.id });

    expect(errorOf(result)).toMatchObject({ status: 422, code: "guard_violation" });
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

    expect(errorOf(result)).toMatchObject({ status: 422, code: "guard_violation" });
  });

  it("enforces create action guards on the plain records endpoint", () => {
    const diff = {
      summary: "Require a justification to open a work order",
      ops: [
        {
          op: "add_field",
          entityId: "work_order",
          field: { id: "justification", label: "Justification", type: "string" },
        },
        {
          op: "add_guard",
          actionId: "open_work_order",
          guard: {
            type: "require_non_empty",
            field: "justification",
            errorMessage: "Say why this work order exists",
          },
        },
      ],
    };
    unwrap(applyGraphDiff(database, SESSION, { diff }));

    const blocked = createRecord(database, SESSION, "work_order", {
      data: { title: "No reason", alarm_id: CRITICAL_TURBINE_ALARM_ID },
    });
    const allowed = createRecord(database, SESSION, "work_order", {
      data: {
        title: "With reason",
        alarm_id: CRITICAL_TURBINE_ALARM_ID,
        justification: "Vibration trend",
      },
    });

    expect(errorOf(blocked)).toMatchObject({ status: 422, code: "guard_violation" });
    expect(unwrap(allowed).data.justification).toBe("Vibration trend");
  });

  it("rejects references to records that do not exist", () => {
    const result = createRecord(database, SESSION, "work_order", {
      data: { title: "Ghost", alarm_id: "alarm-9999" },
    });

    expect(errorOf(result)).toMatchObject({ status: 422, code: "invalid_reference" });
  });

  it("rejects payload fields the entity does not have", () => {
    const result = createRecord(database, SESSION, "work_order", {
      data: { title: "Typo", alarm_id: CRITICAL_TURBINE_ALARM_ID, priorty: 1 },
    });

    expect(errorOf(result)).toMatchObject({ status: 422, code: "invalid_payload" });
  });
});

describe("one to one relations", () => {
  const diff = {
    summary: "Attach one badge per alarm",
    ops: [
      {
        op: "add_entity",
        entity: {
          id: "badge",
          label: "Badge",
          fields: [
            { id: "label", label: "Label", type: "string", required: true },
            { id: "alarm_id", label: "Alarm", type: "reference", required: true },
          ],
        },
      },
      {
        op: "add_relation",
        relation: {
          id: "badge_alarm",
          fromEntity: "badge",
          fromField: "alarm_id",
          toEntity: "alarm",
          cardinality: "one_to_one",
          label: "marks",
        },
      },
      {
        op: "add_dashboard_block",
        block: {
          id: "badges",
          type: "entity_table",
          title: "Badges",
          entityId: "badge",
          position: { x: 0, y: 9, w: 6, h: 3 },
        },
      },
    ],
  };

  beforeEach(() => {
    unwrap(applyGraphDiff(database, SESSION, { diff }));
  });

  it("allows one badge per alarm", () => {
    const first = createRecord(database, SESSION, "badge", {
      data: { label: "A", alarm_id: CRITICAL_TURBINE_ALARM_ID },
    });
    const second = createRecord(database, SESSION, "badge", {
      data: { label: "B", alarm_id: CRITICAL_TURBINE_ALARM_ID },
    });

    expect(unwrap(first).data.label).toBe("A");
    expect(errorOf(second)).toMatchObject({ status: 422, code: "duplicate_reference" });
  });

  it("still allows a badge on a different alarm", () => {
    unwrap(
      createRecord(database, SESSION, "badge", {
        data: { label: "A", alarm_id: CRITICAL_TURBINE_ALARM_ID },
      }),
    );

    const other = createRecord(database, SESSION, "badge", {
      data: { label: "B", alarm_id: "alarm-0002" },
    });

    expect(unwrap(other).data.label).toBe("B");
  });
});

describe("records and actions", () => {
  it("creates a record with defaults and reports missing required fields", () => {
    const created = createRecord(database, SESSION, "asset", {
      data: { name: "Pump-P7", kind: "compressor" },
    });
    const missing = createRecord(database, SESSION, "asset", { data: { name: "No kind" } });

    expect(unwrap(created).data).toMatchObject({ status: "running", load_pct: 80 });
    expect(errorOf(missing)).toMatchObject({ status: 422, code: "missing_required_fields" });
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

    expect(errorOf(tooHigh)).toMatchObject({ status: 422, code: "guard_violation" });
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
