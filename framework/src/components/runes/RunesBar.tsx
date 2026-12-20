"use client";

import {
  ArrowLeft,
  Check,
  ChevronDown,
  Command,
  CornerDownLeft,
  Ellipsis,
  History,
  Loader2,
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
} from "react";
import { Button } from "@/components/ui/button";
import { COMPILE_PRESETS, missingPresetEntities } from "@/lib/compile/presets";
import type { CompileResult, ModelSlot } from "@/lib/compile/types";
import type { HostingMode } from "@/lib/compile/model-router";
import type { VersionSummary } from "@/lib/db/session-store";
import type { ConnectionTestResult, ConnectionTestStatus } from "@/lib/server/connection-service";
import type { CheckStatus } from "@/lib/runes/engine";
import type { StoredRecord } from "@/lib/runes/schema";
import {
  canGoBack,
  CONNECTION_DOT_COLORS,
  connectionState,
  effectiveCompileMode,
  formatHistoryTime,
  formatVoiceTime,
  historyRows,
  HOSTING_INFO,
  PANEL_INITIAL,
  panelReducer,
  ROLLBACK_HINT,
  rollbackImpact,
  rollbackWarning,
  shuttleStatus,
  versionLabel,
  VOICE_INITIAL,
  voiceLevels,
  voiceReducer,
  type RollbackImpact,
  type RunMode,
  type ShuttleStatus,
} from "@/lib/ui/runes-bar";
import { AudioCaptureError, startAudioCapture, type AudioCapture } from "@/lib/ui/audio-capture";
import {
  getVoiceEnabledSnapshot,
  serverPreferenceSnapshot,
  setVoiceEnabledPreference,
  subscribePreferences,
} from "@/lib/ui/preferences";
import {
  captureFailureMessage,
  isMacPlatform,
  isVoiceShortcut,
  requestTranscription,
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
  modelId: string;
  endpoint: string;
  entityIds: readonly string[];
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

function presetLabel(label: string): string {
  return label.replace(/^\d+\s*·\s*/, "");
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
  modelId,
  endpoint,
  entityIds,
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
}: RunesBarProps) {
  const [prompt, setPrompt] = useState("");
  const [runMode, setRunMode] = useState<RunMode>("live");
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
  const [voice, dispatchVoice] = useReducer(voiceReducer, VOICE_INITIAL);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>(() => voiceLevels(0));
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const captureRef = useRef<AudioCapture | null>(null);
  const voiceRunRef = useRef(0);
  const startingRef = useRef(false);
  const shortcutRef = useRef<() => void>(() => undefined);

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
  const ideas = COMPILE_PRESETS.filter(
    (preset) => missingPresetEntities(preset, entityIds).length === 0,
  );
  const voiceBusy = voice.phase === "recording" || voice.phase === "transcribing";
  const offline = hostingMode === "offline-preset";
  const needsPreset = effectiveCompileMode(runMode, hostingMode) === "preset";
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
      setDrawerOpen(true);
      dispatchPanel({ type: "dismiss" });
      setVoiceNotice(null);

      const activated = await onCompile({
        prompt: trimmed,
        presetId: preset,
        mode: forcedMode ?? effectiveCompileMode(runMode, hostingMode),
        modelSlot: DEFAULT_MODEL_SLOT,
      });

      if (activated) {
        clearPrompt();
      }
    },
    [clearPrompt, compiling, hostingMode, onCompile, runMode, voice.phase],
  );

  const activateResult = useCallback(
    async (result: CompileResult) => {
      const activated = await onActivate(result);

      if (activated) {
        clearPrompt();
      }
    },
    [clearPrompt, onActivate],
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
    if (!panel.moreOpen && panel.sheet === "none") {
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
    };

    document.addEventListener("pointerdown", onPointerDown);

    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [panel.moreOpen, panel.sheet]);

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

      if (withModifier && event.key.toLowerCase() === CMD_KEY) {
        event.preventDefault();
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
  }, [cancelVoice, moreOpen, sheet, showDrawer, voice.phase]);

  useEffect(() => {
    if (voice.phase !== "recording") {
      return;
    }

    let step = 0;
    const timer = window.setInterval(() => dispatchVoice({ type: "tick" }), TICK_MS);
    const levelsTimer = window.setInterval(() => {
      step += 1;
      const level = captureRef.current?.readLevel() ?? null;

      if (level === null) {
        setLevels(voiceLevels(step));
        return;
      }

      setLevels((current) => [...current.slice(1), Math.max(0.15, level)]);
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

  function openPanel(sheet: "history" | "connection", source: "bar" | "more") {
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
    inputRef.current?.focus();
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
  });

  function chooseIdea(presetPrompt: string, preset: string) {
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
  } else if (compileResult !== null) {
    statusText = compileResult.verification.ok
      ? `${passedChecks} of ${totalChecks} passed`
      : "Verify failed";
  }

  const connectionTestTone =
    connectionTest === null ? null : CONNECTION_TEST_TONES[connectionTest.status];

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-4 z-30 flex justify-center px-4"
      data-rune-ignore-inspect=""
    >
      <div ref={rootRef} className="pointer-events-auto w-full max-w-[880px]">
        {sheet === "connection" ? (
          <section aria-label="Connection" className={panelClass("p-4")}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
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
                <h3 className="text-sm">Connection</h3>
              </div>
              <button
                type="button"
                aria-label="Close connection"
                className="btn btn--quiet btn--sm px-1.5"
                onClick={closeSheet}
              >
                <X size={14} />
              </button>
            </div>
            <p className="mb-3 flex items-center gap-2 text-xs">
              <span className="dot" style={{ background: CONNECTION_DOT_COLORS[connection] }} />
              {HOSTING_INFO[hostingMode].label} · {HOSTING_INFO[hostingMode].description}
            </p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Metric label="Status" value={connectionLabel(connection)} />
              <Metric label="Model" value={modelId} />
              <Metric label="Endpoint" value={endpoint} />
              <Metric
                label="Last reply"
                value={lastLatencyMs === null ? "none" : `${lastLatencyMs} ms`}
              />
            </div>
            <div className="mt-3 flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={connectionTesting}
                onClick={onTestConnection}
              >
                {connectionTesting ? "Testing..." : "Test connection"}
              </Button>
              <span className="text-xs text-[var(--brand-muted)]">
                {hostingMode === "offline-preset"
                  ? "No model calls. Ideas and presets only."
                  : "Calls GET /models on the endpoint and checks the configured model."}
              </span>
            </div>
            {connectionTest === null || connectionTestTone === null ? null : (
              <p
                role="status"
                className={`mt-2 flex items-start gap-2 rounded-[var(--r-radius-control)] px-3 py-2 text-xs font-semibold ${connectionTestTone.box} ${connectionTestTone.text}`}
              >
                <span className="dot mt-1" style={{ background: connectionTestTone.dot }} />
                {connectionTest.message}
              </p>
            )}
          </section>
        ) : null}

        {sheet === "history" ? (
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
        ) : null}

        {showDrawer ? (
          <section aria-label="Result" className={panelClass("p-4")}>
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="truncate text-sm">{resultTitle}</h3>
                <p className="num mt-0.5 font-mono text-[11px] text-[var(--brand-muted)]">
                  {compileResult === null
                    ? ""
                    : `${opsCount} operations · ${compileResult.metrics?.latencyMs ?? 0} ms`}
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
                {presetId !== undefined && runMode === "live" ? (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setRunMode("instant");
                      void runCompile(prompt, presetId, "preset");
                    }}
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
                    <details className="mt-3">
                      <summary className="cursor-pointer text-xs font-semibold">
                        {opsCount} operations in the atomic diff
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
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={!compileResult.verification.ok || activation !== null}
                      className="btn btn--primary"
                      onClick={() => void activateResult(compileResult)}
                    >
                      <Check size={14} />
                      {activation === null
                        ? `Activate as v${compileResult.version + 1}`
                        : `v${activation.version} is live`}
                    </button>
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
        ) : null}

        {moreOpen ? (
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

            <div className="flex flex-col gap-1">
              <div className="rounded-[7px] px-1.5 py-1.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[13px] font-semibold">How requests run</p>
                    <p className="text-xs text-[var(--brand-muted)]">
                      Live model asks the connected model. Instant preset replays a saved change
                      with no model call.
                    </p>
                  </div>
                  <div
                    role="group"
                    aria-label="How requests run"
                    className="flex shrink-0 rounded-full border border-[var(--brand-line)] p-0.5"
                  >
                    {(["live", "instant"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={offline ? mode === "instant" : runMode === mode}
                        disabled={offline && mode === "live"}
                        title={offline && mode === "live" ? "No model is connected" : undefined}
                        className={[
                          "h-6 rounded-full px-2.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:text-[var(--brand-muted)]",
                          (offline ? mode === "instant" : runMode === mode)
                            ? "bg-[var(--brand-deep)] text-white"
                            : "text-[var(--brand-ink)]",
                        ].join(" ")}
                        onClick={() => setRunMode(mode)}
                      >
                        {mode === "live" ? "Live model" : "Instant preset"}
                      </button>
                    ))}
                  </div>
                </div>

                {runMode === "instant" || hostingMode === "offline-preset" ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {ideas.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={compiling}
                        title={preset.prompt}
                        className="btn btn--ghost btn--sm rounded-full"
                        onClick={() => {
                          chooseIdea(preset.prompt, preset.id);
                          dispatchPanel({ type: "close-more" });
                        }}
                      >
                        {presetLabel(preset.label)}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[7px] px-1.5 py-1.5">
                <div>
                  <p className="text-[13px] font-semibold">Auto-activate</p>
                  <p className="text-xs text-[var(--brand-muted)]">
                    Activate as soon as verify() passes. No click.
                  </p>
                </div>
                <Toggle checked={autoApply} onChange={onToggleAutoApply} label="Auto-activate" />
              </div>

              <button
                type="button"
                className="flex items-center justify-between gap-3 rounded-[7px] px-1.5 py-1.5 text-left hover:bg-[var(--brand-hover)]"
                onClick={() => openPanel("connection", "more")}
              >
                <span>
                  <span className="block text-[13px] font-semibold">Connection</span>
                  <span className="block text-xs text-[var(--brand-muted)]">
                    Mode, endpoint and latency.
                  </span>
                </span>
                <span className="flex items-center gap-1.5 text-xs font-semibold">
                  <span className="dot" style={{ background: CONNECTION_DOT_COLORS[connection] }} />
                  {HOSTING_INFO[hostingMode].label}
                  <ChevronDown size={12} />
                </span>
              </button>

              <div className="flex items-center justify-between gap-3 rounded-[7px] px-1.5 py-1.5">
                <div>
                  <p className="text-[13px] font-semibold">Voice input (English)</p>
                  <p className="text-xs text-[var(--brand-muted)]">
                    Whisper STT · {shortcutLabel} to toggle &amp; speak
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
        ) : null}

        {focused && prompt.trim().length === 0 && !compiling && voice.phase === "idle" ? (
          <section aria-label="Ideas" className={panelClass("p-3")}>
            <p className="mb-1 px-1 text-[11px] text-[var(--brand-muted)]">
              Ideas · click to fill the field, Enter to run
            </p>
            <ul className="flex flex-col">
              {ideas.map((preset) => (
                <li key={preset.id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-[7px] px-1.5 py-1.5 text-left text-[13px] hover:bg-[var(--brand-hover)]"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => chooseIdea(preset.prompt, preset.id)}
                  >
                    <span className="truncate">{preset.prompt}</span>
                    <span className="shrink-0 rounded-full border border-[var(--brand-line)] px-2 py-0.5 font-mono text-[10px] text-[var(--brand-muted)]">
                      instant
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div
          className="relative flex h-11 items-center gap-1.5 rounded-[11px] border border-[var(--brand-line)] bg-[var(--brand-surface)] pr-1.5 pl-2.5 shadow-[0_1px_0_rgba(11,15,13,0.04),0_18px_40px_-22px_rgba(11,15,13,0.38)]"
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
                <span className="flex-1 truncate text-xs text-[var(--brand-muted)]">Listening</span>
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
                  <span className="hidden max-w-40 shrink-0 items-center gap-1 truncate rounded-full border border-[var(--brand-line)] bg-[var(--brand-alt)] px-1.5 font-mono text-[10px] text-[var(--brand-muted)] sm:inline-flex">
                    {pinnedLabel}
                  </span>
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

                    void runCompile(prompt, presetId);
                  }}
                />
                {statusText.length > 0 ? (
                  <span className="hidden shrink-0 font-mono text-[10px] text-[var(--brand-muted)] md:inline">
                    {statusText}
                  </span>
                ) : null}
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
