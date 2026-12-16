import type { StoredRecord } from "./schema";

export interface TelemetryPoint {
  assetId: string;
  metricKey: string;
  ts: string;
  value: number;
}

export interface RunesDataSource {
  listRecords(entityId?: string): StoredRecord[];
  getRecord(id: string): StoredRecord | undefined;
  upsertRecord(record: StoredRecord): void;
  listTelemetry(metricKey?: string): TelemetryPoint[];
  listMetricKeys(): string[];
}

export class RecordEntityMismatchError extends Error {
  constructor(recordId: string, existingEntityId: string, nextEntityId: string) {
    super(`Record "${recordId}" belongs to entity "${existingEntityId}", not "${nextEntityId}"`);
    this.name = "RecordEntityMismatchError";
  }
}
