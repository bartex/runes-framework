import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { RunesDatabase } from "@/lib/db/connection";
import { backfillFieldDefault, pruneOrphanRecords } from "@/lib/db/record-store";
import { SqliteDataSource } from "@/lib/db/sqlite-datasource";
import {
  appendGraphVersion,
  ensureSession,
  getCurrentVersion,
  getHistory,
  loadSessionState,
  resetSession,
  truncateGraphVersionsAfter,
  VersionConflictError,
  type SessionState,
} from "@/lib/db/session-store";
import { industrialPlantPreset } from "@/lib/presets/industrial-plant";
import { resolveModelRouterConfig, type HostingMode } from "@/lib/compile/model-router";
import { resolveSttConfig, STT_MODEL } from "@/lib/server/transcribe-service";
import { redactEndpoint } from "@/lib/ui/runes-bar";
import {
  apply,
  evaluateWriteGuards,
  rollback,
  verify,
  type VerifyResult,
} from "@/lib/runes/engine";
import { findAction, findEntity } from "@/lib/runes/integrity";
import {
  applyDefaults,
  findMissingRequired,
  findReferenceProblems,
  findUniquenessProblems,
  validatePayload,
} from "@/lib/runes/records";
import {
  RecordDataSchema,
  type AppGraph,
  type EntityDef,
  type RecordData,
  type StoredRecord,
} from "@/lib/runes/schema";
import { fail, succeed, type ServiceResult } from "./result";

const ACTIVE_PRESET = industrialPlantPreset;

const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

export const MAX_STORED_PROMPT_LENGTH = 2000;

const DiffRequestSchema = z.strictObject({
  diff: z.unknown(),
  expectedVersion: z.number().int().min(1).optional(),
  prompt: z.string().optional(),
});

export function normalizeStoredPrompt(prompt: string | undefined): string | null {
  if (prompt === undefined) {
    return null;
  }

  const trimmed = prompt.trim().slice(0, MAX_STORED_PROMPT_LENGTH).trim();

  if (trimmed.length === 0) {
    return null;
  }

  return trimmed;
}

const RollbackRequestSchema = z.strictObject({
  targetVersion: z.number().int().min(1),
  expectedVersion: z.number().int().min(1).optional(),
});

const CreateRecordRequestSchema = z.strictObject({
  data: RecordDataSchema,
});

const RunActionRequestSchema = z.strictObject({
  recordId: z.string().min(1).max(128).optional(),
  payload: RecordDataSchema.default({}),
});

export interface RuntimeInfo {
  liveInference: boolean;
  hostingMode: HostingMode;
  endpoint: string;
  sttConfigured: boolean;
  sttModel: string | null;
  sttEndpoint: string | null;
  models: {
    slm: string;
    base: string;
    frontier: string;
  };
}

export interface SessionResponse extends SessionState {
  runtime: RuntimeInfo;
}

export interface VerifyResponse {
  version: number;
  verification: VerifyResult;
}

export interface ApplyResponse {
  graph: AppGraph;
  verification: VerifyResult;
}

export interface RollbackResponse {
  graph: AppGraph;
  targetVersion: number;
  newVersion: number;
}

export interface ActionResponse {
  actionId: string;
  record: StoredRecord;
}

function parseRequest<T>(schema: z.ZodType<T>, body: unknown): ServiceResult<T> {
  const parsed = schema.safeParse(body);

  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    }));
    return fail(HTTP_BAD_REQUEST, "invalid_request", "Request body is invalid", issues);
  }

  return succeed(parsed.data);
}

function conflict(currentVersion: number): ServiceResult<never> {
  const message = `Graph moved to version ${currentVersion}; reload and retry`;
  return fail(HTTP_CONFLICT, "version_conflict", message, { currentVersion });
}

function checkRecordState(
  graph: AppGraph,
  entity: EntityDef,
  data: RecordData,
  records: readonly StoredRecord[],
  currentRecordId?: string,
): ServiceResult<RecordData> {
  const missing = findMissingRequired(entity, data);

  if (missing.length > 0) {
    return fail(
      HTTP_UNPROCESSABLE,
      "missing_required_fields",
      "Required fields are missing",
      missing,
    );
  }

  const referenceProblems = findReferenceProblems(graph, entity, data, records);
  if (referenceProblems.length > 0) {
    const message = "A reference points to a record that does not exist";
    return fail(HTTP_UNPROCESSABLE, "invalid_reference", message, referenceProblems);
  }

  const uniquenessProblems = findUniquenessProblems(graph, entity, data, records, currentRecordId);
  if (uniquenessProblems.length > 0) {
    const message = "A one to one reference is already taken";
    return fail(HTTP_UNPROCESSABLE, "duplicate_reference", message, uniquenessProblems);
  }

  return succeed(data);
}

function newRecordId(entityId: string): string {
  return `${entityId}-${randomUUID()}`;
}

function entityIdsOf(graph: AppGraph): string[] {
  return graph.entities.map((entity) => entity.id);
}

function runtimeInfo(): RuntimeInfo {
  const config = resolveModelRouterConfig(process.env);
  const stt = resolveSttConfig(process.env);
  const sttConfigured = stt !== null;

  return {
    liveInference: config.liveAvailable,
    hostingMode: config.hostingMode,
    endpoint: redactEndpoint(config.baseUrl),
    sttConfigured,
    sttModel: sttConfigured ? STT_MODEL : null,
    sttEndpoint: stt === null ? null : redactEndpoint(stt.baseUrl),
    models: config.models,
  };
}

function withRuntime(state: SessionState): SessionResponse {
  return { ...state, runtime: runtimeInfo() };
}

export function openSession(
  database: RunesDatabase,
  sessionId: string,
): ServiceResult<SessionResponse> {
  ensureSession(database, sessionId, ACTIVE_PRESET);

  return succeed(withRuntime(loadSessionState(database, sessionId)));
}

export function resetDemo(
  database: RunesDatabase,
  sessionId: string,
): ServiceResult<SessionResponse> {
  resetSession(database, sessionId, ACTIVE_PRESET);

  return succeed(withRuntime(loadSessionState(database, sessionId)));
}

export function verifyGraphDiff(
  database: RunesDatabase,
  sessionId: string,
  body: unknown,
): ServiceResult<VerifyResponse> {
  const request = parseRequest(DiffRequestSchema, body);
  if (!request.ok) {
    return request;
  }

  ensureSession(database, sessionId, ACTIVE_PRESET);
  const current = getCurrentVersion(database, sessionId);
  const expectedVersion = request.data.expectedVersion;

  if (expectedVersion !== undefined && expectedVersion !== current.version) {
    return conflict(current.version);
  }

  const dataSource = new SqliteDataSource(database, sessionId);
  const records = dataSource.listRecords();
  const metrics = dataSource.listMetricKeys();
  const verification = verify(current.graph, request.data.diff, records, metrics);

  return succeed({ version: current.version, verification });
}

export function applyGraphDiff(
  database: RunesDatabase,
  sessionId: string,
  body: unknown,
): ServiceResult<ApplyResponse> {
  const request = parseRequest(DiffRequestSchema, body);
  if (!request.ok) {
    return request;
  }

  ensureSession(database, sessionId, ACTIVE_PRESET);
  const current = getCurrentVersion(database, sessionId);
  const expectedVersion = request.data.expectedVersion;

  if (expectedVersion !== undefined && expectedVersion !== current.version) {
    return conflict(current.version);
  }

  const dataSource = new SqliteDataSource(database, sessionId);
  const records = dataSource.listRecords();
  const metrics = dataSource.listMetricKeys();
  const result = apply(current.graph, request.data.diff, records, metrics);

  if (!result.ok) {
    const message = "verify() rejected the diff; the graph was not changed";
    return fail(HTTP_UNPROCESSABLE, "diff_rejected", message, result.verification);
  }

  const now = new Date();
  const prompt = normalizeStoredPrompt(request.data.prompt);
  const activate = database.transaction(() => {
    appendGraphVersion(
      database,
      sessionId,
      result.graph,
      result.diff,
      result.diff.summary,
      current.version,
      now,
      prompt,
    );

    for (const op of result.diff.ops) {
      const addsDefault = op.op === "add_field" && op.field.defaultValue !== undefined;

      if (addsDefault && op.field.defaultValue !== undefined) {
        backfillFieldDefault(
          database,
          sessionId,
          op.entityId,
          op.field.id,
          op.field.defaultValue,
          now,
        );
      }
    }

    pruneOrphanRecords(database, sessionId, entityIdsOf(result.graph));
  });

  try {
    activate();
  } catch (error) {
    if (error instanceof VersionConflictError) {
      return conflict(error.currentVersion);
    }
    throw error;
  }

  return succeed({ graph: result.graph, verification: result.verification });
}

export function rollbackGraph(
  database: RunesDatabase,
  sessionId: string,
  body: unknown,
): ServiceResult<RollbackResponse> {
  const request = parseRequest(RollbackRequestSchema, body);
  if (!request.ok) {
    return request;
  }

  ensureSession(database, sessionId, ACTIVE_PRESET);

  const restore = database.transaction((): ServiceResult<RollbackResponse> => {
    const history = getHistory(database, sessionId);
    const current = history.at(-1);

    if (current === undefined) {
      return fail(HTTP_NOT_FOUND, "session_not_found", "This session has no graph versions");
    }

    const expectedVersion = request.data.expectedVersion;

    if (expectedVersion !== undefined && expectedVersion !== current.version) {
      return conflict(current.version);
    }

    const result = rollback(history, request.data.targetVersion);

    if (!result.ok) {
      const status = result.code === "unknown_version" ? HTTP_NOT_FOUND : HTTP_CONFLICT;
      return fail(status, result.code, result.message);
    }

    const now = new Date();

    truncateGraphVersionsAfter(database, sessionId, result.targetVersion, current.version, now);
    pruneOrphanRecords(database, sessionId, entityIdsOf(result.graph));

    return succeed({
      graph: result.graph,
      targetVersion: result.targetVersion,
      newVersion: result.newVersion,
    });
  });

  try {
    return restore();
  } catch (error) {
    if (error instanceof VersionConflictError) {
      return conflict(error.currentVersion);
    }
    throw error;
  }
}

export function createRecord(
  database: RunesDatabase,
  sessionId: string,
  entityId: string,
  body: unknown,
): ServiceResult<StoredRecord> {
  const request = parseRequest(CreateRecordRequestSchema, body);
  if (!request.ok) {
    return request;
  }

  ensureSession(database, sessionId, ACTIVE_PRESET);

  const createInTransaction = database.transaction((): ServiceResult<StoredRecord> => {
    const graph = getCurrentVersion(database, sessionId).graph;
    const entity = findEntity(graph, entityId);

    if (entity === undefined) {
      return fail(HTTP_NOT_FOUND, "entity_not_found", `Entity "${entityId}" is not in the graph`);
    }

    const payloadProblems = validatePayload(entity, request.data.data);
    if (payloadProblems.length > 0) {
      return fail(
        HTTP_UNPROCESSABLE,
        "invalid_payload",
        "Payload does not match the entity",
        payloadProblems,
      );
    }

    const data = applyDefaults(entity, request.data.data);
    const dataSource = new SqliteDataSource(database, sessionId);
    const records = dataSource.listRecords();
    const stateCheck = checkRecordState(graph, entity, data, records);
    if (!stateCheck.ok) {
      return stateCheck;
    }

    const guards = evaluateWriteGuards(graph, { entityId, current: null, payload: data });
    if (!guards.ok) {
      return fail(
        HTTP_UNPROCESSABLE,
        "guard_violation",
        "A backend guard rejected the record",
        guards.violations,
      );
    }

    const record: StoredRecord = { id: newRecordId(entityId), entityId, data: guards.nextState };
    dataSource.upsertRecord(record);

    return succeed(record);
  });

  return createInTransaction();
}

export function runAction(
  database: RunesDatabase,
  sessionId: string,
  actionId: string,
  body: unknown,
): ServiceResult<ActionResponse> {
  const request = parseRequest(RunActionRequestSchema, body);
  if (!request.ok) {
    return request;
  }

  ensureSession(database, sessionId, ACTIVE_PRESET);

  const runInTransaction = database.transaction((): ServiceResult<ActionResponse> => {
    const graph = getCurrentVersion(database, sessionId).graph;
    const action = findAction(graph, actionId);

    if (action === undefined) {
      return fail(HTTP_NOT_FOUND, "action_not_found", `Action "${actionId}" is not in the graph`);
    }

    const entity = findEntity(graph, action.entityId);
    if (entity === undefined) {
      return fail(
        HTTP_NOT_FOUND,
        "entity_not_found",
        `Entity "${action.entityId}" is not in the graph`,
      );
    }

    const payloadProblems = validatePayload(entity, request.data.payload);
    if (payloadProblems.length > 0) {
      return fail(
        HTTP_UNPROCESSABLE,
        "invalid_payload",
        "Payload does not match the entity",
        payloadProblems,
      );
    }

    const recordId = request.data.recordId;
    const createsRecord = action.mutationType === "create";

    if (createsRecord && recordId !== undefined) {
      return fail(
        HTTP_BAD_REQUEST,
        "unexpected_record_id",
        "A create action makes a new record; omit recordId",
      );
    }

    if (!createsRecord && recordId === undefined) {
      return fail(HTTP_BAD_REQUEST, "record_id_required", `Action "${actionId}" needs a recordId`);
    }

    const dataSource = new SqliteDataSource(database, sessionId);
    let existing: StoredRecord | undefined;
    if (recordId !== undefined) {
      existing = dataSource.getRecord(recordId);
    }

    const recordMissing = existing === undefined || existing.entityId !== action.entityId;
    if (!createsRecord && recordMissing) {
      return fail(HTTP_NOT_FOUND, "record_not_found", `No ${action.entityId} record "${recordId}"`);
    }

    const current = existing?.data ?? null;
    const payload = createsRecord
      ? applyDefaults(entity, request.data.payload)
      : request.data.payload;
    const guards = evaluateWriteGuards(graph, {
      entityId: entity.id,
      action,
      current,
      payload,
    });

    if (!guards.ok) {
      return fail(
        HTTP_UNPROCESSABLE,
        "guard_violation",
        "A backend guard rejected the action",
        guards.violations,
      );
    }

    const records = dataSource.listRecords();
    const stateCheck = checkRecordState(graph, entity, guards.nextState, records, existing?.id);
    if (!stateCheck.ok) {
      return stateCheck;
    }

    if (existing === undefined) {
      const record: StoredRecord = {
        id: newRecordId(entity.id),
        entityId: entity.id,
        data: guards.nextState,
      };
      dataSource.upsertRecord(record);
      return succeed({ actionId, record });
    }

    const updated: StoredRecord = { ...existing, data: guards.nextState };
    dataSource.upsertRecord(updated);

    return succeed({ actionId, record: updated });
  });

  return runInTransaction();
}
