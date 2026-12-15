import type { RunesDatabase } from "@/lib/db/connection";
import { listMetricKeys, listRecords } from "@/lib/db/record-store";
import { ensureSession, getCurrentVersion } from "@/lib/db/session-store";
import { industrialPlantPreset } from "@/lib/presets/industrial-plant";
import { inspect, verify } from "@/lib/runes/engine";
import { fail, succeed, type ServiceResult } from "@/lib/server/result";
import {
  callChatCompletion,
  buildSystemPrompt,
  buildUserMessage,
  estimateTokens,
  extractDiffJson,
  ModelUnreachableError,
  rawExcerpt,
  resolveModelRouterConfig,
} from "./model-router";
import { findCompilePreset } from "./presets";
import type { CompileResult } from "./types";

const ACTIVE_PRESET = industrialPlantPreset;

const HTTP_BAD_REQUEST = 400;
const HTTP_UNPROCESSABLE = 422;
const HTTP_BAD_GATEWAY = 502;

export interface CompileRequest {
  prompt: string;
  presetId?: string;
  modelSlot: "slm" | "base" | "frontier";
  targetRuneId?: string;
  selectedRecordId?: string;
  expectedVersion?: number;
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

export async function compileDiff(
  database: RunesDatabase,
  sessionId: string,
  request: CompileRequest,
): Promise<ServiceResult<CompileResult>> {
  ensureSession(database, sessionId, ACTIVE_PRESET);

  const current = getCurrentVersion(database, sessionId);
  const records = listRecords(database, sessionId);
  const metrics = listMetricKeys(database, sessionId);
  const snapshot = inspect(current.graph, metrics);
  const estimatedTokens = estimateTokens(snapshot);

  const offlineResult = (diff: unknown): CompileResult => ({
    mode: "offline-preset",
    modelSlot: request.modelSlot,
    modelId: null,
    metrics: null,
    snapshot: { text: snapshot, estimatedTokens },
    version: current.version,
    diff,
    verification: verify(current.graph, diff, records, metrics),
  });

  const config = resolveModelRouterConfig(process.env);

  if (config.apiKey === null) {
    const preset = request.presetId === undefined ? undefined : findCompilePreset(request.presetId);

    if (preset === undefined) {
      return fail(
        HTTP_BAD_REQUEST,
        "offline_no_preset",
        "No model key is configured, so only the demo presets can run. Set FIREWORKS_API_KEY for live inference.",
      );
    }

    return succeed(offlineResult(preset.diff));
  }

  const graph = current.graph;
  const selectedEntityId = resolveEntityIdForRecord(records, request.selectedRecordId);
  const systemPrompt = buildSystemPrompt();
  const userMessage = buildUserMessage(
    snapshot,
    {
      targetRuneId: request.targetRuneId,
      selectedRecordId: request.selectedRecordId,
      selectedEntityId,
      activeView: "dashboard",
    },
    request.prompt,
  );

  let completion;

  try {
    completion = await callChatCompletion(
      config,
      config.models[request.modelSlot],
      systemPrompt,
      userMessage,
    );
  } catch (error) {
    if (error instanceof ModelUnreachableError) {
      return fail(HTTP_BAD_GATEWAY, "model_unreachable", error.message);
    }
    throw error;
  }

  const extracted = extractDiffJson(completion.content);

  if (!extracted.ok) {
    return fail(
      HTTP_UNPROCESSABLE,
      "invalid_model_output",
      "The model did not return a JSON diff",
      rawExcerpt(completion.content),
    );
  }

  const verification = verify(graph, extracted.json, records, metrics);

  return succeed({
    mode: "live",
    modelSlot: request.modelSlot,
    modelId: config.models[request.modelSlot],
    metrics: {
      latencyMs: completion.latencyMs,
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      tokensPerSec: Math.round(completion.tokensPerSec * 10) / 10,
    },
    snapshot: { text: snapshot, estimatedTokens },
    version: current.version,
    diff: extracted.json,
    verification,
  });
}
