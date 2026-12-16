import type { TelemetryPoint } from "@/lib/presets/telemetry";
import type { AppGraph, StoredRecord } from "@/lib/runes/schema";
import { labelForRecordId } from "@/lib/ui/records";

export interface LiveMetricSummary {
  metricKey: string;
  latest: number;
  assetLabel: string;
  assetCount: number;
  unit: string | null;
  threshold: number | null;
  breached: boolean;
  blockIds: string[];
}

const VALUE_DECIMALS = 1;

interface MetricBinding {
  unit: string | null;
  threshold: number | null;
  blockIds: string[];
}

function bindingFor(graph: AppGraph, metricKey: string): MetricBinding {
  const binding: MetricBinding = { unit: null, threshold: null, blockIds: [] };

  for (const block of graph.dashboardBlocks) {
    if (block.type !== "timeseries" && block.type !== "kpi") {
      continue;
    }

    if (block.metricKey !== metricKey) {
      continue;
    }

    binding.blockIds.push(block.id);
    binding.unit = binding.unit ?? block.config.unit ?? null;

    if (block.type === "timeseries" && block.config.threshold !== undefined) {
      binding.threshold = binding.threshold ?? block.config.threshold;
    }
  }

  return binding;
}

function latestByAsset(points: readonly TelemetryPoint[]): Map<string, TelemetryPoint> {
  const latest = new Map<string, TelemetryPoint>();

  for (const point of points) {
    const current = latest.get(point.assetId);

    if (current === undefined || point.ts > current.ts) {
      latest.set(point.assetId, point);
    }
  }

  return latest;
}

export function summarizeLiveMetrics(
  graph: AppGraph,
  telemetry: readonly TelemetryPoint[],
  records: readonly StoredRecord[],
): LiveMetricSummary[] {
  const metricKeys = [...new Set(telemetry.map((point) => point.metricKey))].sort();
  const summaries: LiveMetricSummary[] = [];

  for (const metricKey of metricKeys) {
    const points = telemetry.filter((point) => point.metricKey === metricKey);
    const perAsset = [...latestByAsset(points).values()];
    const binding = bindingFor(graph, metricKey);
    const ranked = perAsset.sort((first, second) => second.value - first.value);
    const headline = ranked[0];

    if (headline === undefined) {
      continue;
    }

    summaries.push({
      metricKey,
      latest: headline.value,
      assetLabel: labelForRecordId(records, headline.assetId),
      assetCount: perAsset.length,
      unit: binding.unit,
      threshold: binding.threshold,
      breached: binding.threshold !== null && headline.value > binding.threshold,
      blockIds: binding.blockIds,
    });
  }

  return summaries;
}

function formatSummary(summary: LiveMetricSummary): string {
  const unit = summary.unit === null ? "" : ` ${summary.unit}`;
  const value = `${summary.latest.toFixed(VALUE_DECIMALS)}${unit}`;
  const parts = [`latest=${value} on ${summary.assetLabel}`];

  if (summary.threshold !== null) {
    const state = summary.breached ? "BREACH" : "ok";
    parts[0] += ` (threshold ${summary.threshold} -> ${state})`;
  }

  parts.push(`${summary.assetCount} assets`);

  if (summary.blockIds.length === 0) {
    parts.push("not on the dashboard");
  } else {
    parts.push(`shown in ${summary.blockIds.join(", ")}`);
  }

  return `- ${summary.metricKey}: ${parts.join(", ")}`;
}

export function formatLiveMetrics(summaries: readonly LiveMetricSummary[]): string {
  if (summaries.length === 0) {
    return "metrics_live: no telemetry";
  }

  return ["metrics_live:", ...summaries.map(formatSummary)].join("\n");
}
