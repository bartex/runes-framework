import { RecordEntityMismatchError, type RunesDataSource, type TelemetryPoint } from "./datasource";
import type { StoredRecord } from "./schema";

export interface MemoryDataSourceSeed {
  records?: readonly StoredRecord[];
  telemetry?: readonly TelemetryPoint[];
}

function cloneRecord(record: StoredRecord): StoredRecord {
  return { id: record.id, entityId: record.entityId, data: { ...record.data } };
}

function clonePoint(point: TelemetryPoint): TelemetryPoint {
  return { assetId: point.assetId, metricKey: point.metricKey, ts: point.ts, value: point.value };
}

function compareRecords(first: StoredRecord, second: StoredRecord): number {
  return first.entityId.localeCompare(second.entityId) || first.id.localeCompare(second.id);
}

function comparePoints(first: TelemetryPoint, second: TelemetryPoint): number {
  return (
    first.metricKey.localeCompare(second.metricKey) ||
    first.assetId.localeCompare(second.assetId) ||
    first.ts.localeCompare(second.ts)
  );
}

export class MemoryDataSource implements RunesDataSource {
  private readonly records = new Map<string, StoredRecord>();
  private telemetry: TelemetryPoint[] = [];

  constructor(seed: MemoryDataSourceSeed = {}) {
    for (const record of seed.records ?? []) {
      this.records.set(record.id, cloneRecord(record));
    }

    this.telemetry = (seed.telemetry ?? []).map(clonePoint);
  }

  listRecords(entityId?: string): StoredRecord[] {
    const records = [...this.records.values()].filter(
      (record) => entityId === undefined || record.entityId === entityId,
    );

    return records.sort(compareRecords).map(cloneRecord);
  }

  getRecord(id: string): StoredRecord | undefined {
    const record = this.records.get(id);

    return record === undefined ? undefined : cloneRecord(record);
  }

  upsertRecord(record: StoredRecord): void {
    const existing = this.records.get(record.id);

    if (existing !== undefined && existing.entityId !== record.entityId) {
      throw new RecordEntityMismatchError(record.id, existing.entityId, record.entityId);
    }

    this.records.set(record.id, cloneRecord(record));
  }

  listTelemetry(metricKey?: string): TelemetryPoint[] {
    const points = this.telemetry.filter(
      (point) => metricKey === undefined || point.metricKey === metricKey,
    );

    return points.sort(comparePoints).map(clonePoint);
  }

  listMetricKeys(): string[] {
    const keys = new Set(this.telemetry.map((point) => point.metricKey));

    return [...keys].sort();
  }
}
