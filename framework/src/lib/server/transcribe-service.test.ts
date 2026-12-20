import { describe, expect, it, vi } from "vitest";
import {
  MAX_AUDIO_BYTES,
  resolveSttConfig,
  STT_LANGUAGE,
  STT_MODEL,
  transcribeAudio,
} from "./transcribe-service";

const STT_ENV = { RUNES_STT_BASE_URL: "  https://stt.example.test/  " };

interface FetchCall {
  url: string;
  init: RequestInit | undefined;
}

function recordingFetch(response: Response | Error) {
  const calls: FetchCall[] = [];
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });

    if (response instanceof Error) {
      throw response;
    }

    return response;
  });

  return { fetchImpl, calls };
}

function audioFile(size = 32): File {
  return new File([new Uint8Array(size)], "speech.webm", { type: "audio/webm" });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("resolveSttConfig", () => {
  it("trims the base URL and strips trailing slashes", () => {
    expect(resolveSttConfig(STT_ENV)).toEqual({
      baseUrl: "https://stt.example.test",
      apiKey: null,
    });
    expect(resolveSttConfig({ RUNES_STT_BASE_URL: "   " })).toBeNull();
    expect(resolveSttConfig({})).toBeNull();
  });
});

describe("transcribeAudio", () => {
  it("returns 503 stt_not_configured without calling fetch", async () => {
    const { fetchImpl, calls } = recordingFetch(jsonResponse({ text: "x" }));
    const outcome = await transcribeAudio({}, audioFile(), fetchImpl);

    expect(outcome.status).toBe(503);
    expect(outcome.body).toEqual({
      error: "stt_not_configured",
      message: "Voice transcription endpoint is not configured. Set RUNES_STT_BASE_URL.",
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects audio larger than 10 MB with 413", async () => {
    const { fetchImpl, calls } = recordingFetch(jsonResponse({ text: "x" }));
    const outcome = await transcribeAudio(STT_ENV, audioFile(MAX_AUDIO_BYTES + 1), fetchImpl);

    expect(outcome.status).toBe(413);
    expect(outcome.body).toMatchObject({ error: "payload_too_large" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing or empty file with 400", async () => {
    const { fetchImpl } = recordingFetch(jsonResponse({ text: "x" }));

    const missing = await transcribeAudio(STT_ENV, null, fetchImpl);
    const empty = await transcribeAudio(STT_ENV, audioFile(0), fetchImpl);

    expect(missing.status).toBe(400);
    expect(empty.status).toBe(400);
  });

  it("forwards multipart audio with the Whisper model and English only", async () => {
    const { fetchImpl, calls } = recordingFetch(jsonResponse({ text: "  Add a pressure chart  " }));
    const outcome = await transcribeAudio(STT_ENV, audioFile(), fetchImpl);

    expect(outcome.status).toBe(200);
    expect(outcome.body).toMatchObject({
      text: "Add a pressure chart",
      language: "en",
      model: "onnx-community/whisper-large-v3-turbo",
    });
    expect(calls[0].url).toBe("https://stt.example.test/v1/audio/transcriptions");
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.signal).toBeInstanceOf(AbortSignal);

    const form = calls[0].init?.body as FormData;
    const file = form.get("file") as File;

    expect(form.get("model")).toBe(STT_MODEL);
    expect(form.get("language")).toBe(STT_LANGUAGE);
    expect(file.name).toBe("speech.webm");
    expect(file.size).toBe(32);
  });

  it("maps an upstream error to 502 without leaking the body", async () => {
    const response = new Response('{"detail":"secret-token-123 failed"}', { status: 500 });
    const { fetchImpl } = recordingFetch(response);
    const outcome = await transcribeAudio(STT_ENV, audioFile(), fetchImpl);

    expect(outcome.status).toBe(502);
    expect(outcome.body).toEqual({
      error: "stt_upstream_error",
      message: "The transcription service answered with status 500",
    });
    expect(JSON.stringify(outcome.body)).not.toContain("secret-token-123");
  });

  it("maps a missing text field to 502", async () => {
    const { fetchImpl } = recordingFetch(jsonResponse({ segments: [] }));
    const outcome = await transcribeAudio(STT_ENV, audioFile(), fetchImpl);

    expect(outcome.status).toBe(502);
    expect(outcome.body).toMatchObject({ error: "stt_invalid_response" });
  });

  it("maps a timeout to 504", async () => {
    const timeout = new Error("The operation was aborted due to timeout");
    timeout.name = "TimeoutError";
    const { fetchImpl } = recordingFetch(timeout);
    const outcome = await transcribeAudio(STT_ENV, audioFile(), fetchImpl);

    expect(outcome.status).toBe(504);
    expect(outcome.body).toMatchObject({ error: "stt_timeout" });
  });

  it("maps a network failure to 502 unreachable", async () => {
    const { fetchImpl } = recordingFetch(new TypeError("fetch failed"));
    const outcome = await transcribeAudio(STT_ENV, audioFile(), fetchImpl);

    expect(outcome.status).toBe(502);
    expect(outcome.body).toMatchObject({ error: "stt_unreachable" });
  });

  it("never sends FIREWORKS_API_KEY and only uses RUNES_MODEL_API_KEY", async () => {
    const fireworksOnly = recordingFetch(jsonResponse({ text: "hi" }));
    await transcribeAudio(
      { ...STT_ENV, FIREWORKS_API_KEY: "fw-secret-value" },
      audioFile(),
      fireworksOnly.fetchImpl,
    );
    const fireworksHeaders = fireworksOnly.calls[0].init?.headers as Record<string, string>;

    expect(fireworksHeaders.authorization).toBeUndefined();
    expect(JSON.stringify(fireworksHeaders)).not.toContain("fw-secret-value");

    const withRunesKey = recordingFetch(jsonResponse({ text: "hi" }));
    await transcribeAudio(
      { ...STT_ENV, FIREWORKS_API_KEY: "fw-secret-value", RUNES_MODEL_API_KEY: "runes-key" },
      audioFile(),
      withRunesKey.fetchImpl,
    );
    const runesHeaders = withRunesKey.calls[0].init?.headers as Record<string, string>;

    expect(runesHeaders.authorization).toBe("Bearer runes-key");
  });
});
