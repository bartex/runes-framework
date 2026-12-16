import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compileDiff } from "@/lib/compile/compile-service";
import { applyGraphDiff } from "./runtime-service";
import { workOrdersDiff } from "@/lib/presets/industrial-plant-diffs";
import { IN_MEMORY_DATABASE, openDatabase, type RunesDatabase } from "@/lib/db/connection";
import { listRecords, listTelemetry } from "@/lib/db/record-store";
import type { ServiceResult } from "./result";
import { ingestData } from "./ingest-service";

const SESSION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ENV_KEYS = ["FIREWORKS_API_KEY", "RUNES_MODEL_API_KEY", "RUNES_MODEL_BASE_URL"] as const;
const NOW = "2026-12-16T12:00:00.000Z";

let database: RunesDatabase;
let savedEnv: Record<string, string | undefined>;

function unwrap<T>(result: ServiceResult<T>): T {
  if (!result.ok) {
    throw new Error(`${result.error.code}: ${result.error.message}`);
  }

  return result.data;
}

function errorOf<T>(result: ServiceResult<T>): { status: number; code: string; details?: unknown } {
  if (result.ok) {
    throw new Error("expected the call to fail");
  }

  return { status: result.error.status, code: result.error.code, details: result.error.details };
}

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }

  database = openDatabase(IN_MEMORY_DATABASE);
});

afterEach(() => {
  database.close();

  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("ingest records and telemetry", () => {
  it("upserts records that match the graph and fills defaults", () => {
    const response = unwrap(
      ingestData(database, SESSION, {
        records: [
          { id: "asset-p7", entityId: "asset", data: { name: "Pump-P7", kind: "compressor" } },
          { entityId: "asset", data: { name: "Pump-P8", kind: "compressor" } },
        ],
      }),
    );

    const stored = listRecords(database, SESSION).filter((record) => record.entityId === "asset");

    expect(response.records.added).toBe(2);
    expect(response.records.updated).toBe(0);
    expect(response.records.total).toBe(8);
    expect(stored.find((record) => record.id === "asset-p7")?.data).toMatchObject({
      status: "running",
      load_pct: 80,
    });
    expect(
      stored.some((record) => record.id.startsWith("asset-") && record.data.name === "Pump-P8"),
    ).toBe(true);
  });

  it("updates an existing record in place", () => {
    const response = unwrap(
      ingestData(database, SESSION, {
        records: [
          { id: "asset-t1", entityId: "asset", data: { name: "Turbine-T1", kind: "turbine" } },
        ],
      }),
    );

    expect(response.records.updated).toBe(1);
    expect(response.records.added).toBe(0);
    expect(
      listRecords(database, SESSION).filter((record) => record.id === "asset-t1"),
    ).toHaveLength(1);
  });

  it("makes a new metric visible to compile and metrics_live right away", async () => {
    const response = unwrap(
      ingestData(database, SESSION, {
        telemetry: [
          { assetId: "asset-t1", metricKey: "torque", ts: "2026-12-16T11:59:00.000Z", value: 11.5 },
          { assetId: "asset-t1", metricKey: "torque", ts: NOW, value: 14.25 },
        ],
      }),
    );

    const result = unwrap(
      await compileDiff(database, SESSION, {
        prompt: "Add a torque chart",
        presetId: "canvas-reflow",
        modelSlot: "slm",
      }),
    );

    expect(response.telemetry.added).toBe(2);
    expect(response.metrics).toContain("torque");
    expect(
      listTelemetry(database, SESSION).filter((point) => point.metricKey === "torque"),
    ).toHaveLength(2);
    expect(result.snapshot.text).toContain(
      "- torque: latest=14.3 on Turbine-T1, 1 assets, not on the dashboard",
    );
  });

  it("rejects an unknown entity, bad field types and missing required fields", () => {
    const unknownEntity = ingestData(database, SESSION, {
      records: [{ entityId: "ticket", data: { title: "x" } }],
    });
    const badType = ingestData(database, SESSION, {
      records: [{ entityId: "asset", data: { name: "X", kind: "reactor" } }],
    });
    const missing = ingestData(database, SESSION, {
      records: [{ entityId: "asset", data: { name: "No kind" } }],
    });

    expect(errorOf(unknownEntity)).toMatchObject({ status: 422, code: "invalid_records" });
    expect(errorOf(badType)).toMatchObject({ status: 422, code: "invalid_records" });
    expect(errorOf(missing)).toMatchObject({ status: 422, code: "invalid_records" });
    expect(listRecords(database, SESSION)).toHaveLength(6);
  });

  it("does not write anything when one record in the batch is invalid", () => {
    const result = ingestData(database, SESSION, {
      records: [
        { id: "asset-ok", entityId: "asset", data: { name: "Fine", kind: "compressor" } },
        { entityId: "asset", data: { name: "Bad" } },
      ],
      telemetry: [{ assetId: "asset-t1", metricKey: "torque", ts: NOW, value: 1 }],
    });

    expect(errorOf(result)).toMatchObject({ status: 422, code: "invalid_records" });
    expect(listRecords(database, SESSION)).toHaveLength(6);
    expect(listTelemetry(database, SESSION).some((point) => point.metricKey === "torque")).toBe(
      false,
    );
  });

  it("rejects a record id that belongs to another entity", () => {
    const result = ingestData(database, SESSION, {
      records: [
        {
          id: "asset-t1",
          entityId: "alarm",
          data: {
            title: "Clash",
            asset_id: "asset-t1",
            severity: "info",
            metric_key: "temperature",
            value: 1,
            threshold: 2,
            raised_at: NOW,
          },
        },
      ],
    });

    expect(errorOf(result)).toMatchObject({ status: 422, code: "invalid_records" });
  });

  it("validates the request shape and limits", () => {
    const empty = ingestData(database, SESSION, {});
    const badTelemetry = ingestData(database, SESSION, {
      telemetry: [{ assetId: "asset-t1", metricKey: "torque", ts: "not a date", value: 1 }],
    });
    const tooMany = ingestData(database, SESSION, {
      records: Array.from({ length: 201 }, (_, index) => ({
        entityId: "asset",
        data: { name: `Pump-${index}`, kind: "compressor" },
      })),
    });
    const tooMuchTelemetry = ingestData(database, SESSION, {
      telemetry: Array.from({ length: 2001 }, () => ({
        assetId: "asset-t1",
        metricKey: "torque",
        ts: NOW,
        value: 1,
      })),
    });
    const extraKey = ingestData(database, SESSION, { rows: [] });

    expect(errorOf(empty)).toMatchObject({ status: 400, code: "empty_ingest" });
    expect(errorOf(badTelemetry)).toMatchObject({ status: 400, code: "invalid_request" });
    expect(errorOf(tooMany)).toMatchObject({ status: 400, code: "invalid_request" });
    expect(errorOf(tooMuchTelemetry)).toMatchObject({ status: 400, code: "invalid_request" });
    expect(errorOf(extraKey)).toMatchObject({ status: 400, code: "invalid_request" });
  });
});

describe("ingest safety", () => {
  it("rejects a record whose reference points at nothing", () => {
    const result = ingestData(database, SESSION, {
      records: [
        {
          entityId: "alarm",
          data: {
            title: "Ghost",
            asset_id: "asset-nope",
            severity: "info",
            metric_key: "temperature",
            value: 1,
            threshold: 2,
            raised_at: NOW,
          },
        },
      ],
    });

    expect(errorOf(result)).toMatchObject({ status: 422, code: "invalid_records" });
    expect(listRecords(database, SESSION)).toHaveLength(6);
  });

  it("accepts a reference to a record created earlier in the same batch", () => {
    const response = unwrap(
      ingestData(database, SESSION, {
        records: [
          { id: "asset-p9", entityId: "asset", data: { name: "Pump-P9", kind: "compressor" } },
          {
            entityId: "alarm",
            data: {
              title: "Pump low flow",
              asset_id: "asset-p9",
              severity: "info",
              metric_key: "pressure",
              value: 1,
              threshold: 2,
              raised_at: NOW,
            },
          },
        ],
      }),
    );

    expect(response.records.added).toBe(2);
  });

  it("rejects a duplicate id inside one batch without writing anything", () => {
    const result = ingestData(database, SESSION, {
      records: [
        { id: "asset-dup", entityId: "asset", data: { name: "One", kind: "compressor" } },
        { id: "asset-dup", entityId: "asset", data: { name: "Two", kind: "compressor" } },
      ],
    });

    expect(errorOf(result)).toMatchObject({ status: 422, code: "duplicate_record_id" });
    expect(listRecords(database, SESSION).some((record) => record.id === "asset-dup")).toBe(false);
  });

  it("enforces backend guards on ingest", () => {
    unwrap(applyGraphDiff(database, SESSION, { diff: workOrdersDiff, expectedVersion: 1 }));

    const closed = ingestData(database, SESSION, {
      records: [
        {
          entityId: "work_order",
          data: { title: "Skip the guard", alarm_id: "alarm-0001", status: "closed" },
        },
      ],
    });
    const open = ingestData(database, SESSION, {
      records: [{ entityId: "work_order", data: { title: "Open order", alarm_id: "alarm-0001" } }],
    });

    expect(errorOf(closed)).toMatchObject({ status: 422, code: "invalid_records" });
    expect(unwrap(open).records.added).toBe(1);
  });

  it("enforces one_to_one uniqueness on ingest", () => {
    const diff = {
      summary: "One badge per alarm",
      ops: [
        {
          op: "add_entity",
          entity: {
            id: "badge",
            label: "Badge",
            fields: [
              { id: "label", label: "Label", type: "string", required: true },
              { id: "alarm_id", label: "Alarm", type: "reference", required: true },
            ],
          },
        },
        {
          op: "add_relation",
          relation: {
            id: "badge_alarm",
            fromEntity: "badge",
            fromField: "alarm_id",
            toEntity: "alarm",
            cardinality: "one_to_one",
            label: "marks",
          },
        },
        {
          op: "add_dashboard_block",
          block: {
            id: "badges",
            type: "entity_table",
            title: "Badges",
            entityId: "badge",
            position: { x: 0, y: 9, w: 6, h: 3 },
            config: {},
          },
        },
      ],
    };
    unwrap(applyGraphDiff(database, SESSION, { diff }));

    const first = ingestData(database, SESSION, {
      records: [{ entityId: "badge", data: { label: "A", alarm_id: "alarm-0001" } }],
    });
    const second = ingestData(database, SESSION, {
      records: [{ entityId: "badge", data: { label: "B", alarm_id: "alarm-0001" } }],
    });

    expect(unwrap(first).records.added).toBe(1);
    expect(errorOf(second)).toMatchObject({ status: 422, code: "invalid_records" });
  });

  it("normalizes telemetry timestamps to ISO and trims asset ids", () => {
    unwrap(
      ingestData(database, SESSION, {
        telemetry: [
          {
            assetId: "  asset-t1  ",
            metricKey: "torque",
            ts: "2026-12-16T13:00:00+01:00",
            value: 9,
          },
        ],
      }),
    );

    const point = listTelemetry(database, SESSION).find((entry) => entry.metricKey === "torque");

    expect(point?.assetId).toBe("asset-t1");
    expect(point?.ts).toBe("2026-12-16T12:00:00.000Z");
  });

  it("rejects a blank asset id", () => {
    const result = ingestData(database, SESSION, {
      telemetry: [{ assetId: "   ", metricKey: "torque", ts: NOW, value: 1 }],
    });

    expect(errorOf(result)).toMatchObject({ status: 400, code: "invalid_request" });
  });
});
