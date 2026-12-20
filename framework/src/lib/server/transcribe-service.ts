export const STT_MODEL = "onnx-community/whisper-large-v3-turbo";
export const STT_LANGUAGE = "en";
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

const STT_TIMEOUT_MS = 25_000;
const TRANSCRIPTIONS_PATH = "/v1/audio/transcriptions";
const DEFAULT_FILE_NAME = "speech.webm";

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_BAD_GATEWAY = 502;
const HTTP_SERVICE_UNAVAILABLE = 503;
const HTTP_GATEWAY_TIMEOUT = 504;

export const STT_NOT_CONFIGURED_MESSAGE =
  "Voice transcription endpoint is not configured. Set RUNES_STT_BASE_URL.";

export interface SttConfig {
  baseUrl: string;
  apiKey: string | null;
}

export interface TranscribeSuccess {
  text: string;
  language: typeof STT_LANGUAGE;
  model: typeof STT_MODEL;
  latencyMs: number;
}

export interface TranscribeFailure {
  error: string;
  message: string;
}

export type TranscribeOutcome =
  { status: typeof HTTP_OK; body: TranscribeSuccess } | { status: number; body: TranscribeFailure };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function blankToNull(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }

  const trimmed = value.trim();

  if (trimmed.length === 0) {
    return null;
  }

  return trimmed;
}

export function resolveSttConfig(env: Record<string, string | undefined>): SttConfig | null {
  const rawBaseUrl = blankToNull(env.RUNES_STT_BASE_URL);

  if (rawBaseUrl === null) {
    return null;
  }

  return {
    baseUrl: rawBaseUrl.replace(/\/+$/, ""),
    apiKey: blankToNull(env.RUNES_MODEL_API_KEY),
  };
}

export function notConfiguredOutcome(): TranscribeOutcome {
  return failure(HTTP_SERVICE_UNAVAILABLE, "stt_not_configured", STT_NOT_CONFIGURED_MESSAGE);
}

export function tooLargeOutcome(): TranscribeOutcome {
  return failure(HTTP_PAYLOAD_TOO_LARGE, "payload_too_large", "Audio file exceeds 10 MB");
}

export function missingFileOutcome(): TranscribeOutcome {
  return failure(
    HTTP_BAD_REQUEST,
    "missing_file",
    "Send the recording as multipart/form-data in a field named file",
  );
}

function failure(status: number, error: string, message: string): TranscribeOutcome {
  return { status, body: { error, message } };
}

function fileNameOf(file: Blob): string {
  const named = file as Blob & { name?: unknown };

  if (typeof named.name === "string" && named.name.length > 0) {
    return named.name;
  }

  return DEFAULT_FILE_NAME;
}

function buildHeaders(apiKey: string | null): Record<string, string> {
  const headers: Record<string, string> = {};

  if (apiKey !== null) {
    headers.authorization = `Bearer ${apiKey}`;
  }

  return headers;
}

function readText(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }

  const text = (body as { text?: unknown }).text;

  if (typeof text !== "string") {
    return null;
  }

  return text.trim();
}

export async function transcribeAudio(
  env: Record<string, string | undefined>,
  file: Blob | null,
  fetchImpl: FetchLike = fetch,
): Promise<TranscribeOutcome> {
  const config = resolveSttConfig(env);

  if (config === null) {
    return notConfiguredOutcome();
  }

  if (file === null || file.size === 0) {
    return missingFileOutcome();
  }

  if (file.size > MAX_AUDIO_BYTES) {
    return tooLargeOutcome();
  }

  const form = new FormData();
  form.append("file", file, fileNameOf(file));
  form.append("model", STT_MODEL);
  form.append("language", STT_LANGUAGE);
  form.append("response_format", "json");

  const startedAt = Date.now();
  let response: Response;

  try {
    response = await fetchImpl(`${config.baseUrl}${TRANSCRIPTIONS_PATH}`, {
      method: "POST",
      headers: buildHeaders(config.apiKey),
      body: form,
      signal: AbortSignal.timeout(STT_TIMEOUT_MS),
    });
  } catch (error) {
    const errorName = error instanceof Error ? error.name : "unknown";
    console.error("[runes] transcription request failed", { errorName });

    if (errorName === "TimeoutError" || errorName === "AbortError") {
      return failure(
        HTTP_GATEWAY_TIMEOUT,
        "stt_timeout",
        "The transcription service did not answer within 25 seconds",
      );
    }

    return failure(
      HTTP_BAD_GATEWAY,
      "stt_unreachable",
      "The transcription service could not be reached",
    );
  }

  const latencyMs = Date.now() - startedAt;

  if (!response.ok) {
    console.error("[runes] transcription upstream status", { status: response.status });

    return failure(
      HTTP_BAD_GATEWAY,
      "stt_upstream_error",
      `The transcription service answered with status ${response.status}`,
    );
  }

  let body: unknown = null;

  try {
    body = await response.json();
  } catch {
    body = null;
  }

  const text = readText(body);

  if (text === null) {
    return failure(
      HTTP_BAD_GATEWAY,
      "stt_invalid_response",
      "The transcription service returned no text",
    );
  }

  return {
    status: HTTP_OK,
    body: { text, language: STT_LANGUAGE, model: STT_MODEL, latencyMs },
  };
}
