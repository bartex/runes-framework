import type { TelemetryPoint } from "@/lib/presets/telemetry";
import {
  RecordDataSchema,
  type RecordData,
  type Scalar,
  type StoredRecord,
} from "@/lib/runes/schema";
import type { RunesDatabase } from "./connection";

interface RecordRow {
  id: string;
  entity_id: string;
  data_json: string;
}

interface TelemetryRow {
  asset_id: string;
  metric_key: string;
  ts: string;
  value: number;
}

function toStoredRecord(row: RecordRow): StoredRecord {
  const rawData: unknown = JSON.parse(row.data_json);
  const data = RecordDataSchema.parse(rawData);

  return { id: row.id, entityId: row.entity_id, data };
}

export function listRecords(database: RunesDatabase, sessionId: string): StoredRecord[] {
  const statement = database.prepare<[string], RecordRow>(`
    SELECT id, entity_id, data_json
    FROM records
    WHERE session_id = ?
    ORDER BY entity_id, created_at, id
  `);
  const rows = statement.all(sessionId);

  return rows.map(toStoredRecord);
}

export function getRecord(
  database: RunesDatabase,
  sessionId: string,
  recordId: string,
): StoredRecord | undefined {
  const statement = database.prepare<[string, string], RecordRow>(`
    SELECT id, entity_id, data_json
    FROM records
    WHERE session_id = ?
      AND id = ?
  `);
  const row = statement.get(sessionId, recordId);

  if (row === undefined) {
    return undefined;
  }

  return toStoredRecord(row);
}

export function insertRecord(
  database: RunesDatabase,
  sessionId: string,
  record: StoredRecord,
  now: Date,
): void {
  const timestamp = now.toISOString();
  const statement = database.prepare(`
    INSERT INTO records (session_id, id, entity_id, data_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const dataJson = JSON.stringify(record.data);

  statement.run(sessionId, record.id, record.entityId, dataJson, timestamp, timestamp);
}

export function updateRecordData(
  database: RunesDatabase,
  sessionId: string,
  recordId: string,
  data: RecordData,
  now: Date,
): void {
  const statement = database.prepare(`
    UPDATE records
    SET data_json = ?,
        updated_at = ?
    WHERE session_id = ?
      AND id = ?
  `);
  const dataJson = JSON.stringify(data);

  statement.run(dataJson, now.toISOString(), sessionId, recordId);
}

export function insertTelemetry(
  database: RunesDatabase,
  sessionId: string,
  points: readonly TelemetryPoint[],
): void {
  const statement = database.prepare(`
    INSERT INTO telemetry_points (session_id, asset_id, metric_key, ts, value)
    VALUES (?, ?, ?, ?, ?)
  `);

  for (const point of points) {
    statement.run(sessionId, point.assetId, point.metricKey, point.ts, point.value);
  }
}

export function listTelemetry(database: RunesDatabase, sessionId: string): TelemetryPoint[] {
  const statement = database.prepare<[string], TelemetryRow>(`
    SELECT asset_id, metric_key, ts, value
    FROM telemetry_points
    WHERE session_id = ?
    ORDER BY metric_key, asset_id, ts
  `);
  const rows = statement.all(sessionId);

  return rows.map((row) => ({
    assetId: row.asset_id,
    metricKey: row.metric_key,
    ts: row.ts,
    value: row.value,
  }));
}

export function listMetricKeys(database: RunesDatabase, sessionId: string): string[] {
  const statement = database.prepare<[string], { metric_key: string }>(`
    SELECT DISTINCT metric_key
    FROM telemetry_points
    WHERE session_id = ?
    ORDER BY metric_key
  `);

  return statement.all(sessionId).map((row) => row.metric_key);
}

export function backfillFieldDefault(
  database: RunesDatabase,
  sessionId: string,
  entityId: string,
  fieldId: string,
  defaultValue: Scalar,
  now: Date,
): number {
  const statement = database.prepare<[string, string], RecordRow>(`
    SELECT id, entity_id, data_json
    FROM records
    WHERE session_id = ?
      AND entity_id = ?
  `);
  const rows = statement.all(sessionId, entityId);
  let updated = 0;

  for (const row of rows) {
    const rawData: unknown = JSON.parse(row.data_json);
    const data = RecordDataSchema.parse(rawData);

    if (data[fieldId] !== undefined) {
      continue;
    }

    data[fieldId] = defaultValue;
    updateRecordData(database, sessionId, row.id, data, now);
    updated += 1;
  }

  return updated;
}

export function pruneOrphanRecords(
  database: RunesDatabase,
  sessionId: string,
  entityIds: readonly string[],
): number {
  if (entityIds.length === 0) {
    return database.prepare("DELETE FROM records WHERE session_id = ?").run(sessionId).changes;
  }

  const placeholders = entityIds.map(() => "?").join(", ");
  const statement = database.prepare(
    `DELETE FROM records WHERE session_id = ? AND entity_id NOT IN (${placeholders})`,
  );

  return statement.run(sessionId, ...entityIds).changes;
}
