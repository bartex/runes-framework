import { describe, expect, it } from "vitest";
import { COMPILE_PRESETS } from "@/lib/compile/presets";
import { industrialPlantGraph, industrialPlantPreset } from "@/lib/presets/industrial-plant";
import type { AppGraph } from "@/lib/runes/schema";
import { buildDynamicIdeas, MAX_IDEAS } from "./ideas";

const NOW = new Date("2026-12-20T12:00:00.000Z");
const seed = industrialPlantPreset.buildSeed(NOW);

function graphWith(changes: Partial<AppGraph>): AppGraph {
  return { ...structuredClone(industrialPlantGraph), ...changes };
}

function ideasFor(graph: AppGraph) {
  return buildDynamicIdeas({
    graph,
    records: seed.records,
    telemetry: seed.telemetry,
    history: [],
    offline: false,
  });
}

describe("buildDynamicIdeas", () => {
  it("returns up to four distinct live prompts without preset ids", () => {
    const ideas = ideasFor(industrialPlantGraph);
    const ids = ideas.map((idea) => idea.id);

    expect(ideas.length).toBeGreaterThanOrEqual(3);
    expect(ideas.length).toBeLessThanOrEqual(MAX_IDEAS);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ideas.every((idea) => idea.presetId === undefined)).toBe(true);
  });

  it("suggests plotting a metric whose chart was removed", () => {
    const graph = graphWith({
      dashboardBlocks: industrialPlantGraph.dashboardBlocks.filter((block) => {
        const isMetricBlock = block.type === "timeseries" || block.type === "kpi";

        return !(isMetricBlock && block.metricKey === "vibration");
      }),
    });

    const ideas = ideasFor(graph);

    expect(ideas[0].id).toBe("plot_vibration");
    expect(ideas[0].prompt).toContain("vibration trend chart");
  });

  it("fills an empty Overview with tables for real entities", () => {
    const graph = graphWith({ dashboardBlocks: [] });
    const ideas = ideasFor(graph);
    const overview = ideas.find((idea) => idea.id.startsWith("overview_"));

    expect(overview?.prompt).toMatch(/asset table and a KPI counting the \d+ asset records/);
  });

  it("suggests a dark theme on a light app and a light theme on a dark app", () => {
    const light = ideasFor(industrialPlantGraph);
    const dark = ideasFor(
      graphWith({
        theme: { ...industrialPlantGraph.theme, background: "#0B0F0D", surface: "#141A17" },
      }),
    );

    expect(light.some((idea) => idea.id === "theme_dark")).toBe(true);
    expect(dark.some((idea) => idea.id === "theme_light")).toBe(true);
  });

  it("offers a create form and guard for a custom entity once work orders exist", () => {
    const graph = graphWith({
      entities: [
        ...industrialPlantGraph.entities,
        {
          id: "work_order",
          label: "Work order",
          fields: [{ id: "title", label: "Title", type: "string", required: true }],
        },
        {
          id: "shift_note",
          label: "Shift note",
          fields: [
            { id: "body", label: "Body", type: "string", required: false },
            { id: "author", label: "Author", type: "string", required: true },
          ],
        },
      ],
    });

    const ideas = ideasFor(graph);
    const form = ideas.find((idea) => idea.id.startsWith("form_"));

    expect(ideas.some((idea) => idea.id === "work_orders")).toBe(false);
    expect(form).toBeDefined();
    expect(form?.prompt).toContain("guard that requires");
  });

  it("suggests a Work Orders module linked to alarms when none exists", () => {
    const ideas = ideasFor(industrialPlantGraph);
    const workOrders = ideas.find((idea) => idea.id === "work_orders");

    expect(workOrders?.prompt).toContain("linked to alarm records");
  });

  it("falls back to instant presets offline", () => {
    const ideas = buildDynamicIdeas({
      graph: industrialPlantGraph,
      records: seed.records,
      telemetry: seed.telemetry,
      offline: true,
    });
    const presetIds = COMPILE_PRESETS.map((preset) => preset.id);

    expect(ideas.length).toBeGreaterThan(0);
    expect(ideas.every((idea) => presetIds.includes(idea.presetId ?? ""))).toBe(true);
  });

  it("runs in well under a millisecond per call on average", () => {
    const runs = 200;
    const started = performance.now();

    for (let index = 0; index < runs; index += 1) {
      ideasFor(industrialPlantGraph);
    }

    expect((performance.now() - started) / runs).toBeLessThan(1);
  });
});
