import { buildSystemPrompt, buildUserMessage } from "@/lib/compile/model-router";
import { industrialPlantPreset } from "@/lib/presets/industrial-plant";
import { inspect } from "@/lib/runes/engine";
import { formatLiveMetrics, summarizeLiveMetrics } from "@/lib/runes/live-metrics";

const PARITY_NOW = new Date("2026-12-16T12:00:00.000Z");
const PARITY_REQUEST = "Add a work orders module";
const PARITY_CONTEXT = {
  targetRuneId: "block_temperature_trend",
  selectedRecordId: "alarm-0001",
  selectedEntityId: "alarm",
  activeView: "dashboard",
};

function main(): void {
  const graph = industrialPlantPreset.graph;
  const seed = industrialPlantPreset.buildSeed(PARITY_NOW);
  const metricKeys = new Set(seed.telemetry.map((point) => point.metricKey));
  const metrics = [...metricKeys].sort();
  const liveMetrics = summarizeLiveMetrics(graph, seed.telemetry, seed.records);
  const liveMetricsText = formatLiveMetrics(liveMetrics);
  const snapshot = `${inspect(graph, metrics)}\n${liveMetricsText}`;
  const userMessage = buildUserMessage(snapshot, PARITY_CONTEXT, PARITY_REQUEST);

  const parity = {
    systemPrompt: buildSystemPrompt(),
    industrialGraph: graph,
    industrialMetrics: metrics,
    industrialLiveMetrics: liveMetrics,
    industrialLiveMetricsText: liveMetricsText,
    industrialSnapshot: snapshot,
    industrialUserMessage: userMessage,
  };

  process.stdout.write(`${JSON.stringify(parity)}\n`);
}

main();
