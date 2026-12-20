import { describe, expect, it, vi } from "vitest";
import {
  audioFileName,
  captureFailureMessage,
  isMacPlatform,
  isVoiceShortcut,
  pickRecorderMimeType,
  requestTranscription,
  SILENCE_INITIAL,
  SILENCE_STOP_MS,
  silenceStep,
  voiceShortcutLabel,
  type SilenceState,
} from "./voice";

function shortcut(overrides: Partial<Parameters<typeof isVoiceShortcut>[0]> = {}) {
  return {
    key: "M",
    metaKey: false,
    ctrlKey: false,
    shiftKey: true,
    altKey: false,
    ...overrides,
  };
}

describe("recorder format", () => {
  it("prefers webm opus and falls back in order", () => {
    expect(pickRecorderMimeType(() => true)).toBe("audio/webm;codecs=opus");
    expect(pickRecorderMimeType((type) => type === "audio/webm")).toBe("audio/webm");
    expect(pickRecorderMimeType((type) => type === "audio/mp4")).toBe("audio/mp4");
    expect(pickRecorderMimeType(() => false)).toBe("");
  });

  it("names the upload after the container", () => {
    expect(audioFileName("audio/webm;codecs=opus")).toBe("speech.webm");
    expect(audioFileName("audio/mp4")).toBe("speech.mp4");
    expect(audioFileName("audio/ogg")).toBe("speech.ogg");
    expect(audioFileName("")).toBe("speech.webm");
  });
});

describe("voice shortcut", () => {
  it("uses Cmd+Shift+M on Mac and Ctrl+Shift+M elsewhere", () => {
    expect(isVoiceShortcut(shortcut({ metaKey: true }), true)).toBe(true);
    expect(isVoiceShortcut(shortcut({ ctrlKey: true }), true)).toBe(false);
    expect(isVoiceShortcut(shortcut({ ctrlKey: true }), false)).toBe(true);
    expect(isVoiceShortcut(shortcut({ metaKey: true }), false)).toBe(false);
  });

  it("ignores Alt, a missing Shift and other keys", () => {
    expect(isVoiceShortcut(shortcut({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isVoiceShortcut(shortcut({ metaKey: true, shiftKey: false }), true)).toBe(false);
    expect(isVoiceShortcut(shortcut({ metaKey: true, key: "k" }), true)).toBe(false);
  });

  it("labels the shortcut per platform", () => {
    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("Win32")).toBe(false);
    expect(voiceShortcutLabel(true)).toBe("⌘⇧M");
    expect(voiceShortcutLabel(false)).toBe("Ctrl+Shift+M");
  });

  it("explains capture failures", () => {
    expect(captureFailureMessage("denied")).toContain("Microphone access was blocked");
    expect(captureFailureMessage("no_device")).toContain("No microphone was found");
  });
});

describe("requestTranscription", () => {
  it("posts the blob as multipart file and returns the text", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("/api/transcribe");
      expect(init?.method).toBe("POST");

      return new Response(JSON.stringify({ text: " Add a chart ", language: "en" }), {
        status: 200,
      });
    });
    const audio = new Blob([new Uint8Array(8)], { type: "audio/mp4" });

    const result = await requestTranscription(audio, "audio/mp4", fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0];
    const file = (init?.body as FormData).get("file") as File;

    expect(result).toEqual({ ok: true, text: "Add a chart" });
    expect(url).toBe("/api/transcribe");
    expect(init?.method).toBe("POST");
    expect(file.name).toBe("speech.mp4");
  });

  it("surfaces the server message on failure", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: "stt_not_configured", message: "Set RUNES_STT_BASE_URL." }),
        { status: 503 },
      );
    });

    const result = await requestTranscription(new Blob(["x"]), "audio/webm", fetchImpl);

    expect(result).toEqual({ ok: false, message: "Set RUNES_STT_BASE_URL." });
  });

  it("reports an empty transcript and a network failure", async () => {
    const empty = vi.fn(async () => new Response(JSON.stringify({ text: "  " }), { status: 200 }));
    const offline = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });

    const emptyResult = await requestTranscription(new Blob(["x"]), "audio/webm", empty);
    const offlineResult = await requestTranscription(new Blob(["x"]), "audio/webm", offline);

    expect(emptyResult.ok).toBe(false);
    expect(offlineResult).toEqual({
      ok: false,
      message: "The transcription service could not be reached.",
    });
  });
});

const LOUD = 0.08;
const QUIET = 0.005;
const FRAME_MS = 50;

function feed(levels: number[], startMs = 0) {
  let state: SilenceState = SILENCE_INITIAL;
  let stoppedAt: number | null = null;

  levels.forEach((level, index) => {
    const now = startMs + index * FRAME_MS;
    const step = silenceStep(state, level, now);
    state = step.state;

    if (step.shouldStop && stoppedAt === null) {
      stoppedAt = now;
    }
  });

  return { state, stoppedAt };
}

function frames(level: number, durationMs: number): number[] {
  return Array.from({ length: durationMs / FRAME_MS }, () => level);
}

describe("silence auto-stop", () => {
  it("never stops before speech has started", () => {
    const result = feed(frames(QUIET, 5000));

    expect(result.stoppedAt).toBeNull();
    expect(result.state.speechStarted).toBe(false);
  });

  it("ignores a click shorter than the speech onset", () => {
    const result = feed([LOUD, ...frames(QUIET, 3000)]);

    expect(result.state.speechStarted).toBe(false);
    expect(result.stoppedAt).toBeNull();
  });

  it("stops 1.5 s after speech ends", () => {
    const speech = frames(LOUD, 600);
    const result = feed([...speech, ...frames(QUIET, 2500)]);
    const silenceStartedAt = speech.length * FRAME_MS;

    expect(result.state.speechStarted).toBe(true);
    expect(result.stoppedAt).toBe(silenceStartedAt + SILENCE_STOP_MS);
  });

  it("resets the silence timer when speech resumes", () => {
    const result = feed([
      ...frames(LOUD, 600),
      ...frames(QUIET, 1000),
      ...frames(LOUD, 400),
      ...frames(QUIET, 1000),
    ]);

    expect(result.stoppedAt).toBeNull();
    expect(result.state.belowSince).not.toBeNull();
  });
});
