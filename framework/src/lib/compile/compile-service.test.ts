import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IN_MEMORY_DATABASE, openDatabase, type RunesDatabase } from "@/lib/db/connection";
import type { ServiceResult } from "@/lib/server/result";
import { compileDiff, type CompileRequest } from "./compile-service";

const SESSION = "77777777-7777-4777-8777-777777777777";
const ENV_KEYS = ["FIREWORKS_API_KEY", "RUNES_MODEL_API_KEY", "RUNES_MODEL_BASE_URL"] as const;

let database: RunesDatabase;
let savedEnv: Record<string, string | undefined>;

function request(overrides: Partial<CompileRequest> = {}): CompileRequest {
  return {
    prompt: "Add a work orders module",
    modelSlot: "slm",
    ...overrides,
  };
}

function unwrap<T>(result: ServiceResult<T>): T {
  if (!result.ok) {
    throw new Error(`${result.error.code}: ${result.error.message}`);
  }

  return result.data;
}

function errorCode<T>(result: ServiceResult<T>): string {
  return result.ok ? "ok" : result.error.code;
}

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }

  database = openDatabase(IN_MEMORY_DATABASE);
});

afterEach(() => {
  database.close();
  vi.unstubAllGlobals();

  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("compile without a model key", () => {
  it("runs a preset and labels the result as offline", async () => {
    const result = unwrap(
      await compileDiff(database, SESSION, request({ presetId: "work-orders-module" })),
    );

    expect(result.mode).toBe("offline-preset");
    expect(result.modelId).toBeNull();
    expect(result.metrics).toBeNull();
    expect(result.verification.ok).toBe(true);
    expect(result.snapshot.text).toContain("graph plant_ops v1");
    expect(result.snapshot.estimatedTokens).toBeGreaterThan(100);
  });

  it("refuses free text when no key is configured", async () => {
    const result = await compileDiff(database, SESSION, request());

    expect(errorCode(result)).toBe("offline_no_preset");
  });

  it("refuses an unknown preset id", async () => {
    const result = await compileDiff(database, SESSION, request({ presetId: "nope" }));

    expect(errorCode(result)).toBe("offline_no_preset");
  });
});

describe("compile with a model key", () => {
  it("calls the endpoint, measures the run and verifies the diff", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";

    const diff = {
      summary: "Cyan accent",
      ops: [{ op: "update_theme", changes: { accent: "#22d3ee" } }],
    };
    const fetchMock = vi.fn(async () =>
      Response.json({
        choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(diff)}\n\`\`\`` } }],
        usage: { prompt_tokens: 420, completion_tokens: 60 },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = unwrap(await compileDiff(database, SESSION, request({ prompt: "Cyan accent" })));

    expect(result.mode).toBe("live");
    expect(result.modelId).toBe("accounts/fireworks/models/qwen3-8b");
    expect(result.metrics?.promptTokens).toBe(420);
    expect(result.metrics?.completionTokens).toBe(60);
    expect(result.metrics?.tokensPerSec).toBeGreaterThan(0);
    expect(result.verification.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.fireworks.ai/inference/v1/chat/completions");
    expect(init.headers).toMatchObject({ authorization: "Bearer test-key" });
  });

  it("reports model output that is not JSON", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ choices: [{ message: { content: "sure thing!" } }] })),
    );

    const result = await compileDiff(database, SESSION, request());

    expect(errorCode(result)).toBe("invalid_model_output");
  });

  it("reports an unreachable endpoint", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect ECONNREFUSED");
      }),
    );

    const result = await compileDiff(database, SESSION, request());

    expect(errorCode(result)).toBe("model_unreachable");
  });

  it("reports an error status from the endpoint", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("rate limited", { status: 429 })),
    );

    const result = await compileDiff(database, SESSION, request());

    expect(errorCode(result)).toBe("model_unreachable");
    expect(result.ok ? "" : result.error.message).toContain("429");
  });
});
