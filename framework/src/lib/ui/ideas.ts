import { COMPILE_PRESETS, missingPresetEntities } from "@/lib/compile/presets";
import type { VersionSummary } from "@/lib/db/session-store";
import type { TelemetryPoint } from "@/lib/runes/datasource";
import type { AppGraph, DashboardBlockDef, EntityDef, StoredRecord } from "@/lib/runes/schema";
import { prefersDarkScheme } from "./theme";

export const MAX_IDEAS = 4;

const MINIMAL_OVERVIEW_BLOCKS = 2;
const WORK_ORDER_ENTITY_ID = "work_order";
const PREFERRED_WORKFLOW_ENTITIES = ["alarm", "asset"];
const TABLE_BLOCK_TYPES: readonly DashboardBlockDef["type"][] = ["entity_table", "alarm_table"];

export interface Idea {
  id: string;
  prompt: string;
  presetId?: string;
}

export interface DynamicIdeasInput {
  graph: AppGraph;
  records: readonly StoredRecord[];
  telemetry: readonly TelemetryPoint[];
  history?: readonly VersionSummary[];
  offline: boolean;
}

const VOWEL_START = /^[aeiou]/i;

function readableName(id: string): string {
  return id.replaceAll("_", " ");
}

export function withIndefiniteArticle(phrase: string): string {
  if (VOWEL_START.test(phrase)) {
    return `an ${phrase}`;
  }

  return `a ${phrase}`;
}

function plottedMetrics(graph: AppGraph): Set<string> {
  const plotted = new Set<string>();

  for (const block of graph.dashboardBlocks) {
    const isMetricBlock = block.type === "timeseries" || block.type === "kpi";

    if (isMetricBlock && block.metricKey !== undefined) {
      plotted.add(block.metricKey);
    }
  }

  return plotted;
}

function unplottedMetricIdea(graph: AppGraph, telemetry: readonly TelemetryPoint[]): Idea | null {
  const plotted = plottedMetrics(graph);
  const liveMetrics = [...new Set(telemetry.map((point) => point.metricKey))].sort();
  const missing = liveMetrics.find((metricKey) => !plotted.has(metricKey));

  if (missing === undefined) {
    return null;
  }

  const name = readableName(missing);

  return {
    id: `plot_${missing}`,
    prompt: `Add ${withIndefiniteArticle(name)} trend chart to the Overview with one line per asset and a limit line`,
  };
}

function hasTableFor(graph: AppGraph, entityId: string): boolean {
  return graph.dashboardBlocks.some((block) => {
    return TABLE_BLOCK_TYPES.includes(block.type) && block.entityId === entityId;
  });
}

function emptyOverviewIdea(graph: AppGraph, records: readonly StoredRecord[]): Idea | null {
  if (graph.dashboardBlocks.length >= MINIMAL_OVERVIEW_BLOCKS) {
    return null;
  }

  const entity = graph.entities.find((candidate) => !hasTableFor(graph, candidate.id));

  if (entity === undefined) {
    return null;
  }

  const count = records.filter((record) => record.entityId === entity.id).length;
  const label = entity.label.toLowerCase();

  return {
    id: `overview_${entity.id}`,
    prompt: `Fill the Overview with ${withIndefiniteArticle(label)} table and a KPI counting the ${count} ${label} records`,
  };
}

function primaryEntity(graph: AppGraph): EntityDef | undefined {
  for (const entityId of PREFERRED_WORKFLOW_ENTITIES) {
    const preferred = graph.entities.find((entity) => entity.id === entityId);

    if (preferred !== undefined) {
      return preferred;
    }
  }

  return graph.entities[0];
}

function hasCreateForm(graph: AppGraph, entityId: string): boolean {
  return graph.dashboardBlocks.some((block) => {
    if (block.type !== "action_form") {
      return false;
    }

    const action = graph.actions.find((candidate) => candidate.id === block.config.actionId);
    const targetEntity = action?.entityId ?? block.entityId;

    return targetEntity === entityId;
  });
}

function workflowIdea(graph: AppGraph): Idea | null {
  const hasWorkOrders = graph.entities.some((entity) => entity.id === WORK_ORDER_ENTITY_ID);

  if (!hasWorkOrders) {
    const primary = primaryEntity(graph);

    if (primary === undefined) {
      return null;
    }

    const label = primary.label.toLowerCase();

    return {
      id: "work_orders",
      prompt: `Add a Work Orders module linked to ${label} records, require a root cause before a work order can be closed, and add it to the Overview and the side navigation`,
    };
  }

  const withoutForm = graph.entities.find((entity) => !hasCreateForm(graph, entity.id));

  if (withoutForm === undefined) {
    return null;
  }

  const requiredField = withoutForm.fields.find((field) => field.required);
  const guardField = requiredField ?? withoutForm.fields[0];
  const label = withoutForm.label.toLowerCase();

  return {
    id: `form_${withoutForm.id}`,
    prompt: `Add a form to create ${label} records on the Overview with a guard that requires ${guardField.label.toLowerCase()}`,
  };
}

function latestSummary(history: readonly VersionSummary[] | undefined): string {
  if (history === undefined || history.length === 0) {
    return "";
  }

  const newest = [...history].sort((first, second) => second.version - first.version)[0];

  return newest.summary.toLowerCase();
}

function themeIdea(graph: AppGraph, history: readonly VersionSummary[] | undefined): Idea | null {
  if (latestSummary(history).includes("theme")) {
    return null;
  }

  const isDark = prefersDarkScheme(graph.theme);

  if (isDark) {
    return {
      id: "theme_light",
      prompt: "Switch to a crisp light theme with white surfaces, dark text and the same accent",
    };
  }

  return {
    id: "theme_dark",
    prompt: "Switch to a dark control-room theme with an amber accent and compact density",
  };
}

function navigationIdea(graph: AppGraph): Idea {
  const lastItem = graph.navigation.items.at(-1);

  if (graph.navigation.sidebarPosition !== "collapsed" && lastItem !== undefined) {
    return {
      id: "navigation_collapse",
      prompt: `Collapse the sidebar to icons and move ${lastItem.label} to the top of the navigation`,
    };
  }

  return {
    id: "navigation_expand",
    prompt: "Expand the sidebar on the left and show a badge with open items on each entry",
  };
}

function densityIdea(graph: AppGraph): Idea {
  if (graph.theme.density === "comfortable") {
    return {
      id: "density_compact",
      prompt: "Use compact density with tighter corners so the whole Overview fits on one screen",
    };
  }

  return {
    id: "density_comfortable",
    prompt: "Use comfortable density with rounder corners and more space between panels",
  };
}

function offlineIdeas(graph: AppGraph): Idea[] {
  const entityIds = graph.entities.map((entity) => entity.id);

  return COMPILE_PRESETS.filter((preset) => missingPresetEntities(preset, entityIds).length === 0)
    .slice(0, MAX_IDEAS)
    .map((preset) => ({ id: preset.id, prompt: preset.prompt, presetId: preset.id }));
}

export function buildDynamicIdeas(input: DynamicIdeasInput): Idea[] {
  if (input.offline) {
    return offlineIdeas(input.graph);
  }

  const candidates = [
    unplottedMetricIdea(input.graph, input.telemetry),
    emptyOverviewIdea(input.graph, input.records),
    workflowIdea(input.graph),
    themeIdea(input.graph, input.history),
    navigationIdea(input.graph),
    densityIdea(input.graph),
  ];

  const ideas: Idea[] = [];

  for (const candidate of candidates) {
    if (candidate === null) {
      continue;
    }

    if (ideas.some((idea) => idea.id === candidate.id)) {
      continue;
    }

    ideas.push(candidate);

    if (ideas.length === MAX_IDEAS) {
      break;
    }
  }

  return ideas;
}
