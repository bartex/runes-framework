import type { RunesDatabase } from "@/lib/db/connection";
import { SqliteDataSource } from "@/lib/db/sqlite-datasource";
import { ensureSession, getCurrentVersion } from "@/lib/db/session-store";
import { industrialPlantPreset } from "@/lib/presets/industrial-plant";
import { inspect, verify, type VerifyResult } from "@/lib/runes/engine";
import type { VerifyIssue } from "@/lib/runes/integrity";
import { formatLiveMetrics, summarizeLiveMetrics } from "@/lib/runes/live-metrics";
import { fail, succeed, type ServiceResult } from "@/lib/server/result";
import {
  buildSystemPrompt,
  buildUserMessage,
  callChatCompletion,
  estimateTokens,
  extractDiffJson,
  ModelUnreachableError,
  resolveModelRouterConfig,
  type ChatCompletionResult,
  type ChatMessage,
  type ModelFailureKind,
  type ModelRouterConfig,
} from "./model-router";
import { formatDomSummary, MAX_DOM_NODES, type DomNodeSummary } from "@/lib/ui/dom-inspector";
import { findCompilePreset, missingPresetEntities, type CompilePreset } from "./presets";
import { liveCompileLimiter, type RateLimiter } from "./rate-limit";
import type { CompileMetrics, CompileResult, ModelSlot } from "./types";

const ACTIVE_PRESET = industrialPlantPreset;

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_CLIENT_CLOSED = 499;
const HTTP_BAD_GATEWAY = 502;
const HTTP_GATEWAY_TIMEOUT = 504;

export type CompileMode = "live" | "preset";

export interface CompileRequest {
  prompt: string;
  presetId?: string;
  mode?: CompileMode;
  modelSlot: ModelSlot;
  targetRuneId?: string;
  selectedRecordId?: string;
  expectedVersion?: number;
  domSnapshot?: DomNodeSummary[];
}

export interface CompileOptions {
  signal?: AbortSignal;
  limiter?: RateLimiter;
}

const FAILURE_STATUS: Record<ModelFailureKind, number> = {
  timeout: HTTP_GATEWAY_TIMEOUT,
  aborted: HTTP_CLIENT_CLOSED,
  network: HTTP_BAD_GATEWAY,
  upstream_status: HTTP_BAD_GATEWAY,
};

function readDomSnapshot(domSnapshot: readonly DomNodeSummary[] | undefined): {
  nodeCount: number;
  text: string;
} | null {
  if (domSnapshot === undefined || domSnapshot.length === 0) {
    return null;
  }

  const nodes = domSnapshot.slice(0, MAX_DOM_NODES);

  return { nodeCount: nodes.length, text: formatDomSummary(nodes) };
}

function resolveEntityIdForRecord(
  records: readonly { id: string; entityId: string }[],
  recordId: string | undefined,
): string | undefined {
  if (recordId === undefined) {
    return undefined;
  }

  return records.find((record) => record.id === recordId)?.entityId;
}

function presetNotApplicable(preset: CompilePreset, missing: string[]): ServiceResult<never> {
  const message = preset.missingHint ?? `This preset needs: ${missing.join(", ")}`;

  return fail(HTTP_CONFLICT, "preset_not_applicable", message, { missingEntities: missing });
}

function resolveMode(requested: CompileMode | undefined, liveAvailable: boolean): CompileMode {
  if (requested !== undefined) {
    return requested;
  }

  return liveAvailable ? "live" : "preset";
}

function rateLimited(reason: string, retryAfterSeconds: number): ServiceResult<never> {
  return {
    ok: false,
    error: {
      status: HTTP_TOO_MANY_REQUESTS,
      code: "rate_limited",
      message: reason,
      details: { retryAfterSeconds },
      retryAfterSeconds,
    },
  };
}

const MAX_REPAIR_ERRORS = 5;
const SCHEMA_ERROR_CODE = "invalid_diff_schema";

interface LiveAttempt {
  completion: ChatCompletionResult;
  diff: unknown;
  verification: VerifyResult;
}

interface RepairInput {
  config: ModelRouterConfig;
  modelId: string;
  systemPrompt: string;
  userMessage: string;
  failed: LiveAttempt;
  signal?: AbortSignal;
  verifyDiff: (diff: unknown) => VerifyResult;
}

const BLOCK_CONFIG_ERROR_CODE = "invalid_block_config";
const BLOCK_MISSING_CODE = "block_missing";
const REQUIRED_FIELD_CODE = "required_field_without_default";
const BLOCK_ENTITY_CODES = new Set(["block_entity_required", "block_entity_missing"]);

const FIELD_HINT =
  'Field types are exactly "string" | "number" | "boolean" | "enum" | "datetime" | "reference"; ' +
  'use "datetime" for timestamps and dates. add_field shape: ' +
  '{"op":"add_field","entityId","field":{"id","label","type","required","defaultValue"?,"enumValues"?}}.';

const REQUIRED_FIELD_HINT =
  "The entity already has records: set required to false, or give the field a defaultValue.";

const BLOCK_CONFIG_HINT =
  "Block config keys are strict. timeseries config: unit?, threshold?, color?, " +
  "assetIds? (array of asset ids or names, to show only those assets). " +
  "kpi config: aggregate?, where?, unit?, color?. " +
  "entity_table config: columns?, sortBy?, sortDirection? (asc|desc). " +
  "alarm_table config: severityField?, statusField?. action_form config: actionId, fields?.";

const BLOCK_MISSING_HINT =
  "That block is not in the current graph: use add_dashboard_block with a free position, " +
  "not update_dashboard_block.";

const BLOCK_ENTITY_HINT =
  'alarm_table and entity_table blocks need a top-level "entityId" on the block object that ' +
  'names an existing entity (for example "entityId": "alarm"), not a key inside config.';

const ENTITY_ID_PATTERN = /\bentityId\b/;

const FIELD_ERROR_PATTERN = /\bfield\b|\.type\b|enum value|Invalid option/i;
const CONFIG_ERROR_PATTERN = /\bconfig\b/i;

function shouldRepair(verification: VerifyResult): boolean {
  return !verification.ok;
}

function repairHints(errors: readonly VerifyIssue[]): string[] {
  const hints = new Set<string>();

  for (const error of errors) {
    const isSchemaError = error.code === SCHEMA_ERROR_CODE;
    const isConfigError = error.code === BLOCK_CONFIG_ERROR_CODE;

    if (isConfigError || (isSchemaError && CONFIG_ERROR_PATTERN.test(error.message))) {
      hints.add(BLOCK_CONFIG_HINT);
    }

    if (isSchemaError && FIELD_ERROR_PATTERN.test(error.message)) {
      hints.add(FIELD_HINT);
    }

    if (error.code === REQUIRED_FIELD_CODE) {
      hints.add(REQUIRED_FIELD_HINT);
    }

    if (error.code === BLOCK_MISSING_CODE) {
      hints.add(BLOCK_MISSING_HINT);
    }

    const entityIdInConfig = isSchemaError && ENTITY_ID_PATTERN.test(error.message);

    if (BLOCK_ENTITY_CODES.has(error.code) || entityIdInConfig) {
      hints.add(BLOCK_ENTITY_HINT);
    }
  }

  return [...hints];
}

export function buildRepairMessage(verification: VerifyResult): string {
  const errors = verification.errors.slice(0, MAX_REPAIR_ERRORS);
  const failures = errors.map((error) => `${error.code}: ${error.message}`).join("; ");
  const hints = repairHints(errors);
  const base = `Your previous diff was rejected by verify() and was NOT applied to the graph: ${failures}.`;
  const request =
    "Return a COMPLETE replacement Atomic Graph Diff JSON against the unchanged graph " +
    "(do NOT emit update_dashboard_block for a block your rejected diff tried to add), " +
    "without overlapping any existing blocks.";

  if (hints.length === 0) {
    return `${base} ${request}`;
  }

  return `${base} ${hints.join(" ")} ${request}`;
}

async function attemptRepair(input: RepairInput): Promise<LiveAttempt | null> {
  const followUp: ChatMessage[] = [
    { role: "assistant", content: JSON.stringify(input.failed.diff) },
    { role: "user", content: buildRepairMessage(input.failed.verification) },
  ];

  let completion: ChatCompletionResult;

  try {
    completion = await callChatCompletion(
      input.config,
      input.modelId,
      input.systemPrompt,
      input.userMessage,
      input.signal,
      followUp,
    );
  } catch (error) {
    const errorName = error instanceof Error ? error.name : "unknown";
    console.error("[runes] repair attempt failed", { modelId: input.modelId, errorName });
    return null;
  }

  const extracted = extractDiffJson(completion.content);

  if (!extracted.ok) {
    return null;
  }

  return {
    completion,
    diff: extracted.json,
    verification: input.verifyDiff(extracted.json),
  };
}

function combineMetrics(attempts: readonly LiveAttempt[]): CompileMetrics {
  let latencyMs = 0;
  let promptTokens = 0;
  let completionTokens = 0;

  for (const attempt of attempts) {
    latencyMs += attempt.completion.latencyMs;
    promptTokens += attempt.completion.promptTokens;
    completionTokens += attempt.completion.completionTokens;
  }

  const seconds = Math.max(latencyMs / 1000, 0.001);
  const tokensPerSec = completionTokens > 0 ? completionTokens / seconds : 0;
  const final = attempts[attempts.length - 1];

  return {
    latencyMs,
    promptTokens,
    completionTokens,
    tokensPerSec: Math.round(tokensPerSec * 10) / 10,
    attempts: attempts.length,
    repaired: attempts.length > 1 && final.verification.ok,
  };
}

export async function compileDiff(
  database: RunesDatabase,
  sessionId: string,
  request: CompileRequest,
  options: CompileOptions = {},
): Promise<ServiceResult<CompileResult>> {
  ensureSession(database, sessionId, ACTIVE_PRESET);

  const current = getCurrentVersion(database, sessionId);
  const expectedVersion = request.expectedVersion;

  if (expectedVersion !== undefined && expectedVersion !== current.version) {
    const message = `Graph moved to version ${current.version}; reload and retry`;
    return fail(HTTP_CONFLICT, "version_conflict", message, { currentVersion: current.version });
  }

  const graph = current.graph;
  const dataSource = new SqliteDataSource(database, sessionId);
  const records = dataSource.listRecords();
  const metrics = dataSource.listMetricKeys();
  const telemetry = dataSource.listTelemetry();
  const liveMetrics = formatLiveMetrics(summarizeLiveMetrics(graph, telemetry, records));
  const snapshot = `${inspect(graph, metrics)}\n${liveMetrics}`;
  const estimatedTokens = estimateTokens(snapshot);
  const dom = readDomSnapshot(request.domSnapshot);
  const entityIds = graph.entities.map((entity) => entity.id);

  let preset: CompilePreset | undefined;

  if (request.presetId !== undefined) {
    preset = findCompilePreset(request.presetId);

    if (preset === undefined) {
      return fail(HTTP_BAD_REQUEST, "unknown_preset", `No demo preset "${request.presetId}"`);
    }

    const missing = missingPresetEntities(preset, entityIds);

    if (missing.length > 0) {
      return presetNotApplicable(preset, missing);
    }
  }

  const config = resolveModelRouterConfig(process.env);
  const liveAvailable = config.liveAvailable;
  const mode = resolveMode(request.mode, liveAvailable);

  if (mode === "preset") {
    if (preset === undefined) {
      const message = liveAvailable
        ? "Instant mode only runs the demo presets; pick one or switch to live"
        : "No model key is configured, so only the demo presets can run. Set FIREWORKS_API_KEY for live inference.";
      return fail(HTTP_BAD_REQUEST, "offline_no_preset", message);
    }

    return succeed({
      mode: liveAvailable ? "preset" : "offline-preset",
      modelSlot: request.modelSlot,
      modelId: null,
      metrics: null,
      snapshot: { text: snapshot, estimatedTokens },
      dom,
      version: current.version,
      diff: preset.diff,
      verification: verify(graph, preset.diff, records, metrics),
    });
  }

  if (!liveAvailable) {
    return fail(
      HTTP_BAD_REQUEST,
      "live_unavailable",
      "Live inference needs FIREWORKS_API_KEY for Fireworks, or RUNES_MODEL_BASE_URL for a self-hosted model",
    );
  }

  const limiter = options.limiter ?? liveCompileLimiter();
  const slot = limiter.acquire(sessionId);

  if (!slot.ok) {
    return rateLimited(slot.reason, slot.retryAfterSeconds);
  }

  try {
    const selectedEntityId = resolveEntityIdForRecord(records, request.selectedRecordId);
    const userMessage = buildUserMessage(
      snapshot,
      {
        targetRuneId: request.targetRuneId,
        selectedRecordId: request.selectedRecordId,
        selectedEntityId,
        activeView: "dashboard",
      },
      request.prompt,
      dom?.text,
    );
    const modelId = config.models[request.modelSlot];

    const systemPrompt = buildSystemPrompt();
    let first: ChatCompletionResult;

    try {
      first = await callChatCompletion(config, modelId, systemPrompt, userMessage, options.signal);
    } catch (error) {
      if (error instanceof ModelUnreachableError) {
        return fail(FAILURE_STATUS[error.kind], `model_${error.kind}`, error.message, {
          upstreamStatus: error.upstreamStatus,
        });
      }
      throw error;
    }

    const extracted = extractDiffJson(first.content);

    if (!extracted.ok) {
      console.error("[runes] model output was not JSON", {
        modelId,
        excerpt: first.content.slice(0, 500),
      });
      return fail(
        HTTP_UNPROCESSABLE,
        "invalid_model_output",
        "The model did not return a JSON diff; try again or use an instant preset",
      );
    }

    const attempts: LiveAttempt[] = [
      {
        completion: first,
        diff: extracted.json,
        verification: verify(graph, extracted.json, records, metrics),
      },
    ];

    if (shouldRepair(attempts[0].verification)) {
      const repair = await attemptRepair({
        config,
        modelId,
        systemPrompt,
        userMessage,
        failed: attempts[0],
        signal: options.signal,
        verifyDiff: (diff) => verify(graph, diff, records, metrics),
      });

      if (repair !== null) {
        attempts.push(repair);
      }
    }

    const final = attempts[attempts.length - 1];

    return succeed({
      mode: "live",
      modelSlot: request.modelSlot,
      modelId,
      metrics: combineMetrics(attempts),
      snapshot: { text: snapshot, estimatedTokens },
      dom,
      version: current.version,
      diff: final.diff,
      verification: final.verification,
    });
  } finally {
    slot.release();
  }
}
