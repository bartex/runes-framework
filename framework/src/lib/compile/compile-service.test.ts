import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IN_MEMORY_DATABASE, openDatabase, type RunesDatabase } from "@/lib/db/connection";
import type { VerifyResult } from "@/lib/runes/engine";
import type { ServiceResult } from "@/lib/server/result";
import { buildRepairMessage, compileDiff, type CompileRequest } from "./compile-service";
import { RateLimiter } from "./rate-limit";

const SESSION = "77777777-7777-4777-8777-777777777777";
const ENV_KEYS = [
  "FIREWORKS_API_KEY",
  "RUNES_MODEL_API_KEY",
  "RUNES_MODEL_BASE_URL",
  "RUNES_SLM_MODEL",
] as const;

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

  it("adds live telemetry with breach state to the snapshot", async () => {
    const result = unwrap(
      await compileDiff(database, SESSION, request({ presetId: "canvas-reflow" })),
    );

    expect(result.snapshot.text).toContain("metrics_live:");
    expect(result.snapshot.text).toMatch(
      /- temperature: latest=6\d\d\.\d °C on Turbine-T1 \(threshold 580 -> BREACH\)/,
    );
    expect(result.snapshot.text).toContain("shown in pressure_kpi");
  });

  it("refuses free text when no key is configured", async () => {
    const result = await compileDiff(database, SESSION, request());

    expect(errorCode(result)).toBe("offline_no_preset");
  });

  it("refuses an unknown preset id", async () => {
    const result = await compileDiff(database, SESSION, request({ presetId: "nope" }));

    expect(errorCode(result)).toBe("unknown_preset");
  });

  it("refuses the MOC preset until the work order module exists", async () => {
    const result = await compileDiff(database, SESSION, request({ presetId: "moc-escalation" }));

    expect(errorCode(result)).toBe("preset_not_applicable");
    expect(result.ok ? "" : result.error.message).toContain("preset 3");
  });

  it("refuses live mode without a key", async () => {
    const result = await compileDiff(database, SESSION, request({ mode: "live" }));

    expect(errorCode(result)).toBe("live_unavailable");
  });

  it("refuses a stale expectedVersion and reports the current one", async () => {
    const result = await compileDiff(
      database,
      SESSION,
      request({ presetId: "canvas-reflow", expectedVersion: 7 }),
    );

    expect(errorCode(result)).toBe("version_conflict");
    expect(result.ok ? null : result.error.details).toEqual({ currentVersion: 1 });
  });
});

describe("compile against a self-hosted model", () => {
  it("runs live without any API key and sends no Authorization header", async () => {
    process.env.RUNES_MODEL_BASE_URL = "http://localhost:8000/v1";
    process.env.RUNES_SLM_MODEL = "runes-slm";

    const fetchMock = vi.fn(async () =>
      Response.json({
        choices: [{ message: { content: '{"summary":"x","ops":[]}' } }],
        usage: { prompt_tokens: 50, completion_tokens: 5 },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = unwrap(await compileDiff(database, SESSION, request()));

    expect(result.mode).toBe("live");
    expect(result.modelId).toBe("runes-slm");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    const sent = JSON.parse(String(init.body)) as Record<string, unknown>;

    expect(url).toBe("http://localhost:8000/v1/chat/completions");
    expect(headers.authorization).toBeUndefined();
    expect(sent.chat_template_kwargs).toBeUndefined();
  });
});

describe("compile with a model key", () => {
  it("runs an instant preset without calling the model when asked", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = unwrap(
      await compileDiff(database, SESSION, request({ presetId: "canvas-reflow", mode: "preset" })),
    );

    expect(result.mode).toBe("preset");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After once the session budget is spent", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ choices: [{ message: { content: '{"summary":"x","ops":[]}' } }] }),
      ),
    );
    const limiter = new RateLimiter({
      windowMs: 60_000,
      maxPerSession: 1,
      maxConcurrentPerSession: 1,
      maxGlobal: 10,
    });

    await compileDiff(database, SESSION, request(), { limiter });
    const blocked = await compileDiff(database, SESSION, request(), { limiter });

    expect(errorCode(blocked)).toBe("rate_limited");
    expect(blocked.ok ? 0 : blocked.error.status).toBe(429);
    expect(blocked.ok ? 0 : blocked.error.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("releases the concurrency slot when the model call fails", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("boom");
      }),
    );
    const limiter = new RateLimiter({
      windowMs: 60_000,
      maxPerSession: 5,
      maxConcurrentPerSession: 1,
      maxGlobal: 10,
    });

    await compileDiff(database, SESSION, request(), { limiter });
    const second = await compileDiff(database, SESSION, request(), { limiter });

    expect(errorCode(second)).toBe("model_network");
  });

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
    expect(result.modelId).toBe("accounts/fireworks/models/muse-glimmer-30b");
    expect(result.metrics?.promptTokens).toBe(420);
    expect(result.metrics?.completionTokens).toBe(60);
    expect(result.metrics?.tokensPerSec).toBeGreaterThan(0);
    expect(result.verification.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.fireworks.ai/inference/v1/chat/completions");
    expect(init.headers).toMatchObject({ authorization: "Bearer test-key" });

    const sent = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(sent.reasoning_effort).toBe("low");
  });

  it("sends the live DOM tree in the user message and reports it back", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    const fetchMock = vi.fn(async () =>
      Response.json({
        choices: [
          {
            message: {
              content:
                '{"summary":"x","ops":[{"op":"update_theme","changes":{"accent":"#2552d0"}}]}',
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const domSnapshot = [
      {
        runeId: "shell_header",
        kind: "shell",
        parentRuneId: null,
        label: "Runes Plant Ops",
        rect: { x: 0, y: 0, w: 1440, h: 56 },
        visible: true,
      },
      {
        runeId: "block_temperature_trend",
        kind: "block",
        parentRuneId: null,
        label: "Temperature",
        rect: { x: 16, y: 72, w: 704, h: 336 },
        visible: true,
      },
    ];

    const result = unwrap(await compileDiff(database, SESSION, request({ domSnapshot })));

    expect(result.dom?.nodeCount).toBe(2);
    expect(result.dom?.text).toContain("LIVE DOM TREE (2 nodes");
    expect(result.dom?.text).toContain("block_temperature_trend block [16,72 704x336]");

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const sent = JSON.parse(String(init.body)) as { messages: { content: string }[] };
    expect(sent.messages[1].content).toContain("LIVE DOM TREE (2 nodes");
  });

  it("caps an oversized DOM snapshot and omits it when absent", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ choices: [{ message: { content: '{"summary":"x","ops":[]}' } }] }),
      ),
    );

    const many = Array.from({ length: 120 }, (_, index) => ({
      runeId: `block_${index}`,
      kind: "block",
      parentRuneId: null,
      label: "",
      rect: { x: 0, y: 0, w: 10, h: 10 },
      visible: true,
    }));
    const capped = unwrap(await compileDiff(database, SESSION, request({ domSnapshot: many })));
    const absent = unwrap(await compileDiff(database, SESSION, request()));

    expect(capped.dom?.nodeCount).toBe(80);
    expect(absent.dom).toBeNull();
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

    expect(errorCode(result)).toBe("model_network");
  });

  it("reports an error status from the endpoint", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("secret upstream detail: org-1234", { status: 429 })),
    );

    const result = await compileDiff(database, SESSION, request());
    const serialized = JSON.stringify(result);

    expect(errorCode(result)).toBe("model_upstream_status");
    expect(result.ok ? 0 : result.error.status).toBe(502);
    expect(result.ok ? "" : result.error.message).toContain("429");
    expect(serialized).not.toContain("org-1234");
  });

  it("reports a timeout without leaking details", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("The operation timed out", "TimeoutError");
      }),
    );

    const result = await compileDiff(database, SESSION, request());

    expect(errorCode(result)).toBe("model_timeout");
    expect(result.ok ? 0 : result.error.status).toBe(504);
  });
});

describe("one-shot verify() repair", () => {
  const overlapDiff = {
    summary: "Shuffle cards",
    ops: [
      {
        op: "update_dashboard_block",
        blockId: "pressure_kpi",
        changes: { position: { x: 0, y: 0, w: 3, h: 2 } },
      },
    ],
  };
  const fixedDiff = {
    summary: "Cyan accent",
    ops: [{ op: "update_theme", changes: { accent: "#22d3ee" } }],
  };

  function completionWith(diff: unknown, promptTokens: number) {
    return Response.json({
      choices: [{ message: { content: JSON.stringify(diff) } }],
      usage: { prompt_tokens: promptTokens, completion_tokens: 20 },
    });
  }

  it("retries once with the verify error and returns the repaired diff", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(completionWith(overlapDiff, 400))
      .mockResolvedValueOnce(completionWith(fixedDiff, 480));
    vi.stubGlobal("fetch", fetchMock);

    const result = unwrap(await compileDiff(database, SESSION, request({ prompt: "Shuffle" })));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.verification.ok).toBe(true);
    expect(result.diff).toEqual(fixedDiff);
    expect(result.metrics).toMatchObject({
      attempts: 2,
      repaired: true,
      promptTokens: 880,
      completionTokens: 40,
    });

    const [, repairInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    const sent = JSON.parse(String(repairInit.body)) as {
      messages: { role: string; content: string }[];
    };
    const roles = sent.messages.map((message) => message.role);
    const repairMessage = sent.messages[3].content;

    expect(roles).toEqual(["system", "user", "assistant", "user"]);
    expect(JSON.parse(sent.messages[2].content)).toEqual(overlapDiff);
    expect(repairMessage).toContain(
      "Your previous diff was rejected by verify() and was NOT applied to the graph: block_overlap:",
    );
    expect(repairMessage).toContain("without overlapping any existing blocks");
  });

  it("returns an honest verify failure after at most two model calls", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(completionWith(overlapDiff, 400))
      .mockResolvedValueOnce(completionWith(overlapDiff, 480))
      .mockResolvedValue(completionWith(fixedDiff, 1));
    vi.stubGlobal("fetch", fetchMock);

    const result = unwrap(await compileDiff(database, SESSION, request({ prompt: "Shuffle" })));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.verification.ok).toBe(false);
    expect(result.verification.errors.map((error) => error.code)).toContain("block_overlap");
    expect(result.metrics).toMatchObject({ attempts: 2, repaired: false });
  });

  it("keeps the first failure when the repair call itself errors", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(completionWith(overlapDiff, 400))
      .mockRejectedValueOnce(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);

    const result = unwrap(await compileDiff(database, SESSION, request({ prompt: "Shuffle" })));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.verification.ok).toBe(false);
    expect(result.diff).toEqual(overlapDiff);
    expect(result.metrics).toMatchObject({ attempts: 1, repaired: false });
  });

  it("repairs a schema-invalid diff once, with the block config hint", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    const whereDiff = {
      summary: "Only T13",
      ops: [
        {
          op: "update_dashboard_block",
          blockId: "pressure_kpi",
          changes: { config: { where: { asset: "T13" } }, metricKey: 7 },
        },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(completionWith(whereDiff, 400))
      .mockResolvedValueOnce(completionWith(fixedDiff, 480));
    vi.stubGlobal("fetch", fetchMock);

    const result = unwrap(await compileDiff(database, SESSION, request({ prompt: "Only T13" })));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.verification.ok).toBe(true);
    expect(result.metrics).toMatchObject({ attempts: 2, repaired: true });
  });

  it("does not retry a diff that already passes verify()", async () => {
    process.env.FIREWORKS_API_KEY = "test-key";
    const fetchMock = vi.fn().mockResolvedValue(completionWith(fixedDiff, 400));
    vi.stubGlobal("fetch", fetchMock);

    const result = unwrap(await compileDiff(database, SESSION, request({ prompt: "Cyan" })));

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result.metrics).toMatchObject({ attempts: 1, repaired: false });
  });
});

describe("buildRepairMessage hints", () => {
  function failedWith(code: string, message: string): VerifyResult {
    return {
      ok: false,
      checks: [],
      errors: [{ check: "schema", code, message, path: "ops[0]" }],
      warnings: [],
    };
  }

  it("lists the exact field types for a bad add_field type", () => {
    const message = buildRepairMessage(
      failedWith("invalid_diff_schema", "ops.0.field.type: Invalid option"),
    );

    expect(message).toContain('"datetime" for timestamps');
    expect(message).toContain('{"op":"add_field","entityId","field":');
  });

  it("asks for a defaultValue or an optional field when records exist", () => {
    const message = buildRepairMessage(
      failedWith("required_field_without_default", "Required field needs a defaultValue"),
    );

    expect(message).toContain("set required to false, or give the field a defaultValue");
  });

  it("names the timeseries assetIds filter for an unknown config key", () => {
    const message = buildRepairMessage(
      failedWith("invalid_diff_schema", 'ops.0.block.config: Unrecognized key: "where"'),
    );

    expect(message).toContain("assetIds? (array of asset ids or names");
  });

  it("points block_missing at add_dashboard_block", () => {
    const message = buildRepairMessage(
      failedWith("block_missing", 'Cannot update unknown dashboard block "active_alarms"'),
    );

    expect(message).toContain("use add_dashboard_block");
    expect(message).toContain("without overlapping any existing blocks");
  });

  it("adds no hint for errors it has no advice for", () => {
    const message = buildRepairMessage(failedWith("block_overlap", "Blocks overlap"));

    expect(message).toBe(
      "Your previous diff was rejected by verify() and was NOT applied to the graph: block_overlap: Blocks overlap. Return a COMPLETE replacement Atomic Graph Diff JSON against the unchanged graph (do NOT emit update_dashboard_block for a block your rejected diff tried to add), without overlapping any existing blocks.",
    );
  });

  it("says the rejected diff was not applied, so added blocks must be re-added", () => {
    const message = buildRepairMessage(failedWith("block_overlap", "Blocks overlap"));

    expect(message).toContain("was NOT applied to the graph");
    expect(message).toContain("do NOT emit update_dashboard_block for a block");
  });

  it.each([
    ["block_entity_required", 'Block "open_alarms_table" of type alarm_table needs an entityId'],
    ["block_entity_missing", 'Block "open_alarms_table" points to unknown entity "alarms"'],
    ["invalid_diff_schema", 'ops.0.block.config: Unrecognized key: "entityId"'],
  ])("reminds that tables need a top-level entityId for %s", (code, text) => {
    const message = buildRepairMessage(failedWith(code, text));

    expect(message).toContain('need a top-level "entityId" on the block object');
    expect(message).toContain("not a key inside config");
  });
});
