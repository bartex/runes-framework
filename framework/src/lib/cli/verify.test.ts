import { describe, expect, it } from "vitest";
import { industrialPlantGraph } from "@/lib/presets/industrial-plant";
import { workOrdersDiff } from "@/lib/presets/industrial-plant-diffs";
import { isBatchInput, runCli, runCliBatch } from "./verify";

describe("verify cli", () => {
  it("verifies and applies a diff, returning the next graph", () => {
    const result = runCli({ graph: industrialPlantGraph, diff: workOrdersDiff });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.applied.version).toBe(2);
    expect(result.applied.graph.entities.map((entity) => entity.id)).toContain("work_order");
    expect(result.verification.checks.every((check) => check.status === "passed")).toBe(true);
  });

  it("returns the verify diagnosis when the diff is rejected", () => {
    const result = runCli({
      graph: industrialPlantGraph,
      diff: { summary: "bad", ops: [{ op: "remove_dashboard_block", blockId: "nope" }] },
    });

    expect(result.ok).toBe(false);
    expect(result.verification?.errors[0].code).toBe("block_missing");
  });

  it("rejects an invalid graph before touching the diff", () => {
    const result = runCli({ graph: { id: "x" }, diff: workOrdersDiff });

    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error.code).toBe("invalid_graph");
  });

  it("rejects malformed records and metrics", () => {
    const badRecords = runCli({ graph: industrialPlantGraph, diff: workOrdersDiff, records: [{}] });
    const badMetrics = runCli({ graph: industrialPlantGraph, diff: workOrdersDiff, metrics: [1] });

    expect(badRecords.ok ? "" : badRecords.error.code).toBe("invalid_records");
    expect(badMetrics.ok ? "" : badMetrics.error.code).toBe("invalid_metrics");
  });

  it("uses known metrics to reject blocks that read data the session lacks", () => {
    const diff = {
      summary: "Torque trend",
      ops: [
        {
          op: "add_dashboard_block",
          block: {
            id: "torque_trend",
            type: "timeseries",
            title: "Torque",
            metricKey: "torque",
            position: { x: 0, y: 9, w: 4, h: 3 },
          },
        },
      ],
    };
    const result = runCli({
      graph: industrialPlantGraph,
      diff,
      metrics: ["temperature", "vibration", "pressure"],
    });

    expect(result.ok).toBe(false);
    expect(result.verification?.errors[0].code).toBe("block_metric_unknown");
  });

  it("treats arrays as batches and single objects as one run", () => {
    const valid = { graph: industrialPlantGraph, diff: workOrdersDiff };
    const invalid = { graph: industrialPlantGraph, diff: { summary: "x", ops: [] } };

    expect(isBatchInput([valid])).toBe(true);
    expect(isBatchInput(valid)).toBe(false);

    const results = runCliBatch([valid, invalid]);

    expect(results).toHaveLength(2);
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(false);
    expect(runCli(valid).ok).toBe(true);
  });

  it("rejects a non-object input instead of throwing", () => {
    const result = runCli(null as never);

    expect(result.ok ? "" : result.error.code).toBe("invalid_input");
    expect(runCliBatch([null])[0].ok).toBe(false);
  });
});
