import { describe, expect, it, vi } from "vitest";
import { testModelConnection } from "./connection-service";

const SELF_HOSTED_BASE_URL = "http://localhost:8000/v1";
const SELF_HOSTED_ENV = {
  RUNES_MODEL_BASE_URL: SELF_HOSTED_BASE_URL,
  RUNES_SLM_MODEL: "runes-1-30b",
};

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

function modelsResponse(modelIds: string[], status = 200): Response {
  const body = JSON.stringify({ data: modelIds.map((id) => ({ id, object: "model" })) });

  return new Response(body, { status, headers: { "content-type": "application/json" } });
}

describe("testModelConnection", () => {
  it("reports ready when the model is listed in /models", async () => {
    const { fetchImpl, calls } = recordingFetch(modelsResponse(["runes-1-30b"]));
    const result = await testModelConnection(SELF_HOSTED_ENV, fetchImpl);

    expect(result.ok).toBe(true);
    expect(result.status).toBe("ready");
    expect(result.modelFound).toBe(true);
    expect(result.modelId).toBe("runes-1-30b");
    expect(result.hostingMode).toBe("self-hosted");
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.message).toBe(`Connected · runes-1-30b ready (${result.latencyMs} ms)`);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${SELF_HOSTED_BASE_URL}/models`);
    expect(calls[0].init?.method).toBe("GET");
    expect(calls[0].init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("reports model_missing when the endpoint lists other models", async () => {
    const { fetchImpl } = recordingFetch(modelsResponse(["other-model"]));
    const result = await testModelConnection(SELF_HOSTED_ENV, fetchImpl);

    expect(result.ok).toBe(true);
    expect(result.status).toBe("model_missing");
    expect(result.modelFound).toBe(false);
    expect(result.message).toBe(
      `Endpoint reachable (${result.latencyMs} ms), but model runes-1-30b was not listed in /models`,
    );
  });

  it("reports model_missing when the body has no data array", async () => {
    const response = new Response("<html>ok</html>", { status: 200 });
    const { fetchImpl } = recordingFetch(response);
    const result = await testModelConnection(SELF_HOSTED_ENV, fetchImpl);

    expect(result.ok).toBe(true);
    expect(result.status).toBe("model_missing");
    expect(result.modelFound).toBe(false);
  });

  it("reports an HTTP error without leaking the response body", async () => {
    const body = '{"error":"invalid key fw-secret-value"}';
    const response = new Response(body, { status: 503 });
    const { fetchImpl } = recordingFetch(response);
    const result = await testModelConnection(SELF_HOSTED_ENV, fetchImpl);

    expect(result.ok).toBe(false);
    expect(result.status).toBe("error");
    expect(result.httpStatus).toBe(503);
    expect(result.modelFound).toBe(false);
    expect(result.message).toBe("The endpoint answered with status 503");
    expect(result.message).not.toContain("fw-secret-value");
  });

  it("reports a timeout when the fetch aborts", async () => {
    const timeoutError = new Error("The operation was aborted due to timeout");
    timeoutError.name = "TimeoutError";
    const { fetchImpl } = recordingFetch(timeoutError);
    const result = await testModelConnection(SELF_HOSTED_ENV, fetchImpl);

    expect(result.ok).toBe(false);
    expect(result.status).toBe("error");
    expect(result.httpStatus).toBeUndefined();
    expect(result.message).toBe("The endpoint did not answer within 10 seconds");
  });

  it("reports a network failure when the endpoint cannot be reached", async () => {
    const networkError = new TypeError("fetch failed");
    const { fetchImpl } = recordingFetch(networkError);
    const result = await testModelConnection(SELF_HOSTED_ENV, fetchImpl);

    expect(result.ok).toBe(false);
    expect(result.status).toBe("error");
    expect(result.message).toBe("The endpoint could not be reached");
  });

  it("returns offline immediately in offline demo mode without calling fetch", async () => {
    const { fetchImpl, calls } = recordingFetch(modelsResponse(["anything"]));
    const result = await testModelConnection({}, fetchImpl);

    expect(result.ok).toBe(false);
    expect(result.status).toBe("offline");
    expect(result.hostingMode).toBe("offline-preset");
    expect(result.modelFound).toBe(false);
    expect(result.latencyMs).toBe(0);
    expect(result.message).toBe(
      "Offline demo mode. Set RUNES_MODEL_BASE_URL or FIREWORKS_API_KEY to enable live calls.",
    );
    expect(calls).toHaveLength(0);
  });

  it("never sends FIREWORKS_API_KEY to a self-hosted endpoint", async () => {
    const env = {
      ...SELF_HOSTED_ENV,
      FIREWORKS_API_KEY: "fw-secret-value",
    };
    const { fetchImpl, calls } = recordingFetch(modelsResponse(["runes-1-30b"]));
    const result = await testModelConnection(env, fetchImpl);
    const headers = (calls[0].init?.headers ?? {}) as Record<string, string>;

    expect(result.hostingMode).toBe("self-hosted");
    expect(headers.authorization).toBeUndefined();
    expect(JSON.stringify(headers)).not.toContain("fw-secret-value");
    expect(JSON.stringify(result)).not.toContain("fw-secret-value");
  });

  it("sends the hosted provider key only to a Fireworks endpoint", async () => {
    const env = {
      FIREWORKS_API_KEY: "fw-secret-value",
      RUNES_SLM_MODEL: "accounts/fireworks/models/muse-glimmer-30b",
    };
    const { fetchImpl, calls } = recordingFetch(
      modelsResponse(["accounts/fireworks/models/muse-glimmer-30b"]),
    );
    const result = await testModelConnection(env, fetchImpl);
    const headers = (calls[0].init?.headers ?? {}) as Record<string, string>;

    expect(result.hostingMode).toBe("fireworks");
    expect(result.status).toBe("ready");
    expect(calls[0].url).toBe("https://api.fireworks.ai/inference/v1/models");
    expect(headers.authorization).toBe("Bearer fw-secret-value");
  });
});
