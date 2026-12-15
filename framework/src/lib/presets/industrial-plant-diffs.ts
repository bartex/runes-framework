import type { AtomicGraphDiffInput } from "@/lib/runes/schema";

export const workOrdersDiff: AtomicGraphDiffInput = {
  summary:
    "Add Work Orders linked to alarms, require a root cause to close, and allow MOC escalation",
  ops: [
    {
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
          { id: "root_cause", label: "Root cause", type: "string" },
          {
            id: "moc_status",
            label: "MOC status",
            type: "enum",
            defaultValue: "none",
            enumValues: ["none", "requested", "approved"],
          },
        ],
      },
    },
    {
      op: "add_relation",
      relation: {
        id: "work_order_alarm",
        fromEntity: "work_order",
        fromField: "alarm_id",
        toEntity: "alarm",
        cardinality: "many_to_one",
        label: "resolves",
      },
    },
    {
      op: "add_action",
      action: {
        id: "open_work_order",
        entityId: "work_order",
        label: "Open work order",
        mutationType: "create",
      },
    },
    {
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
    },
    {
      op: "add_guard",
      actionId: "close_work_order",
      guard: {
        type: "require_non_empty",
        field: "root_cause",
        errorMessage: "Root cause is required to close a work order",
      },
    },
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
        id: "work_orders_table",
        type: "entity_table",
        title: "Work orders",
        entityId: "work_order",
        position: { x: 0, y: 9, w: 12, h: 4 },
      },
    },
    {
      op: "add_dashboard_block",
      block: {
        id: "open_work_order_form",
        type: "action_form",
        title: "Open a work order",
        entityId: "work_order",
        position: { x: 0, y: 13, w: 6, h: 4 },
        config: { actionId: "open_work_order" },
      },
    },
  ],
};
