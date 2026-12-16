import {
  RecordEntityMismatchError,
  type RunesDataSource,
  type TelemetryPoint,
} from "@/lib/runes/datasource";
import type { StoredRecord } from "@/lib/runes/schema";
import type { RunesDatabase } from "./connection";
import {
  getRecord,
  insertRecord,
  listMetricKeys,
  listRecords,
  listTelemetry,
  updateRecordData,
} from "./record-store";

export class SqliteDataSource implements RunesDataSource {
  private readonly clock: () => Date;

  constructor(
    private readonly database: RunesDatabase,
    private readonly sessionId: string,
    clock: () => Date = () => new Date(),
  ) {
    this.clock = clock;
  }

  listRecords(entityId?: string): StoredRecord[] {
    const records = listRecords(this.database, this.sessionId);

    if (entityId === undefined) {
      return records;
    }

    return records.filter((record) => record.entityId === entityId);
  }

  getRecord(id: string): StoredRecord | undefined {
    return getRecord(this.database, this.sessionId, id);
  }

  upsertRecord(record: StoredRecord): void {
    const existing = getRecord(this.database, this.sessionId, record.id);
    const now = this.clock();

    if (existing === undefined) {
      insertRecord(this.database, this.sessionId, record, now);
      return;
    }

    if (existing.entityId !== record.entityId) {
      throw new RecordEntityMismatchError(record.id, existing.entityId, record.entityId);
    }

    updateRecordData(this.database, this.sessionId, record.id, record.data, now);
  }

  listTelemetry(metricKey?: string): TelemetryPoint[] {
    const points = listTelemetry(this.database, this.sessionId);

    if (metricKey === undefined) {
      return points;
    }

    return points.filter((point) => point.metricKey === metricKey);
  }

  listMetricKeys(): string[] {
    return listMetricKeys(this.database, this.sessionId);
  }
}
