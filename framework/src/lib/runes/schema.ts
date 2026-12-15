import { z } from "zod";

export const ID_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
export const DASHBOARD_GRID_COLUMNS = 12;
export const MAX_OPS_PER_DIFF = 50;
export const MAX_DIFF_SUMMARY_LENGTH = 280;

export const IdSchema = z
  .string()
  .regex(ID_PATTERN, "Ids use lowercase letters, digits and underscores and start with a letter");

export const ScalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type Scalar = z.infer<typeof ScalarSchema>;

export const FIELD_TYPES = [
  "string",
  "number",
  "boolean",
  "enum",
  "datetime",
  "reference",
] as const;
export const FieldTypeSchema = z.enum(FIELD_TYPES);
export type FieldType = z.infer<typeof FieldTypeSchema>;

export const FieldDefSchema = z.strictObject({
  id: IdSchema,
  label: z.string().min(1),
  type: FieldTypeSchema,
  required: z.boolean().default(false),
  defaultValue: ScalarSchema.optional(),
  enumValues: z.array(z.string().min(1)).min(1).optional(),
});
export type FieldDef = z.infer<typeof FieldDefSchema>;

export const EntityDefSchema = z.strictObject({
  id: IdSchema,
  label: z.string().min(1),
  fields: z.array(FieldDefSchema).min(1),
});
export type EntityDef = z.infer<typeof EntityDefSchema>;

export const CARDINALITIES = ["many_to_one", "one_to_one"] as const;

export const RelationDefSchema = z.strictObject({
  id: IdSchema,
  fromEntity: IdSchema,
  fromField: IdSchema,
  toEntity: IdSchema,
  cardinality: z.enum(CARDINALITIES),
  label: z.string().min(1),
});
export type RelationDef = z.infer<typeof RelationDefSchema>;

const guardTarget = {
  field: IdSchema,
  errorMessage: z.string().min(1),
};

export const RequireFieldGuardSchema = z.strictObject({
  type: z.literal("require_field"),
  ...guardTarget,
});

export const RequireNonEmptyGuardSchema = z.strictObject({
  type: z.literal("require_non_empty"),
  ...guardTarget,
});

export const ForbidWhenGuardSchema = z.strictObject({
  type: z.literal("forbid_when"),
  ...guardTarget,
  equals: ScalarSchema,
});

export const NUMERIC_OPERATORS = ["lt", "lte", "gt", "gte", "eq", "neq"] as const;
export type NumericOperator = (typeof NUMERIC_OPERATORS)[number];

export const NumericCompareGuardSchema = z.strictObject({
  type: z.literal("numeric_compare"),
  ...guardTarget,
  operator: z.enum(NUMERIC_OPERATORS),
  value: z.number(),
});

export const GuardSchema = z.discriminatedUnion("type", [
  RequireFieldGuardSchema,
  RequireNonEmptyGuardSchema,
  ForbidWhenGuardSchema,
  NumericCompareGuardSchema,
]);
export type Guard = z.infer<typeof GuardSchema>;

export const MUTATION_TYPES = ["create", "update", "transition"] as const;

export const ActionDefSchema = z.strictObject({
  id: IdSchema,
  entityId: IdSchema,
  label: z.string().min(1),
  mutationType: z.enum(MUTATION_TYPES),
  targetField: IdSchema.optional(),
  targetValue: ScalarSchema.optional(),
  guards: z.array(GuardSchema).default([]),
});
export type ActionDef = z.infer<typeof ActionDefSchema>;

export const BLOCK_TYPES = [
  "timeseries",
  "kpi",
  "alarm_table",
  "entity_table",
  "action_form",
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export const BlockPositionSchema = z.strictObject({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  w: z.number().int().min(1),
  h: z.number().int().min(1),
});
export type BlockPosition = z.infer<typeof BlockPositionSchema>;

export const BlockConfigSchema = z.record(z.string(), z.unknown());

export const DashboardBlockDefSchema = z.strictObject({
  id: IdSchema,
  type: z.enum(BLOCK_TYPES),
  title: z.string().min(1),
  entityId: IdSchema.optional(),
  metricKey: IdSchema.optional(),
  position: BlockPositionSchema,
  config: BlockConfigSchema.default({}),
});
export type DashboardBlockDef = z.infer<typeof DashboardBlockDefSchema>;

export const AppGraphSchema = z.strictObject({
  id: IdSchema,
  version: z.number().int().min(1),
  name: z.string().min(1),
  domain: IdSchema,
  entities: z.array(EntityDefSchema),
  relations: z.array(RelationDefSchema).default([]),
  actions: z.array(ActionDefSchema).default([]),
  dashboardBlocks: z.array(DashboardBlockDefSchema).default([]),
});
export type AppGraph = z.infer<typeof AppGraphSchema>;

export const AddEntityOpSchema = z.strictObject({
  op: z.literal("add_entity"),
  entity: EntityDefSchema,
});

export const AddFieldOpSchema = z.strictObject({
  op: z.literal("add_field"),
  entityId: IdSchema,
  field: FieldDefSchema,
});

export const AddRelationOpSchema = z.strictObject({
  op: z.literal("add_relation"),
  relation: RelationDefSchema,
});

export const AddActionOpSchema = z.strictObject({
  op: z.literal("add_action"),
  action: ActionDefSchema,
});

export const AddGuardOpSchema = z.strictObject({
  op: z.literal("add_guard"),
  actionId: IdSchema,
  guard: GuardSchema,
});

export const AddDashboardBlockOpSchema = z.strictObject({
  op: z.literal("add_dashboard_block"),
  block: DashboardBlockDefSchema,
});

export const BlockChangesSchema = z
  .strictObject({
    title: z.string().min(1).optional(),
    entityId: IdSchema.optional(),
    metricKey: IdSchema.optional(),
    position: BlockPositionSchema.optional(),
    config: BlockConfigSchema.optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, {
    message: "changes must name at least one property",
  });

export const UpdateDashboardBlockOpSchema = z.strictObject({
  op: z.literal("update_dashboard_block"),
  blockId: IdSchema,
  changes: BlockChangesSchema,
});

export const RemoveDashboardBlockOpSchema = z.strictObject({
  op: z.literal("remove_dashboard_block"),
  blockId: IdSchema,
});

export const GraphOpSchema = z.discriminatedUnion("op", [
  AddEntityOpSchema,
  AddFieldOpSchema,
  AddRelationOpSchema,
  AddActionOpSchema,
  AddGuardOpSchema,
  AddDashboardBlockOpSchema,
  UpdateDashboardBlockOpSchema,
  RemoveDashboardBlockOpSchema,
]);
export type GraphOp = z.infer<typeof GraphOpSchema>;

export const AtomicGraphDiffSchema = z.strictObject({
  summary: z.string().min(1).max(MAX_DIFF_SUMMARY_LENGTH),
  ops: z.array(GraphOpSchema).min(1).max(MAX_OPS_PER_DIFF),
});
export type AtomicGraphDiff = z.infer<typeof AtomicGraphDiffSchema>;
export type AtomicGraphDiffInput = z.input<typeof AtomicGraphDiffSchema>;

export const RecordDataSchema = z.record(z.string(), ScalarSchema);
export type RecordData = z.infer<typeof RecordDataSchema>;

export interface StoredRecord {
  id: string;
  entityId: string;
  data: RecordData;
}

export interface GraphVersion {
  version: number;
  graph: AppGraph;
  diff: AtomicGraphDiff | null;
  createdAt: string;
}
