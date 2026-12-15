import type { CompileContext } from "./types";

const REQUEST_TIMEOUT_MS = 60_000;
const MAX_RAW_EXCERPT = 200;
const DEFAULT_BASE_URL = "https://api.fireworks.ai/inference/v1";
const DEFAULT_SLM_MODEL = "accounts/fireworks/models/qwen3-8b";
const DEFAULT_BASE_MODEL = "accounts/fireworks/models/qwen3-8b";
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
    "Return ONLY a clean JSON object with summary and ops. No markdown fences, no commentary.",
  ].join(" ");
}

export function buildUserMessage(
  snapshot: string,
  context: CompileContext,
  request: string,
): string {
  const payload = {
    graph: snapshot,
    active_context: {
      selected_rune_id: context.targetRuneId ?? null,
      selected_record_id: context.selectedRecordId ?? null,
      selected_entity_id: context.selectedEntityId ?? null,
      active_view: context.activeView ?? "dashboard",
    },
    request,
  };

  return JSON.stringify(payload, null, 2);
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function extractDiffJson(raw: string): { ok: true; json: unknown } | { ok: false } {
  const withoutFences = raw
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = withoutFences.indexOf("{");
  const end = withoutFences.lastIndexOf("}");

  if (start === -1 || end === -1 || end <= start) {
    return { ok: false };
  }

  try {
    const json: unknown = JSON.parse(withoutFences.slice(start, end + 1));
    return { ok: true, json };
  } catch {
    return { ok: false };
  }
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

export class ModelUnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelUnreachableError";
  }
}

export async function callChatCompletion(
  config: ModelRouterConfig,
  modelId: string,
  systemPrompt: string,
  userMessage: string,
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
      body: JSON.stringify({
        model: modelId,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMessage },
        ],
        temperature: 0.2,
        max_tokens: 2048,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ModelUnreachableError(`The model endpoint did not answer: ${reason}`);
  }

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new ModelUnreachableError(
      `The model endpoint answered ${response.status}: ${body.slice(0, MAX_RAW_EXCERPT)}`,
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
