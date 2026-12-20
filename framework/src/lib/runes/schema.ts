import { z } from "zod";

export const ID_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
export const DASHBOARD_GRID_COLUMNS = 12;
export const MAX_OPS_PER_DIFF = 50;
export const MAX_DIFF_SUMMARY_LENGTH = 280;
export const MAX_CONFIG_ENTRIES = 16;

export const IdSchema = z
  .string()
  .regex(ID_PATTERN, "Ids use lowercase letters, digits and underscores and start with a letter");

export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Colors use the #RRGGBB form");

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

export const RADII = ["none", "sm", "md", "lg"] as const;
export const DENSITIES = ["compact", "comfortable"] as const;

export const ThemeSchema = z.strictObject({
  background: HexColorSchema,
  surface: HexColorSchema,
  surfaceAlt: HexColorSchema,
  border: HexColorSchema,
  text: HexColorSchema,
  textMuted: HexColorSchema,
  accent: HexColorSchema,
  danger: HexColorSchema,
  warning: HexColorSchema,
  success: HexColorSchema,
  radius: z.enum(RADII),
  density: z.enum(DENSITIES),
});
export type Theme = z.infer<typeof ThemeSchema>;

export const ThemePatchSchema = ThemeSchema.partial().refine(
  (changes) => Object.keys(changes).length > 0,
  { message: "changes must name at least one theme property" },
);
export type ThemePatch = z.infer<typeof ThemePatchSchema>;

export const NAV_TARGET_TYPES = ["dashboard", "entity"] as const;
export const SIDEBAR_POSITIONS = ["left", "right", "collapsed"] as const;

export const NavItemSchema = z.strictObject({
  id: IdSchema,
  label: z.string().min(1),
  icon: z.string().min(1),
  targetType: z.enum(NAV_TARGET_TYPES),
  entityId: IdSchema.optional(),
  badgeEntityId: IdSchema.optional(),
  badgeStatus: z.string().min(1).optional(),
});
export type NavItem = z.infer<typeof NavItemSchema>;

export const NavItemPatchSchema = NavItemSchema.omit({ id: true })
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, {
    message: "changes must name at least one nav item property",
  });
export type NavItemPatch = z.infer<typeof NavItemPatchSchema>;

export const NavigationSchema = z.strictObject({
  brandTitle: z.string().min(1),
  sidebarVisible: z.boolean(),
  sidebarPosition: z.enum(SIDEBAR_POSITIONS),
  items: z.array(NavItemSchema),
});
export type Navigation = z.infer<typeof NavigationSchema>;

export const EMPHASES = ["normal", "highlight", "muted"] as const;

export const SURFACE_KEY_PATTERN =
  /^(shell_sidebar|shell_header|nav_[a-z][a-z0-9_]{0,63}|block_[a-z][a-z0-9_]{0,63}|action_[a-z][a-z0-9_]{0,63})$/;

export const SurfaceKeySchema = z
  .string()
  .regex(
    SURFACE_KEY_PATTERN,
    "Surface keys are shell_sidebar, shell_header, nav_<id>, block_<id> or action_<id>",
  );

export const SurfaceStyleSchema = z.strictObject({
  label: z.string().min(1).optional(),
  accent: HexColorSchema.optional(),
  background: HexColorSchema.optional(),
  hidden: z.boolean().optional(),
  emphasis: z.enum(EMPHASES).optional(),
});
export type SurfaceStyle = z.infer<typeof SurfaceStyleSchema>;

export const SurfacesSchema = z.record(SurfaceKeySchema, SurfaceStyleSchema);

export const SurfaceChangesSchema = SurfaceStyleSchema.refine(
  (changes) => Object.keys(changes).length > 0,
  { message: "changes must name at least one surface property" },
);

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

const blockBase = {
  id: IdSchema,
  title: z.string().min(1),
  position: BlockPositionSchema,
};

export const TimeseriesBlockSchema = z.strictObject({
  ...blockBase,
  type: z.literal("timeseries"),
  entityId: IdSchema.optional(),
  metricKey: IdSchema.optional(),
  config: z
    .strictObject({
      unit: z.string().min(1).optional(),
      threshold: z.number().optional(),
      color: HexColorSchema.optional(),
      assetIds: z.array(z.string().min(1)).min(1).optional(),
    })
    .default({}),
});

export const KPI_AGGREGATES = ["count", "latest", "avg", "sum"] as const;

export const KpiBlockSchema = z.strictObject({
  ...blockBase,
  type: z.literal("kpi"),
  entityId: IdSchema.optional(),
  metricKey: IdSchema.optional(),
  config: z
    .strictObject({
      aggregate: z.enum(KPI_AGGREGATES).optional(),
      where: z.record(z.string(), ScalarSchema).optional(),
      unit: z.string().min(1).optional(),
      color: HexColorSchema.optional(),
    })
    .default({}),
});

export const AlarmTableBlockSchema = z.strictObject({
  ...blockBase,
  type: z.literal("alarm_table"),
  entityId: IdSchema.optional(),
  config: z
    .strictObject({
      severityField: IdSchema.optional(),
      statusField: IdSchema.optional(),
    })
    .default({}),
});

export const SORT_DIRECTIONS = ["asc", "desc"] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

export const EntityTableBlockSchema = z.strictObject({
  ...blockBase,
  type: z.literal("entity_table"),
  entityId: IdSchema.optional(),
  config: z
    .strictObject({
      columns: z.array(IdSchema).min(1).optional(),
      sortBy: IdSchema.optional(),
      sortDirection: z.enum(SORT_DIRECTIONS).optional(),
    })
    .default({}),
});

export const ActionFormBlockSchema = z.strictObject({
  ...blockBase,
  type: z.literal("action_form"),
  entityId: IdSchema.optional(),
  config: z.strictObject({
    actionId: IdSchema,
    fields: z.array(IdSchema).min(1).optional(),
  }),
});

export const DashboardBlockDefSchema = z.discriminatedUnion("type", [
  TimeseriesBlockSchema,
  KpiBlockSchema,
  AlarmTableBlockSchema,
  EntityTableBlockSchema,
  ActionFormBlockSchema,
]);
export type DashboardBlockDef = z.infer<typeof DashboardBlockDefSchema>;
export type TimeseriesBlock = z.infer<typeof TimeseriesBlockSchema>;
export type KpiBlock = z.infer<typeof KpiBlockSchema>;
export type ActionFormBlock = z.infer<typeof ActionFormBlockSchema>;

export const AppGraphSchema = z.strictObject({
  id: IdSchema,
  version: z.number().int().min(1),
  name: z.string().min(1),
  domain: IdSchema,
  entities: z.array(EntityDefSchema),
  relations: z.array(RelationDefSchema).default([]),
  actions: z.array(ActionDefSchema).default([]),
  dashboardBlocks: z.array(DashboardBlockDefSchema).default([]),
  theme: ThemeSchema,
  navigation: NavigationSchema,
  surfaces: SurfacesSchema.default({}),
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
    config: z.record(z.string(), z.unknown()).optional(),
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

export const UpdateThemeOpSchema = z.strictObject({
  op: z.literal("update_theme"),
  changes: ThemePatchSchema,
});

export const UpdateNavigationOpSchema = z.strictObject({
  op: z.literal("update_navigation"),
  brandTitle: z.string().min(1).optional(),
  sidebarVisible: z.boolean().optional(),
  sidebarPosition: z.enum(SIDEBAR_POSITIONS).optional(),
  addItems: z.array(NavItemSchema).min(1).optional(),
  updateItems: z
    .array(z.strictObject({ id: IdSchema, changes: NavItemPatchSchema }))
    .min(1)
    .optional(),
  removeItemIds: z.array(IdSchema).min(1).optional(),
});
export type UpdateNavigationOp = z.infer<typeof UpdateNavigationOpSchema>;

export const UpdateSurfaceOpSchema = z.strictObject({
  op: z.literal("update_surface"),
  targetRuneId: SurfaceKeySchema,
  changes: SurfaceChangesSchema,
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
  UpdateThemeOpSchema,
  UpdateNavigationOpSchema,
  UpdateSurfaceOpSchema,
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
  summary: string;
  createdAt: string;
}
