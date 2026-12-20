import { describe, expect, it, vi } from "vitest";
import {
  audioFileName,
  captureFailureMessage,
  isMacPlatform,
  isVoiceShortcut,
  pickRecorderMimeType,
  requestTranscription,
  voiceShortcutLabel,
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
