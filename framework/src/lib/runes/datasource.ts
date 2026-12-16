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
