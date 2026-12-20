import { describe, expect, it } from "vitest";
import type { VersionSummary } from "@/lib/db/session-store";
import type { StoredRecord } from "@/lib/runes/schema";
import {
  canGoBack,
  CONNECTION_DOT_COLORS,
  connectionState,
  effectiveCompileMode,
  formatHistoryTime,
  formatOperations,
  formatVoiceTime,
  historyRows,
  HOSTING_INFO,
  PANEL_INITIAL,
  panelReducer,
  canAutoMinimize,
  isSubmitShortcut,
  shouldFocusPromptForVoice,
  lastReplyLabel,
  openShortcutLabel,
  redactEndpoint,
  sttStatusLabel,
  ROLLBACK_HINT,
  rollbackImpact,
  rollbackWarning,
  SHUTTLE_THREAD_COLORS,
  shuttleStatus,
  versionLabel,
  VOICE_INITIAL,
  voiceLevels,
  voiceReducer,
  type VoiceState,
} from "./runes-bar";

const history: VersionSummary[] = [
  {
    version: 1,
    summary: "Seed graph",
    prompt: null,
    createdAt: "2026-12-16T09:40:00.000Z",
    entityIds: ["asset", "alarm"],
  },
  {
    version: 2,
    summary: "Work orders",
    prompt: "Add a Work Orders module",
    createdAt: "2026-12-16T10:42:00.000Z",
    entityIds: ["asset", "alarm", "work_order"],
  },
  {
    version: 3,
    summary: "Trim canvas",
    prompt: null,
    createdAt: "2026-12-16T10:50:00.000Z",
    entityIds: ["asset", "alarm"],
  },
];

const records: StoredRecord[] = [
  { id: "asset-t1", entityId: "asset", data: { name: "Turbine-T1" } },
  { id: "work-1", entityId: "work_order", data: { title: "Inspect T1" } },
  { id: "work-2", entityId: "work_order", data: { title: "Check C2" } },
];

describe("shuttle thread states", () => {
  it("uses the approved thread colours", () => {
    expect(SHUTTLE_THREAD_COLORS).toEqual({
      idle: "#14532D",
      working: "#7FAE92",
      failed: "#C0262D",
      success: "#18794A",
    });
  });

  it("shows working while compiling or listening, then failed, then success, else idle", () => {
    const idle = {
      compiling: false,
      recording: false,
      transcribing: false,
      failed: false,
      activated: false,
    };

    expect(shuttleStatus(idle)).toBe("idle");
    expect(shuttleStatus({ ...idle, compiling: true })).toBe("working");
    expect(shuttleStatus({ ...idle, recording: true })).toBe("working");
    expect(shuttleStatus({ ...idle, transcribing: true })).toBe("working");
    expect(shuttleStatus({ ...idle, compiling: true, failed: true })).toBe("working");
    expect(shuttleStatus({ ...idle, failed: true })).toBe("failed");
    expect(shuttleStatus({ ...idle, activated: true })).toBe("success");
    expect(shuttleStatus({ ...idle, activated: true, failed: true })).toBe("failed");
  });
});

describe("how requests run and the connection", () => {
  it("uses live mode only on a live hosting mode with the live switch on", () => {
    expect(effectiveCompileMode("live", "fireworks")).toBe("live");
    expect(effectiveCompileMode("live", "self-hosted")).toBe("live");
    expect(effectiveCompileMode("instant", "fireworks")).toBe("preset");
    expect(effectiveCompileMode("live", "offline-preset")).toBe("preset");
    expect(effectiveCompileMode("instant", "offline-preset")).toBe("preset");
  });

  it("derives the status dot from the hosting mode and a failed request", () => {
    expect(connectionState("fireworks", false)).toBe("connected");
    expect(connectionState("self-hosted", false)).toBe("connected");
    expect(connectionState("offline-preset", false)).toBe("demo");
    expect(connectionState("fireworks", true)).toBe("failed");
    expect(connectionState("offline-preset", true)).toBe("failed");
    expect(CONNECTION_DOT_COLORS).toEqual({
      connected: "#1F7A4D",
      demo: "#8A5A00",
      failed: "#B4232A",
    });
  });

  it("names the three hosting modes the panel shows", () => {
    expect(HOSTING_INFO.fireworks.label).toBe("Fireworks SMI");
    expect(HOSTING_INFO["self-hosted"].label).toBe("Self-hosted SLM");
    expect(HOSTING_INFO["offline-preset"].label).toBe("Offline");
  });
});

describe("voice input state machine", () => {
  const recording: VoiceState = { phase: "recording", seconds: 0, transcript: "" };

  it("starts recording and counts seconds only while recording", () => {
    const started = voiceReducer(VOICE_INITIAL, { type: "start" });

    expect(started).toEqual(recording);
    expect(voiceReducer(started, { type: "tick" }).seconds).toBe(1);
    expect(voiceReducer(VOICE_INITIAL, { type: "tick" })).toEqual(VOICE_INITIAL);
    expect(voiceReducer(started, { type: "start" })).toEqual(started);
  });

  it("stops into transcribing, then shows the transcript for review", () => {
    const stopped = voiceReducer(
      { phase: "recording", seconds: 7, transcript: "" },
      { type: "stop" },
    );
    const reviewed = voiceReducer(stopped, { type: "transcribed", text: "Add a trend" });

    expect(stopped.phase).toBe("transcribing");
    expect(reviewed).toEqual({ phase: "review", seconds: 7, transcript: "Add a trend" });
    expect(voiceReducer(stopped, { type: "tick" }).seconds).toBe(7);
    expect(voiceReducer(recording, { type: "transcribed", text: "x" })).toEqual({
      phase: "review",
      seconds: 0,
      transcript: "x",
    });
    expect(voiceReducer(VOICE_INITIAL, { type: "transcribed", text: "x" })).toEqual(VOICE_INITIAL);
  });

  it("cancels from any phase back to idle", () => {
    const review: VoiceState = { phase: "review", seconds: 3, transcript: "hello" };

    expect(voiceReducer(review, { type: "cancel" })).toEqual(VOICE_INITIAL);
    expect(voiceReducer(recording, { type: "cancel" })).toEqual(VOICE_INITIAL);
    expect(
      voiceReducer({ phase: "transcribing", seconds: 2, transcript: "" }, { type: "cancel" }),
    ).toEqual(VOICE_INITIAL);
  });

  it("formats the timer and keeps twelve level bars in range", () => {
    expect(formatVoiceTime(0)).toBe("0:00");
    expect(formatVoiceTime(7)).toBe("0:07");
    expect(formatVoiceTime(75)).toBe("1:15");

    const levels = voiceLevels(3);

    expect(levels).toHaveLength(12);
    expect(levels.every((level) => level >= 0.15 && level <= 1)).toBe(true);
  });
});

describe("version history", () => {
  it("lists versions newest first with current and seed marks", () => {
    const rows = historyRows(history, 3);

    expect(rows.map((row) => row.version)).toEqual([3, 2, 1]);
    expect(rows.map((row) => row.prompt)).toEqual([null, "Add a Work Orders module", null]);
    expect(rows[0]).toMatchObject({ isCurrent: true, isSeed: false });
    expect(rows[1]).toMatchObject({ isCurrent: false, isSeed: false });
    expect(rows[2]).toMatchObject({ isCurrent: false, isSeed: true });
    expect(historyRows([], 1)).toEqual([]);
  });

  it("computes which records a rollback would remove", () => {
    const toV1 = rollbackImpact(history, 1, records);
    const toV2 = rollbackImpact(history, 2, records);

    expect(toV1).toEqual({ version: 1, removedRecords: 2, removedEntities: ["work_order"] });
    expect(toV2).toEqual({ version: 2, removedRecords: 0, removedEntities: [] });
    expect(rollbackImpact(history, 9, records)).toBeNull();
  });

  it("says rollback discards newer versions and keeps the record-loss warning", () => {
    const impact = rollbackImpact(history, 1, records);

    expect(impact).not.toBeNull();
    if (impact === null) {
      return;
    }

    expect(rollbackWarning(impact)).toBe(
      "Rolling back to v1 discards newer versions and removes 2 work_order records.",
    );
    expect(
      rollbackWarning({ version: 2, removedRecords: 1, removedEntities: ["work_order"] }),
    ).toBe("Rolling back to v2 discards newer versions and removes 1 work_order record.");
    expect(ROLLBACK_HINT).toBe(
      "Rolling back returns to that version and discards every newer version.",
    );
  });

  it("labels versions and times for the sheet", () => {
    expect(versionLabel(3, true)).toBe("v3 live");
    expect(versionLabel(2, false)).toBe("v2");
    expect(formatHistoryTime("not a date")).toBe("");
    expect(formatHistoryTime("2026-12-16T10:42:00.000Z")).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe("sheet back to More", () => {
  it("remembers when a sheet was opened from the More menu", () => {
    const fromMore = panelReducer(PANEL_INITIAL, {
      type: "open",
      sheet: "history",
      source: "more",
    });

    expect(fromMore).toEqual({ sheet: "history", origin: "more", moreOpen: false });
    expect(canGoBack(fromMore)).toBe(true);

    const back = panelReducer(fromMore, { type: "back" });

    expect(back).toEqual({ sheet: "none", origin: null, moreOpen: true });
  });

  it("has no back button for sheets opened from the version chip", () => {
    const fromBar = panelReducer(PANEL_INITIAL, { type: "open", sheet: "history", source: "bar" });

    expect(canGoBack(fromBar)).toBe(false);
    expect(panelReducer(fromBar, { type: "back" })).toEqual(fromBar);
  });

  it("still closes the sheet and the menu on close, toggle and dismiss", () => {
    const fromMore = panelReducer(PANEL_INITIAL, {
      type: "open",
      sheet: "connection",
      source: "more",
    });

    expect(panelReducer(fromMore, { type: "close" })).toEqual({
      sheet: "none",
      origin: null,
      moreOpen: false,
    });
    expect(panelReducer({ ...PANEL_INITIAL, moreOpen: true }, { type: "toggle-more" })).toEqual(
      PANEL_INITIAL,
    );
    expect(panelReducer(fromMore, { type: "dismiss" })).toEqual(PANEL_INITIAL);
    expect(panelReducer(fromMore, { type: "close-more" })).toEqual(fromMore);
  });
});

describe("endpoint redaction", () => {
  it("drops userinfo, query and hash from the endpoint shown in the panel", () => {
    expect(redactEndpoint("https://user:secret@models.example.com/v1?key=abc#x")).toBe(
      "https://models.example.com/v1",
    );
    expect(redactEndpoint("http://localhost:8000")).toBe("http://localhost:8000");
    expect(redactEndpoint("not a url")).toBe("not a url");
  });
});

describe("connection card labels", () => {
  it("shows the Whisper model in English or Not configured", () => {
    expect(sttStatusLabel(true, "Systran/faster-whisper-small.en")).toBe(
      "faster-whisper-small.en (EN)",
    );
    expect(sttStatusLabel(false, null)).toBe("Not configured");
    expect(sttStatusLabel(true, null)).toBe("Not configured");
  });

  it("formats the last reply and the open shortcut", () => {
    expect(lastReplyLabel(1837)).toBe("1837 ms");
    expect(lastReplyLabel(null)).toBe("-");
    expect(openShortcutLabel(true)).toBe("⌘K");
    expect(openShortcutLabel(false)).toBe("Ctrl+K");
  });
});

describe("auto-minimize", () => {
  const idle = {
    compiling: false,
    voiceBusy: false,
    prompt: "",
    drawerOpen: false,
    moreOpen: false,
    sheetOpen: false,
  };

  it("minimizes only when the bar is idle and empty", () => {
    expect(canAutoMinimize(idle)).toBe(true);
    expect(canAutoMinimize({ ...idle, prompt: "   " })).toBe(true);
  });

  it("never minimizes while busy, typed into or showing a panel", () => {
    expect(canAutoMinimize({ ...idle, compiling: true })).toBe(false);
    expect(canAutoMinimize({ ...idle, voiceBusy: true })).toBe(false);
    expect(canAutoMinimize({ ...idle, prompt: "Add a chart" })).toBe(false);
    expect(canAutoMinimize({ ...idle, drawerOpen: true })).toBe(false);
    expect(canAutoMinimize({ ...idle, moreOpen: true })).toBe(false);
    expect(canAutoMinimize({ ...idle, sheetOpen: true })).toBe(false);
  });
});

describe("drawer subtitle", () => {
  it("uses singular and plural operations", () => {
    expect(formatOperations(1)).toBe("1 operation");
    expect(formatOperations(0)).toBe("0 operations");
    expect(formatOperations(6)).toBe("6 operations");
  });
});

describe("voice review focus", () => {
  it("focuses the prompt once transcription lands in review", () => {
    let state = voiceReducer(VOICE_INITIAL, { type: "start" });
    state = voiceReducer(state, { type: "stop" });

    expect(shouldFocusPromptForVoice(state.phase, false)).toBe(false);

    state = voiceReducer(state, { type: "transcribed", text: "add a temperature chart" });

    expect(state.phase).toBe("review");
    expect(shouldFocusPromptForVoice(state.phase, false)).toBe(true);
  });

  it("does not focus while recording, idle, or minimized", () => {
    expect(shouldFocusPromptForVoice("recording", false)).toBe(false);
    expect(shouldFocusPromptForVoice("idle", false)).toBe(false);
    expect(shouldFocusPromptForVoice("review", true)).toBe(false);
  });
});

describe("isSubmitShortcut", () => {
  const plainEnter = {
    key: "Enter",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
  };

  it("accepts Cmd+Enter and Ctrl+Enter outside form fields", () => {
    expect(isSubmitShortcut({ ...plainEnter, metaKey: true }, { tagName: "BODY" })).toBe(true);
    expect(isSubmitShortcut({ ...plainEnter, ctrlKey: true }, null)).toBe(true);
  });

  it("ignores plain Enter and extra modifiers", () => {
    expect(isSubmitShortcut(plainEnter, null)).toBe(false);
    expect(isSubmitShortcut({ ...plainEnter, metaKey: true, shiftKey: true }, null)).toBe(false);
    expect(isSubmitShortcut({ ...plainEnter, ctrlKey: true, altKey: true }, null)).toBe(false);
  });

  it("leaves form fields and editors to their own handlers", () => {
    const withMeta = { ...plainEnter, metaKey: true };

    expect(isSubmitShortcut(withMeta, { tagName: "INPUT" })).toBe(false);
    expect(isSubmitShortcut(withMeta, { tagName: "textarea" })).toBe(false);
    expect(isSubmitShortcut(withMeta, { tagName: "SELECT" })).toBe(false);
    expect(isSubmitShortcut(withMeta, { tagName: "DIV", isContentEditable: true })).toBe(false);
  });

  it("ignores Enter while an IME composition is open", () => {
    expect(isSubmitShortcut({ ...plainEnter, metaKey: true, isComposing: true }, null)).toBe(false);
  });
});
