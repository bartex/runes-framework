import type { HostingMode } from "@/lib/compile/model-router";
import type { VersionSummary } from "@/lib/db/session-store";
import type { StoredRecord } from "@/lib/runes/schema";

export type ShuttleStatus = "idle" | "working" | "failed" | "success";

export const SHUTTLE_THREAD_COLORS: Record<ShuttleStatus, string> = {
  idle: "#14532D",
  working: "#7FAE92",
  failed: "#C0262D",
  success: "#18794A",
};

export type RunMode = "live" | "instant";
export type CompileMode = "live" | "preset";

export function effectiveCompileMode(runMode: RunMode, hostingMode: HostingMode): CompileMode {
  if (runMode === "instant" || hostingMode === "offline-preset") {
    return "preset";
  }

  return "live";
}

export interface HostingInfo {
  label: string;
  description: string;
}

export const HOSTING_INFO: Record<HostingMode, HostingInfo> = {
  fireworks: {
    label: "Fireworks SMI",
    description: "Cloud model hosted by Fireworks. Needs internet.",
  },
  "self-hosted": {
    label: "Self-hosted SLM",
    description: "Model on your own network. No data leaves the plant.",
  },
  "offline-preset": {
    label: "Offline",
    description: "No model calls. Instant presets only.",
  },
};

export type ConnectionState = "connected" | "demo" | "failed";

export function connectionState(hostingMode: HostingMode, failed: boolean): ConnectionState {
  if (failed) {
    return "failed";
  }

  return hostingMode === "offline-preset" ? "demo" : "connected";
}

export const CONNECTION_DOT_COLORS: Record<ConnectionState, string> = {
  connected: "#1F7A4D",
  demo: "#8A5A00",
  failed: "#B4232A",
};

export interface ThreadInput {
  compiling: boolean;
  recording: boolean;
  transcribing: boolean;
  failed: boolean;
  activated: boolean;
}

export function shuttleStatus(input: ThreadInput): ShuttleStatus {
  if (input.compiling || input.recording || input.transcribing) {
    return "working";
  }

  if (input.failed) {
    return "failed";
  }

  if (input.activated) {
    return "success";
  }

  return "idle";
}

export type VoicePhase = "idle" | "recording" | "transcribing" | "review";

export interface VoiceState {
  phase: VoicePhase;
  seconds: number;
  transcript: string;
}

export const VOICE_INITIAL: VoiceState = { phase: "idle", seconds: 0, transcript: "" };

export type VoiceEvent =
  | { type: "start" }
  | { type: "tick" }
  | { type: "stop" }
  | { type: "transcribed"; text: string }
  | { type: "cancel" };

export function voiceReducer(state: VoiceState, event: VoiceEvent): VoiceState {
  switch (event.type) {
    case "start": {
      if (state.phase === "recording" || state.phase === "transcribing") {
        return state;
      }

      return { phase: "recording", seconds: 0, transcript: "" };
    }
    case "tick": {
      if (state.phase !== "recording") {
        return state;
      }

      return { ...state, seconds: state.seconds + 1 };
    }
    case "stop": {
      if (state.phase !== "recording") {
        return state;
      }

      return { ...state, phase: "transcribing" };
    }
    case "transcribed": {
      const listening = state.phase === "recording" || state.phase === "transcribing";

      if (!listening) {
        return state;
      }

      return { ...state, phase: "review", transcript: event.text };
    }
    case "cancel": {
      return VOICE_INITIAL;
    }
  }
}

export function shouldFocusPromptForVoice(phase: VoicePhase, minimized: boolean): boolean {
  return phase === "review" && !minimized;
}

export interface SubmitKeyEventLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}

export interface KeyTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
}

const FORM_FIELD_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

export function isSubmitShortcut(event: SubmitKeyEventLike, target: KeyTargetLike | null): boolean {
  if (event.key !== "Enter" || event.isComposing === true) {
    return false;
  }

  if (event.shiftKey || event.altKey) {
    return false;
  }

  if (!event.metaKey && !event.ctrlKey) {
    return false;
  }

  if (target === null) {
    return true;
  }

  if (target.isContentEditable === true) {
    return false;
  }

  const tagName = target.tagName?.toUpperCase() ?? "";

  return !FORM_FIELD_TAGS.has(tagName);
}

export function formatVoiceTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;

  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function voiceLevels(step: number): number[] {
  return Array.from({ length: 12 }, (_, index) => {
    const wave = Math.sin(step * 0.7 + index * 0.9) * 0.5 + 0.5;
    const jitter = Math.sin(step * 1.3 + index * 2.1) * 0.25;

    return Math.max(0.15, Math.min(1, wave + jitter));
  });
}

export interface HistoryRow {
  version: number;
  summary: string;
  prompt: string | null;
  createdAt: string;
  isCurrent: boolean;
  isSeed: boolean;
}

export function historyRows(
  history: readonly VersionSummary[],
  currentVersion: number,
): HistoryRow[] {
  if (history.length === 0) {
    return [];
  }

  const seedVersion = Math.min(...history.map((entry) => entry.version));

  return [...history]
    .sort((first, second) => second.version - first.version)
    .map((entry) => ({
      version: entry.version,
      summary: entry.summary,
      prompt: entry.prompt,
      createdAt: entry.createdAt,
      isCurrent: entry.version === currentVersion,
      isSeed: entry.version === seedVersion,
    }));
}

export interface RollbackImpact {
  version: number;
  removedRecords: number;
  removedEntities: string[];
}

export function rollbackImpact(
  history: readonly VersionSummary[],
  targetVersion: number,
  records: readonly StoredRecord[],
): RollbackImpact | null {
  const target = history.find((entry) => entry.version === targetVersion);

  if (target === undefined) {
    return null;
  }

  const removed = records.filter((record) => !target.entityIds.includes(record.entityId));
  const removedEntities = [...new Set(removed.map((record) => record.entityId))];

  return { version: targetVersion, removedRecords: removed.length, removedEntities };
}

export const ROLLBACK_HINT =
  "Rolling back returns to that version and discards every newer version.";

export function rollbackWarning(impact: RollbackImpact): string {
  let removed = "no records";

  if (impact.removedEntities.length > 0) {
    const noun = impact.removedRecords === 1 ? "record" : "records";
    removed = `${impact.removedRecords} ${impact.removedEntities.join(", ")} ${noun}`;
  }

  return `Rolling back to v${impact.version} discards newer versions and removes ${removed}.`;
}

export const STT_NOT_CONFIGURED_LABEL = "Not configured";
export const NO_REPLY_LABEL = "-";

export function sttStatusLabel(configured: boolean, model: string | null): string {
  if (!configured || model === null) {
    return STT_NOT_CONFIGURED_LABEL;
  }

  const shortName = model.split("/").at(-1) ?? model;

  return `${shortName} (EN)`;
}

export function lastReplyLabel(latencyMs: number | null): string {
  if (latencyMs === null) {
    return NO_REPLY_LABEL;
  }

  return `${latencyMs} ms`;
}

export function openShortcutLabel(isMac: boolean): string {
  if (isMac) {
    return "⌘K";
  }

  return "Ctrl+K";
}

export interface AutoMinimizeState {
  compiling: boolean;
  voiceBusy: boolean;
  prompt: string;
  drawerOpen: boolean;
  moreOpen: boolean;
  sheetOpen: boolean;
}

export function canAutoMinimize(state: AutoMinimizeState): boolean {
  if (state.compiling || state.voiceBusy) {
    return false;
  }

  if (state.drawerOpen || state.moreOpen || state.sheetOpen) {
    return false;
  }

  return state.prompt.trim().length === 0;
}

export function formatOperations(count: number): string {
  if (count === 1) {
    return "1 operation";
  }

  return `${count} operations`;
}

export function formatHistoryTime(iso: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function versionLabel(version: number, isCurrent: boolean): string {
  if (isCurrent) {
    return `v${version} live`;
  }

  return `v${version}`;
}

export type PanelSheet = "none" | "history" | "connection";
export type SheetSource = "bar" | "more";

export interface PanelState {
  sheet: PanelSheet;
  origin: SheetSource | null;
  moreOpen: boolean;
}

export const PANEL_INITIAL: PanelState = { sheet: "none", origin: null, moreOpen: false };

export type PanelEvent =
  | { type: "open"; sheet: PanelSheet; source: SheetSource }
  | { type: "close" }
  | { type: "back" }
  | { type: "toggle-more" }
  | { type: "close-more" }
  | { type: "dismiss" };

export function panelReducer(state: PanelState, event: PanelEvent): PanelState {
  switch (event.type) {
    case "open": {
      return { sheet: event.sheet, origin: event.source, moreOpen: false };
    }
    case "close": {
      return { ...state, sheet: "none", origin: null };
    }
    case "back": {
      if (state.origin !== "more") {
        return state;
      }

      return { sheet: "none", origin: null, moreOpen: true };
    }
    case "toggle-more": {
      return { sheet: "none", origin: null, moreOpen: !state.moreOpen };
    }
    case "close-more": {
      return { ...state, moreOpen: false };
    }
    case "dismiss": {
      return PANEL_INITIAL;
    }
  }
}

export function canGoBack(state: PanelState): boolean {
  return state.origin === "more" && state.sheet !== "none";
}

export function redactEndpoint(endpoint: string): string {
  let url: URL;

  try {
    url = new URL(endpoint);
  } catch {
    return endpoint;
  }

  const path = url.pathname === "/" ? "" : url.pathname;

  return `${url.origin}${path}`;
}
