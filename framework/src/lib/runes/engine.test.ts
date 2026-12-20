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
const MAX_INSPECT_TOKENS = 1200;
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

const ticketModule = [
  { op: "add_entity", entity: ticketEntity },
  { op: "add_relation", relation: ticketRelation },
  { op: "add_dashboard_block", block: ticketBlock },
];

describe("inspect", () => {
  it("describes entities, actions, theme, navigation and the canvas", () => {
    const snapshot = inspect(industrialPlantGraph);

    expect(snapshot).toContain('graph plant_ops v1 "Industrial Plant Ops"');
    expect(snapshot).toContain('- asset "Asset": name:string!');
    expect(snapshot).toContain('close_alarm alarm transition status="closed"');
    expect(snapshot).toContain("require_non_empty(note)");
    expect(snapshot).toContain("theme: bg=#f2f2f3");
    expect(snapshot).toContain('navigation: brand="Plant Ops" sidebar=left visible=true');
    expect(snapshot).toContain('- nav_alarms "Alarms" icon=bell -> entity:alarm badge=alarm:open');
    expect(snapshot).toContain("surfaces registered: shell_sidebar shell_header");
    expect(snapshot).toContain("canvas 12 cols, next_free_y=9");
    expect(snapshot).toContain("y0-8 ############");
  });

  it("shows metric keys and block config when the caller knows them", () => {
    const snapshot = inspect(industrialPlantGraph, ["temperature", "vibration", "pressure"]);

    expect(snapshot).toContain("metrics: temperature, vibration, pressure");
    expect(snapshot).toContain('{unit="°C" threshold=580}');
  });

  it("stays inside the token budget after the work order diff", () => {
    const extendedGraph = applyOrThrow(industrialPlantGraph, workOrdersDiff);
    const estimatedTokens = inspect(extendedGraph).length / CHARACTERS_PER_TOKEN;

    expect(estimatedTokens).toBeLessThan(MAX_INSPECT_TOKENS);
  });
});

describe("verify: passing diffs", () => {
  it("accepts the multi-step work order transaction", () => {
    const result = verify(industrialPlantGraph, workOrdersDiff, seedRecords);

    expect(result.errors).toEqual([]);
    expect(result.checks.every((check) => check.status === "passed")).toBe(true);
  });

  it("warns when a new entity has no dashboard block", () => {
    const result = verify(industrialPlantGraph, diffWith(...ticketModule.slice(0, 2)), seedRecords);

    expect(result.ok).toBe(true);
    expect(result.warnings.map((warning) => warning.code)).toContain("entity_not_visible");
  });

  it("warns when a block is removed", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({ op: "remove_dashboard_block", blockId: "pressure_kpi" }),
    );

    expect(result.ok).toBe(true);
    expect(result.warnings.map((warning) => warning.code)).toContain("block_removed");
  });

  it("accepts a required field with a default on an entity that has records", () => {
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

describe("verify: schema and references", () => {
  it("rejects a payload that is not a diff and skips the later checks", () => {
    const result = verify(industrialPlantGraph, { summary: "x", ops: [{ op: "drop_table" }] });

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
    );

    expect(errorCodes(result)).toEqual(["relation_to_entity_missing"]);
    expect(result.errors[0].opIndex).toBe(1);
  });

  it("checks ops in order, so a relation before its entity fails", () => {
    const result = verify(industrialPlantGraph, diffWith(...[...ticketModule].reverse()));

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

  it("no longer accepts the removed require_field guard", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_guard",
        actionId: "close_alarm",
        guard: { type: "require_field", field: "note", errorMessage: "Needs a note" },
      }),
    );

    expect(statusOf(result, "schema")).toBe("failed");
  });

  it("rejects duplicate ids, also inside one transaction", () => {
    const existing = verify(
      industrialPlantGraph,
      diffWith({ op: "add_entity", entity: { ...ticketEntity, id: "alarm" } }),
    );
    const inTransaction = verify(
      industrialPlantGraph,
      diffWith(
        { op: "add_entity", entity: ticketEntity },
        { op: "add_entity", entity: ticketEntity },
      ),
    );

    expect(errorCodes(existing)).toEqual(["duplicate_entity_id"]);
    expect(errorCodes(inTransaction)).toEqual(["duplicate_entity_id"]);
    expect(inTransaction.errors[0].opIndex).toBe(1);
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

  it("rejects ops that target missing blocks or actions", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith(
        { op: "remove_dashboard_block", blockId: "nope" },
        {
          op: "add_guard",
          actionId: "missing_action",
          guard: { type: "require_non_empty", field: "note", errorMessage: "x" },
        },
      ),
    );

    expect(errorCodes(result)).toEqual(["block_missing", "guard_action_missing"]);
  });
});

describe("verify: data safety", () => {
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

  it("rejects a required field whose default is empty", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_field",
        entityId: "alarm",
        field: { id: "shift", label: "Shift", type: "string", required: true, defaultValue: "  " },
      }),
      seedRecords,
    );

    expect(errorCodes(result)).toEqual(["required_default_empty"]);
  });

  it("rejects a required field that defaults to null", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_field",
        entityId: "alarm",
        field: { id: "shift", label: "Shift", type: "string", required: true, defaultValue: null },
      }),
      seedRecords,
    );

    expect(errorCodes(result)).toContain("required_default_empty");
  });
});

describe("verify: layout and typed block config", () => {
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

  it("rejects config keys a block type does not define", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_dashboard_block",
        block: {
          id: "torque_trend",
          type: "timeseries",
          title: "Torque",
          metricKey: "temperature",
          position: { x: 0, y: 9, w: 4, h: 3 },
          config: { unit: "Nm", sparkle: true },
        },
      }),
    );

    expect(statusOf(result, "schema")).toBe("failed");
    expect(errorCodes(result)).toEqual(["invalid_diff_schema"]);
  });

  it("rejects a block update whose config keys the type does not define", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "update_dashboard_block",
        blockId: "pressure_kpi",
        changes: { config: { unit: "bar", sparkle: true } },
      }),
    );

    expect(errorCodes(result)).toContain("invalid_block_config");
  });

  it("merges a config change into the existing block config", () => {
    const result = apply(
      industrialPlantGraph,
      diffWith({
        op: "update_dashboard_block",
        blockId: "temperature_trend",
        changes: { config: { assetIds: ["Turbine-T13"] } },
      }),
      seedRecords,
    );

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    const block = result.graph.dashboardBlocks.find((entry) => entry.id === "temperature_trend");

    expect(block?.config).toEqual({ unit: "°C", threshold: 580, assetIds: ["Turbine-T13"] });
  });

  it("lets a config change override one existing key", () => {
    const result = apply(
      industrialPlantGraph,
      diffWith({
        op: "update_dashboard_block",
        blockId: "temperature_trend",
        changes: { config: { threshold: 600 } },
      }),
      seedRecords,
    );

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    const block = result.graph.dashboardBlocks.find((entry) => entry.id === "temperature_trend");

    expect(block?.config).toEqual({ unit: "°C", threshold: 600 });
  });

  it("rejects a metric the session does not collect", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "add_dashboard_block",
        block: {
          id: "torque_trend",
          type: "timeseries",
          title: "Torque",
          metricKey: "torque",
          position: { x: 0, y: 9, w: 4, h: 3 },
        },
      }),
      [],
      ["temperature", "vibration", "pressure"],
    );

    expect(errorCodes(result)).toContain("block_metric_unknown");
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
});

describe("verify: atomic layout transactions", () => {
  it("accepts swapping two blocks in one transaction", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith(
        {
          op: "update_dashboard_block",
          blockId: "temperature_trend",
          changes: { position: { x: 6, y: 0, w: 6, h: 4 } },
        },
        {
          op: "update_dashboard_block",
          blockId: "vibration_trend",
          changes: { position: { x: 0, y: 0, w: 6, h: 4 } },
        },
      ),
    );

    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("rejects a move whose final position collides with another block", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "update_dashboard_block",
        blockId: "temperature_trend",
        changes: { position: { x: 4, y: 0, w: 6, h: 4 } },
      }),
    );

    expect(errorCodes(result)).toContain("block_overlap");
    expect(statusOf(result, "layout")).toBe("failed");
  });
});

describe("verify: theme, navigation and surfaces", () => {
  it("rejects a theme whose text is unreadable", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({ op: "update_theme", changes: { text: "#c8c8cc" } }),
    );

    expect(errorCodes(result)).toContain("contrast_too_low");
    expect(statusOf(result, "theme")).toBe("failed");
  });

  it("accepts a theme change that keeps contrast", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({ op: "update_theme", changes: { accent: "#22d3ee", radius: "lg" } }),
    );

    expect(result.ok).toBe(true);
  });

  it("rejects a theme patch with no changes", () => {
    const result = verify(industrialPlantGraph, diffWith({ op: "update_theme", changes: {} }));

    expect(statusOf(result, "schema")).toBe("failed");
  });

  it("adds, updates and removes navigation items", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith(
        {
          op: "update_navigation",
          addItems: [
            { id: "work", label: "Work", icon: "wrench", targetType: "entity", entityId: "alarm" },
          ],
        },
        {
          op: "update_navigation",
          updateItems: [{ id: "work", changes: { label: "Work orders" } }],
        },
        { op: "update_navigation", removeItemIds: ["overview"] },
        { op: "update_surface", targetRuneId: "nav_work", changes: { emphasis: "highlight" } },
      ),
    );

    expect(result.ok).toBe(true);
  });

  it("rejects navigation that points at an unknown entity", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "update_navigation",
        addItems: [
          { id: "ghost", label: "Ghost", icon: "x", targetType: "entity", entityId: "nope" },
        ],
      }),
    );

    expect(errorCodes(result)).toContain("nav_entity_unknown");
    expect(statusOf(result, "navigation")).toBe("failed");
  });

  it("rejects a nav item without an entity", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "update_navigation",
        addItems: [{ id: "ghost", label: "Ghost", icon: "x", targetType: "entity" }],
      }),
    );

    expect(errorCodes(result)).toContain("nav_entity_missing");
  });

  it("rejects updates and removals of nav items that do not exist", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith(
        { op: "update_navigation", updateItems: [{ id: "ghost", changes: { label: "Ghost" } }] },
        { op: "update_navigation", removeItemIds: ["phantom"] },
      ),
    );

    expect(errorCodes(result)).toEqual(["nav_item_missing", "nav_item_missing"]);
  });

  it("rejects a surface that is not a registered rune id", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({
        op: "update_surface",
        targetRuneId: "block_does_not_exist",
        changes: { hidden: true },
      }),
    );

    expect(errorCodes(result)).toEqual(["surface_not_registered"]);
    expect(statusOf(result, "surfaces")).toBe("failed");
  });

  it("rejects a surface whose key is not a rune id shape", () => {
    const result = verify(
      industrialPlantGraph,
      diffWith({ op: "update_surface", targetRuneId: "body", changes: { hidden: true } }),
    );

    expect(statusOf(result, "schema")).toBe("failed");
  });

  it("accepts shell and block surfaces and lists the override", () => {
    const graph = applyOrThrow(
      industrialPlantGraph,
      diffWith(
        { op: "update_surface", targetRuneId: "shell_header", changes: { emphasis: "muted" } },
        {
          op: "update_surface",
          targetRuneId: "block_pressure_kpi",
          changes: { accent: "#22d3ee" },
        },
      ),
    );

    expect(graph.surfaces.shell_header).toEqual({ emphasis: "muted" });
    expect(inspect(graph)).toContain("overrides: shell_header{emphasis=muted}");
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
  const graphTwo = applyOrThrow(industrialPlantGraph, workOrdersDiff);
  const graphThree = applyOrThrow(
    graphTwo,
    diffWith({ op: "remove_dashboard_block", blockId: "pressure_kpi" }),
  );
  const history: GraphVersion[] = [
    { version: 1, graph: industrialPlantGraph, diff: null, summary: "Seed", createdAt: "" },
    { version: 2, graph: graphTwo, diff: null, summary: "Work orders", createdAt: "" },
    { version: 3, graph: graphThree, diff: null, summary: "Trim", createdAt: "" },
  ];

  it("restores the target version in place instead of appending a new version", () => {
    const result = rollback(history, 1);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.graph.version).toBe(1);
    expect(result.targetVersion).toBe(1);
    expect(result.newVersion).toBe(1);
    expect(result.graph.entities.some((entity) => entity.id === "work_order")).toBe(false);
    expect(result.graph).not.toBe(industrialPlantGraph);
    expect(result.graph).toEqual(industrialPlantGraph);
  });

  it("refuses unknown, current and empty targets", () => {
    const unknownTarget = rollback(history, 7);
    const currentTarget = rollback(history, 3);
    const emptyHistory = rollback([], 1);

    expect(unknownTarget.ok ? "ok" : unknownTarget.code).toBe("unknown_version");
    expect(currentTarget.ok ? "ok" : currentTarget.code).toBe("already_current");
    expect(emptyHistory.ok ? "ok" : emptyHistory.code).toBe("empty_history");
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

  it("treats blank, empty and missing text as empty", () => {
    expect(evaluateGuards(closeWorkOrder, openOrder, { root_cause: "   " }).ok).toBe(false);
    expect(evaluateGuards(closeWorkOrder, openOrder, { root_cause: "" }).ok).toBe(false);
    expect(evaluateGuards(closeWorkOrder, openOrder, { root_cause: null }).ok).toBe(false);
  });

  it("closes the work order when the root cause is given", () => {
    const result = evaluateGuards(closeWorkOrder, openOrder, { root_cause: "Fouled blade" });

    expect(result.ok).toBe(true);
    expect(result.nextState.status).toBe("closed");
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
  });
});

describe("forbid_when on a field the action does not set", () => {
  const guardedAction: ActionDef = {
    id: "renote",
    entityId: "alarm",
    label: "Renote",
    mutationType: "update",
    guards: [
      {
        type: "forbid_when",
        field: "severity",
        equals: "critical",
        errorMessage: "Critical alarms need an incident review",
      },
    ],
  };
  const criticalAlarm = { title: "Hot", severity: "critical", status: "open" };

  it("rejects a payload that moves the field into the forbidden value", () => {
    const result = evaluateGuards(
      guardedAction,
      { ...criticalAlarm, severity: "info" },
      {
        severity: "critical",
      },
    );

    expect(result.ok).toBe(false);
  });

  it("rejects when the record is already in the forbidden state", () => {
    const result = evaluateGuards(guardedAction, criticalAlarm, { note: "x" });

    expect(result.ok).toBe(false);
  });

  it("lets an unrelated change through", () => {
    const result = evaluateGuards(
      guardedAction,
      { ...criticalAlarm, severity: "info" },
      {
        note: "x",
      },
    );

    expect(result.ok).toBe(true);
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

  it("applies create action guards to records created without an action", () => {
    const graph = applyOrThrow(
      industrialPlantGraph,
      diffWith(
        ...workOrdersDiff.ops,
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
      ),
    );

    const result = evaluateWriteGuards(graph, {
      entityId: "work_order",
      current: null,
      payload: { title: "Inspect T1", alarm_id: "alarm-0001" },
    });

    expect(result.ok).toBe(false);
    expect(result.violations[0].actionId).toBe("open_work_order");
  });

  it("applies update action guards when the payload touches their fields", () => {
    const result = evaluateWriteGuards(industrialPlantGraph, {
      entityId: "asset",
      current: { name: "Turbine-T1", status: "running", load_pct: 80 },
      payload: { load_pct: 140 },
    });

    expect(result.ok).toBe(false);
    expect(result.violations[0].actionId).toBe("adjust_load");
  });

  it("ignores update actions the payload does not touch", () => {
    const result = evaluateWriteGuards(industrialPlantGraph, {
      entityId: "asset",
      current: { name: "Turbine-T1", status: "running", load_pct: 80 },
      payload: { area: "Power block B" },
    });

    expect(result.ok).toBe(true);
  });
});

describe("stale surface overrides after removals", () => {
  const styled = applyOrThrow(
    industrialPlantGraph,
    diffWith(
      {
        op: "update_surface",
        targetRuneId: "block_temperature_trend",
        changes: { emphasis: "highlight" },
      },
      {
        op: "update_surface",
        targetRuneId: "block_pressure_kpi",
        changes: { label: "Line pressure" },
      },
      { op: "update_surface", targetRuneId: "nav_alarms", changes: { accent: "#B4232A" } },
    ),
  );

  function passedChecks(result: VerifyResult): number {
    return result.checks.filter((check) => check.status === "passed").length;
  }

  it("removes a styled block and prunes its surface entry", () => {
    const diff = diffWith({ op: "remove_dashboard_block", blockId: "temperature_trend" });
    const result = verify(styled, diff, seedRecords);
    const next = applyOrThrow(styled, diff);

    expect(result.ok).toBe(true);
    expect(passedChecks(result)).toBe(result.checks.length);
    expect(result.checks).toHaveLength(11);
    expect(next.surfaces).not.toHaveProperty("block_temperature_trend");
    expect(next.surfaces).toHaveProperty("block_pressure_kpi");
  });

  it("clears every dashboard block even when several are styled", () => {
    const ops = styled.dashboardBlocks.map((block) => ({
      op: "remove_dashboard_block",
      blockId: block.id,
    }));
    const diff = diffWith(...ops);
    const result = verify(styled, diff, seedRecords);
    const next = applyOrThrow(styled, diff);

    expect(result.ok).toBe(true);
    expect(passedChecks(result)).toBe(11);
    expect(next.dashboardBlocks).toHaveLength(0);
    expect(Object.keys(next.surfaces).filter((key) => key.startsWith("block_"))).toEqual([]);
    expect(next.surfaces).toHaveProperty("nav_alarms");
  });

  it("prunes the surface of a removed nav item", () => {
    const diff = diffWith({ op: "update_navigation", removeItemIds: ["alarms"] });
    const result = verify(styled, diff, seedRecords);
    const next = applyOrThrow(styled, diff);

    expect(result.ok).toBe(true);
    expect(passedChecks(result)).toBe(11);
    expect(next.surfaces).not.toHaveProperty("nav_alarms");
  });

  it("still rejects an explicit update_surface on an unknown rune id", () => {
    const result = verify(
      styled,
      diffWith({ op: "update_surface", targetRuneId: "block_ghost", changes: { hidden: true } }),
      seedRecords,
    );

    expect(result.ok).toBe(false);
    expect(errorCodes(result)).toContain("surface_not_registered");
  });

  it("still rejects styling a block in the same diff that removes it", () => {
    const result = verify(
      styled,
      diffWith(
        { op: "remove_dashboard_block", blockId: "pressure_kpi" },
        { op: "update_surface", targetRuneId: "block_pressure_kpi", changes: { hidden: true } },
      ),
      seedRecords,
    );

    expect(result.ok).toBe(false);
    expect(errorCodes(result)).toContain("surface_not_registered");
  });
});
