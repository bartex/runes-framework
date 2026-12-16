import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { RunesDatabase } from "@/lib/db/connection";
import { insertTelemetry } from "@/lib/db/record-store";
import { ensureSession, getCurrentVersion } from "@/lib/db/session-store";
import { SqliteDataSource } from "@/lib/db/sqlite-datasource";
import { industrialPlantPreset } from "@/lib/presets/industrial-plant";
import { evaluateWriteGuards } from "@/lib/runes/engine";
import { findEntity } from "@/lib/runes/integrity";
import {
  applyDefaults,
  findMissingRequired,
  findReferenceProblems,
  findUniquenessProblems,
  validatePayload,
  type FieldProblem,
} from "@/lib/runes/records";
import { IdSchema, RecordDataSchema, type RecordData, type StoredRecord } from "@/lib/runes/schema";
import type { TelemetryPoint } from "@/lib/runes/datasource";
import { fail, succeed, type ServiceResult } from "./result";

const ACTIVE_PRESET = industrialPlantPreset;

const MAX_INGEST_RECORDS = 200;
const MAX_INGEST_TELEMETRY_POINTS = 2000;
const RECORD_ID_SUFFIX_LENGTH = 8;

const HTTP_BAD_REQUEST = 400;
const HTTP_UNPROCESSABLE = 422;

const IngestRecordSchema = z.strictObject({
  id: z.string().min(1).max(128).optional(),
  entityId: IdSchema,
  data: RecordDataSchema,
});

const IngestTelemetrySchema = z.strictObject({
  assetId: z.string().trim().min(1).max(128),
  metricKey: IdSchema,
  ts: z
    .string()
    .min(1)
    .max(64)
    .refine((value) => !Number.isNaN(Date.parse(value)), "ts must be a date")
    .transform((value) => new Date(value).toISOString()),
  value: z.number().finite(),
});

export const IngestRequestSchema = z.strictObject({
  records: z.array(IngestRecordSchema).max(MAX_INGEST_RECORDS).optional(),
  telemetry: z.array(IngestTelemetrySchema).max(MAX_INGEST_TELEMETRY_POINTS).optional(),
});

export interface IngestResponse {
  records: {
    added: number;
    updated: number;
    total: number;
  };
  telemetry: {
    added: number;
    total: number;
  };
  metrics: string[];
}

interface PreparedRecord {
  record: StoredRecord;
  exists: boolean;
}

function newRecordId(entityId: string): string {
  const suffix = randomUUID().slice(0, RECORD_ID_SUFFIX_LENGTH);

  return `${entityId}-${suffix}`;
}

function prepareRecords(
  graph: ReturnType<typeof getCurrentVersion>["graph"],
  dataSource: SqliteDataSource,
  input: z.infer<typeof IngestRecordSchema>[],
): ServiceResult<PreparedRecord[]> {
  const prepared: PreparedRecord[] = [];
  const problems: Array<{ field: string; message: string }> = [];
  const batchIds = new Map<string, number>();
  let workingRecords: StoredRecord[] = dataSource.listRecords();

  for (const [index, item] of input.entries()) {
    if (item.id !== undefined) {
      const previousIndex = batchIds.get(item.id);

      if (previousIndex !== undefined) {
        const message = `Record "${item.id}" appears twice in this batch (records[${previousIndex}] and records[${index}])`;
        return fail(HTTP_UNPROCESSABLE, "duplicate_record_id", message, {
          field: `records[${index}].id`,
          previousIndex,
        });
      }

      batchIds.set(item.id, index);
    }

    const entity = findEntity(graph, item.entityId);

    if (entity === undefined) {
      problems.push({
        field: `records[${index}].entityId`,
        message: `Entity "${item.entityId}" is not in the graph`,
      });
      continue;
    }

    const payloadProblems: FieldProblem[] = validatePayload(entity, item.data);
    if (payloadProblems.length > 0) {
      for (const problem of payloadProblems) {
        problems.push({
          field: `records[${index}].data.${problem.field}`,
          message: problem.message,
        });
      }
      continue;
    }

    const data: RecordData = applyDefaults(entity, item.data);
    const missing = findMissingRequired(entity, data);
    if (missing.length > 0) {
      for (const problem of missing) {
        problems.push({
          field: `records[${index}].data.${problem.field}`,
          message: problem.message,
        });
      }
      continue;
    }

    const existing = item.id === undefined ? undefined : dataSource.getRecord(item.id);
    if (existing !== undefined && existing.entityId !== entity.id) {
      problems.push({
        field: `records[${index}].id`,
        message: `Record "${item.id}" belongs to entity "${existing.entityId}"`,
      });
      continue;
    }

    const referenceProblems = findReferenceProblems(graph, entity, data, workingRecords);
    const uniquenessProblems = findUniquenessProblems(
      graph,
      entity,
      data,
      workingRecords,
      existing?.id,
    );
    const recordProblems = [...referenceProblems, ...uniquenessProblems];

    if (recordProblems.length > 0) {
      for (const problem of recordProblems) {
        problems.push({
          field: `records[${index}].data.${problem.field}`,
          message: problem.message,
        });
      }
      continue;
    }

    const guards = evaluateWriteGuards(graph, {
      entityId: entity.id,
      current: existing?.data ?? null,
      payload: data,
    });

    if (!guards.ok) {
      for (const violation of guards.violations) {
        problems.push({
          field: `records[${index}].data.${violation.field}`,
          message: violation.message,
        });
      }
      continue;
    }

    const record: StoredRecord = {
      id: item.id ?? newRecordId(entity.id),
      entityId: entity.id,
      data: guards.nextState,
    };

    prepared.push({ record, exists: existing !== undefined });
    workingRecords = [...workingRecords.filter((entry) => entry.id !== record.id), record];
  }

  if (problems.length > 0) {
    const message = "Some records do not match the graph";
    return fail(HTTP_UNPROCESSABLE, "invalid_records", message, problems);
  }

  return succeed(prepared);
}

export function ingestData(
  database: RunesDatabase,
  sessionId: string,
  body: unknown,
): ServiceResult<IngestResponse> {
  const parsed = IngestRequestSchema.safeParse(body);

  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    }));
    return fail(HTTP_BAD_REQUEST, "invalid_request", "Request body is invalid", issues);
  }

  const recordInputs = parsed.data.records ?? [];
  const telemetryInputs = parsed.data.telemetry ?? [];

  if (recordInputs.length === 0 && telemetryInputs.length === 0) {
    return fail(HTTP_BAD_REQUEST, "empty_ingest", "Send at least one record or telemetry point");
  }

  ensureSession(database, sessionId, ACTIVE_PRESET);
  const graph = getCurrentVersion(database, sessionId).graph;
  const dataSource = new SqliteDataSource(database, sessionId);

  const prepared = prepareRecords(graph, dataSource, recordInputs);
  if (!prepared.ok) {
    return prepared;
  }

  const points: TelemetryPoint[] = telemetryInputs.map((point) => ({
    assetId: point.assetId,
    metricKey: point.metricKey,
    ts: point.ts,
    value: point.value,
  }));

  const write = database.transaction(() => {
    for (const item of prepared.data) {
      dataSource.upsertRecord(item.record);
    }

    if (points.length > 0) {
      insertTelemetry(database, sessionId, points);
    }
  });

  write();

  const added = prepared.data.filter((item) => !item.exists).length;

  return succeed({
    records: {
      added,
      updated: prepared.data.length - added,
      total: dataSource.listRecords().length,
    },
    telemetry: {
      added: points.length,
      total: dataSource.listTelemetry().length,
    },
    metrics: dataSource.listMetricKeys(),
  });
}
