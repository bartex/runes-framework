import type { CompileContext } from "./types";

const REQUEST_TIMEOUT_MS = 25_000;
const MAX_RAW_EXCERPT = 200;
const DEFAULT_BASE_URL = "https://api.fireworks.ai/inference/v1";
const DEFAULT_SLM_MODEL = "accounts/fireworks/models/qwen3-4b";
const DEFAULT_BASE_MODEL = "accounts/fireworks/models/qwen3-4b";
const DEFAULT_FRONTIER_MODEL = "accounts/fireworks/models/deepseek-v3p1";

export interface ModelRouterConfig {
  baseUrl: string;
  apiKey: string | null;
  models: {
    slm: string;
    base: string;
    frontier: string;
  };
}

export function resolveModelRouterConfig(
  env: Record<string, string | undefined>,
): ModelRouterConfig {
  const apiKey = env.FIREWORKS_API_KEY ?? env.RUNES_MODEL_API_KEY ?? null;

  return {
    baseUrl: env.RUNES_MODEL_BASE_URL ?? DEFAULT_BASE_URL,
    apiKey: apiKey === "" ? null : apiKey,
    models: {
      slm: env.RUNES_SLM_MODEL ?? DEFAULT_SLM_MODEL,
      base: env.RUNES_BASE_MODEL ?? DEFAULT_BASE_MODEL,
      frontier: env.RUNES_FRONTIER_MODEL ?? DEFAULT_FRONTIER_MODEL,
    },
  };
}

export function buildSystemPrompt(): string {
  return [
    "You compile natural language into an Atomic Graph Diff for the Runes runtime.",
    "Allowed ops: add_entity, add_field, add_relation, add_action, add_guard, add_dashboard_block, update_dashboard_block, remove_dashboard_block, update_theme, update_navigation, update_surface.",
    "Allowed guard types: require_non_empty, forbid_when, numeric_compare. There is no require_field guard.",
    "Dashboard blocks live on a 12-column grid; every position must fit and must not overlap existing blocks. The canvas map in the snapshot shows free space.",
    "Surface targets must be registered rune ids: shell_sidebar, shell_header, nav_<id>, block_<id>, action_<id>.",
    "Theme text and textMuted must keep readable contrast on background and surface.",
    "When live_dom_tree is present it lists the rendered DOM rune nodes with screen geometry, which is the truth about what the user sees now.",
    "Return ONLY a clean JSON object with summary and ops. No markdown fences, no commentary.",
  ].join(" ");
}

export function buildUserMessage(
  snapshot: string,
  context: CompileContext,
  request: string,
  domTree?: string,
): string {
  const payload: Record<string, unknown> = {
    graph: snapshot,
    active_context: {
      selected_rune_id: context.targetRuneId ?? null,
      selected_record_id: context.selectedRecordId ?? null,
      selected_entity_id: context.selectedEntityId ?? null,
      active_view: context.activeView ?? "dashboard",
    },
    request,
  };

  if (domTree !== undefined && domTree.length > 0) {
    payload.live_dom_tree = domTree;
  }

  return JSON.stringify(payload, null, 2);
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

type JsonExtraction = { ok: true; json: unknown } | { ok: false };

function tryParse(text: string): JsonExtraction {
  try {
    const json: unknown = JSON.parse(text);
    return { ok: true, json };
  } catch {
    return { ok: false };
  }
}

function findBalancedObject(text: string): string | null {
  const start = text.indexOf("{");

  if (start === -1) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const character = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
      continue;
    }

    if (character === "{") {
      depth += 1;
    }

    if (character === "}") {
      depth -= 1;

      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }

  return null;
}

export function stripThinking(raw: string): string {
  const withoutBlocks = raw.replace(/<think>[\s\S]*?<\/think>/gi, "");

  return withoutBlocks.replace(/<\/?(?:think|thinking)>/gi, "").trim();
}

export function extractDiffJson(raw: string): JsonExtraction {
  const trimmed = stripThinking(raw);
  const whole = tryParse(trimmed);

  if (whole.ok) {
    return whole;
  }

  const balanced = findBalancedObject(trimmed);

  if (balanced === null) {
    return { ok: false };
  }

  return tryParse(balanced);
}

export function rawExcerpt(raw: string): string {
  return raw.slice(0, MAX_RAW_EXCERPT);
}

export interface ChatCompletionResult {
  content: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  tokensPerSec: number;
}

interface ChatUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

interface ChatChoice {
  message?: { content?: string };
}

interface ChatResponse {
  choices?: ChatChoice[];
  usage?: ChatUsage;
}

export type ModelFailureKind = "timeout" | "aborted" | "network" | "upstream_status";

export class ModelUnreachableError extends Error {
  readonly kind: ModelFailureKind;
  readonly upstreamStatus: number | null;

  constructor(kind: ModelFailureKind, message: string, upstreamStatus: number | null = null) {
    super(message);
    this.name = "ModelUnreachableError";
    this.kind = kind;
    this.upstreamStatus = upstreamStatus;
  }
}

function combineSignals(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  if (signal === undefined) {
    return timeout;
  }

  return AbortSignal.any([signal, timeout]);
}

function classifyFetchError(error: unknown, clientSignal: AbortSignal | undefined) {
  if (clientSignal?.aborted === true) {
    return new ModelUnreachableError("aborted", "The request was cancelled");
  }

  const name = error instanceof Error ? error.name : "";

  if (name === "TimeoutError" || name === "AbortError") {
    return new ModelUnreachableError("timeout", "The model did not answer within 25 seconds");
  }

  return new ModelUnreachableError("network", "The model endpoint could not be reached");
}

const QWEN3_MARKER = "qwen3";

export function isQwen3Model(modelId: string): boolean {
  return modelId.toLowerCase().includes(QWEN3_MARKER);
}

export function buildChatRequestBody(
  modelId: string,
  systemPrompt: string,
  userMessage: string,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: modelId,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage },
    ],
    temperature: 0.2,
    max_tokens: 2048,
  };

  if (isQwen3Model(modelId)) {
    body.chat_template_kwargs = { enable_thinking: false };
  }

  return body;
}

export async function callChatCompletion(
  config: ModelRouterConfig,
  modelId: string,
  systemPrompt: string,
  userMessage: string,
  signal?: AbortSignal,
): Promise<ChatCompletionResult> {
  const startedAt = Date.now();
  let response: Response;

  try {
    response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey ?? ""}`,
      },
      body: JSON.stringify(buildChatRequestBody(modelId, systemPrompt, userMessage)),
      signal: combineSignals(signal),
    });
  } catch (error) {
    console.error("[runes] model request failed", { modelId, error });
    throw classifyFetchError(error, signal);
  }

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    console.error("[runes] model provider error", {
      modelId,
      status: response.status,
      body: body.slice(0, 2000),
    });
    throw new ModelUnreachableError(
      "upstream_status",
      `The model provider answered with status ${response.status}`,
      response.status,
    );
  }

  const parsed = (await response.json()) as ChatResponse;
  const content = parsed.choices?.[0]?.message?.content ?? "";
  const latencyMs = Date.now() - startedAt;
  const promptTokens = parsed.usage?.prompt_tokens ?? 0;
  const completionTokens = parsed.usage?.completion_tokens ?? 0;
  const seconds = Math.max(latencyMs / 1000, 0.001);
  const tokensPerSec = completionTokens > 0 ? completionTokens / seconds : 0;

  return { content, promptTokens, completionTokens, latencyMs, tokensPerSec };
}
