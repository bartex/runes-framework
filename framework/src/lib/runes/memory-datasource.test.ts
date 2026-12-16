import { describe, expect, it } from "vitest";
import type { StoredRecord } from "./schema";
import { MemoryDataSource } from "./memory-datasource";

const records: StoredRecord[] = [
  { id: "asset-t1", entityId: "asset", data: { name: "Turbine-T1", status: "running" } },
  { id: "alarm-1", entityId: "alarm", data: { title: "Hot", status: "open" } },
];

describe("MemoryDataSource", () => {
  it("lists seeded records sorted by entity and id, with an entity filter", () => {
    const source = new MemoryDataSource({ records });

    expect(source.listRecords().map((record) => record.id)).toEqual(["alarm-1", "asset-t1"]);
    expect(source.listRecords("asset").map((record) => record.id)).toEqual(["asset-t1"]);
    expect(source.listRecords("missing")).toEqual([]);
  });

  it("returns a copy so callers cannot mutate stored data", () => {
    const source = new MemoryDataSource({ records });
    const record = source.getRecord("asset-t1");

    expect(record).toBeDefined();
    if (record === undefined) {
      return;
    }

    record.data.name = "Mutated";
    source.listRecords()[0].data.status = "closed";

    expect(source.getRecord("asset-t1")?.data.name).toBe("Turbine-T1");
    expect(source.getRecord("alarm-1")?.data.status).toBe("open");
  });

  it("upserts records and keeps the seed intact", () => {
    const source = new MemoryDataSource({ records });

    source.upsertRecord({ id: "asset-t2", entityId: "asset", data: { name: "Turbine-T2" } });
    source.upsertRecord({ id: "asset-t1", entityId: "asset", data: { name: "Turbine-T1b" } });

    expect(source.listRecords("asset").map((record) => record.id)).toEqual([
      "asset-t1",
      "asset-t2",
    ]);
    expect(source.getRecord("asset-t1")?.data.name).toBe("Turbine-T1b");
    expect(records[0].data.name).toBe("Turbine-T1");
  });

  it("filters telemetry by metric and lists sorted metric keys", () => {
    const source = new MemoryDataSource({
      telemetry: [
        { assetId: "asset-t1", metricKey: "vibration", ts: "2026-12-16T12:00:00.000Z", value: 4.2 },
        {
          assetId: "asset-t1",
          metricKey: "temperature",
          ts: "2026-12-16T12:00:00.000Z",
          value: 540,
        },
        {
          assetId: "asset-t1",
          metricKey: "temperature",
          ts: "2026-12-16T11:59:00.000Z",
          value: 539,
        },
      ],
    });

    expect(source.listMetricKeys()).toEqual(["temperature", "vibration"]);
    expect(source.listTelemetry("temperature").map((point) => point.value)).toEqual([539, 540]);
    expect(source.listTelemetry()).toHaveLength(3);
    expect(source.listTelemetry("missing")).toEqual([]);
  });

  it("starts empty when no seed is given", () => {
    const source = new MemoryDataSource();

    expect(source.listRecords()).toEqual([]);
    expect(source.listTelemetry()).toEqual([]);
    expect(source.listMetricKeys()).toEqual([]);
    expect(source.getRecord("x")).toBeUndefined();
  });
});
