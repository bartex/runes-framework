"use client";

import {
  ArrowLeft,
  Check,
  ChevronDown,
  Command,
  CornerDownLeft,
  Ellipsis,
  History,
  Crosshair,
  Lightbulb,
  Loader2,
  Minimize2,
  Mic,
  RotateCcw,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/cn";
import type { CompileResult, ModelSlot } from "@/lib/compile/types";
import type { HostingMode } from "@/lib/compile/model-router";
import type { VersionSummary } from "@/lib/db/session-store";
import type { TelemetryPoint } from "@/lib/runes/datasource";
import type { AppGraph } from "@/lib/runes/schema";
import { buildDynamicIdeas, type IdeasView } from "@/lib/ui/ideas";
import type { ConnectionTestResult, ConnectionTestStatus } from "@/lib/server/connection-service";
import type { CheckStatus } from "@/lib/runes/engine";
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
  canAutoMinimize,
  lastReplyLabel,
  openShortcutLabel,
  sttStatusLabel,
  PANEL_INITIAL,
  panelReducer,
  ROLLBACK_HINT,
  rollbackImpact,
  rollbackWarning,
  shuttleStatus,
  shouldFocusPromptForVoice,
  isSubmitShortcut,
  versionLabel,
  VOICE_INITIAL,
  voiceLevels,
  voiceReducer,
  type RollbackImpact,
  type ShuttleStatus,
} from "@/lib/ui/runes-bar";
import { AudioCaptureError, startAudioCapture, type AudioCapture } from "@/lib/ui/audio-capture";
import {
  getRecentPromptsSnapshot,
  getResultDismissSnapshot,
  rememberPromptPreference,
  getVoiceEnabledSnapshot,
  RESULT_DISMISS_OPTIONS,
  serverPreferenceSnapshot,
  serverRecentPromptsSnapshot,
  serverResultDismissSnapshot,
  setResultDismissPreference,
  setVoiceEnabledPreference,
  subscribePreferences,
} from "@/lib/ui/preferences";
import {
  captureFailureMessage,
  isMacPlatform,
  isVoiceShortcut,
  requestTranscription,
  SILENCE_INITIAL,
  silenceStep,
  VOICE_NOTICE_TIMEOUT_MS,
  voiceShortcutLabel,
} from "@/lib/ui/voice";
import { humanize } from "@/lib/ui/theme";
import { ShuttleMark } from "./ShuttleMark";

const DEFAULT_MODEL_SLOT: ModelSlot = "slm";
const CMD_KEY = "k";
const LEVEL_STEPS = 12;
const LEVEL_INTERVAL_MS = 120;
const TICK_MS = 1000;
const SERVER_SHORTCUT_LABEL = "⌘⇧M";
const SERVER_OPEN_LABEL = "⌘K";
const EMPTY_SPEECH_NOTICE = "Voice input could not capture speech. Type the request instead.";

function currentPlatform(): string {
  if (typeof navigator === "undefined") {
    return "";
  }

  return `${navigator.platform} ${navigator.userAgent}`;
}

function subscribeNothing(): () => void {
  return () => undefined;
}

function clientShortcutLabel(): string {
  return voiceShortcutLabel(isMacPlatform(currentPlatform()));
}

function serverShortcutLabel(): string {
  return SERVER_SHORTCUT_LABEL;
}

function clientOpenLabel(): string {
  return openShortcutLabel(isMacPlatform(currentPlatform()));
}

function serverOpenLabel(): string {
  return SERVER_OPEN_LABEL;
}

export type CompileModeView = "live" | "preset";

export interface CompileRequestView {
  prompt: string;
  presetId?: string;
  mode: CompileModeView;
  modelSlot: ModelSlot;
}

export interface ActivationInfo {
  version: number;
  previousVersion: number;
}

interface RunesBarProps {
  onCompile: (request: CompileRequestView) => Promise<boolean>;
  hostingMode: HostingMode;
  graph: AppGraph;
  telemetry: readonly TelemetryPoint[];
  modelId: string;
  endpoint: string;
  sttConfigured: boolean;
  sttModel: string | null;
  onActivate: (result: CompileResult) => Promise<boolean>;
  compiling: boolean;
  compileResult: CompileResult | null;
  compileError: string | null;
  autoApply: boolean;
  onToggleAutoApply: () => void;
  pinnedLabel: string | null;
  history: VersionSummary[];
  currentVersion: number;
  records: readonly StoredRecord[];
  onRollback: (version: number) => void;
  onReset: () => void;
  activation: ActivationInfo | null;
  lastLatencyMs: number | null;
  onTestConnection: () => void;
  connectionTest: ConnectionTestResult | null;
  connectionTesting: boolean;
  inspectMode: boolean;
  onToggleInspect: () => void;
  onClearPin: () => void;
  activeView: IdeasView;
}

type DrawerTab = "inspect" | "verify" | "activate";

const CONNECTION_TEST_TONES: Record<
  ConnectionTestStatus,
  { box: string; text: string; dot: string }
> = {
  ready: { box: "bg-success-soft", text: "text-success", dot: "var(--r-success)" },
  model_missing: { box: "bg-warning-soft", text: "text-warning", dot: "var(--r-warning)" },
  error: { box: "bg-danger-soft", text: "text-danger", dot: "var(--r-danger)" },
  offline: { box: "bg-surface-alt", text: "text-muted-foreground", dot: "var(--r-text-muted)" },
};

const CHECK_TONES: Record<CheckStatus, string> = {
  passed: "var(--brand-ok)",
  failed: "var(--brand-bad)",
  skipped: "var(--brand-muted)",
};

const RESULT_MODE_LABELS: Record<CompileResult["mode"], string> = {
  live: "Live model",
  preset: "Instant preset",
  "offline-preset": "Instant preset",
};

function diffOpsOf(diff: unknown): Record<string, unknown>[] {
  if (typeof diff !== "object" || diff === null) {
    return [];
  }

  const ops = (diff as { ops?: unknown }).ops;

  return Array.isArray(ops) ? (ops as Record<string, unknown>[]) : [];
}

function diffSummaryOf(diff: unknown): string | null {
  if (typeof diff !== "object" || diff === null) {
    return null;
  }

  const summary = (diff as { summary?: unknown }).summary;

  return typeof summary === "string" ? summary : null;
}

function panelClass(extra = ""): string {
  return [
    "popover mb-2 border-[var(--brand-line)] bg-[var(--brand-surface)] text-[var(--brand-ink)]",
    extra,
  ].join(" ");
}

function defaultTab(result: CompileResult | null): DrawerTab {
  if (result === null) {
    return "activate";
  }

  return result.verification.ok ? "activate" : "verify";
}

function connectionLabel(state: "connected" | "demo" | "failed"): string {
  if (state === "connected") {
    return "Connected";
  }

  return state === "demo" ? "Offline demo" : "Failed";
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] text-[var(--brand-muted)]">{label}</p>
      <p className="num truncate font-mono text-[13px] font-semibold">{value}</p>
    </div>
  );
}

const MOTION_EASE = "ease-[cubic-bezier(0.22,1,0.36,1)]";
const COLLAPSE_DURATION = "duration-[650ms]";
const IDLE_COLLAPSE_MS = 2000;
const MILLISECONDS_PER_SECOND = 1000;

function dismissOptionLabel(seconds: number): string {
  if (seconds === 0) {
    return "Off";
  }

  return `${seconds}s`;
}

function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      inert={!open}
      aria-hidden={!open}
      className={cn(
        "grid transition-[grid-template-rows,opacity,translate] duration-[350ms] motion-reduce:transition-none",
        MOTION_EASE,
        open ? "grid-rows-[1fr] translate-y-0 opacity-100" : "pointer-events-none",
        open ? "" : "grid-rows-[0fr] translate-y-1.5 opacity-0",
      )}
    >
      <div className={cn("min-h-0", open ? "overflow-visible" : "overflow-hidden")}>{children}</div>
    </div>
  );
}

function ConnectionRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 py-1">
      <dt className="shrink-0 text-[11px] text-[var(--brand-muted)]">{label}</dt>
      <dd className="num min-w-0 truncate text-right font-mono text-[12px]" title={value}>
        {value}
      </dd>
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={[
        "relative h-5 w-9 shrink-0 rounded-full border transition-colors",
        checked
          ? "border-[var(--brand-deep)] bg-[var(--brand-deep)]"
          : "border-[var(--brand-line-strong)] bg-[var(--brand-alt)]",
      ].join(" ")}
    >
      <span
        className={[
          "absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-all",
          checked ? "left-[18px]" : "left-0.5",
        ].join(" ")}
      />
    </button>
  );
}

export function RunesBar({
  onCompile,
  hostingMode,
  graph,
  telemetry,
  modelId,
  endpoint,
  sttConfigured,
  sttModel,
  onActivate,
  compiling,
  compileResult,
  compileError,
  autoApply,
  onToggleAutoApply,
  pinnedLabel,
  history,
  currentVersion,
  records,
  onRollback,
  onReset,
  activation,
  lastLatencyMs,
  onTestConnection,
  connectionTest,
  connectionTesting,
  inspectMode,
  onToggleInspect,
  onClearPin,
  activeView,
}: RunesBarProps) {
  const [prompt, setPrompt] = useState("");
  const [minimized, setMinimized] = useState(false);
  const [previousPinned, setPreviousPinned] = useState(pinnedLabel);
  const [presetId, setPresetId] = useState<string | undefined>(undefined);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
  const [panel, dispatchPanel] = useReducer(panelReducer, PANEL_INITIAL);
  const [pendingRollback, setPendingRollback] = useState<RollbackImpact | null>(null);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [focused, setFocused] = useState(false);
  const voiceEnabled = useSyncExternalStore(
    subscribePreferences,
    getVoiceEnabledSnapshot,
    serverPreferenceSnapshot,
  );
  const shortcutLabel = useSyncExternalStore(
    subscribeNothing,
    clientShortcutLabel,
    serverShortcutLabel,
  );
  const openLabel = useSyncExternalStore(subscribeNothing, clientOpenLabel, serverOpenLabel);
  const runShortcutLabel = openLabel.startsWith("⌘") ? "⌘Enter" : "Ctrl+Enter";
  const resultDismissSec = useSyncExternalStore(
    subscribePreferences,
    getResultDismissSnapshot,
    serverResultDismissSnapshot,
  );
  const [drawerHovered, setDrawerHovered] = useState(false);
  const [submittedPrompt, setSubmittedPrompt] = useState<string | null>(null);
  const [submittedPresetId, setSubmittedPresetId] = useState<string | undefined>(undefined);
  const recentPrompts = useSyncExternalStore(
    subscribePreferences,
    getRecentPromptsSnapshot,
    serverRecentPromptsSnapshot,
  );
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [barHovered, setBarHovered] = useState(false);
  const silenceRef = useRef(SILENCE_INITIAL);
  const autoStopRef = useRef<() => void>(() => undefined);
  const [voice, dispatchVoice] = useReducer(voiceReducer, VOICE_INITIAL);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>(() => voiceLevels(0));
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const captureRef = useRef<AudioCapture | null>(null);
  const voiceRunRef = useRef(0);
  const startingRef = useRef(false);
  const shortcutRef = useRef<() => void>(() => undefined);
  const autoMinimizeRef = useRef(false);
  const inspectingRef = useRef(inspectMode);
  const focusOnExpandRef = useRef(false);

  if (pinnedLabel !== previousPinned) {
    setPreviousPinned(pinnedLabel);

    if (pinnedLabel !== null) {
      setMinimized(false);
    }
  }

  const sheet = panel.sheet;
  const moreOpen = panel.moreOpen;
  const backToMore = canGoBack(panel);
  const rows = useMemo(() => historyRows(history, currentVersion), [history, currentVersion]);
  const connection = connectionState(hostingMode, compileError !== null);
  const threadStatus: ShuttleStatus = shuttleStatus({
    compiling,
    recording: voice.phase === "recording",
    transcribing: voice.phase === "transcribing",
    failed: compileError !== null,
    activated: activation !== null,
  });
  const hasResult = compiling || compileResult !== null || compileError !== null;
  const showDrawer = drawerOpen && hasResult;
  const activeTab: DrawerTab = drawerTab ?? defaultTab(compileResult);
  const offline = hostingMode === "offline-preset";
  const ideas = useMemo(
    () =>
      buildDynamicIdeas({
        graph,
        records,
        telemetry,
        history,
        offline,
        activeView,
        recentPrompts,
      }),
    [graph, records, telemetry, history, offline, activeView, recentPrompts],
  );
  const voiceBusy = voice.phase === "recording" || voice.phase === "transcribing";
  const needsPreset = effectiveCompileMode("live", hostingMode) === "preset";
  const missingPreset = needsPreset && presetId === undefined;
  const canRun = prompt.trim().length > 0 && !compiling && !voiceBusy && !missingPreset;

  const clearPrompt = useCallback(() => {
    setPrompt("");
    setPresetId(undefined);
  }, []);

  const runCompile = useCallback(
    async (text: string, preset: string | undefined, forcedMode?: CompileModeView) => {
      const trimmed = text.trim();

      if (trimmed.length === 0 || compiling) {
        return;
      }

      if (voice.phase === "review") {
        dispatchVoice({ type: "cancel" });
      }

      setDrawerTab(null);
      setDrawerHovered(false);
      setDrawerOpen(true);
      dispatchPanel({ type: "dismiss" });
      setVoiceNotice(null);
      setSubmittedPrompt(trimmed);
      setSubmittedPresetId(preset);
      rememberPromptPreference(trimmed);
      clearPrompt();

      await onCompile({
        prompt: trimmed,
        presetId: preset,
        mode: forcedMode ?? effectiveCompileMode("live", hostingMode),
        modelSlot: DEFAULT_MODEL_SLOT,
      });
    },
    [clearPrompt, compiling, hostingMode, onCompile, voice.phase],
  );

  const activateResult = useCallback(
    async (result: CompileResult) => {
      await onActivate(result);
    },
    [onActivate],
  );

  const cancelVoice = useCallback(() => {
    const capture = captureRef.current;
    captureRef.current = null;
    voiceRunRef.current += 1;

    if (capture !== null) {
      capture.cancel();
    }

    dispatchVoice({ type: "cancel" });
    setVoiceNotice(null);
  }, []);

  useEffect(() => {
    return () => {
      const capture = captureRef.current;
      captureRef.current = null;

      if (capture !== null) {
        capture.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (voiceNotice === null) {
      return;
    }

    const timer = window.setTimeout(() => setVoiceNotice(null), VOICE_NOTICE_TIMEOUT_MS);

    return () => window.clearTimeout(timer);
  }, [voiceNotice]);

  useEffect(() => {
    if (!panel.moreOpen && panel.sheet === "none" && !ideasOpen) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current;

      if (root === null) {
        return;
      }

      if (root.contains(event.target as Node)) {
        return;
      }

      dispatchPanel({ type: "dismiss" });
      setPendingRollback(null);
      setResetConfirm(false);
      setIdeasOpen(false);
    };

    document.addEventListener("pointerdown", onPointerDown);

    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [panel.moreOpen, panel.sheet, ideasOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isMac = isMacPlatform(currentPlatform());

      if (!isVoiceShortcut(event, isMac)) {
        return;
      }

      event.preventDefault();
      shortcutRef.current();
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const withModifier = event.metaKey || event.ctrlKey;

      if (withModifier && !event.shiftKey && event.key.toLowerCase() === CMD_KEY) {
        event.preventDefault();
        focusOnExpandRef.current = true;
        setMinimized(false);
        inputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }

      if (voice.phase === "recording" || voice.phase === "transcribing") {
        cancelVoice();
        return;
      }

      if (ideasOpen) {
        setIdeasOpen(false);
        return;
      }

      if (moreOpen) {
        dispatchPanel({ type: "close-more" });
        return;
      }

      if (sheet !== "none") {
        dispatchPanel({ type: "close" });
        setPendingRollback(null);
        return;
      }

      if (showDrawer) {
        setDrawerOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cancelVoice, ideasOpen, moreOpen, sheet, showDrawer, voice.phase]);

  const autoHideActive =
    showDrawer &&
    activation !== null &&
    compileError === null &&
    !compiling &&
    resultDismissSec > 0 &&
    !drawerHovered &&
    activeTab === "activate";

  useEffect(() => {
    if (!autoHideActive) {
      return;
    }

    const timer = window.setTimeout(
      () => setDrawerOpen(false),
      resultDismissSec * MILLISECONDS_PER_SECOND,
    );

    return () => window.clearTimeout(timer);
  }, [autoHideActive, resultDismissSec, activation]);

  useEffect(() => {
    if (!shouldFocusPromptForVoice(voice.phase, minimized)) {
      return;
    }

    const input = inputRef.current;

    if (input === null) {
      return;
    }

    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }, [voice.phase, minimized]);

  useEffect(() => {
    if (minimized || !canRun) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;

      if (!isSubmitShortcut(event, target)) {
        return;
      }

      event.preventDefault();
      void runCompile(prompt, presetId);
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canRun, minimized, presetId, prompt, runCompile]);

  useEffect(() => {
    if (minimized || !focusOnExpandRef.current) {
      return;
    }

    focusOnExpandRef.current = false;
    inputRef.current?.focus();
  }, [minimized]);

  useEffect(() => {
    inspectingRef.current = inspectMode;
    autoMinimizeRef.current = canAutoMinimize({
      compiling,
      voiceBusy,
      prompt,
      drawerOpen: showDrawer,
      moreOpen,
      sheetOpen: sheet !== "none" || ideasOpen,
    });
  });

  const idleForCollapse =
    !minimized &&
    !inspectMode &&
    !focused &&
    !barHovered &&
    voiceNotice === null &&
    canAutoMinimize({
      compiling,
      voiceBusy,
      prompt,
      drawerOpen: showDrawer,
      moreOpen,
      sheetOpen: sheet !== "none" || ideasOpen,
    });

  useEffect(() => {
    if (!idleForCollapse) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (startingRef.current) {
        return;
      }

      setMinimized(true);
    }, IDLE_COLLAPSE_MS);

    return () => window.clearTimeout(timer);
  }, [idleForCollapse]);

  useEffect(() => {
    if (minimized) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current;

      if (root === null || root.contains(event.target as Node)) {
        return;
      }

      if (startingRef.current || inspectingRef.current || !autoMinimizeRef.current) {
        return;
      }

      setMinimized(true);
    };

    document.addEventListener("pointerdown", onPointerDown);

    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [minimized]);

  useEffect(() => {
    if (voice.phase !== "recording") {
      return;
    }

    let step = 0;
    const timer = window.setInterval(() => dispatchVoice({ type: "tick" }), TICK_MS);
    const levelsTimer = window.setInterval(() => {
      step += 1;
      const capture = captureRef.current;
      const rms = capture === null ? null : capture.readRms();

      if (rms === null || capture === null) {
        setLevels(voiceLevels(step));
        return;
      }

      const level = capture.readLevel() ?? 0;
      setLevels((current) => [...current.slice(1), Math.max(0.15, level)]);

      const silence = silenceStep(silenceRef.current, rms, performance.now());
      silenceRef.current = silence.state;

      if (silence.shouldStop) {
        silenceRef.current = SILENCE_INITIAL;
        autoStopRef.current();
      }
    }, LEVEL_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
      window.clearInterval(levelsTimer);
    };
  }, [voice.phase]);

  function closeOverlays() {
    setDrawerOpen(false);
    dispatchPanel({ type: "dismiss" });
  }

  function openPanel(sheet: "history", source: "bar" | "more") {
    setDrawerOpen(false);
    dispatchPanel({ type: "open", sheet, source });
  }

  function rollbackFromBanner(version: number) {
    const impact = rollbackImpact(history, version, records);

    if (impact === null) {
      return;
    }

    if (impact.removedRecords === 0) {
      onRollback(version);
      return;
    }

    openPanel("history", "bar");
    setPendingRollback(impact);
  }

  function closeSheet() {
    dispatchPanel({ type: "close" });
    setPendingRollback(null);
  }

  async function startVoice() {
    setVoiceNotice(null);
    closeOverlays();

    if (voiceBusy || startingRef.current) {
      return;
    }

    startingRef.current = true;
    const runId = voiceRunRef.current + 1;
    voiceRunRef.current = runId;
    let capture: AudioCapture;

    try {
      capture = await startAudioCapture();
    } catch (error) {
      const kind = error instanceof AudioCaptureError ? error.kind : "failed";
      setVoiceNotice(captureFailureMessage(kind));
      return;
    } finally {
      startingRef.current = false;
    }

    if (voiceRunRef.current !== runId) {
      capture.cancel();
      return;
    }

    captureRef.current = capture;
    silenceRef.current = SILENCE_INITIAL;
    setLevels(voiceLevels(0));
    dispatchVoice({ type: "start" });
  }

  async function stopVoice() {
    const capture = captureRef.current;
    captureRef.current = null;

    if (capture === null) {
      dispatchVoice({ type: "cancel" });
      return;
    }

    dispatchVoice({ type: "stop" });
    const runId = voiceRunRef.current + 1;
    voiceRunRef.current = runId;
    const audio = await capture.stop();

    if (voiceRunRef.current !== runId) {
      return;
    }

    if (audio.size === 0) {
      dispatchVoice({ type: "cancel" });
      setVoiceNotice(EMPTY_SPEECH_NOTICE);
      return;
    }

    const result = await requestTranscription(audio, capture.mimeType);

    if (voiceRunRef.current !== runId) {
      return;
    }

    if (!result.ok) {
      dispatchVoice({ type: "cancel" });
      setVoiceNotice(result.message);
      return;
    }

    const text = result.text;
    dispatchVoice({ type: "transcribed", text });
    setPrompt((current) => {
      const existing = current.trim();

      return existing.length > 0 ? `${existing} ${text}` : text;
    });
    setPresetId(undefined);
  }

  function handleVoiceShortcut() {
    if (voice.phase === "recording") {
      void stopVoice();
      return;
    }

    if (voice.phase === "transcribing") {
      return;
    }

    if (!voiceEnabled) {
      setVoiceEnabledPreference(true);
    }

    setMinimized(false);
    void startVoice();
  }

  function toggleVoiceEnabled() {
    const next = !voiceEnabled;

    if (!next && voiceBusy) {
      cancelVoice();
    }

    setVoiceEnabledPreference(next);
  }

  useEffect(() => {
    shortcutRef.current = handleVoiceShortcut;
    autoStopRef.current = () => {
      void stopVoice();
    };
  });

  function minimizeBar() {
    setDrawerOpen(false);
    dispatchPanel({ type: "dismiss" });
    setPendingRollback(null);
    setResetConfirm(false);
    setMinimized(true);
  }

  function expandBar() {
    focusOnExpandRef.current = true;
    setMinimized(false);
  }

  function toggleIdeas() {
    const next = !ideasOpen;

    if (next) {
      setDrawerOpen(false);
      dispatchPanel({ type: "dismiss" });
    }

    setIdeasOpen(next);
  }

  function chooseIdea(presetPrompt: string, preset: string | undefined) {
    setIdeasOpen(false);
    setPrompt(presetPrompt);
    setPresetId(preset);
    setVoiceNotice(null);
    inputRef.current?.focus();
  }

  function requestRollback(version: number) {
    const impact = rollbackImpact(history, version, records);

    if (impact === null) {
      return;
    }

    if (impact.removedRecords === 0) {
      onRollback(version);
      closeSheet();
      return;
    }

    setPendingRollback(impact);
  }

  function confirmRollback(impact: RollbackImpact) {
    onRollback(impact.version);
    setPendingRollback(null);
    closeSheet();
  }

  const opsCount = compileResult === null ? 0 : diffOpsOf(compileResult.diff).length;
  const passedChecks =
    compileResult === null
      ? 0
      : compileResult.verification.checks.filter((check) => check.status === "passed").length;
  const totalChecks = compileResult === null ? 11 : compileResult.verification.checks.length;
  let resultTitle = "The request failed";

  if (compiling) {
    resultTitle = "Running the change";
  } else if (compileResult !== null) {
    resultTitle = diffSummaryOf(compileResult.diff) ?? "Result";
  }

  let statusText = "";

  if (compiling) {
    statusText = "Writing the diff";
  } else if (compileError !== null) {
    statusText = "No connection";
  } else if (compileResult !== null && !compileResult.verification.ok) {
    statusText = "Verify failed";
  }

  const connectionTestTone =
    connectionTest === null ? null : CONNECTION_TEST_TONES[connectionTest.status];

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-4 z-30 flex justify-center px-4"
      data-rune-ignore-inspect=""
    >
      <button
        type="button"
        inert={!minimized}
        aria-hidden={!minimized}
        aria-label={`Open Runes · ${openLabel}`}
        title={`Open Runes · ${openLabel}`}
        className={cn(
          "absolute bottom-0 left-1/2 inline-flex h-11 w-11 -translate-x-1/2 items-center justify-center rounded-full border border-[var(--brand-line)] bg-[var(--brand-surface)] shadow-[0_1px_0_rgba(11,15,13,0.04),0_14px_32px_-16px_rgba(11,15,13,0.45)]",
          "transition-[opacity,scale] motion-reduce:transition-none",
          COLLAPSE_DURATION,
          MOTION_EASE,
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-deep)]",
          minimized ? "pointer-events-auto scale-100 opacity-100 hover:scale-105" : "",
          minimized ? "" : "pointer-events-none scale-75 opacity-0",
        )}
        onClick={expandBar}
      >
        <ShuttleMark size={20} status={threadStatus} title="runes" />
      </button>
      <div
        ref={rootRef}
        onPointerEnter={() => setBarHovered(true)}
        onPointerLeave={() => setBarHovered(false)}
        inert={minimized}
        aria-hidden={minimized}
        className={cn(
          "w-full transition-[max-width,opacity,scale] motion-reduce:transition-none",
          COLLAPSE_DURATION,
          MOTION_EASE,
          minimized ? "pointer-events-none max-w-11 scale-[0.96] opacity-0" : "",
          minimized ? "" : "pointer-events-auto max-w-[880px] scale-100 opacity-100",
        )}
      >
        <Reveal open={sheet === "history"}>
          <section aria-label="Version history" className={panelClass("p-4")}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                {backToMore ? (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setPendingRollback(null);
                      dispatchPanel({ type: "back" });
                    }}
                  >
                    <ArrowLeft size={12} /> More
                  </button>
                ) : null}
                <h3 className="truncate text-sm">
                  Versions of this app{" "}
                  <span className="num font-mono text-xs font-normal text-[var(--brand-muted)]">
                    {rows.length} versions
                  </span>
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close history"
                className="btn btn--quiet btn--sm px-1.5"
                onClick={closeSheet}
              >
                <X size={14} />
              </button>
            </div>

            <p className="mb-2 text-xs text-[var(--brand-muted)]">{ROLLBACK_HINT}</p>

            <ul className="scroll-thin flex max-h-64 flex-col gap-1 overflow-y-auto">
              {rows.map((row) => (
                <li
                  key={row.version}
                  className="flex items-center gap-3 rounded-[7px] px-1.5 py-1.5 hover:bg-[var(--brand-hover)]"
                >
                  <span
                    className={[
                      "num inline-flex h-6 min-w-10 items-center justify-center rounded-[7px] border px-2 font-mono text-[11px] font-semibold",
                      row.isCurrent
                        ? "border-[#BFDCC9] bg-[var(--brand-ok-soft)] text-[#0F3D24]"
                        : "border-[var(--brand-line)] bg-[var(--brand-alt)] text-[var(--brand-ink)]",
                    ].join(" ")}
                  >
                    {versionLabel(row.version, row.isCurrent)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold">{row.summary}</p>
                    {row.prompt === null ? null : (
                      <p
                        className="truncate text-[11px] text-[var(--brand-muted)]"
                        title={row.prompt}
                      >
                        &ldquo;{row.prompt}&rdquo;
                      </p>
                    )}
                    <p className="num font-mono text-[11px] text-[var(--brand-muted)]">
                      {formatHistoryTime(row.createdAt)}
                      {row.isSeed ? " · seed" : ""}
                    </p>
                  </div>
                  {row.isCurrent ? (
                    <span className="flex items-center gap-1 text-[11px] font-semibold text-[var(--brand-ok)]">
                      <Check size={12} /> current
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => requestRollback(row.version)}
                    >
                      <RotateCcw size={12} /> Roll back
                    </button>
                  )}
                </li>
              ))}
            </ul>

            {pendingRollback === null ? null : (
              <div
                role="alertdialog"
                className="mt-3 flex flex-wrap items-center gap-2 rounded-[7px] border border-[var(--brand-line)] bg-[var(--brand-warn-soft)] px-3 py-2 text-xs"
              >
                <span className="dot" style={{ background: "var(--brand-warn)" }} />
                <span className="flex-1">{rollbackWarning(pendingRollback)}</span>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setPendingRollback(null)}
                >
                  Keep
                </button>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => confirmRollback(pendingRollback)}
                >
                  Roll back
                </button>
              </div>
            )}
          </section>
        </Reveal>

        <Reveal open={showDrawer}>
          <section
            aria-label="Result"
            className={panelClass("p-4")}
            onPointerEnter={() => setDrawerHovered(true)}
            onPointerLeave={() => setDrawerHovered(false)}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="truncate text-sm">{resultTitle}</h3>
                {submittedPrompt === null ? null : (
                  <p
                    className="mt-0.5 truncate text-xs text-[var(--brand-muted)]"
                    title={submittedPrompt}
                  >
                    You asked: “{submittedPrompt}”
                  </p>
                )}
                <p className="num mt-0.5 font-mono text-[11px] text-[var(--brand-muted)]">
                  {compileResult === null
                    ? ""
                    : `${formatOperations(opsCount)} · ${compileResult.metrics?.latencyMs ?? 0} ms`}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close result"
                className="btn btn--quiet btn--sm px-1.5"
                onClick={() => setDrawerOpen(false)}
              >
                <X size={14} />
              </button>
            </div>

            {activation !== null ? (
              <div
                role="status"
                className="mb-3 flex flex-wrap items-center gap-2 rounded-[7px] border border-[#BFDCC9] bg-[var(--brand-ok-soft)] px-3 py-2 text-xs font-semibold text-[#0F3D24]"
              >
                <Check size={14} />
                <span className="flex-1">v{activation.version} is live</span>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => rollbackFromBanner(activation.previousVersion)}
                >
                  <RotateCcw size={12} /> Roll back to v{activation.previousVersion}
                </button>
              </div>
            ) : null}

            {compiling ? (
              <p className="flex items-center gap-2 py-6 text-sm" role="status">
                <Loader2 size={16} className="animate-spin text-[var(--brand-deep)]" />
                Writing the diff
              </p>
            ) : null}

            {compileError === null ? null : (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-2 rounded-[7px] bg-[var(--brand-bad-soft)] px-3 py-2 text-xs font-semibold"
              >
                <span className="dot" style={{ background: "var(--brand-bad)" }} />
                <span className="flex-1">{compileError}</span>
                {submittedPresetId !== undefined && submittedPrompt !== null && !offline ? (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => void runCompile(submittedPrompt, submittedPresetId, "preset")}
                  >
                    Run the instant preset instead
                  </button>
                ) : null}
              </div>
            )}

            {compileResult === null ? null : (
              <>
                <div role="tablist" aria-label="Result steps" className="mb-3 flex flex-wrap gap-1">
                  {(
                    [
                      ["inspect", `Inspect ${compileResult.snapshot.estimatedTokens} tokens`],
                      ["verify", `Verify ${passedChecks} of ${totalChecks} passed`],
                      ["activate", activation !== null ? "Activated" : "Activate ready"],
                    ] as const
                  ).map(([tab, label]) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === tab}
                      className={[
                        "btn btn--sm",
                        activeTab === tab
                          ? "border-transparent bg-[var(--brand-deep)] text-white"
                          : "border-[var(--brand-line)] bg-[var(--brand-alt)] text-[var(--brand-ink)]",
                      ].join(" ")}
                      onClick={() => setDrawerTab(tab)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {activeTab === "inspect" ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="grid grid-cols-2 gap-3">
                      <Metric
                        label="Snapshot"
                        value={`${compileResult.snapshot.estimatedTokens} tok`}
                      />
                      <Metric label="DOM nodes" value={String(compileResult.dom?.nodeCount ?? 0)} />
                      <Metric label="Starts from" value={`v${compileResult.version}`} />
                      <Metric label="Mode" value={RESULT_MODE_LABELS[compileResult.mode]} />
                      {compileResult.metrics === null ? null : (
                        <>
                          <Metric label="Latency" value={`${compileResult.metrics.latencyMs} ms`} />
                          <Metric
                            label="Throughput"
                            value={`${compileResult.metrics.tokensPerSec} tok/s`}
                          />
                        </>
                      )}
                    </div>
                    <details>
                      <summary className="cursor-pointer text-xs font-semibold">
                        Snapshot and live DOM tree
                      </summary>
                      <pre className="scroll-thin mt-2 max-h-36 overflow-auto rounded-[7px] border border-[var(--brand-line)] bg-[var(--brand-alt)] p-2 font-mono text-[10px] leading-relaxed">
                        {compileResult.snapshot.text}
                        {compileResult.dom === null ? "" : `\n\n${compileResult.dom.text}`}
                      </pre>
                    </details>
                  </div>
                ) : null}

                {activeTab === "verify" ? (
                  <div>
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-1 md:grid-cols-3">
                      {compileResult.verification.checks.map((check) => (
                        <li
                          key={check.name}
                          className="flex items-center gap-1.5 text-xs"
                          title={`${check.name}: ${check.status}`}
                        >
                          <span className="dot" style={{ background: CHECK_TONES[check.status] }} />
                          {humanize(check.name)}
                        </li>
                      ))}
                    </ul>
                    {compileResult.verification.errors.length === 0 ? null : (
                      <ul className="mt-3 space-y-1.5">
                        {compileResult.verification.errors.map((error, index) => (
                          <li
                            key={index}
                            className="rounded-[7px] bg-[var(--brand-bad-soft)] px-2 py-1.5 text-xs"
                          >
                            <span className="font-mono font-bold">{error.code}</span>
                            <span> {error.message}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <details
                      key={`${compileResult.version}-${diffSummaryOf(compileResult.diff) ?? ""}-${compileResult.verification.ok}`}
                      className="mt-3"
                      open={!compileResult.verification.ok}
                    >
                      <summary className="cursor-pointer text-xs font-semibold">
                        {formatOperations(opsCount)} in the atomic diff
                      </summary>
                      <ul className="scroll-thin mt-2 max-h-32 space-y-1 overflow-auto font-mono text-[10px]">
                        {diffOpsOf(compileResult.diff).map((op, index) => (
                          <li key={index} className="truncate">
                            <span className="font-bold">{String(op.op)}</span>{" "}
                            <span className="text-[var(--brand-muted)]">
                              {Object.entries(op)
                                .filter(([key]) => key !== "op")
                                .map(
                                  ([key, value]) => `${key}=${JSON.stringify(value).slice(0, 64)}`,
                                )
                                .join(" ")}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </div>
                ) : null}

                {activeTab === "activate" ? (
                  <div className="flex min-h-[30px] flex-wrap items-center gap-3">
                    {activation === null ? (
                      <button
                        type="button"
                        disabled={!compileResult.verification.ok}
                        className="btn btn--primary"
                        onClick={() => void activateResult(compileResult)}
                      >
                        <Check size={14} />
                        Activate as v{compileResult.version + 1}
                      </button>
                    ) : null}
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 accent-[var(--brand-deep)]"
                        checked={autoApply}
                        onChange={onToggleAutoApply}
                      />
                      Auto-activate when verify() passes
                    </label>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </Reveal>

        <Reveal open={moreOpen}>
          <section aria-label="More" className={panelClass("p-3")}>
            <div className="mb-2 flex items-center justify-between px-1">
              <h3 className="text-sm">More</h3>
              <button
                type="button"
                aria-label="Close menu"
                className="btn btn--quiet btn--sm px-1.5"
                onClick={() => dispatchPanel({ type: "close-more" })}
              >
                <X size={14} />
              </button>
            </div>

            <section
              aria-label="Connection"
              className="mb-2 rounded-[8px] border border-[var(--brand-line)] bg-[var(--brand-surface)] p-2.5"
            >
              <div className="flex items-center justify-between gap-3">
                <p className="flex min-w-0 items-center gap-2 text-[13px] font-semibold">
                  <span className="dot" style={{ background: CONNECTION_DOT_COLORS[connection] }} />
                  <span className="truncate" title={HOSTING_INFO[hostingMode].description}>
                    {HOSTING_INFO[hostingMode].label}
                  </span>
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={connectionTesting}
                  onClick={onTestConnection}
                >
                  {connectionTesting ? "Testing..." : "Test connection"}
                </Button>
              </div>
              <dl className="mt-2 divide-y divide-[var(--brand-line)] rounded-md border border-[var(--brand-line)] bg-[var(--brand-alt)] px-2.5 py-0.5">
                <ConnectionRow label="Model" value={modelId} />
                <ConnectionRow label="Endpoint" value={endpoint} />
                <ConnectionRow label="Voice STT" value={sttStatusLabel(sttConfigured, sttModel)} />
                <ConnectionRow label="Last reply" value={lastReplyLabel(lastLatencyMs)} />
              </dl>
              {connectionTest === null || connectionTestTone === null ? null : (
                <p
                  role="status"
                  className={`mt-2 flex items-start gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold ${connectionTestTone.box} ${connectionTestTone.text}`}
                >
                  <span className="dot mt-1" style={{ background: connectionTestTone.dot }} />
                  {connectionTest.message}
                </p>
              )}
            </section>

            <div className="mb-1 h-px bg-[var(--brand-line)]" role="separator" />

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-3 rounded-[7px] px-1.5 py-1.5">
                <div>
                  <p className="text-[13px] font-semibold">Auto-activate</p>
                  <p className="text-xs text-[var(--brand-muted)]">
                    Activate as soon as verify() passes. No click.
                  </p>
                </div>
                <Toggle checked={autoApply} onChange={onToggleAutoApply} label="Auto-activate" />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[7px] px-1.5 py-1.5">
                <div>
                  <p className="text-[13px] font-semibold">Auto-hide result</p>
                  <p className="text-xs text-[var(--brand-muted)]">
                    Close the result after activation. Hover keeps it open.
                  </p>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Auto-hide result"
                  className="flex shrink-0 rounded-full border border-[var(--brand-line)] p-0.5"
                >
                  {RESULT_DISMISS_OPTIONS.map((seconds) => (
                    <button
                      key={seconds}
                      type="button"
                      role="radio"
                      aria-checked={resultDismissSec === seconds}
                      className={cn(
                        "num h-6 rounded-full px-2.5 font-mono text-[11px] font-semibold",
                        resultDismissSec === seconds
                          ? "bg-[var(--brand-deep)] text-white"
                          : "text-[var(--brand-ink)] hover:bg-[var(--brand-hover)]",
                      )}
                      onClick={() => setResultDismissPreference(seconds)}
                    >
                      {dismissOptionLabel(seconds)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[7px] px-1.5 py-1.5">
                <div>
                  <p className="text-[13px] font-semibold">
                    Voice input{" "}
                    <span className="font-normal text-[var(--brand-muted)]">
                      (English · {shortcutLabel})
                    </span>
                  </p>
                  <p className="text-xs text-[var(--brand-muted)]">
                    Whisper STT. The shortcut turns it on and starts speaking.
                  </p>
                </div>
                <Toggle
                  checked={voiceEnabled}
                  onChange={toggleVoiceEnabled}
                  label="Voice input (English)"
                />
              </div>

              <button
                type="button"
                className="flex items-center justify-between gap-3 rounded-[7px] px-1.5 py-1.5 text-left hover:bg-[var(--brand-hover)]"
                onClick={() => openPanel("history", "more")}
              >
                <span>
                  <span className="block text-[13px] font-semibold">Version history</span>
                  <span className="block text-xs text-[var(--brand-muted)]">
                    All versions, rollback and the record-loss warning.
                  </span>
                </span>
                <History size={14} />
              </button>

              {resetConfirm ? (
                <div
                  role="alertdialog"
                  className="flex flex-wrap items-center gap-2 rounded-[7px] border border-[var(--brand-line)] bg-[var(--brand-warn-soft)] px-3 py-2 text-xs"
                >
                  <span className="dot" style={{ background: "var(--brand-warn)" }} />
                  <span className="flex-1">
                    Reset demo data? Restores the seed and clears versions v2 to v{currentVersion}.
                    Cannot be undone.
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setResetConfirm(false)}
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => {
                      setResetConfirm(false);
                      dispatchPanel({ type: "dismiss" });
                      onReset();
                    }}
                  >
                    Reset
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="flex items-center justify-between gap-3 rounded-[7px] px-1.5 py-1.5 text-left hover:bg-[var(--brand-hover)]"
                  onClick={() => setResetConfirm(true)}
                >
                  <span>
                    <span className="block text-[13px] font-semibold">Reset demo data</span>
                    <span className="block text-xs text-[var(--brand-muted)]">
                      Restore the seed and clear version history.
                    </span>
                  </span>
                  <RotateCcw size={14} />
                </button>
              )}
            </div>
          </section>
        </Reveal>

        <Reveal open={ideasOpen && !compiling && voice.phase === "idle"}>
          <section aria-label="Ideas" className={panelClass("p-3")}>
            <p className="mb-1 px-1 text-[11px] text-[var(--brand-muted)]">
              {offline
                ? "Ideas · instant presets, click to fill the field"
                : "Ideas from this app right now · click to fill the field, Enter to run"}
            </p>
            <ul className="flex flex-col">
              {ideas.map((idea) => (
                <li key={idea.id}>
                  <button
                    type="button"
                    title={idea.prompt}
                    className="flex w-full min-w-0 items-center justify-between gap-3 rounded-[7px] px-1.5 py-1.5 text-left text-[13px] hover:bg-[var(--brand-hover)]"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => chooseIdea(idea.prompt, idea.presetId)}
                  >
                    <span className="min-w-0 flex-1 truncate">{idea.prompt}</span>
                    {idea.presetId === undefined ? null : (
                      <span className="shrink-0 rounded-full border border-[var(--brand-line)] px-2 py-0.5 font-mono text-[10px] text-[var(--brand-muted)]">
                        instant
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </Reveal>

        <div
          className="relative flex h-11 items-center overflow-hidden gap-1.5 rounded-[11px] border border-[var(--brand-line)] bg-[var(--brand-surface)] pr-1.5 pl-2.5 shadow-[0_1px_0_rgba(11,15,13,0.04),0_18px_40px_-22px_rgba(11,15,13,0.38)]"
          role="group"
          aria-label="Runes panel"
        >
          <span className="inline-flex w-[18px] shrink-0 items-center justify-center">
            <ShuttleMark size={16} status={threadStatus} title="runes" />
          </span>
          <span className="mx-px h-4 w-px bg-[var(--brand-line)]" />

          <button
            type="button"
            aria-label="Version history"
            aria-expanded={sheet === "history"}
            className={[
              "num inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[7px] border border-[#BFDCC9] bg-[var(--brand-ok-soft)] px-1.5 font-mono text-[11px] font-semibold text-[#0F3D24]",
              sheet === "history" ? "ring-2 ring-[var(--brand-accent-soft)]" : "",
            ].join(" ")}
            onClick={() => {
              if (sheet === "history") {
                closeSheet();
                return;
              }

              openPanel("history", "bar");
            }}
          >
            <span className="dot" style={{ background: "var(--brand-ok)" }} />v{currentVersion} live
            <ChevronDown size={12} />
          </button>

          <div
            className={[
              "flex h-[30px] min-w-0 flex-1 items-center gap-1.5 rounded-[7px] border pr-1 pl-2 text-[13px]",
              voiceBusy
                ? "border-[var(--brand-sage)] bg-[var(--brand-alt)]"
                : "border-[var(--brand-line-strong)] bg-[var(--brand-surface)] focus-within:border-[var(--brand-deep)] focus-within:ring-2 focus-within:ring-[var(--brand-accent-soft)]",
            ].join(" ")}
          >
            {voice.phase === "recording" ? (
              <>
                <span className="num font-mono text-[12px] font-semibold text-[var(--brand-ink)]">
                  {formatVoiceTime(voice.seconds)}
                </span>
                <span className="flex items-end gap-0.5" aria-hidden="true">
                  {levels.slice(0, LEVEL_STEPS).map((level, index) => (
                    <span
                      key={index}
                      className="w-[2px] rounded-full bg-[var(--brand-sage)]"
                      style={{ height: `${Math.round(4 + level * 12)}px` }}
                    />
                  ))}
                </span>
                <span className="flex-1 truncate text-xs text-[var(--brand-muted)]">
                  Listening · pauses to send · Esc cancel
                </span>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm h-6"
                  title={`Stop and transcribe · ${shortcutLabel}`}
                  onClick={() => void stopVoice()}
                >
                  Stop
                </button>
                <button type="button" className="btn btn--quiet btn--sm h-6" onClick={cancelVoice}>
                  Cancel
                </button>
              </>
            ) : null}

            {voice.phase === "transcribing" ? (
              <>
                <Loader2 size={14} className="animate-spin text-[var(--brand-deep)]" />
                <span className="flex-1 truncate text-xs text-[var(--brand-muted)]">
                  Transcribing...
                </span>
                <button type="button" className="btn btn--quiet btn--sm h-6" onClick={cancelVoice}>
                  Cancel
                </button>
              </>
            ) : null}

            {!voiceBusy ? (
              <>
                {pinnedLabel === null ? null : (
                  <button
                    type="button"
                    aria-label={`Unpin ${pinnedLabel}`}
                    title="Unpin this element"
                    className="hidden max-w-48 shrink-0 items-center gap-1 rounded-full border border-[var(--brand-line)] bg-[var(--brand-alt)] py-0.5 pr-1 pl-1.5 font-mono text-[10px] text-[var(--brand-muted)] hover:border-[var(--brand-deep)] hover:text-[var(--brand-ink)] sm:inline-flex"
                    onClick={onClearPin}
                  >
                    <span className="truncate">{pinnedLabel}</span>
                    <X size={10} aria-hidden="true" className="shrink-0" />
                  </button>
                )}
                {voice.phase === "review" ? (
                  <span className="shrink-0 rounded-full bg-[var(--brand-accent-soft)] px-1.5 font-mono text-[10px] font-semibold text-[var(--brand-deep)]">
                    Voice
                  </span>
                ) : null}
                <input
                  ref={inputRef}
                  type="text"
                  value={prompt}
                  aria-label="Describe the change"
                  placeholder={
                    needsPreset
                      ? "Pick an idea to run an instant preset"
                      : "Describe a change to this app"
                  }
                  disabled={compiling}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--brand-ink)] outline-none placeholder:text-[var(--brand-muted)]"
                  onFocus={() => {
                    setFocused(true);
                    setVoiceNotice(null);
                  }}
                  onBlur={() => setFocused(false)}
                  onChange={(event) => {
                    setPrompt(event.target.value);
                    setVoiceNotice(null);

                    if (presetId !== undefined) {
                      setPresetId(undefined);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") {
                      return;
                    }

                    if (event.nativeEvent.isComposing) {
                      return;
                    }

                    event.preventDefault();

                    if (!canRun) {
                      return;
                    }

                    void runCompile(prompt, presetId);
                  }}
                />
                {statusText.length > 0 ? (
                  <span className="hidden shrink-0 font-mono text-[10px] text-[var(--brand-muted)] md:inline">
                    {statusText}
                  </span>
                ) : null}
                <button
                  type="button"
                  aria-label="Inspect element"
                  aria-pressed={inspectMode}
                  title="Inspect element (Esc to cancel)"
                  className={cn(
                    "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px]",
                    inspectMode
                      ? "bg-[var(--brand-ok-soft)] text-[var(--brand-ok)]"
                      : "text-[var(--brand-muted)] hover:bg-[var(--brand-hover)] hover:text-[var(--brand-ink)]",
                  )}
                  onClick={onToggleInspect}
                >
                  <Crosshair size={14} />
                </button>
                <button
                  type="button"
                  aria-label="Ideas"
                  aria-expanded={ideasOpen}
                  title="Ideas"
                  className={cn(
                    "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px]",
                    ideasOpen
                      ? "bg-[var(--brand-accent-soft)] text-[var(--brand-deep)]"
                      : "text-[var(--brand-muted)] hover:bg-[var(--brand-hover)] hover:text-[var(--brand-ink)]",
                  )}
                  onClick={toggleIdeas}
                >
                  <Lightbulb size={14} />
                </button>
                {voiceEnabled ? (
                  <button
                    type="button"
                    aria-label="Voice input"
                    title={`Voice input (English) · ${shortcutLabel}`}
                    className={[
                      "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px]",
                      voice.phase === "review"
                        ? "bg-[var(--brand-accent-soft)] text-[var(--brand-deep)]"
                        : "text-[var(--brand-muted)] hover:bg-[var(--brand-hover)] hover:text-[var(--brand-ink)]",
                    ].join(" ")}
                    onClick={() => void startVoice()}
                  >
                    <Mic size={14} />
                  </button>
                ) : null}
                {prompt.length === 0 ? (
                  <span className="hidden shrink-0 items-center gap-0.5 rounded-[5px] border border-[var(--brand-line)] bg-[var(--brand-alt)] px-1.5 font-mono text-[10px] text-[var(--brand-muted)] sm:inline-flex">
                    <Command size={10} />
                    {CMD_KEY.toUpperCase()}
                  </span>
                ) : null}
              </>
            ) : null}
          </div>

          <button
            type="button"
            disabled={!canRun}
            title={`Run · Enter or ${runShortcutLabel}`}
            className="btn h-[30px] shrink-0 gap-1 rounded-[7px] border-transparent bg-[var(--brand-deep)] px-2.5 text-[12.5px] text-white disabled:border-[var(--brand-line)] disabled:bg-[var(--brand-alt)] disabled:text-[var(--brand-muted)]"
            onClick={() => void runCompile(prompt, presetId)}
          >
            {compiling ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <CornerDownLeft size={13} />
            )}
            Run
          </button>

          <button
            type="button"
            aria-label="More"
            aria-expanded={moreOpen}
            className={[
              "relative inline-flex h-[30px] w-7 shrink-0 items-center justify-center rounded-[7px] text-[var(--brand-ink)] hover:bg-[var(--brand-hover)]",
              moreOpen ? "bg-[var(--brand-hover)]" : "",
            ].join(" ")}
            onClick={() => {
              setDrawerOpen(false);
              dispatchPanel({ type: "toggle-more" });
              setResetConfirm(false);
              setPendingRollback(null);
            }}
          >
            <Ellipsis size={15} />
            <span
              aria-label={`Connection: ${connectionLabel(connection)}`}
              className="absolute top-[3px] right-[3px] h-[7px] w-[7px] rounded-full border-[1.5px] border-[var(--brand-surface)]"
              style={{ background: CONNECTION_DOT_COLORS[connection] }}
            />
          </button>

          <button
            type="button"
            aria-label="Minimize Runes bar"
            title="Minimize Runes bar"
            disabled={voiceBusy}
            className="inline-flex h-[30px] w-7 shrink-0 items-center justify-center rounded-[7px] text-[var(--brand-muted)] hover:bg-[var(--brand-hover)] hover:text-[var(--brand-ink)] disabled:cursor-not-allowed disabled:opacity-40"
            onClick={minimizeBar}
          >
            <Minimize2 size={14} />
          </button>
        </div>

        {voiceNotice === null ? null : (
          <div
            role="status"
            className="mt-1.5 flex items-start gap-2 rounded-[7px] border border-[var(--brand-line)] bg-[var(--brand-surface)] py-1.5 pr-1 pl-2.5 text-xs text-[var(--brand-ink)]"
          >
            <span className="flex-1">{voiceNotice}</span>
            <button
              type="button"
              aria-label="Dismiss voice notice"
              className="btn btn--quiet btn--sm h-5 px-1"
              onClick={() => setVoiceNotice(null)}
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
