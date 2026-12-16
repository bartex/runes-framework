import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RecordEntityMismatchError } from "@/lib/runes/datasource";
import { MemoryDataSource } from "@/lib/runes/memory-datasource";
import { industrialPlantPreset } from "@/lib/presets/industrial-plant";
import type { RunesDataSource } from "@/lib/runes/datasource";
import { IN_MEMORY_DATABASE, openDatabase, type RunesDatabase } from "./connection";
import { insertRecord, insertTelemetry } from "./record-store";
import { ensureSession } from "./session-store";
import { SqliteDataSource } from "./sqlite-datasource";

const SESSION = "88888888-8888-4888-8888-888888888888";
const FIXED_NOW = new Date("2026-12-16T12:00:00.000Z");
const seed = industrialPlantPreset.buildSeed(FIXED_NOW);

let database: RunesDatabase;

function readAll(source: RunesDataSource) {
  return {
    records: source.listRecords(),
    assets: source.listRecords("asset"),
    one: source.getRecord("asset-t1"),
    missing: source.getRecord("nope"),
    telemetry: source.listTelemetry(),
    temperature: source.listTelemetry("temperature"),
    keys: source.listMetricKeys(),
  };
}

beforeEach(() => {
  database = openDatabase(IN_MEMORY_DATABASE);
  ensureSession(database, SESSION, industrialPlantPreset, FIXED_NOW);
});

afterEach(() => {
  database.close();
});

describe("SqliteDataSource parity with MemoryDataSource", () => {
  it("returns the same records, telemetry and metric keys as memory for the same seed", () => {
    const memory = new MemoryDataSource({ records: seed.records, telemetry: seed.telemetry });
    const sqlite = new SqliteDataSource(database, SESSION);

    expect(readAll(sqlite)).toEqual(readAll(memory));
  });

  it("upserts the same way as memory for new and existing records", () => {
    const memory = new MemoryDataSource({ records: seed.records });
    const sqlite = new SqliteDataSource(database, SESSION);
    const fresh = { id: "asset-new", entityId: "asset", data: { name: "Pump-P7" } };
    const changed = { id: "asset-t1", entityId: "asset", data: { name: "Turbine-T1b" } };

    for (const source of [memory, sqlite]) {
      source.upsertRecord(fresh);
      source.upsertRecord(changed);
    }

    expect(sqlite.listRecords()).toEqual(memory.listRecords());
    expect(sqlite.getRecord("asset-t1")?.data.name).toBe("Turbine-T1b");
    expect(sqlite.getRecord("asset-new")?.data.name).toBe("Pump-P7");
  });

  it("is isolated per session", () => {
    const other = "99999999-9999-4999-8999-999999999999";
    ensureSession(database, other, industrialPlantPreset, FIXED_NOW);
    const first = new SqliteDataSource(database, SESSION);
    const second = new SqliteDataSource(database, other);

    first.upsertRecord({ id: "asset-only-first", entityId: "asset", data: { name: "Only A" } });

    expect(first.getRecord("asset-only-first")).toBeDefined();
    expect(second.getRecord("asset-only-first")).toBeUndefined();
  });

  it("reads raw rows inserted through the record store", () => {
    const sqlite = new SqliteDataSource(database, SESSION);

    insertRecord(
      database,
      SESSION,
      { id: "alarm-extra", entityId: "alarm", data: { title: "Extra" } },
      FIXED_NOW,
    );
    insertTelemetry(database, SESSION, [
      { assetId: "asset-t1", metricKey: "torque", ts: FIXED_NOW.toISOString(), value: 12 },
    ]);

    expect(sqlite.listRecords("alarm").map((record) => record.id)).toContain("alarm-extra");
    expect(sqlite.listMetricKeys()).toContain("torque");
  });
});

describe("upsert entity mismatch", () => {
  it("both data sources refuse to move a record id to another entity", () => {
    const memory = new MemoryDataSource({ records: seed.records });
    const sqlite = new SqliteDataSource(database, SESSION);
    const mismatch = { id: "asset-t1", entityId: "alarm", data: { title: "Clash" } };

    expect(() => memory.upsertRecord(mismatch)).toThrow(RecordEntityMismatchError);
    expect(() => sqlite.upsertRecord(mismatch)).toThrow(RecordEntityMismatchError);
    expect(memory.getRecord("asset-t1")?.entityId).toBe("asset");
    expect(sqlite.getRecord("asset-t1")?.entityId).toBe("asset");
  });
});
