import { describe, expect, it } from "vitest";
import { GraphOpSchema } from "@/lib/runes/schema";
import systemPromptData from "./system-prompt.json";
import {
  buildChatRequestBody,
  buildSystemPrompt,
  buildUserMessage,
  buildRequestHeaders,
  extractDiffJson,
  isFireworksEndpoint,
  prefersLowReasoning,
  resolveModelRouterConfig,
  stripThinking,
} from "./model-router";

describe("model router config", () => {
  it("falls back to Fireworks defaults", () => {
    const config = resolveModelRouterConfig({});

    expect(config.baseUrl).toBe("https://api.fireworks.ai/inference/v1");
    expect(config.apiKey).toBeNull();
    expect(config.models.slm).toBe("accounts/fireworks/models/muse-glimmer-30b");
    expect(config.models.base).toBe("accounts/fireworks/models/muse-glimmer-30b");
    expect(config.hostingMode).toBe("offline-preset");
    expect(config.liveAvailable).toBe(false);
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
    expect(resolveModelRouterConfig({ FIREWORKS_API_KEY: "   " }).apiKey).toBeNull();
  });

  it("runs Fireworks mode when a key is set on the default endpoint", () => {
    const config = resolveModelRouterConfig({ FIREWORKS_API_KEY: "fw" });

    expect(config.hostingMode).toBe("fireworks");
    expect(config.liveAvailable).toBe(true);
  });

  it("runs self-hosted mode on a custom endpoint without any key", () => {
    const config = resolveModelRouterConfig({ RUNES_MODEL_BASE_URL: "http://localhost:8000/v1" });

    expect(config.apiKey).toBeNull();
    expect(config.hostingMode).toBe("self-hosted");
    expect(config.liveAvailable).toBe(true);
  });

  it("recognises Fireworks hosts and nothing else", () => {
    expect(isFireworksEndpoint("https://api.fireworks.ai/inference/v1")).toBe(true);
    expect(isFireworksEndpoint("https://inference.fireworks.ai/v1")).toBe(true);
    expect(isFireworksEndpoint("http://localhost:11434/v1")).toBe(false);
    expect(isFireworksEndpoint("https://fireworks.ai.attacker.example/v1")).toBe(false);
    expect(isFireworksEndpoint("not a url")).toBe(false);
  });

  it("never sends FIREWORKS_API_KEY to a self-hosted endpoint", () => {
    const config = resolveModelRouterConfig({
      FIREWORKS_API_KEY: "fw-secret",
      RUNES_MODEL_BASE_URL: "http://localhost:8000/v1",
    });

    expect(config.hostingMode).toBe("self-hosted");
    expect(config.apiKey).toBeNull();
    expect(buildRequestHeaders(config.apiKey).authorization).toBeUndefined();
  });

  it("uses RUNES_MODEL_API_KEY for a self-hosted endpoint that needs one", () => {
    const config = resolveModelRouterConfig({
      FIREWORKS_API_KEY: "fw-secret",
      RUNES_MODEL_API_KEY: "local-key",
      RUNES_MODEL_BASE_URL: "https://gpu.internal.example/v1",
    });

    expect(config.apiKey).toBe("local-key");
  });

  it("does not treat plain http Fireworks URLs as Fireworks, so keys never travel in clear text", () => {
    const config = resolveModelRouterConfig({
      FIREWORKS_API_KEY: "fw-secret",
      RUNES_MODEL_BASE_URL: "http://api.fireworks.ai/inference/v1",
    });

    expect(isFireworksEndpoint("http://api.fireworks.ai/inference/v1")).toBe(false);
    expect(config.hostingMode).toBe("self-hosted");
    expect(config.apiKey).toBeNull();
  });

  it("accepts a fully qualified Fireworks host with a trailing dot", () => {
    const config = resolveModelRouterConfig({
      FIREWORKS_API_KEY: "fw-secret",
      RUNES_MODEL_BASE_URL: "https://api.fireworks.ai./inference/v1",
    });

    expect(isFireworksEndpoint("https://api.fireworks.ai./inference/v1")).toBe(true);
    expect(config.hostingMode).toBe("fireworks");
    expect(config.apiKey).toBe("fw-secret");
  });

  it("strips trailing slashes from the base URL", () => {
    const config = resolveModelRouterConfig({
      RUNES_MODEL_BASE_URL: "http://localhost:8000/v1///",
    });

    expect(config.baseUrl).toBe("http://localhost:8000/v1");
  });

  it("sends the Authorization header only when a key exists", () => {
    expect(buildRequestHeaders(null)).toEqual({ "content-type": "application/json" });
    expect(buildRequestHeaders("k")).toEqual({
      "content-type": "application/json",
      authorization: "Bearer k",
    });
  });
});

describe("prompts", () => {
  it("reads the system prompt from the shared JSON used by the Python bench", () => {
    expect(buildSystemPrompt()).toBe(systemPromptData.systemPrompt);
    expect(buildSystemPrompt()).toContain("Allowed Guards (there is no require_field guard):");
  });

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

describe("model request options", () => {
  it("asks Muse Glimmer for low reasoning effort", () => {
    expect(prefersLowReasoning("accounts/fireworks/models/muse-glimmer-30b")).toBe(true);
    expect(prefersLowReasoning("accounts/fireworks/models/deepseek-v3p1")).toBe(false);
  });

  it("sends low reasoning effort for Muse Glimmer and nothing extra for other models", () => {
    const muse = buildChatRequestBody("accounts/fireworks/models/muse-glimmer-30b", "sys", "user");
    const other = buildChatRequestBody("accounts/fireworks/models/deepseek-v3p1", "sys", "user");

    expect(muse.reasoning_effort).toBe("low");
    expect(muse.chat_template_kwargs).toBeUndefined();
    expect(other.reasoning_effort).toBeUndefined();
    expect(other.chat_template_kwargs).toBeUndefined();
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
