import { describe, expect, it } from "vitest";
import { createSpeechRecognizer, readTranscript } from "./speech";

describe("speech helper", () => {
  it("returns null when the browser has no speech recognition, a safe fallback", () => {
    expect(createSpeechRecognizer()).toBeNull();
  });

  it("joins transcript parts and collapses whitespace", () => {
    const event = {
      results: [{ transcript: " Add a trend " }, { transcript: "for Turbine T2 " }],
    };

    expect(readTranscript(event)).toBe("Add a trend for Turbine T2");
    expect(readTranscript({ results: [] })).toBe("");
  });
});
