import { describe, expect, it } from "vitest";
import { industrialPlantGraph, industrialPlantPreset } from "@/lib/presets/industrial-plant";
import { formatLiveMetrics, summarizeLiveMetrics } from "./live-metrics";

const FIXED_NOW = new Date("2026-12-16T09:00:00.000Z");
const seed = industrialPlantPreset.buildSeed(FIXED_NOW);

describe("live metrics summary", () => {
  it("summarises every metric with its highest latest value and asset", () => {
    const summaries = summarizeLiveMetrics(industrialPlantGraph, seed.telemetry, seed.records);
    const temperature = summaries.find((summary) => summary.metricKey === "temperature");

    expect(summaries.map((summary) => summary.metricKey)).toEqual([
      "pressure",
      "temperature",
      "vibration",
    ]);
    expect(temperature).toMatchObject({
      assetLabel: "Turbine-T1",
      assetCount: 3,
      unit: "°C",
      threshold: 580,
      breached: true,
      blockIds: ["temperature_trend"],
    });
  });

  it("marks metrics that no block shows", () => {
    const graph = {
      ...industrialPlantGraph,
      dashboardBlocks: industrialPlantGraph.dashboardBlocks.filter(
        (block) => block.id !== "pressure_kpi",
      ),
    };

    const text = formatLiveMetrics(summarizeLiveMetrics(graph, seed.telemetry, seed.records));

    expect(text).toMatch(
      /- pressure: latest=\d+\.\d on Turbine-T1, 3 assets, not on the dashboard/,
    );
  });

  it("formats a compact section with breach state", () => {
    const text = formatLiveMetrics(
      summarizeLiveMetrics(industrialPlantGraph, seed.telemetry, seed.records),
    );

    expect(text.startsWith("metrics_live:\n")).toBe(true);
    expect(text).toMatch(
      /- temperature: latest=6\d\d\.\d °C on Turbine-T1 \(threshold 580 -> BREACH\)/,
    );
    expect(text).toContain("shown in temperature_trend");
    expect(text.length / 4).toBeLessThan(120);
  });

  it("handles empty telemetry", () => {
    expect(formatLiveMetrics([])).toBe("metrics_live: no telemetry");
    expect(summarizeLiveMetrics(industrialPlantGraph, [], [])).toEqual([]);
  });
});
