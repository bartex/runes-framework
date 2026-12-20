import {
  buildRequestHeaders,
  resolveModelRouterConfig,
  type HostingMode,
} from "@/lib/compile/model-router";

const CONNECTION_TIMEOUT_MS = 10_000;

const OFFLINE_MESSAGE =
  "Offline demo mode. Set RUNES_MODEL_BASE_URL or FIREWORKS_API_KEY to enable live calls.";

export type ConnectionTestStatus = "ready" | "model_missing" | "error" | "offline";

export interface ConnectionTestResult {
  ok: boolean;
  status: ConnectionTestStatus;
  hostingMode: HostingMode;
  modelId: string;
  modelFound: boolean;
  latencyMs: number;
  httpStatus?: number;
  message: string;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function listedModelIds(body: unknown): string[] | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }

  const data = (body as { data?: unknown }).data;

  if (!Array.isArray(data)) {
    return null;
  }

  const ids = data.map((entry) => {
    if (typeof entry !== "object" || entry === null) {
      return undefined;
    }

    return (entry as { id?: unknown }).id;
  });

  return ids.filter((id): id is string => typeof id === "string");
}

function failureMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : "";

  if (name === "TimeoutError" || name === "AbortError") {
    return "The endpoint did not answer within 10 seconds";
  }

  return "The endpoint could not be reached";
}

export async function testModelConnection(
  env: Record<string, string | undefined>,
  fetchImpl: FetchLike = fetch,
): Promise<ConnectionTestResult> {
  const config = resolveModelRouterConfig(env);
  const hostingMode = config.hostingMode;
  const modelId = config.models.slm;

  if (hostingMode === "offline-preset") {
    return {
      ok: false,
      status: "offline",
      hostingMode,
      modelId,
      modelFound: false,
      latencyMs: 0,
      message: OFFLINE_MESSAGE,
    };
  }

  const startedAt = Date.now();
  let response: Response;

  try {
    response = await fetchImpl(`${config.baseUrl}/models`, {
      method: "GET",
      headers: buildRequestHeaders(config.apiKey),
      signal: AbortSignal.timeout(CONNECTION_TIMEOUT_MS),
    });
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const errorName = error instanceof Error ? error.name : "unknown";
    console.error("[runes] connection test failed", { modelId, errorName });

    return {
      ok: false,
      status: "error",
      hostingMode,
      modelId,
      modelFound: false,
      latencyMs,
      message: failureMessage(error),
    };
  }

  const latencyMs = Date.now() - startedAt;

  if (!response.ok) {
    console.error("[runes] connection test upstream status", { modelId, status: response.status });

    return {
      ok: false,
      status: "error",
      hostingMode,
      modelId,
      modelFound: false,
      latencyMs,
      httpStatus: response.status,
      message: `The endpoint answered with status ${response.status}`,
    };
  }

  let body: unknown = null;

  try {
    body = await response.json();
  } catch {
    body = null;
  }

  const ids = listedModelIds(body);
  const modelFound = ids !== null && ids.includes(modelId);

  if (modelFound) {
    return {
      ok: true,
      status: "ready",
      hostingMode,
      modelId,
      modelFound,
      latencyMs,
      message: `Connected · ${modelId} ready (${latencyMs} ms)`,
    };
  }

  return {
    ok: true,
    status: "model_missing",
    hostingMode,
    modelId,
    modelFound: false,
    latencyMs,
    message: `Endpoint reachable (${latencyMs} ms), but model ${modelId} was not listed in /models`,
  };
}
