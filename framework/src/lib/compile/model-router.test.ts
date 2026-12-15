import { describe, expect, it } from "vitest";
import { GraphOpSchema } from "@/lib/runes/schema";
import {
  buildSystemPrompt,
  buildUserMessage,
  extractDiffJson,
  resolveModelRouterConfig,
} from "./model-router";

describe("model router config", () => {
  it("falls back to Fireworks defaults", () => {
    const config = resolveModelRouterConfig({});

    expect(config.baseUrl).toBe("https://api.fireworks.ai/inference/v1");
    expect(config.apiKey).toBeNull();
    expect(config.models.slm).toBe("accounts/fireworks/models/qwen3-8b");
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

  it("rejects text without a JSON object", () => {
    expect(extractDiffJson("no json here").ok).toBe(false);
    expect(extractDiffJson("{ broken").ok).toBe(false);
  });
});
