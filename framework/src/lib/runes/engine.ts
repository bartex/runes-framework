import {
  blockMetricKey,
  blockRuneId,
  createIssue,
  findAction,
  findBlock,
  findEntity,
  findField,
  findNavItem,
  navRuneId,
  registeredRuneIds,
  type VerifyCheckName,
  type VerifyIssue,
  validateAction,
  validateBlock,
  validateEntity,
  validateFieldDefinition,
  validateGraph,
  validateGuard,
  validateNavigation,
  validateRelation,
  validateTheme,
  VERIFY_CHECKS,
} from "./integrity";
import {
  AtomicGraphDiffSchema,
  DASHBOARD_GRID_COLUMNS,
  DashboardBlockDefSchema,
  type ActionDef,
  type AppGraph,
  type AtomicGraphDiff,
  type DashboardBlockDef,
  type FieldDef,
  type GraphOp,
  type GraphVersion,
  type Guard,
  type Navigation,
  type RecordData,
  type Scalar,
  type StoredRecord,
  type Theme,
} from "./schema";
import { compareNumbers, isEmptyValue } from "./values";

export type CheckStatus = "passed" | "failed" | "skipped";

export interface VerifyCheck {
  name: VerifyCheckName;
  status: CheckStatus;
}

export interface VerifyResult {
  ok: boolean;
  checks: VerifyCheck[];
  errors: VerifyIssue[];
  warnings: VerifyIssue[];
}

export type ApplyResult =
  | { ok: true; graph: AppGraph; diff: AtomicGraphDiff; verification: VerifyResult }
  | { ok: false; verification: VerifyResult };

export type RollbackFailureCode = "unknown_version" | "already_current" | "empty_history";

export type RollbackResult =
  | { ok: true; graph: AppGraph; targetVersion: number; newVersion: number }
  | { ok: false; code: RollbackFailureCode; message: string };

export interface GuardViolation {
  actionId: string;
  guardIndex: number;
  type: Guard["type"];
  field: string;
  message: string;
}

export interface GuardEvaluation {
  ok: boolean;
  violations: GuardViolation[];
  nextState: RecordData;
}

export interface RecordWrite {
  entityId: string;
  action?: ActionDef;
  current: RecordData | null;
  payload: RecordData;
}

export interface VerifyOptions {
  records?: readonly StoredRecord[];
  metrics?: readonly string[];
}

interface OpCheck {
  errors: VerifyIssue[];
  warnings: VerifyIssue[];
}

interface Simulation {
  result: VerifyResult;
  candidate: AppGraph | null;
  diff: AtomicGraphDiff | null;
}

const EMPTY_CHECK: OpCheck = { errors: [], warnings: [] };
const CANVAS_FREE = ".";
const CANVAS_TAKEN = "#";

function formatScalar(value: Scalar | undefined): string {
  return JSON.stringify(value ?? null);
}

function formatField(field: FieldDef): string {
  const enumValues = field.enumValues ?? [];
  const typeLabel = field.type === "enum" ? `enum(${enumValues.join("|")})` : field.type;
  const requiredMark = field.required ? "!" : "";
  const defaultPart =
    field.defaultValue === undefined ? "" : `=${formatScalar(field.defaultValue)}`;

  return `${field.id}:${typeLabel}${requiredMark}${defaultPart}`;
}

function formatGuard(guard: Guard): string {
  switch (guard.type) {
    case "require_non_empty": {
      return `require_non_empty(${guard.field})`;
    }
    case "forbid_when": {
      return `forbid_when(current.${guard.field}=${formatScalar(guard.equals)})`;
    }
    case "numeric_compare": {
      return `numeric_compare(${guard.field} ${guard.operator} ${guard.value})`;
    }
  }
}

function formatAction(action: ActionDef): string {
  const target =
    action.targetField === undefined
      ? ""
      : ` ${action.targetField}=${formatScalar(action.targetValue)}`;
  const guards = action.guards.map(formatGuard).join(", ");
  const guardPart = guards.length > 0 ? ` | ${guards}` : "";

  return `- ${action.id} ${action.entityId} ${action.mutationType}${target}${guardPart}`;
}

function formatConfig(config: Record<string, unknown>): string {
  const entries = Object.entries(config);

  if (entries.length === 0) {
    return "";
  }

  const parts = entries.map(([key, value]) => `${key}=${JSON.stringify(value)}`);

  return ` {${parts.join(" ")}}`;
}

function renderCanvasMap(graph: AppGraph): string[] {
  const blocks = graph.dashboardBlocks;

  if (blocks.length === 0) {
    return ["canvas 12 cols, empty"];
  }

  const rowCount = Math.max(...blocks.map((block) => block.position.y + block.position.h));
  const cells = Array.from({ length: rowCount }, () =>
    Array.from({ length: DASHBOARD_GRID_COLUMNS }, () => CANVAS_FREE),
  );

  for (const block of blocks) {
    const { x, y, w, h } = block.position;

    for (let row = y; row < y + h; row += 1) {
      for (let column = x; column < x + w; column += 1) {
        if (cells[row] !== undefined && column < DASHBOARD_GRID_COLUMNS) {
          cells[row][column] = CANVAS_TAKEN;
        }
      }
    }
  }

  const lines = [`canvas 12 cols, next_free_y=${rowCount}`];
  let rangeStart = 0;

  for (let row = 1; row <= rowCount; row += 1) {
    const patternChanged = row === rowCount || cells[row].join("") !== cells[rangeStart].join("");

    if (!patternChanged) {
      continue;
    }

    const rangeEnd = row - 1;
    const rangeLabel = rangeStart === rangeEnd ? `y${rangeStart}` : `y${rangeStart}-${rangeEnd}`;
    lines.push(`  ${rangeLabel} ${cells[rangeStart].join("")}`);
    rangeStart = row;
  }

  return lines;
}

function renderSurfaceOverrides(graph: AppGraph): string {
  const entries = Object.entries(graph.surfaces);

  if (entries.length === 0) {
    return "  overrides: none";
  }

  const parts = entries.map(([runeId, style]) => {
    const fields = Object.entries(style).map(([key, value]) => `${key}=${String(value)}`);
    return `${runeId}{${fields.join(" ")}}`;
  });

  return `  overrides: ${parts.join(" ")}`;
}

export function inspect(graph: AppGraph, metrics?: readonly string[]): string {
  const lines: string[] = [];
  const theme = graph.theme;
  const navigation = graph.navigation;

  lines.push(`graph ${graph.id} v${graph.version} "${graph.name}" domain=${graph.domain}`);

  lines.push("entities:");
  for (const entity of graph.entities) {
    const fields = entity.fields.map(formatField).join(", ");
    lines.push(`- ${entity.id} "${entity.label}": ${fields}`);
  }

  lines.push("relations:");
  for (const relation of graph.relations) {
    const source = `${relation.fromEntity}.${relation.fromField}`;
    lines.push(`- ${relation.id}: ${source} -> ${relation.toEntity} ${relation.cardinality}`);
  }

  lines.push("actions:");
  for (const action of graph.actions) {
    lines.push(formatAction(action));
  }

  lines.push(`dashboard grid=${DASHBOARD_GRID_COLUMNS}:`);
  for (const block of graph.dashboardBlocks) {
    const { x, y, w, h } = block.position;
    const entityPart = block.entityId === undefined ? "" : ` entity=${block.entityId}`;
    const metricKey = blockMetricKey(block);
    const metricPart = metricKey === undefined ? "" : ` metric=${metricKey}`;
    const configPart = formatConfig(block.config as Record<string, unknown>);
    lines.push(
      `- ${block.id} ${block.type} "${block.title}"${entityPart}${metricPart} at ${x},${y} ${w}x${h}${configPart}`,
    );
  }

  lines.push(...renderCanvasMap(graph));

  lines.push(
    `theme: bg=${theme.background} surface=${theme.surface} surfaceAlt=${theme.surfaceAlt} border=${theme.border} text=${theme.text} muted=${theme.textMuted} accent=${theme.accent} danger=${theme.danger} warning=${theme.warning} success=${theme.success} radius=${theme.radius} density=${theme.density}`,
  );

  lines.push(
    `navigation: brand="${navigation.brandTitle}" sidebar=${navigation.sidebarPosition} visible=${String(navigation.sidebarVisible)}`,
  );
  for (const item of navigation.items) {
    const target = item.targetType === "entity" ? `entity:${item.entityId ?? "?"}` : "dashboard";
    const badge =
      item.badgeEntityId === undefined
        ? ""
        : ` badge=${item.badgeEntityId}${item.badgeStatus === undefined ? "" : `:${item.badgeStatus}`}`;
    lines.push(`- nav_${item.id} "${item.label}" icon=${item.icon} -> ${target}${badge}`);
  }

  const registered = [...registeredRuneIds(graph)].join(" ");
  lines.push(`surfaces registered: ${registered}`);
  lines.push(renderSurfaceOverrides(graph));

  if (metrics !== undefined && metrics.length > 0) {
    lines.push(`metrics: ${metrics.join(", ")}`);
  }

  return lines.join("\n");
}

function countRecordsByEntity(records: readonly StoredRecord[]): Map<string, number> {
  const counts = new Map<string, number>();

  for (const record of records) {
    const current = counts.get(record.entityId) ?? 0;
    counts.set(record.entityId, current + 1);
  }

  return counts;
}

function duplicateIssue(kind: string, id: string, path: string): VerifyIssue {
  const message = `${kind} "${id}" already exists`;
  return createIssue("unique_ids", `duplicate_${kind}_id`, message, path);
}

function missingIssue(code: string, message: string, path: string): VerifyIssue {
  return createIssue("referential_integrity", code, message, path);
}

function checkAddField(
  graph: AppGraph,
  op: Extract<GraphOp, { op: "add_field" }>,
  recordCounts: Map<string, number>,
  path: string,
): OpCheck {
  const entity = findEntity(graph, op.entityId);

  if (entity === undefined) {
    const message = `Cannot add field to unknown entity "${op.entityId}"`;
    return { errors: [missingIssue("field_entity_missing", message, path)], warnings: [] };
  }

  if (findField(entity, op.field.id) !== undefined) {
    return {
      errors: [duplicateIssue("field", `${op.entityId}.${op.field.id}`, path)],
      warnings: [],
    };
  }

  const errors = validateFieldDefinition(op.field, `${path}.field`);
  const existingRecords = recordCounts.get(op.entityId) ?? 0;
  const needsDefault = op.field.required && op.field.defaultValue === undefined;
  const breaksExistingRecords = needsDefault && existingRecords > 0;

  if (breaksExistingRecords) {
    const message = `Required field "${op.entityId}.${op.field.id}" needs a defaultValue because ${existingRecords} existing records would become invalid`;
    errors.push(createIssue("no_data_loss", "required_field_without_default", message, path));
  }

  return { errors, warnings: [] };
}

function checkAddGuard(
  graph: AppGraph,
  op: Extract<GraphOp, { op: "add_guard" }>,
  path: string,
): OpCheck {
  const action = findAction(graph, op.actionId);

  if (action === undefined) {
    const message = `Cannot add guard to unknown action "${op.actionId}"`;
    return { errors: [missingIssue("guard_action_missing", message, path)], warnings: [] };
  }

  const entity = findEntity(graph, action.entityId);
  if (entity === undefined) {
    const message = `Action "${action.id}" targets unknown entity "${action.entityId}"`;
    return { errors: [missingIssue("action_entity_missing", message, path)], warnings: [] };
  }

  return { errors: validateGuard(entity, op.guard, `${path}.guard`), warnings: [] };
}

type BlockChanges = Extract<GraphOp, { op: "update_dashboard_block" }>["changes"];

function mergeBlockChanges(
  block: DashboardBlockDef,
  changes: BlockChanges,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...block, ...changes };

  if (changes.config !== undefined) {
    merged.config = { ...block.config, ...changes.config };
  }

  return merged;
}

function checkUpdateBlock(
  graph: AppGraph,
  op: Extract<GraphOp, { op: "update_dashboard_block" }>,
  path: string,
  knownMetrics?: readonly string[],
): OpCheck {
  const block = findBlock(graph, op.blockId);

  if (block === undefined) {
    const message = `Cannot update unknown dashboard block "${op.blockId}"`;
    return { errors: [missingIssue("block_missing", message, path)], warnings: [] };
  }

  const merged: unknown = mergeBlockChanges(block, op.changes);
  const parsed = DashboardBlockDefSchema.safeParse(merged);

  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) => {
      const issuePath = [path, ...issue.path.map(String)].join(".");
      return createIssue(
        "schema",
        "invalid_block_config",
        `${issuePath}: ${issue.message}`,
        issuePath,
      );
    });
    return { errors, warnings: [] };
  }

  const errors = validateBlock(
    graph,
    parsed.data,
    graph.dashboardBlocks,
    path,
    knownMetrics,
    false,
  );
  return { errors, warnings: [] };
}

function checkRemoveBlock(
  graph: AppGraph,
  op: Extract<GraphOp, { op: "remove_dashboard_block" }>,
  path: string,
): OpCheck {
  const block = findBlock(graph, op.blockId);

  if (block === undefined) {
    const message = `Cannot remove unknown dashboard block "${op.blockId}"`;
    return { errors: [missingIssue("block_missing", message, path)], warnings: [] };
  }

  const message = `Block "${op.blockId}" leaves the dashboard; its data stays untouched`;
  return { errors: [], warnings: [createIssue("layout", "block_removed", message, path)] };
}

function checkUpdateTheme(
  graph: AppGraph,
  op: Extract<GraphOp, { op: "update_theme" }>,
  path: string,
): OpCheck {
  const nextTheme: Theme = { ...graph.theme, ...op.changes };

  return { errors: validateTheme(nextTheme, `${path}.changes`), warnings: [] };
}

function applyNavigationOp(
  navigation: Navigation,
  op: Extract<GraphOp, { op: "update_navigation" }>,
) {
  const next: Navigation = {
    ...navigation,
    brandTitle: op.brandTitle ?? navigation.brandTitle,
    sidebarVisible: op.sidebarVisible ?? navigation.sidebarVisible,
    sidebarPosition: op.sidebarPosition ?? navigation.sidebarPosition,
    items: navigation.items.map((item) => ({ ...item })),
  };

  if (op.addItems !== undefined) {
    next.items.push(...op.addItems.map((item) => ({ ...item })));
  }

  if (op.updateItems !== undefined) {
    for (const update of op.updateItems) {
      next.items = next.items.map((item) => {
        if (item.id !== update.id) {
          return item;
        }
        return { ...item, ...update.changes };
      });
    }
  }

  if (op.removeItemIds !== undefined) {
    next.items = next.items.filter((item) => !op.removeItemIds?.includes(item.id));
  }

  return next;
}

function checkUpdateNavigation(
  graph: AppGraph,
  op: Extract<GraphOp, { op: "update_navigation" }>,
  path: string,
): OpCheck {
  const errors: VerifyIssue[] = [];

  for (const update of op.updateItems ?? []) {
    if (findNavItem(graph, update.id) === undefined) {
      const message = `Cannot update unknown nav item "${update.id}"`;
      errors.push(missingIssue("nav_item_missing", message, path));
    }
  }

  for (const itemId of op.removeItemIds ?? []) {
    if (findNavItem(graph, itemId) === undefined) {
      const message = `Cannot remove unknown nav item "${itemId}"`;
      errors.push(missingIssue("nav_item_missing", message, path));
    }
  }

  if (errors.length > 0) {
    return { errors, warnings: [] };
  }

  const nextNavigation = applyNavigationOp(graph.navigation, op);
  const scratchGraph: AppGraph = { ...graph, navigation: nextNavigation };

  return { errors: validateNavigation(scratchGraph, `${path}.navigation`), warnings: [] };
}

function checkUpdateSurface(
  graph: AppGraph,
  op: Extract<GraphOp, { op: "update_surface" }>,
  path: string,
): OpCheck {
  const registered = registeredRuneIds(graph);

  if (!registered.has(op.targetRuneId)) {
    const message = `Surface "${op.targetRuneId}" is not a registered rune id; use one of the ids listed in inspect()`;
    return {
      errors: [createIssue("surfaces", "surface_not_registered", message, path)],
      warnings: [],
    };
  }

  return EMPTY_CHECK;
}

function checkOp(
  graph: AppGraph,
  op: GraphOp,
  recordCounts: Map<string, number>,
  path: string,
  knownMetrics?: readonly string[],
): OpCheck {
  switch (op.op) {
    case "add_entity": {
      if (findEntity(graph, op.entity.id) !== undefined) {
        return { errors: [duplicateIssue("entity", op.entity.id, path)], warnings: [] };
      }
      return { errors: validateEntity(op.entity, `${path}.entity`), warnings: [] };
    }
    case "add_field": {
      return checkAddField(graph, op, recordCounts, path);
    }
    case "add_relation": {
      const duplicate = graph.relations.some((relation) => relation.id === op.relation.id);
      if (duplicate) {
        return { errors: [duplicateIssue("relation", op.relation.id, path)], warnings: [] };
      }
      return { errors: validateRelation(graph, op.relation, `${path}.relation`), warnings: [] };
    }
    case "add_action": {
      if (findAction(graph, op.action.id) !== undefined) {
        return { errors: [duplicateIssue("action", op.action.id, path)], warnings: [] };
      }
      return { errors: validateAction(graph, op.action, `${path}.action`), warnings: [] };
    }
    case "add_guard": {
      return checkAddGuard(graph, op, path);
    }
    case "add_dashboard_block": {
      if (findBlock(graph, op.block.id) !== undefined) {
        return { errors: [duplicateIssue("block", op.block.id, path)], warnings: [] };
      }
      const blockPath = `${path}.block`;
      const errors = validateBlock(graph, op.block, graph.dashboardBlocks, blockPath, knownMetrics);
      return { errors, warnings: [] };
    }
    case "update_dashboard_block": {
      return checkUpdateBlock(graph, op, path, knownMetrics);
    }
    case "remove_dashboard_block": {
      return checkRemoveBlock(graph, op, path);
    }
    case "update_theme": {
      return checkUpdateTheme(graph, op, path);
    }
    case "update_navigation": {
      return checkUpdateNavigation(graph, op, path);
    }
    case "update_surface": {
      return checkUpdateSurface(graph, op, path);
    }
  }
}

function pruneSurface(graph: AppGraph, runeId: string): void {
  if (!(runeId in graph.surfaces)) {
    return;
  }

  const remaining = { ...graph.surfaces };
  delete remaining[runeId];
  graph.surfaces = remaining;
}

function applyOp(graph: AppGraph, op: GraphOp): void {
  switch (op.op) {
    case "add_entity": {
      graph.entities.push(structuredClone(op.entity));
      return;
    }
    case "add_field": {
      const entity = findEntity(graph, op.entityId);
      entity?.fields.push(structuredClone(op.field));
      return;
    }
    case "add_relation": {
      graph.relations.push(structuredClone(op.relation));
      return;
    }
    case "add_action": {
      graph.actions.push(structuredClone(op.action));
      return;
    }
    case "add_guard": {
      const action = findAction(graph, op.actionId);
      action?.guards.push(structuredClone(op.guard));
      return;
    }
    case "add_dashboard_block": {
      graph.dashboardBlocks.push(structuredClone(op.block));
      return;
    }
    case "update_dashboard_block": {
      const changes = structuredClone(op.changes);
      graph.dashboardBlocks = graph.dashboardBlocks.map((block) => {
        if (block.id !== op.blockId) {
          return block;
        }
        return mergeBlockChanges(block, changes) as DashboardBlockDef;
      });
      return;
    }
    case "remove_dashboard_block": {
      graph.dashboardBlocks = graph.dashboardBlocks.filter((block) => block.id !== op.blockId);
      pruneSurface(graph, blockRuneId(op.blockId));
      return;
    }
    case "update_theme": {
      graph.theme = { ...graph.theme, ...structuredClone(op.changes) };
      return;
    }
    case "update_navigation": {
      graph.navigation = applyNavigationOp(graph.navigation, op);

      for (const itemId of op.removeItemIds ?? []) {
        pruneSurface(graph, navRuneId(itemId));
      }

      return;
    }
    case "update_surface": {
      const existing = graph.surfaces[op.targetRuneId] ?? {};
      graph.surfaces = {
        ...graph.surfaces,
        [op.targetRuneId]: { ...existing, ...structuredClone(op.changes) },
      };
      return;
    }
  }
}

function checkReversible(base: AppGraph, candidate: AppGraph): VerifyIssue[] {
  const issues: VerifyIssue[] = [];

  for (const baseEntity of base.entities) {
    const candidateEntity = findEntity(candidate, baseEntity.id);

    for (const baseField of baseEntity.fields) {
      const candidateField = candidateEntity && findField(candidateEntity, baseField.id);
      const keepsField = candidateField !== undefined && candidateField.type === baseField.type;

      if (!keepsField) {
        const message = `Diff would drop or retype "${baseEntity.id}.${baseField.id}", so records could not survive a rollback`;
        issues.push(createIssue("reversible", "data_element_removed", message));
      }
    }
  }

  for (const baseRelation of base.relations) {
    const kept = candidate.relations.some((relation) => relation.id === baseRelation.id);
    if (!kept) {
      const message = `Diff would drop relation "${baseRelation.id}"`;
      issues.push(createIssue("reversible", "data_element_removed", message));
    }
  }

  for (const baseAction of base.actions) {
    if (findAction(candidate, baseAction.id) === undefined) {
      const message = `Diff would drop action "${baseAction.id}"`;
      issues.push(createIssue("reversible", "data_element_removed", message));
    }
  }

  return issues;
}

function findInvisibleEntities(base: AppGraph, candidate: AppGraph): VerifyIssue[] {
  const newEntities = candidate.entities.filter((entity) => !findEntity(base, entity.id));

  return newEntities
    .filter((entity) => !candidate.dashboardBlocks.some((block) => block.entityId === entity.id))
    .map((entity) => {
      const message = `New entity "${entity.id}" has no dashboard block, so users will not see it`;
      return createIssue("layout", "entity_not_visible", message);
    });
}

function summarizeChecks(errors: VerifyIssue[], schemaPassed: boolean): VerifyCheck[] {
  return VERIFY_CHECKS.map((name) => {
    const failed = errors.some((error) => error.check === name);

    if (failed) {
      return { name, status: "failed" };
    }

    if (!schemaPassed && name !== "schema") {
      return { name, status: "skipped" };
    }

    return { name, status: "passed" };
  });
}

function schemaFailure(errors: VerifyIssue[]): Simulation {
  const checks = summarizeChecks(errors, false);
  const result: VerifyResult = { ok: false, checks, errors, warnings: [] };

  return { result, candidate: null, diff: null };
}

function simulate(
  graph: AppGraph,
  rawDiff: unknown,
  existingRecords: readonly StoredRecord[],
  knownMetrics?: readonly string[],
): Simulation {
  const parsed = AtomicGraphDiffSchema.safeParse(rawDiff);

  if (!parsed.success) {
    const errors = parsed.error.issues.map((zodIssue) => {
      const path = zodIssue.path.map(String).join(".");
      return createIssue("schema", "invalid_diff_schema", `${path}: ${zodIssue.message}`, path);
    });
    return schemaFailure(errors);
  }

  const baseIssues = validateGraph(graph, knownMetrics);
  if (baseIssues.length > 0) {
    const errors = baseIssues.map((baseIssue) => {
      const message = `Current graph is invalid: ${baseIssue.message}`;
      return createIssue("schema", "base_graph_invalid", message, baseIssue.path);
    });
    return schemaFailure(errors);
  }

  const diff = parsed.data;
  const candidate = structuredClone(graph);
  const recordCounts = countRecordsByEntity(existingRecords);
  const errors: VerifyIssue[] = [];
  const warnings: VerifyIssue[] = [];

  diff.ops.forEach((op, opIndex) => {
    const opCheck = checkOp(candidate, op, recordCounts, `ops[${opIndex}]`, knownMetrics);
    const opErrors = opCheck.errors.map((error) => ({ ...error, opIndex }));
    const opWarnings = opCheck.warnings.map((warning) => ({ ...warning, opIndex }));

    errors.push(...opErrors);
    warnings.push(...opWarnings);

    if (opErrors.length === 0) {
      applyOp(candidate, op);
    }
  });

  if (errors.length === 0) {
    errors.push(...validateGraph(candidate, knownMetrics));
    errors.push(...checkReversible(graph, candidate));
    warnings.push(...findInvisibleEntities(graph, candidate));
  }

  const ok = errors.length === 0;
  const checks = summarizeChecks(errors, true);
  const result: VerifyResult = { ok, checks, errors, warnings };
  candidate.version = graph.version + 1;

  return { result, candidate: ok ? candidate : null, diff };
}

export function verify(
  graph: AppGraph,
  diff: unknown,
  existingRecords: readonly StoredRecord[] = [],
  knownMetrics?: readonly string[],
): VerifyResult {
  return simulate(graph, diff, existingRecords, knownMetrics).result;
}

export function apply(
  graph: AppGraph,
  diff: unknown,
  existingRecords: readonly StoredRecord[] = [],
  knownMetrics?: readonly string[],
): ApplyResult {
  const simulation = simulate(graph, diff, existingRecords, knownMetrics);

  if (simulation.candidate === null || simulation.diff === null) {
    return { ok: false, verification: simulation.result };
  }

  return {
    ok: true,
    graph: simulation.candidate,
    diff: simulation.diff,
    verification: simulation.result,
  };
}

export function rollback(history: readonly GraphVersion[], targetVersion: number): RollbackResult {
  if (history.length === 0) {
    return { ok: false, code: "empty_history", message: "There is no graph history to roll back" };
  }

  const sortedHistory = [...history].sort((first, second) => first.version - second.version);
  const currentVersion = sortedHistory[sortedHistory.length - 1].version;
  const target = sortedHistory.find((entry) => entry.version === targetVersion);

  if (target === undefined) {
    const message = `Version ${targetVersion} is not in the history`;
    return { ok: false, code: "unknown_version", message };
  }

  if (targetVersion === currentVersion) {
    const message = `Version ${targetVersion} is already the current version`;
    return { ok: false, code: "already_current", message };
  }

  const restored = structuredClone(target.graph);
  restored.version = targetVersion;

  return { ok: true, graph: restored, targetVersion, newVersion: targetVersion };
}

export function computeNextState(
  action: ActionDef | undefined,
  current: RecordData | null,
  payload: RecordData,
): RecordData {
  const nextState: RecordData = { ...(current ?? {}), ...payload };
  const targetField = action?.targetField;
  const targetValue = action?.targetValue;

  if (targetField !== undefined && targetValue !== undefined) {
    nextState[targetField] = targetValue;
  }

  return nextState;
}

function isGuardViolated(
  guard: Guard,
  action: ActionDef | undefined,
  current: RecordData,
  nextState: RecordData,
): boolean {
  switch (guard.type) {
    case "require_non_empty": {
      return isEmptyValue(nextState[guard.field]);
    }
    case "forbid_when": {
      const isActionTarget = action?.targetField === guard.field;
      const forbiddenNow = current[guard.field] === guard.equals;

      if (isActionTarget) {
        return forbiddenNow;
      }

      return forbiddenNow || nextState[guard.field] === guard.equals;
    }
    case "numeric_compare": {
      const value = nextState[guard.field];
      if (typeof value !== "number") {
        return true;
      }
      return !compareNumbers(value, guard.operator, guard.value);
    }
  }
}

function collectViolations(
  action: ActionDef,
  current: RecordData | null,
  nextState: RecordData,
): GuardViolation[] {
  const currentState = current ?? {};
  const violations: GuardViolation[] = [];

  action.guards.forEach((guard, guardIndex) => {
    if (!isGuardViolated(guard, action, currentState, nextState)) {
      return;
    }

    violations.push({
      actionId: action.id,
      guardIndex,
      type: guard.type,
      field: guard.field,
      message: guard.errorMessage,
    });
  });

  return violations;
}

export function evaluateGuards(
  action: ActionDef,
  record: RecordData | null,
  payload: RecordData,
): GuardEvaluation {
  const nextState = computeNextState(action, record, payload);
  const violations = collectViolations(action, record, nextState);

  return { ok: violations.length === 0, violations, nextState };
}

function actionRelevantFields(action: ActionDef): Set<string> {
  const fields = new Set<string>(action.guards.map((guard) => guard.field));

  if (action.targetField !== undefined) {
    fields.add(action.targetField);
  }

  return fields;
}

function payloadTouchesAction(action: ActionDef, payload: RecordData): boolean {
  const touched = new Set(Object.keys(payload));
  const relevant = actionRelevantFields(action);

  return [...touched].some((field) => relevant.has(field));
}

function findWriteActions(graph: AppGraph, write: RecordWrite): ActionDef[] {
  const entityActions = graph.actions.filter((action) => action.entityId === write.entityId);
  const candidates: ActionDef[] = [];

  if (write.action !== undefined) {
    candidates.push(write.action);
  }

  for (const action of entityActions) {
    if (action.id === write.action?.id) {
      continue;
    }

    const appliesToCreate = write.current === null && action.mutationType === "create";
    const appliesToUpdate =
      write.current !== null &&
      action.mutationType === "update" &&
      payloadTouchesAction(action, write.payload);

    if (appliesToCreate || appliesToUpdate) {
      candidates.push(action);
    }
  }

  return candidates;
}

function findReachedTransitions(
  graph: AppGraph,
  write: RecordWrite,
  nextState: RecordData,
): ActionDef[] {
  return graph.actions.filter((candidate) => {
    const targetField = candidate.targetField;
    const isOtherTransition =
      candidate.entityId === write.entityId &&
      candidate.mutationType === "transition" &&
      candidate.id !== write.action?.id;

    if (!isOtherTransition || targetField === undefined) {
      return false;
    }

    const reachesTarget = nextState[targetField] === candidate.targetValue;
    const alreadyThere = write.current?.[targetField] === candidate.targetValue;

    return reachesTarget && !alreadyThere;
  });
}

export function evaluateWriteGuards(graph: AppGraph, write: RecordWrite): GuardEvaluation {
  const nextState = computeNextState(write.action, write.current, write.payload);
  const violations: GuardViolation[] = [];
  const enforced = [...findWriteActions(graph, write)];

  for (const transition of findReachedTransitions(graph, write, nextState)) {
    const alreadyEnforced = enforced.some((action) => action.id === transition.id);

    if (!alreadyEnforced) {
      enforced.push(transition);
    }
  }

  for (const action of enforced) {
    violations.push(...collectViolations(action, write.current, nextState));
  }

  return { ok: violations.length === 0, violations, nextState };
}
