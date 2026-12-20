export const VOICE_NOTICE_TIMEOUT_MS = 6000;
export const VOICE_SHORTCUT_KEY = "m";

const RECORDER_MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
const MAC_PLATFORM_PATTERN = /mac|iphone|ipad|ipod/i;

export type CaptureFailureKind = "unsupported" | "denied" | "no_device" | "failed";

const CAPTURE_FAILURE_MESSAGES: Record<CaptureFailureKind, string> = {
  unsupported: "This browser cannot record audio. Type the request instead.",
  denied: "Microphone access was blocked. Allow the microphone for this site and try again.",
  no_device: "No microphone was found. Connect one or type the request instead.",
  failed: "Voice input could not start. Type the request instead.",
};

export interface ShortcutEventLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export type TranscriptionResult = { ok: true; text: string } | { ok: false; message: string };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function pickRecorderMimeType(isSupported: (mimeType: string) => boolean): string {
  for (const mimeType of RECORDER_MIME_TYPES) {
    if (isSupported(mimeType)) {
      return mimeType;
    }
  }

  return "";
}

export function audioFileName(mimeType: string): string {
  const lowered = mimeType.toLowerCase();

  if (lowered.includes("mp4") || lowered.includes("m4a")) {
    return "speech.mp4";
  }

  if (lowered.includes("ogg")) {
    return "speech.ogg";
  }

  if (lowered.includes("wav")) {
    return "speech.wav";
  }

  return "speech.webm";
}

export function isMacPlatform(platform: string): boolean {
  return MAC_PLATFORM_PATTERN.test(platform);
}

export function isVoiceShortcut(event: ShortcutEventLike, isMac: boolean): boolean {
  if (event.altKey || !event.shiftKey) {
    return false;
  }

  if (event.key.toLowerCase() !== VOICE_SHORTCUT_KEY) {
    return false;
  }

  if (isMac) {
    return event.metaKey;
  }

  return event.ctrlKey;
}

export function voiceShortcutLabel(isMac: boolean): string {
  if (isMac) {
    return "⌘⇧M";
  }

  return "Ctrl+Shift+M";
}

export function captureFailureMessage(kind: CaptureFailureKind): string {
  return CAPTURE_FAILURE_MESSAGES[kind];
}

function messageOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }

  const message = (body as { message?: unknown }).message;

  if (typeof message !== "string") {
    return null;
  }

  return message;
}

function textOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }

  const text = (body as { text?: unknown }).text;

  if (typeof text !== "string") {
    return null;
  }

  return text.trim();
}

export async function requestTranscription(
  audio: Blob,
  mimeType: string,
  fetchImpl: FetchLike = fetch,
): Promise<TranscriptionResult> {
  const form = new FormData();
  form.append("file", audio, audioFileName(mimeType));

  let response: Response;

  try {
    response = await fetchImpl("/api/transcribe", { method: "POST", body: form });
  } catch {
    return { ok: false, message: "The transcription service could not be reached." };
  }

  let body: unknown = null;

  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const message = messageOf(body) ?? `Transcription failed with status ${response.status}.`;
    return { ok: false, message };
  }

  const text = textOf(body);

  if (text === null || text.length === 0) {
    return {
      ok: false,
      message: "Voice input could not capture speech. Type the request instead.",
    };
  }

  return { ok: true, text };
}

export const SPEECH_RMS_THRESHOLD = 0.035;
export const SPEECH_ONSET_MS = 150;
export const SILENCE_STOP_MS = 1500;

export interface SilenceState {
  speechStarted: boolean;
  aboveSince: number | null;
  belowSince: number | null;
}

export interface SilenceStep {
  state: SilenceState;
  shouldStop: boolean;
}

export const SILENCE_INITIAL: SilenceState = {
  speechStarted: false,
  aboveSince: null,
  belowSince: null,
};

export function silenceStep(state: SilenceState, rms: number, nowMs: number): SilenceStep {
  const speaking = rms >= SPEECH_RMS_THRESHOLD;

  if (speaking) {
    const aboveSince = state.aboveSince ?? nowMs;
    const speechStarted = state.speechStarted || nowMs - aboveSince >= SPEECH_ONSET_MS;

    return {
      state: { speechStarted, aboveSince, belowSince: null },
      shouldStop: false,
    };
  }

  if (!state.speechStarted) {
    return { state: { ...state, aboveSince: null }, shouldStop: false };
  }

  const belowSince = state.belowSince ?? nowMs;
  const shouldStop = nowMs - belowSince >= SILENCE_STOP_MS;

  return {
    state: { speechStarted: true, aboveSince: null, belowSince },
    shouldStop,
  };
}
