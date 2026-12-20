import {
  DASHBOARD_GRID_COLUMNS,
  type ActionDef,
  type AppGraph,
  type BlockPosition,
  type BlockType,
  type DashboardBlockDef,
  type EntityDef,
  type FieldDef,
  type FieldType,
  type Guard,
  type NavItem,
  type RelationDef,
  type Theme,
} from "./schema";
import {
  CONTRAST_REQUIREMENTS,
  contrastRatio,
  describeExpectedValue,
  isEmptyValue,
  isValueCompatible,
} from "./values";

export const VERIFY_CHECKS = [
  "schema",
  "unique_ids",
  "referential_integrity",
  "field_types",
  "guard_fields",
  "theme",
  "navigation",
  "surfaces",
  "layout",
  "no_data_loss",
  "reversible",
] as const;
export type VerifyCheckName = (typeof VERIFY_CHECKS)[number];

export interface VerifyIssue {
  check: VerifyCheckName;
  code: string;
  message: string;
  path?: string;
  opIndex?: number;
}

const BLOCK_TYPES_NEEDING_ENTITY: readonly BlockType[] = [
  "alarm_table",
  "entity_table",
  "action_form",
];
const TEXT_FIELD_TYPES: readonly FieldType[] = ["string", "enum", "datetime", "reference"];
const SHELL_SURFACES = ["shell_sidebar", "shell_header"] as const;
const CONTRAST_DECIMALS = 2;

export function createIssue(
  check: VerifyCheckName,
  code: string,
  message: string,
  path?: string,
): VerifyIssue {
  return { check, code, message, path };
}

export function findEntity(graph: AppGraph, entityId: string): EntityDef | undefined {
  return graph.entities.find((entity) => entity.id === entityId);
}

export function findField(entity: EntityDef, fieldId: string): FieldDef | undefined {
  return entity.fields.find((field) => field.id === fieldId);
}

export function findAction(graph: AppGraph, actionId: string): ActionDef | undefined {
  return graph.actions.find((action) => action.id === actionId);
}

export function findBlock(graph: AppGraph, blockId: string): DashboardBlockDef | undefined {
  return graph.dashboardBlocks.find((block) => block.id === blockId);
}

export function findNavItem(graph: AppGraph, itemId: string): NavItem | undefined {
  return graph.navigation.items.find((item) => item.id === itemId);
}

export function navRuneId(itemId: string): string {
  return `nav_${itemId}`;
}

export function blockRuneId(blockId: string): string {
  return `block_${blockId}`;
}

export function actionRuneId(actionId: string): string {
  return `action_${actionId}`;
}

export function registeredRuneIds(graph: AppGraph): Set<string> {
  const ids = new Set<string>(SHELL_SURFACES);

  for (const item of graph.navigation.items) {
    ids.add(navRuneId(item.id));
  }

  for (const block of graph.dashboardBlocks) {
    ids.add(blockRuneId(block.id));
  }

  for (const action of graph.actions) {
    ids.add(actionRuneId(action.id));
  }

  return ids;
}

export function blockMetricKey(block: DashboardBlockDef): string | undefined {
  if (block.type === "timeseries" || block.type === "kpi") {
    return block.metricKey;
  }

  return undefined;
}

export function findDuplicateIds(items: ReadonlyArray<{ id: string }>): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();

  for (const item of items) {
    if (seen.has(item.id)) {
      duplicates.add(item.id);
    }
    seen.add(item.id);
  }

  return [...duplicates];
}

export function validateFieldDefinition(field: FieldDef, path: string): VerifyIssue[] {
  const issues: VerifyIssue[] = [];

  if (field.type === "enum" && field.enumValues === undefined) {
    const message = `Enum field "${field.id}" must list enumValues`;
    issues.push(createIssue("field_types", "enum_values_missing", message, path));
  }

  if (field.type !== "enum" && field.enumValues !== undefined) {
    const message = `Field "${field.id}" has enumValues but its type is ${field.type}`;
    issues.push(createIssue("field_types", "enum_values_unexpected", message, path));
  }

  if (field.required && field.defaultValue !== undefined && isEmptyValue(field.defaultValue)) {
    const message = `Required field "${field.id}" cannot default to an empty value`;
    issues.push(createIssue("field_types", "required_default_empty", message, path));
    return issues;
  }

  if (field.defaultValue !== undefined && !isValueCompatible(field, field.defaultValue)) {
    const expected = describeExpectedValue(field);
    const message = `Default value of field "${field.id}" must be ${expected}`;
    issues.push(createIssue("field_types", "default_value_incompatible", message, path));
  }

  return issues;
}

export function validateEntity(entity: EntityDef, path: string): VerifyIssue[] {
  const issues: VerifyIssue[] = [];

  for (const duplicateId of findDuplicateIds(entity.fields)) {
    const message = `Entity "${entity.id}" declares field "${duplicateId}" more than once`;
    issues.push(createIssue("unique_ids", "duplicate_field_id", message, path));
  }

  entity.fields.forEach((field, index) => {
    const fieldIssues = validateFieldDefinition(field, `${path}.fields[${index}]`);
    issues.push(...fieldIssues);
  });

  return issues;
}

export function validateRelation(
  graph: AppGraph,
  relation: RelationDef,
  path: string,
): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  const fromEntity = findEntity(graph, relation.fromEntity);
  const toEntity = findEntity(graph, relation.toEntity);

  if (toEntity === undefined) {
    const message = `Relation "${relation.id}" points to unknown entity "${relation.toEntity}"`;
    issues.push(createIssue("referential_integrity", "relation_to_entity_missing", message, path));
  }

  if (fromEntity === undefined) {
    const message = `Relation "${relation.id}" starts at unknown entity "${relation.fromEntity}"`;
    issues.push(
      createIssue("referential_integrity", "relation_from_entity_missing", message, path),
    );
    return issues;
  }

  const fromField = findField(fromEntity, relation.fromField);
  if (fromField === undefined) {
    const message = `Relation "${relation.id}" uses unknown field "${relation.fromEntity}.${relation.fromField}"`;
    issues.push(createIssue("referential_integrity", "relation_field_missing", message, path));
    return issues;
  }

  if (fromField.type !== "reference") {
    const message = `Relation "${relation.id}" needs "${relation.fromEntity}.${relation.fromField}" to be a reference field, not ${fromField.type}`;
    issues.push(createIssue("field_types", "relation_field_not_reference", message, path));
  }

  return issues;
}

export function validateGuard(entity: EntityDef, guard: Guard, path: string): VerifyIssue[] {
  const field = findField(entity, guard.field);

  if (field === undefined) {
    const message = `Guard ${guard.type} uses unknown field "${entity.id}.${guard.field}"`;
    return [createIssue("guard_fields", "guard_field_missing", message, path)];
  }

  if (guard.type === "numeric_compare" && field.type !== "number") {
    const message = `Guard numeric_compare needs "${entity.id}.${guard.field}" to be a number field, not ${field.type}`;
    return [createIssue("guard_fields", "guard_field_not_numeric", message, path)];
  }

  if (guard.type === "require_non_empty" && !TEXT_FIELD_TYPES.includes(field.type)) {
    const message = `Guard require_non_empty needs "${entity.id}.${guard.field}" to hold text, not ${field.type}`;
    return [createIssue("guard_fields", "guard_field_not_text", message, path)];
  }

  const comparesWithValue = guard.type === "forbid_when" && guard.equals !== null;
  if (comparesWithValue && !isValueCompatible(field, guard.equals)) {
    const expected = describeExpectedValue(field);
    const message = `Guard forbid_when on "${entity.id}.${guard.field}" must compare with ${expected}`;
    return [createIssue("guard_fields", "guard_value_incompatible", message, path)];
  }

  return [];
}

export function validateAction(graph: AppGraph, action: ActionDef, path: string): VerifyIssue[] {
  const entity = findEntity(graph, action.entityId);

  if (entity === undefined) {
    const message = `Action "${action.id}" targets unknown entity "${action.entityId}"`;
    return [createIssue("referential_integrity", "action_entity_missing", message, path)];
  }

  const issues: VerifyIssue[] = [];
  const hasTarget = action.targetField !== undefined && action.targetValue !== undefined;

  if (action.mutationType === "transition" && !hasTarget) {
    const message = `Transition action "${action.id}" needs targetField and targetValue`;
    issues.push(createIssue("field_types", "transition_target_missing", message, path));
  }

  if (action.targetField !== undefined) {
    const targetField = findField(entity, action.targetField);
    const targetValue = action.targetValue ?? null;

    if (targetField === undefined) {
      const message = `Action "${action.id}" sets unknown field "${entity.id}.${action.targetField}"`;
      issues.push(
        createIssue("referential_integrity", "action_target_field_missing", message, path),
      );
    } else if (!isValueCompatible(targetField, targetValue)) {
      const expected = describeExpectedValue(targetField);
      const message = `Action "${action.id}" must set "${entity.id}.${targetField.id}" to ${expected}`;
      issues.push(createIssue("field_types", "action_target_value_incompatible", message, path));
    }
  }

  action.guards.forEach((guard, index) => {
    const guardIssues = validateGuard(entity, guard, `${path}.guards[${index}]`);
    issues.push(...guardIssues);
  });

  return issues;
}

export function validateTheme(theme: Theme, path: string): VerifyIssue[] {
  const issues: VerifyIssue[] = [];

  for (const requirement of CONTRAST_REQUIREMENTS) {
    const foreground = theme[requirement.foreground];
    const background = theme[requirement.background];

    if (typeof foreground !== "string" || typeof background !== "string") {
      continue;
    }

    const ratio = contrastRatio(foreground, background);
    if (ratio >= requirement.minimum) {
      continue;
    }

    const rounded = ratio.toFixed(CONTRAST_DECIMALS);
    const message = `Theme ${requirement.foreground} on ${requirement.background} has contrast ${rounded}:1, below ${requirement.minimum}:1`;
    issues.push(createIssue("theme", "contrast_too_low", message, path));
  }

  return issues;
}

export function validateNavItem(graph: AppGraph, item: NavItem, path: string): VerifyIssue[] {
  const issues: VerifyIssue[] = [];

  if (item.targetType === "entity") {
    if (item.entityId === undefined) {
      const message = `Nav item "${item.id}" targets an entity but names none`;
      issues.push(createIssue("navigation", "nav_entity_missing", message, path));
    } else if (findEntity(graph, item.entityId) === undefined) {
      const message = `Nav item "${item.id}" points to unknown entity "${item.entityId}"`;
      issues.push(createIssue("navigation", "nav_entity_unknown", message, path));
    }
  }

  if (item.badgeEntityId !== undefined && findEntity(graph, item.badgeEntityId) === undefined) {
    const message = `Nav item "${item.id}" badges unknown entity "${item.badgeEntityId}"`;
    issues.push(createIssue("navigation", "nav_badge_entity_unknown", message, path));
  }

  if (item.badgeStatus !== undefined && item.badgeEntityId === undefined) {
    const message = `Nav item "${item.id}" filters a badge status without a badge entity`;
    issues.push(createIssue("navigation", "nav_badge_status_orphan", message, path));
  }

  return issues;
}

export function validateNavigation(graph: AppGraph, path: string): VerifyIssue[] {
  const issues: VerifyIssue[] = [];

  for (const duplicateId of findDuplicateIds(graph.navigation.items)) {
    const message = `Navigation declares item "${duplicateId}" more than once`;
    issues.push(createIssue("unique_ids", "duplicate_nav_item_id", message, path));
  }

  graph.navigation.items.forEach((item, index) => {
    const itemIssues = validateNavItem(graph, item, `${path}.items[${index}]`);
    issues.push(...itemIssues);
  });

  return issues;
}

export function validateSurfaces(graph: AppGraph, path: string): VerifyIssue[] {
  const registered = registeredRuneIds(graph);

  return Object.keys(graph.surfaces)
    .filter((runeId) => !registered.has(runeId))
    .map((runeId) => {
      const message = `Surface override "${runeId}" is not a registered rune id in this graph`;
      return createIssue("surfaces", "surface_not_registered", message, `${path}.${runeId}`);
    });
}

export function positionsOverlap(first: BlockPosition, second: BlockPosition): boolean {
  const overlapsHorizontally = first.x < second.x + second.w && second.x < first.x + first.w;
  const overlapsVertically = first.y < second.y + second.h && second.y < first.y + first.h;

  return overlapsHorizontally && overlapsVertically;
}

function validateBlockData(
  graph: AppGraph,
  block: DashboardBlockDef,
  knownMetrics: readonly string[] | undefined,
  path: string,
): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  const needsEntity = BLOCK_TYPES_NEEDING_ENTITY.includes(block.type);

  if (needsEntity && block.entityId === undefined) {
    const message = `Block "${block.id}" of type ${block.type} needs an entityId`;
    issues.push(createIssue("layout", "block_entity_required", message, path));
  }

  if (block.entityId !== undefined && findEntity(graph, block.entityId) === undefined) {
    const message = `Block "${block.id}" shows unknown entity "${block.entityId}"`;
    issues.push(createIssue("referential_integrity", "block_entity_missing", message, path));
  }

  const metricKey = blockMetricKey(block);
  if (metricKey !== undefined && knownMetrics !== undefined && !knownMetrics.includes(metricKey)) {
    const message = `Block "${block.id}" reads unknown metric "${metricKey}"`;
    issues.push(createIssue("referential_integrity", "block_metric_unknown", message, path));
  }

  if (block.type === "timeseries" && block.metricKey === undefined) {
    const message = `Timeseries block "${block.id}" needs a metricKey`;
    issues.push(createIssue("layout", "block_metric_required", message, path));
  }

  if (block.type === "kpi" && block.metricKey === undefined && block.entityId === undefined) {
    const message = `KPI block "${block.id}" needs a metricKey or an entityId`;
    issues.push(createIssue("layout", "block_source_required", message, path));
  }

  if (block.type === "action_form") {
    issues.push(...validateActionFormBlock(graph, block, path));
  }

  return issues;
}

function validateActionFormBlock(
  graph: AppGraph,
  block: Extract<DashboardBlockDef, { type: "action_form" }>,
  path: string,
): VerifyIssue[] {
  const action = findAction(graph, block.config.actionId);

  if (action === undefined) {
    const message = `Action form block "${block.id}" uses unknown action "${block.config.actionId}"`;
    return [createIssue("referential_integrity", "block_action_missing", message, path)];
  }

  if (action.entityId !== block.entityId) {
    const message = `Action form block "${block.id}" shows ${block.entityId} but action "${action.id}" belongs to ${action.entityId}`;
    return [createIssue("referential_integrity", "block_action_entity_mismatch", message, path)];
  }

  return [];
}

function validateBlockLayout(
  block: DashboardBlockDef,
  otherBlocks: readonly DashboardBlockDef[],
  path: string,
): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  const rightEdge = block.position.x + block.position.w;

  if (rightEdge > DASHBOARD_GRID_COLUMNS) {
    const message = `Block "${block.id}" ends at column ${rightEdge}, past the ${DASHBOARD_GRID_COLUMNS}-column grid`;
    issues.push(createIssue("layout", "block_out_of_grid", message, path));
  }

  for (const other of otherBlocks) {
    if (other.id === block.id) {
      continue;
    }

    if (positionsOverlap(block.position, other.position)) {
      const message = `Block "${block.id}" overlaps block "${other.id}"`;
      issues.push(createIssue("layout", "block_overlap", message, path));
    }
  }

  return issues;
}

export function validateBlock(
  graph: AppGraph,
  block: DashboardBlockDef,
  otherBlocks: readonly DashboardBlockDef[],
  path: string,
  knownMetrics?: readonly string[],
  checkLayout = true,
): VerifyIssue[] {
  const dataIssues = validateBlockData(graph, block, knownMetrics, path);

  if (!checkLayout) {
    return dataIssues;
  }

  const layoutIssues = validateBlockLayout(block, otherBlocks, path);

  return [...dataIssues, ...layoutIssues];
}

function reportDuplicates(
  kind: string,
  items: ReadonlyArray<{ id: string }>,
  path: string,
): VerifyIssue[] {
  return findDuplicateIds(items).map((duplicateId) => {
    const message = `Graph declares ${kind} "${duplicateId}" more than once`;
    return createIssue("unique_ids", `duplicate_${kind}_id`, message, path);
  });
}

export function validateGraph(graph: AppGraph, knownMetrics?: readonly string[]): VerifyIssue[] {
  const issues: VerifyIssue[] = [
    ...reportDuplicates("entity", graph.entities, "entities"),
    ...reportDuplicates("relation", graph.relations, "relations"),
    ...reportDuplicates("action", graph.actions, "actions"),
    ...reportDuplicates("block", graph.dashboardBlocks, "dashboardBlocks"),
  ];

  graph.entities.forEach((entity, index) => {
    issues.push(...validateEntity(entity, `entities[${index}]`));
  });

  graph.relations.forEach((relation, index) => {
    issues.push(...validateRelation(graph, relation, `relations[${index}]`));
  });

  graph.actions.forEach((action, index) => {
    issues.push(...validateAction(graph, action, `actions[${index}]`));
  });

  issues.push(...validateTheme(graph.theme, "theme"));
  issues.push(...validateNavigation(graph, "navigation"));
  issues.push(...validateSurfaces(graph, "surfaces"));

  graph.dashboardBlocks.forEach((block, index) => {
    const earlierBlocks = graph.dashboardBlocks.slice(0, index);
    issues.push(
      ...validateBlock(graph, block, earlierBlocks, `dashboardBlocks[${index}]`, knownMetrics),
    );
  });

  return issues;
}
