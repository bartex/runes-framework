import { describe, expect, it } from "vitest";
import { industrialPlantGraph, industrialPlantPreset } from "@/lib/presets/industrial-plant";
import { workOrdersDiff } from "@/lib/presets/industrial-plant-diffs";
import {
  apply,
  evaluateGuards,
  evaluateWriteGuards,
  inspect,
  rollback,
  verify,
  type VerifyResult,
} from "./engine";
import type { VerifyCheckName } from "./integrity";
import type { ActionDef, AppGraph, GraphVersion } from "./schema";

const FIXED_NOW = new Date("2026-12-15T10:00:00.000Z");
const MAX_INSPECT_TOKENS = 800;
const CHARACTERS_PER_TOKEN = 4;

const seedRecords = industrialPlantPreset.buildSeed(FIXED_NOW).records;

function diffWith(...ops: unknown[]): unknown {
  return { summary: "test diff", ops };
}

function statusOf(result: VerifyResult, check: VerifyCheckName): string | undefined {
  return result.checks.find((entry) => entry.name === check)?.status;
}

function errorCodes(result: VerifyResult): string[] {
  return result.errors.map((error) => error.code);
}

function applyOrThrow(graph: AppGraph, diff: unknown): AppGraph {
  const result = apply(graph, diff, seedRecords);

  if (!result.ok) {
    throw new Error(JSON.stringify(result.verification.errors));
  }

  return result.graph;
}

function findActionOrThrow(graph: AppGraph, actionId: string): ActionDef {
  const action = graph.actions.find((candidate) => candidate.id === actionId);

  if (action === undefined) {
    throw new Error(`missing action ${actionId}`);
  }

  return action;
}

const ticketEntity = {
  id: "ticket",
  label: "Ticket",
  fields: [
    { id: "title", label: "Title", type: "string", required: true },
    { id: "alarm_id", label: "Alarm", type: "reference" },
  ],
};

const ticketRelation = {
  id: "ticket_alarm",
  fromEntity: "ticket",
  fromField: "alarm_id",
  toEntity: "alarm",
  cardinality: "many_to_one",
  label: "about",
};

const ticketBlock = {
  id: "tickets",
  type: "entity_table",
  title: "Tickets",
  entityId: "ticket",
  position: { x: 0, y: 9, w: 6, h: 3 },
};

describe("inspect", () => {
  it("lists every entity, relation, action and block of the graph", () => {
    const snapshot = inspect(industrialPlantGraph);

    expect(snapshot).toContain('graph plant_ops v1 "Industrial Plant Ops"');
    expect(snapshot).toContain('- asset "Asset": name:string!');
    expect(snapshot).toContain("alarm_asset: alarm.asset_id -> asset many_to_one");
    expect(snapshot).toContain('close_alarm alarm transition status="closed"');
    expect(snapshot).toContain('forbid_when(current.status="closed")');
    expect(snapshot).toContain("require_non_empty(note)");
    expect(snapshot).toContain("numeric_compare(load_pct lte 100)");
    expect(snapshot).toContain("temperature_trend timeseries metric=temperature at 0,0 6x4");
  });

  it("stays inside the token budget even after the work order diff", () => {
    const extendedGraph = applyOrThrow(industrialPlantGraph, workOrdersDiff);
    const snapshot = inspect(extendedGraph);
    const estimatedTokens = snapshot.length / CHARACTERS_PER_TOKEN;

    expect(estimatedTokens).toBeLessThan(MAX_INSPECT_TOKENS);
    expect(snapshot).toContain("work_order_alarm: work_order.alarm_id -> alarm many_to_one");
  });

  it("is deterministic", () => {
    expect(inspect(industrialPlantGraph)).toBe(inspect(industrialPlantGraph));
  });
});

describe("verify: passing diffs", () => {
  it("accepts the multi-step work order transaction and passes every check", () => {
    const result = verify(industrialPlantGraph, workOrdersDiff, seedRecords);

    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.checks.every((check) => check.status === "passed")).toBe(true);
  });

  it("does not mutate the input graph", () => {
    const before = structuredClone(industrialPlantGraph);

    verify(industrialPlantGraph, workOrdersDiff, seedRecords);

    expect(industrialPlantGraph).toEqual(before);
  });

  it("warns, without failing, when a new entity has no dashboard block", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({ op: "add_entity", entity: ticketEntity }),
      seedRecords,
    );

    expect(result.ok).toBe(true);
    expect(result.warnings.map((warning) => warning.code)).toContain("entity_not_visible");
  });

  it("warns when a block is removed but keeps the diff valid", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({ op: "remove_dashboard_block", blockId: "pressure_kpi" }),
      seedRecords,
    );

    expect(result.ok).toBe(true);
    expect(result.warnings.map((warning) => warning.code)).toContain("block_removed");
  });

  it("accepts a required field on an entity with records when it has a default", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_field",
        entityId: "alarm",
        field: { id: "shift", label: "Shift", type: "string", required: true, defaultValue: "A" },
      }),
      seedRecords,
    );

    expect(result.ok).toBe(true);
  });
});

describe("verify: failing diffs", () => {
  it("rejects a payload that is not a diff and skips every later check", () => {
    const result = verify(industrialPlantGraph, { summary: "x", ops: [{ op: "drop_table" }] });

    expect(result.ok).toBe(false);
    expect(statusOf(result, "schema")).toBe("failed");
    expect(statusOf(result, "referential_integrity")).toBe("skipped");
  });

  it("rejects keys the schema does not know", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({ op: "remove_dashboard_block", blockId: "pressure_kpi", force: true }),
    );

    expect(statusOf(result, "schema")).toBe("failed");
  });

  it("rejects a relation to an entity that does not exist", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith(
        { op: "add_entity", entity: ticketEntity },
        { op: "add_relation", relation: { ...ticketRelation, toEntity: "incident" } },
      ),
      seedRecords,
    );

    expect(result.ok).toBe(false);
    expect(errorCodes(result)).toEqual(["relation_to_entity_missing"]);
    expect(result.errors[0].opIndex).toBe(1);
    expect(statusOf(result, "referential_integrity")).toBe("failed");
  });

  it("checks ops in order, so a relation before its entity fails", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith(
        { op: "add_relation", relation: ticketRelation },
        { op: "add_entity", entity: ticketEntity },
        { op: "add_dashboard_block", block: ticketBlock },
      ),
      seedRecords,
    );

    expect(result.ok).toBe(false);
    expect(errorCodes(result)).toContain("relation_from_entity_missing");
    expect(result.errors[0].opIndex).toBe(0);
  });

  it("rejects a relation whose source field is not a reference", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_relation",
        relation: { ...ticketRelation, fromEntity: "alarm", fromField: "title" },
      }),
    );

    expect(errorCodes(result)).toEqual(["relation_field_not_reference"]);
  });

  it("rejects a guard on a field the entity does not have", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_guard",
        actionId: "close_alarm",
        guard: { type: "require_non_empty", field: "root_cuase", errorMessage: "Needs a cause" },
      }),
    );

    expect(errorCodes(result)).toEqual(["guard_field_missing"]);
    expect(statusOf(result, "guard_fields")).toBe("failed");
  });

  it("rejects a numeric guard on a text field", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_guard",
        actionId: "close_alarm",
        guard: {
          type: "numeric_compare",
          field: "title",
          operator: "lt",
          value: 3,
          errorMessage: "Too high",
        },
      }),
    );

    expect(errorCodes(result)).toEqual(["guard_field_not_numeric"]);
  });

  it("rejects a forbid_when value outside the enum", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_guard",
        actionId: "acknowledge_alarm",
        guard: { type: "forbid_when", field: "status", equals: "archived", errorMessage: "No" },
      }),
    );

    expect(errorCodes(result)).toEqual(["guard_value_incompatible"]);
  });

  it("rejects an entity id that already exists", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({ op: "add_entity", entity: { ...ticketEntity, id: "alarm" } }),
    );

    expect(errorCodes(result)).toEqual(["duplicate_entity_id"]);
    expect(statusOf(result, "unique_ids")).toBe("failed");
  });

  it("rejects the same id added twice inside one transaction", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith(
        { op: "add_entity", entity: ticketEntity },
        { op: "add_entity", entity: ticketEntity },
      ),
    );

    expect(errorCodes(result)).toEqual(["duplicate_entity_id"]);
    expect(result.errors[0].opIndex).toBe(1);
  });

  it("rejects a transition without a target", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_action",
        action: { id: "reopen", entityId: "alarm", label: "Reopen", mutationType: "transition" },
      }),
    );

    expect(errorCodes(result)).toEqual(["transition_target_missing"]);
  });

  it("rejects a required field without a default on an entity that has records", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_field",
        entityId: "alarm",
        field: { id: "shift", label: "Shift", type: "string", required: true },
      }),
      seedRecords,
    );

    expect(errorCodes(result)).toEqual(["required_field_without_default"]);
    expect(statusOf(result, "no_data_loss")).toBe("failed");
  });

  it("rejects blocks that overlap or leave the grid", () => {
    const overlapping = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_dashboard_block",
        block: { ...ticketBlock, entityId: "alarm", position: { x: 2, y: 1, w: 4, h: 2 } },
      }),
    );
    const outOfGrid = verify(
      industrialPlantGraph,
      diffWith({
        op: "update_dashboard_block",
        blockId: "pressure_kpi",
        changes: { position: { x: 10, y: 4, w: 3, h: 2 } },
      }),
    );

    expect(errorCodes(overlapping)).toContain("block_overlap");
    expect(errorCodes(outOfGrid)).toContain("block_out_of_grid");
    expect(statusOf(outOfGrid, "layout")).toBe("failed");
  });

  it("rejects an action form that points at another entity's action", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_dashboard_block",
        block: {
          id: "ack_form",
          type: "action_form",
          title: "Acknowledge",
          entityId: "asset",
          position: { x: 0, y: 9, w: 4, h: 3 },
          config: { actionId: "acknowledge_alarm" },
        },
      }),
    );

    expect(errorCodes(result)).toEqual(["block_action_entity_mismatch"]);
  });

  it("rejects ops that target missing blocks or actions", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith(
        { op: "remove_dashboard_block", blockId: "nope" },
        {
          op: "add_guard",
          actionId: "missing_action",
          guard: { type: "require_field", field: "note", errorMessage: "x" },
        },
      ),
    );

    expect(errorCodes(result)).toEqual(["block_missing", "guard_action_missing"]);
  });
});

describe("apply", () => {
  it("returns a new graph with version + 1 and leaves the input untouched", () => {
    const before = structuredClone(industrialPlantGraph);
    const result = apply(industrialPlantGraph, workOrdersDiff, seedRecords);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.graph.version).toBe(2);
    expect(result.graph.entities.map((entity) => entity.id)).toContain("work_order");
    expect(findActionOrThrow(result.graph, "close_work_order").guards).toHaveLength(2);
    expect(industrialPlantGraph).toEqual(before);
  });

  it("refuses a diff that verify rejects and returns the diagnosis", () => {
    const result = apply(
      industrialPlantGraph,
      diffWith({ op: "add_relation", relation: ticketRelation }),
    );

    expect(result.ok).toBe(false);
    expect(errorCodes(result.verification)).toContain("relation_from_entity_missing");
  });

  it("does not share objects between the diff and the new graph", () => {
    const diff = structuredClone(workOrdersDiff);
    const graph = applyOrThrow(industrialPlantGraph, diff);

    diff.ops.length = 0;

    expect(graph.entities.some((entity) => entity.id === "work_order")).toBe(true);
  });
});

describe("rollback", () => {
  const versionOne: GraphVersion = {
    version: 1,
    graph: industrialPlantGraph,
    diff: null,
    createdAt: FIXED_NOW.toISOString(),
  };
  const graphTwo = applyOrThrow(industrialPlantGraph, workOrdersDiff);
  const graphThree = applyOrThrow(
    graphTwo,
    diffWith({ op: "remove_dashboard_block", blockId: "pressure_kpi" }),
  );
  const history: GraphVersion[] = [
    versionOne,
    { version: 2, graph: graphTwo, diff: null, createdAt: FIXED_NOW.toISOString() },
    { version: 3, graph: graphThree, diff: null, createdAt: FIXED_NOW.toISOString() },
  ];

  it("returns the exact target graph and the versions it discards", () => {
    const result = rollback(history, 1);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.graph).toEqual(industrialPlantGraph);
    expect(result.graph).not.toBe(industrialPlantGraph);
    expect(result.discardedVersions).toEqual([2, 3]);
  });

  it("works on unsorted history", () => {
    const shuffled = [history[2], history[0], history[1]];
    const result = rollback(shuffled, 2);

    expect(result.ok && result.discardedVersions).toEqual([3]);
  });

  it("refuses unknown, current and empty targets", () => {
    const unknownTarget = rollback(history, 7);
    const currentTarget = rollback(history, 3);
    const emptyHistory = rollback([], 1);

    expect(unknownTarget.ok || unknownTarget.code).toBe("unknown_version");
    expect(currentTarget.ok || currentTarget.code).toBe("already_current");
    expect(emptyHistory.ok || emptyHistory.code).toBe("empty_history");
  });
});

describe("evaluateGuards", () => {
  const extendedGraph = applyOrThrow(industrialPlantGraph, workOrdersDiff);
  const closeWorkOrder = findActionOrThrow(extendedGraph, "close_work_order");
  const adjustLoad = findActionOrThrow(industrialPlantGraph, "adjust_load");
  const openOrder = { title: "Inspect T1", alarm_id: "alarm-0001", status: "open" };

  it("rejects closing a work order without a root cause", () => {
    const result = evaluateGuards(closeWorkOrder, openOrder, {});

    expect(result.ok).toBe(false);
    expect(result.violations).toEqual([
      {
        actionId: "close_work_order",
        guardIndex: 1,
        type: "require_non_empty",
        field: "root_cause",
        message: "Root cause is required to close a work order",
      },
    ]);
  });

  it("treats a blank root cause as empty", () => {
    const result = evaluateGuards(closeWorkOrder, openOrder, { root_cause: "   " });

    expect(result.ok).toBe(false);
  });

  it("closes the work order when the root cause is given", () => {
    const result = evaluateGuards(closeWorkOrder, openOrder, { root_cause: "Fouled blade" });

    expect(result.ok).toBe(true);
    expect(result.nextState.status).toBe("closed");
    expect(result.nextState.root_cause).toBe("Fouled blade");
  });

  it("checks forbid_when against the record before the action", () => {
    const closedOrder = { ...openOrder, status: "closed", root_cause: "Done" };
    const result = evaluateGuards(closeWorkOrder, closedOrder, {});

    expect(result.violations.map((violation) => violation.type)).toEqual(["forbid_when"]);
  });

  it("checks numeric guards against the resulting state", () => {
    const runningAsset = { name: "Turbine-T1", status: "running", load_pct: 80 };

    expect(evaluateGuards(adjustLoad, runningAsset, { load_pct: 95 }).ok).toBe(true);
    expect(evaluateGuards(adjustLoad, runningAsset, { load_pct: 120 }).ok).toBe(false);
    expect(evaluateGuards(adjustLoad, runningAsset, { load_pct: -5 }).ok).toBe(false);
    expect(evaluateGuards(adjustLoad, { ...runningAsset, load_pct: null }, {}).ok).toBe(false);
  });

  it("enforces require_field on the resulting state", () => {
    const action: ActionDef = {
      id: "assign",
      entityId: "work_order",
      label: "Assign",
      mutationType: "update",
      guards: [{ type: "require_field", field: "assignee", errorMessage: "Pick someone" }],
    };

    expect(evaluateGuards(action, openOrder, {}).ok).toBe(false);
    expect(evaluateGuards(action, openOrder, { assignee: "Ola" }).ok).toBe(true);
  });
});

describe("evaluateWriteGuards", () => {
  const extendedGraph = applyOrThrow(industrialPlantGraph, workOrdersDiff);
  const openOrder = { title: "Inspect T1", alarm_id: "alarm-0001", status: "open" };

  it("applies transition guards when a plain write reaches the same state", () => {
    const result = evaluateWriteGuards(extendedGraph, {
      entityId: "work_order",
      current: openOrder,
      payload: { status: "closed" },
    });

    expect(result.ok).toBe(false);
    expect(result.violations[0].actionId).toBe("close_work_order");
  });

  it("applies them to new records created directly in a guarded state", () => {
    const result = evaluateWriteGuards(extendedGraph, {
      entityId: "work_order",
      current: null,
      payload: { ...openOrder, status: "closed" },
    });

    expect(result.ok).toBe(false);
  });

  it("lets writes through that do not reach a guarded state", () => {
    const result = evaluateWriteGuards(extendedGraph, {
      entityId: "work_order",
      current: openOrder,
      payload: { status: "in_progress" },
    });

    expect(result.ok).toBe(true);
  });
});
