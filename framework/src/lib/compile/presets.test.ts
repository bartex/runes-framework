import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IN_MEMORY_DATABASE, openDatabase, type RunesDatabase } from "@/lib/db/connection";
import { ensureSession } from "@/lib/db/session-store";
import { industrialPlantPreset } from "@/lib/presets/industrial-plant";
import { apply } from "@/lib/runes/engine";
import { COMPILE_PRESETS, findCompilePreset } from "./presets";

const SESSION = "66666666-6666-4666-8666-666666666666";
const FIXED_NOW = new Date("2026-12-16T09:00:00.000Z");

let database: RunesDatabase;

beforeEach(() => {
  database = openDatabase(IN_MEMORY_DATABASE);
  ensureSession(database, SESSION, industrialPlantPreset, FIXED_NOW);
});

afterEach(() => {
  database.close();
});

describe("compile presets", () => {
  it("offers exactly the four demo presets with unique ids", () => {
    const ids = COMPILE_PRESETS.map((preset) => preset.id);

    expect(ids).toEqual(["canvas-reflow", "shell-restyle", "work-orders-module", "moc-escalation"]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(COMPILE_PRESETS.every((preset) => preset.prompt.length > 20)).toBe(true);
  });

  it("verifies and applies presets 1 to 3 against the fresh seed graph", () => {
    let graph = industrialPlantPreset.graph;

    for (const presetId of ["canvas-reflow", "shell-restyle", "work-orders-module"]) {
      const preset = findCompilePreset(presetId);
      expect(preset).toBeDefined();
      if (preset === undefined) {
        continue;
      }

      const result = apply(graph, preset.diff, [], ["temperature", "vibration", "pressure"]);

      expect(result.ok).toBe(true);
      if (!result.ok) {
        continue;
      }

      graph = result.graph;
    }

    expect(graph.version).toBe(4);
    expect(graph.navigation.items.map((item) => item.id)).toContain("work_orders");
    expect(graph.surfaces.block_active_alarms?.emphasis).toBe("highlight");
    expect(graph.theme.density).toBe("compact");
  });

  it("verifies and applies the MOC preset on top of the work order module", () => {
    const workOrders = findCompilePreset("work-orders-module");
    const moc = findCompilePreset("moc-escalation");

    const first = apply(
      industrialPlantPreset.graph,
      workOrders?.diff,
      [],
      ["temperature", "vibration", "pressure"],
    );
    expect(first.ok).toBe(true);
    if (!first.ok || moc === undefined) {
      return;
    }

    const second = apply(first.graph, moc.diff, [], ["temperature", "vibration", "pressure"]);

    expect(second.ok).toBe(true);
    expect(second.ok && second.graph.actions.map((action) => action.id)).toContain("escalate_moc");
    expect(second.ok && second.graph.surfaces.block_moc_kpi?.emphasis).toBe("highlight");
  });
});
