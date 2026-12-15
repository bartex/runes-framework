import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { RunesDatabase } from "@/lib/db/connection";
import { getRecord, insertRecord, listRecords, updateRecordData } from "@/lib/db/record-store";
import {
  commitGraphVersion,
  ensureSession,
  getActiveHistory,
  getCurrentVersion,
  loadSessionState,
  markVersionsRolledBack,
  resetSession,
  VersionConflictError,
  type SessionState,
} from "@/lib/db/session-store";
import { industrialPlantPreset } from "@/lib/presets/industrial-plant";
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
  validatePayload,
  type FieldProblem,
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
const RECORD_ID_SUFFIX_LENGTH = 8;
const MAX_RECORD_ID_LENGTH = 128;

const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

const DiffRequestSchema = z.strictObject({
  diff: z.unknown(),
  expectedVersion: z.number().int().min(1).optional(),
});

const RollbackRequestSchema = z.strictObject({
  targetVersion: z.number().int().min(1),
});

const CreateRecordRequestSchema = z.strictObject({
  data: RecordDataSchema,
});

const RunActionRequestSchema = z.strictObject({
  recordId: z.string().min(1).max(MAX_RECORD_ID_LENGTH).optional(),
  payload: RecordDataSchema.default({}),
});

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
  discardedVersions: number[];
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

function findReferenceProblems(
  graph: AppGraph,
  entity: EntityDef,
  data: RecordData,
  records: readonly StoredRecord[],
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const outgoingRelations = graph.relations.filter((relation) => relation.fromEntity === entity.id);

  for (const relation of outgoingRelations) {
    const referencedId = data[relation.fromField];

    if (typeof referencedId !== "string") {
      continue;
    }

    const targetExists = records.some(
      (record) => record.id === referencedId && record.entityId === relation.toEntity,
    );

    if (!targetExists) {
      const message = `No ${relation.toEntity} record with id "${referencedId}"`;
      problems.push({ field: relation.fromField, message });
    }
  }

  return problems;
}

function checkRecordState(
  graph: AppGraph,
  entity: EntityDef,
  data: RecordData,
  records: readonly StoredRecord[],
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

  return succeed(data);
}

function checkExpectedVersion(
  currentVersion: number,
  expectedVersion: number | undefined,
): ServiceResult<number> {
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    const message = `Graph moved to version ${currentVersion}; re-run verify on the latest graph`;
    return fail(HTTP_CONFLICT, "version_conflict", message, { currentVersion });
  }

  return succeed(currentVersion);
}

function newRecordId(entityId: string): string {
  const suffix = randomUUID().slice(0, RECORD_ID_SUFFIX_LENGTH);
  return `${entityId}-${suffix}`;
}

export function openSession(
  database: RunesDatabase,
  sessionId: string,
): ServiceResult<SessionState> {
  ensureSession(database, sessionId, ACTIVE_PRESET);

  const state = loadSessionState(database, sessionId);
  return succeed(state);
}

export function resetDemo(database: RunesDatabase, sessionId: string): ServiceResult<SessionState> {
  resetSession(database, sessionId, ACTIVE_PRESET);

  const state = loadSessionState(database, sessionId);
  return succeed(state);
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
  const versionCheck = checkExpectedVersion(current.version, request.data.expectedVersion);

  if (!versionCheck.ok) {
    return versionCheck;
  }

  const records = listRecords(database, sessionId);
  const verification = verify(current.graph, request.data.diff, records);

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
  const versionCheck = checkExpectedVersion(current.version, request.data.expectedVersion);

  if (!versionCheck.ok) {
    return versionCheck;
  }

  const records = listRecords(database, sessionId);
  const result = apply(current.graph, request.data.diff, records);

  if (!result.ok) {
    const message = "verify() rejected the diff; the graph was not changed";
    return fail(HTTP_UNPROCESSABLE, "diff_rejected", message, result.verification);
  }

  try {
    commitGraphVersion(database, sessionId, result.graph, result.diff);
  } catch (error) {
    if (error instanceof VersionConflictError) {
      return fail(HTTP_CONFLICT, "version_conflict", error.message);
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

  const rollbackInTransaction = database.transaction((): ServiceResult<RollbackResponse> => {
    const history = getActiveHistory(database, sessionId);
    const result = rollback(history, request.data.targetVersion);

    if (!result.ok) {
      const status = result.code === "unknown_version" ? HTTP_NOT_FOUND : HTTP_CONFLICT;
      return fail(status, result.code, result.message);
    }

    markVersionsRolledBack(database, sessionId, result.discardedVersions);
    return succeed({ graph: result.graph, discardedVersions: result.discardedVersions });
  });

  return rollbackInTransaction();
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
    const records = listRecords(database, sessionId);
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
    insertRecord(database, sessionId, record, new Date());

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

    let existing: StoredRecord | undefined;
    if (recordId !== undefined) {
      existing = getRecord(database, sessionId, recordId);
    }

    const recordMissing = existing === undefined || existing.entityId !== action.entityId;
    if (!createsRecord && recordMissing) {
      return fail(HTTP_NOT_FOUND, "record_not_found", `No ${action.entityId} record "${recordId}"`);
    }

    const current = existing?.data ?? null;
    const payload = createsRecord
      ? applyDefaults(entity, request.data.payload)
      : request.data.payload;
    const guards = evaluateWriteGuards(graph, { entityId: entity.id, action, current, payload });

    if (!guards.ok) {
      return fail(
        HTTP_UNPROCESSABLE,
        "guard_violation",
        "A backend guard rejected the action",
        guards.violations,
      );
    }

    const records = listRecords(database, sessionId);
    const stateCheck = checkRecordState(graph, entity, guards.nextState, records);
    if (!stateCheck.ok) {
      return stateCheck;
    }

    const now = new Date();
    if (existing === undefined) {
      const record: StoredRecord = {
        id: newRecordId(entity.id),
        entityId: entity.id,
        data: guards.nextState,
      };
      insertRecord(database, sessionId, record, now);
      return succeed({ actionId, record });
    }

    updateRecordData(database, sessionId, existing.id, guards.nextState, now);
    const updated: StoredRecord = { ...existing, data: guards.nextState };

    return succeed({ actionId, record: updated });
  });

  return runInTransaction();
}
