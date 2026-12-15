import type { AtomicGraphDiffInput, GraphOp } from "@/lib/runes/schema";

type AddEntityOp = Extract<GraphOp, { op: "add_entity" }>;
type AddRelationOp = Extract<GraphOp, { op: "add_relation" }>;
type AddActionOp = Extract<GraphOp, { op: "add_action" }>;
type AddGuardOp = Extract<GraphOp, { op: "add_guard" }>;
type AddBlockOp = Extract<GraphOp, { op: "add_dashboard_block" }>;
type UpdateNavigationOp = Extract<GraphOp, { op: "update_navigation" }>;

export interface CompilePreset {
  id: string;
  label: string;
  prompt: string;
  requiresEntities: readonly string[];
  missingHint?: string;
  diff: AtomicGraphDiffInput;
}

const workOrderEntity: AddEntityOp = {
  op: "add_entity",
  entity: {
    id: "work_order",
    label: "Work Order",
    fields: [
      { id: "title", label: "Title", type: "string", required: true },
      { id: "alarm_id", label: "Alarm", type: "reference", required: true },
      {
        id: "status",
        label: "Status",
        type: "enum",
        required: true,
        defaultValue: "open",
        enumValues: ["open", "in_progress", "closed"],
      },
      { id: "root_cause", label: "Root cause", type: "string", required: false },
      {
        id: "moc_status",
        label: "MOC status",
        type: "enum",
        required: false,
        defaultValue: "none",
        enumValues: ["none", "requested", "approved"],
      },
    ],
  },
};

const workOrderRelation: AddRelationOp = {
  op: "add_relation",
  relation: {
    id: "work_order_alarm",
    fromEntity: "work_order",
    fromField: "alarm_id",
    toEntity: "alarm",
    cardinality: "many_to_one",
    label: "resolves",
  },
};

const openWorkOrderAction: AddActionOp = {
  op: "add_action",
  action: {
    id: "open_work_order",
    entityId: "work_order",
    label: "Open work order",
    mutationType: "create",
    guards: [],
  },
};

const closeWorkOrderAction: AddActionOp = {
  op: "add_action",
  action: {
    id: "close_work_order",
    entityId: "work_order",
    label: "Close work order",
    mutationType: "transition",
    targetField: "status",
    targetValue: "closed",
    guards: [
      {
        type: "forbid_when",
        field: "status",
        equals: "closed",
        errorMessage: "This work order is already closed",
      },
    ],
  },
};

const rootCauseGuard: AddGuardOp = {
  op: "add_guard",
  actionId: "close_work_order",
  guard: {
    type: "require_non_empty",
    field: "root_cause",
    errorMessage: "Root cause is required to close a work order",
  },
};

const workOrderTable: AddBlockOp = {
  op: "add_dashboard_block",
  block: {
    id: "work_orders_table",
    type: "entity_table",
    title: "Work orders",
    entityId: "work_order",
    position: { x: 0, y: 9, w: 12, h: 4 },
    config: {},
  },
};

const workOrderForm: AddBlockOp = {
  op: "add_dashboard_block",
  block: {
    id: "open_work_order_form",
    type: "action_form",
    title: "Open a work order",
    entityId: "work_order",
    position: { x: 0, y: 13, w: 6, h: 4 },
    config: { actionId: "open_work_order" },
  },
};

const workOrderNavItem: UpdateNavigationOp = {
  op: "update_navigation",
  addItems: [
    {
      id: "work_orders",
      label: "Work Orders",
      icon: "wrench",
      targetType: "entity",
      entityId: "work_order",
      badgeEntityId: "work_order",
      badgeStatus: "open",
    },
  ],
};

const canvasReflow: CompilePreset = {
  id: "canvas-reflow",
  label: "1 · Spatial Canvas Reflow",
  requiresEntities: [],
  prompt:
    "Tidy the dashboard canvas: give the temperature trend more room, balance the KPI row, and align the alarm and asset panels without any overlap.",
  diff: {
    summary: "Reflow the dashboard: wider trends, balanced KPI row, aligned panels",
    ops: [
      {
        op: "update_dashboard_block",
        blockId: "temperature_trend",
        changes: { position: { x: 0, y: 0, w: 7, h: 4 } },
      },
      {
        op: "update_dashboard_block",
        blockId: "vibration_trend",
        changes: { position: { x: 7, y: 0, w: 5, h: 4 } },
      },
      {
        op: "update_dashboard_block",
        blockId: "open_alarms_kpi",
        changes: { position: { x: 0, y: 4, w: 4, h: 2 } },
      },
      {
        op: "update_dashboard_block",
        blockId: "pressure_kpi",
        changes: { position: { x: 4, y: 4, w: 4, h: 2 } },
      },
      {
        op: "update_dashboard_block",
        blockId: "asset_fleet",
        changes: { position: { x: 8, y: 4, w: 4, h: 5 } },
      },
      {
        op: "update_dashboard_block",
        blockId: "active_alarms",
        changes: { position: { x: 0, y: 6, w: 8, h: 3 } },
      },
    ],
  },
};

const shellRestyle: CompilePreset = {
  id: "shell-restyle",
  label: "2 · Theme + Side Nav + Surface DOM",
  prompt:
    "Switch the console to control-room mode: industrial amber accent, compact density, tighter corners, add a Trends entry to the side navigation and highlight the active alarms panel.",
  requiresEntities: [],
  diff: {
    summary:
      "Control-room mode: amber accent, compact density, Trends nav item, highlighted alarms",
    ops: [
      {
        op: "update_theme",
        changes: {
          accent: "#a64b07",
          background: "#ebebe8",
          border: "#d9d8d3",
          density: "compact",
          radius: "sm",
        },
      },
      {
        op: "update_navigation",
        addItems: [{ id: "trends", label: "Trends", icon: "activity", targetType: "dashboard" }],
      },
      {
        op: "update_surface",
        targetRuneId: "block_active_alarms",
        changes: { emphasis: "highlight", accent: "#a64b07" },
      },
      {
        op: "update_surface",
        targetRuneId: "shell_header",
        changes: { label: "Control room" },
      },
    ],
  },
};

const workOrdersModule: CompilePreset = {
  id: "work-orders-module",
  label: "3 · Hero Flow: Work Orders + root_cause Guard",
  requiresEntities: [],
  prompt:
    "Add a Work Orders module linked to alarms, require a root cause before a work order can be closed, put it on the dashboard and in the side navigation.",
  diff: {
    summary:
      "Work Orders linked to alarms with a root cause guard, table, form and navigation entry",
    ops: [
      workOrderEntity,
      workOrderRelation,
      openWorkOrderAction,
      closeWorkOrderAction,
      rootCauseGuard,
      workOrderTable,
      workOrderForm,
      workOrderNavItem,
    ],
  },
};

const mocEscalation: CompilePreset = {
  id: "moc-escalation",
  label: "4 · MOC Escalation + Guarded KPI",
  requiresEntities: ["work_order"],
  missingHint: "Run preset 3 first: MOC escalation works on Work Orders",
  prompt:
    "Add a MOC escalation action that closed work orders cannot use, and a KPI counting work orders awaiting MOC approval.",
  diff: {
    summary: "MOC escalation action with a closed-state guard and an awaiting-MOC KPI",
    ops: [
      {
        op: "add_action",
        action: {
          id: "escalate_moc",
          entityId: "work_order",
          label: "Escalate to MOC",
          mutationType: "transition",
          targetField: "moc_status",
          targetValue: "requested",
          guards: [
            {
              type: "forbid_when",
              field: "status",
              equals: "closed",
              errorMessage: "A closed work order cannot be escalated to MOC",
            },
          ],
        },
      },
      {
        op: "add_dashboard_block",
        block: {
          id: "moc_kpi",
          type: "kpi",
          title: "Awaiting MOC",
          entityId: "work_order",
          position: { x: 6, y: 13, w: 6, h: 4 },
          config: { aggregate: "count", where: { moc_status: "requested" } },
        },
      },
      {
        op: "update_surface",
        targetRuneId: "block_moc_kpi",
        changes: { emphasis: "highlight" },
      },
    ],
  },
};

export const COMPILE_PRESETS: readonly CompilePreset[] = [
  canvasReflow,
  shellRestyle,
  workOrdersModule,
  mocEscalation,
];

export function findCompilePreset(presetId: string): CompilePreset | undefined {
  return COMPILE_PRESETS.find((preset) => preset.id === presetId);
}

export function missingPresetEntities(
  preset: CompilePreset,
  entityIds: readonly string[],
): string[] {
  return preset.requiresEntities.filter((entityId) => !entityIds.includes(entityId));
}
