import { describe, expect, it } from "vitest";
import { industrialPlantGraph, industrialPlantPreset } from "./industrial-plant";
import { workOrdersDiff } from "./industrial-plant-diffs";
import { validateGraph } from "@/lib/runes/integrity";
import { apply } from "@/lib/runes/engine";
import { findMissingRequired, validatePayload } from "@/lib/runes/records";
import { CRITICAL_TURBINE_ALARM_ID, TURBINE_T1_ID } from "./industrial-plant";

const FIXED_NOW = new Date("2026-12-15T10:00:00.000Z");
const TURBINE_TEMPERATURE_THRESHOLD = 580;

describe("industrial plant preset", () => {
  it("ships a graph that passes every integrity check, theme included", () => {
    expect(validateGraph(industrialPlantGraph)).toEqual([]);
    expect(validateGraph(applyGraphResult())).toEqual([]);
  });

  it("seeds records that match their entities", () => {
    const { records } = industrialPlantPreset.buildSeed(FIXED_NOW);

    for (const record of records) {
      const entity = industrialPlantGraph.entities.find((item) => item.id === record.entityId);
      expect(entity).toBeDefined();
      if (entity === undefined) {
        continue;
      }

      expect(validatePayload(entity, record.data)).toEqual([]);
      expect(findMissingRequired(entity, record.data)).toEqual([]);
    }
  });

  it("raises an open critical alarm on Turbine-T1", () => {
    const { records } = industrialPlantPreset.buildSeed(FIXED_NOW);
    const alarm = records.find((record) => record.id === CRITICAL_TURBINE_ALARM_ID);

    expect(alarm?.data).toMatchObject({
      asset_id: TURBINE_T1_ID,
      severity: "critical",
      status: "open",
    });
  });

  it("produces the same telemetry for the same reset time", () => {
    const first = industrialPlantPreset.buildSeed(FIXED_NOW).telemetry;
    const second = industrialPlantPreset.buildSeed(FIXED_NOW).telemetry;

    expect(first).toEqual(second);
    expect(first).toHaveLength(9 * 60);
  });

  it("shows the turbine temperature crossing its threshold at the end of the window", () => {
    const { telemetry } = industrialPlantPreset.buildSeed(FIXED_NOW);
    const turbineTemperature = telemetry.filter(
      (point) => point.assetId === TURBINE_T1_ID && point.metricKey === "temperature",
    );
    const firstPoint = turbineTemperature[0];
    const lastPoint = turbineTemperature[turbineTemperature.length - 1];

    expect(firstPoint.value).toBeLessThan(TURBINE_TEMPERATURE_THRESHOLD);
    expect(lastPoint.value).toBeGreaterThan(TURBINE_TEMPERATURE_THRESHOLD);
    expect(lastPoint.ts).toBe(FIXED_NOW.toISOString());
  });
});

function applyGraphResult() {
  const result = apply(industrialPlantGraph, workOrdersDiff);

  if (!result.ok) {
    throw new Error(JSON.stringify(result.verification.errors));
  }

  return result.graph;
}
