import { describe, expect, it } from "vitest";
import { GraphOpSchema } from "@/lib/runes/schema";
import {
  buildChatRequestBody,
  buildSystemPrompt,
  buildUserMessage,
  extractDiffJson,
  isQwen3Model,
  resolveModelRouterConfig,
  stripThinking,
} from "./model-router";

describe("model router config", () => {
  it("falls back to Fireworks defaults", () => {
    const config = resolveModelRouterConfig({});

    expect(config.baseUrl).toBe("https://api.fireworks.ai/inference/v1");
    expect(config.apiKey).toBeNull();
    expect(config.models.slm).toBe("accounts/fireworks/models/qwen3-4b");
    expect(config.models.base).toBe("accounts/fireworks/models/qwen3-4b");
    expect(config.models.frontier).toBe("accounts/fireworks/models/deepseek-v3p1");
  });

  it("accepts either key and a self-hosted base url", () => {
    const selfHosted = resolveModelRouterConfig({
      RUNES_MODEL_API_KEY: "rk",
      RUNES_MODEL_BASE_URL: "http://localhost:8000/v1",
      RUNES_SLM_MODEL: "runes-slm",
    });

    expect(resolveModelRouterConfig({ FIREWORKS_API_KEY: "fw" }).apiKey).toBe("fw");
    expect(selfHosted.apiKey).toBe("rk");
    expect(selfHosted.baseUrl).toBe("http://localhost:8000/v1");
    expect(selfHosted.models.slm).toBe("runes-slm");
  });

  it("treats an empty key as missing", () => {
    expect(resolveModelRouterConfig({ FIREWORKS_API_KEY: "" }).apiKey).toBeNull();
  });
});

describe("prompts", () => {
  it("names every op the schema accepts", () => {
    const systemPrompt = buildSystemPrompt();
    const opNames = GraphOpSchema.options.map((option) => option.shape.op.value);

    expect(opNames.length).toBeGreaterThan(0);

    for (const opName of opNames) {
      expect(systemPrompt).toContain(opName);
    }
  });

  it("adds the live DOM tree next to the graph snapshot when present", () => {
    const domTree = "LIVE DOM TREE (1 nodes, x,y,w,h in px):\n- shell_header shell [0,0 100x20]";
    const message = buildUserMessage("graph plant_ops v1", {}, "Add a panel", domTree);
    const parsed = JSON.parse(message) as { live_dom_tree?: string };

    expect(parsed.live_dom_tree).toBe(domTree);

    const withoutDom = JSON.parse(buildUserMessage("graph plant_ops v1", {}, "Add a panel")) as {
      live_dom_tree?: string;
    };
    expect(withoutDom.live_dom_tree).toBeUndefined();
  });

  it("carries the snapshot, the context and the request", () => {
    const message = buildUserMessage(
      "graph plant_ops v1",
      { targetRuneId: "block_temperature_trend", selectedRecordId: "alarm-0001" },
      "Add a work order module",
    );
    const parsed = JSON.parse(message) as {
      graph: string;
      active_context: Record<string, string | null>;
      request: string;
    };

    expect(parsed.graph).toBe("graph plant_ops v1");
    expect(parsed.active_context.selected_rune_id).toBe("block_temperature_trend");
    expect(parsed.active_context.selected_record_id).toBe("alarm-0001");
    expect(parsed.request).toBe("Add a work order module");
  });
});

describe("qwen3 system-1 mode", () => {
  it("detects qwen3 models only", () => {
    expect(isQwen3Model("accounts/fireworks/models/qwen3-4b")).toBe(true);
    expect(isQwen3Model("accounts/fireworks/models/deepseek-v3p1")).toBe(false);
  });

  it("turns thinking off for qwen3 models and leaves others alone", () => {
    const qwen = buildChatRequestBody("accounts/fireworks/models/qwen3-4b", "sys", "user");
    const frontier = buildChatRequestBody("accounts/fireworks/models/deepseek-v3p1", "sys", "user");

    expect(qwen.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(frontier.chat_template_kwargs).toBeUndefined();
    expect(qwen.model).toBe("accounts/fireworks/models/qwen3-4b");
  });

  it("strips thinking blocks before parsing", () => {
    expect(stripThinking('<think>hmm</think>{"a":1}')).toBe('{"a":1}');
  });
});

describe("extractDiffJson", () => {
  it("parses a clean JSON object", () => {
    expect(extractDiffJson('  {"summary":"x","ops":[]}  ').ok).toBe(true);
  });

  it("parses JSON wrapped in fences and commentary", () => {
    const result = extractDiffJson(
      'Here you go:\n```json\n{"summary":"x","ops":[{"op":"update_theme","changes":{"accent":"#22d3ee"}}]}\n```\nDone!',
    );

    expect(result.ok).toBe(true);
  });

  it("takes the first balanced object when text follows with more braces", () => {
    const result = extractDiffJson(
      '{"summary":"has } inside a string","ops":[]} and then {"stray": true}',
    );

    expect(result.ok && result.json).toEqual({ summary: "has } inside a string", ops: [] });
  });

  it("parses a diff that arrives inside a think block wrapper", () => {
    const result = extractDiffJson('<think>plan the ops</think>\n{"summary":"x","ops":[]}');

    expect(result.ok && result.json).toEqual({ summary: "x", ops: [] });
  });

  it("rejects text without a JSON object", () => {
    expect(extractDiffJson("no json here").ok).toBe(false);
    expect(extractDiffJson("{ broken").ok).toBe(false);
  });
});
