import { describe, expect, it } from "vitest";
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
    const byRunesKey = resolveModelRouterConfig({ RUNES_MODEL_API_KEY: "rk" });
    const byFireworksKey = resolveModelRouterConfig({ FIREWORKS_API_KEY: "fw" });
    const selfHosted = resolveModelRouterConfig({
      FIREWORKS_API_KEY: "fw",
      RUNES_MODEL_BASE_URL: "http://localhost:8000/v1",
      RUNES_SLM_MODEL: "runes-slm",
    });

    expect(byRunesKey.apiKey).toBe("rk");
    expect(byFireworksKey.apiKey).toBe("fw");
    expect(selfHosted.baseUrl).toBe("http://localhost:8000/v1");
    expect(selfHosted.models.slm).toBe("runes-slm");
  });

  it("treats an empty key as missing", () => {
    expect(resolveModelRouterConfig({ FIREWORKS_API_KEY: "" }).apiKey).toBeNull();
  });
});

describe("prompts", () => {
  it("names every op, every guard and the output rule", () => {
    const systemPrompt = buildSystemPrompt();

    expect(systemPrompt).toContain("update_surface");
    expect(systemPrompt).toContain("require_non_empty, forbid_when, numeric_compare");
    expect(systemPrompt).toContain("no require_field");
    expect(systemPrompt).toContain("ONLY a clean JSON object");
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
    const result = extractDiffJson('{"summary":"x","ops":[]}');

    expect(result.ok).toBe(true);
  });

  it("parses JSON wrapped in markdown fences and commentary", () => {
    const result = extractDiffJson(
      'Here you go:\n```json\n{"summary":"x","ops":[{"op":"update_theme","changes":{"accent":"#22d3ee"}}]}\n```\nDone!',
    );

    expect(result.ok).toBe(true);
  });

  it("rejects text without a JSON object", () => {
    expect(extractDiffJson("no json here").ok).toBe(false);
    expect(extractDiffJson("{ broken").ok).toBe(false);
  });
});
