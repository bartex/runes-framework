"use client";

import { Check, Command, CornerDownLeft, Loader2, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { COMPILE_PRESETS, missingPresetEntities } from "@/lib/compile/presets";
import type { CompileResult, ModelSlot } from "@/lib/compile/types";
import type { CheckStatus } from "@/lib/runes/engine";
import { humanize } from "@/lib/ui/theme";

const MODEL_LABELS: Record<ModelSlot, string> = {
  slm: "Runes SLM (Qwen3-8B)",
  base: "Base Qwen3-8B",
  frontier: "Frontier",
};

const CMD_KEY = "k";

export type CompileModeView = "live" | "preset";

export interface CompileRequestView {
  prompt: string;
  presetId?: string;
  mode: CompileModeView;
  modelSlot: ModelSlot;
}

const RESULT_MODE_LABELS: Record<CompileResult["mode"], string> = {
  live: "Live model",
  preset: "Instant preset",
  "offline-preset": "Offline preset",
};

const MODE_LABELS: Record<CompileModeView, string> = {
  live: "Live model",
  preset: "Instant preset",
};

const CHECK_TONES: Record<CheckStatus, string> = {
  passed: "var(--r-success)",
  failed: "var(--r-danger)",
  skipped: "var(--r-text-muted)",
};

interface RunesBarProps {
  onCompile: (request: CompileRequestView) => void;
  liveInference: boolean;
  entityIds: readonly string[];
  onActivate: (result: CompileResult) => void;
  compiling: boolean;
  compileResult: CompileResult | null;
  compileError: string | null;
  autoApply: boolean;
  onToggleAutoApply: () => void;
  pinnedLabel: string | null;
}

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

function OpLine({ op }: { op: Record<string, unknown> }) {
  const parts = Object.entries(op)
    .filter(([key]) => key !== "op")
    .map(([key, value]) => `${key}=${JSON.stringify(value).slice(0, 72)}`);

  return (
    <li className="truncate">
      <span className="font-bold">{String(op.op)}</span>{" "}
      <span className="text-[var(--r-text-muted)]">{parts.join(" ")}</span>
    </li>
  );
}

function StepHeading({ step, title }: { step: number; title: string }) {
  return (
    <h4 className="mb-2 flex items-center gap-2 text-xs">
      <span className="num flex h-5 w-5 items-center justify-center rounded-full border border-[var(--r-border-strong)] text-[10px] font-bold">
        {step}
      </span>
      {title}
    </h4>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px]">{label}</p>
      <p className="num text-sm font-bold">{value}</p>
    </div>
  );
}

export function RunesBar({
  onCompile,
  onActivate,
  compiling,
  compileResult,
  compileError,
  autoApply,
  onToggleAutoApply,
  pinnedLabel,
  liveInference,
  entityIds,
}: RunesBarProps) {
  const [prompt, setPrompt] = useState("");
  const [presetMode, setPresetMode] = useState<CompileModeView>("live");
  const [modelSlot, setModelSlot] = useState<ModelSlot>("slm");
  const [presetId, setPresetId] = useState<string | undefined>(undefined);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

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

  const runCompile = (nextPrompt: string, nextPresetId: string | undefined) => {
    if (nextPrompt.trim().length === 0) {
      return;
    }

    const isPreset = nextPresetId !== undefined;
    const presetRunsLive = liveInference && presetMode === "live";
    const mode: CompileModeView = isPreset && !presetRunsLive ? "preset" : "live";

    setPrompt(nextPrompt);
    setPresetId(nextPresetId);
    setDrawerOpen(true);
    onCompile({ prompt: nextPrompt, presetId: nextPresetId, mode, modelSlot });
  };

  const hasResult = compileResult !== null || compileError !== null || compiling;
  const showDrawer = drawerOpen && hasResult;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-4 pb-4">
      <div className="pointer-events-auto w-full max-w-5xl">
        {showDrawer ? (
          <section
            aria-label="Compile result"
            className="popover scroll-thin mb-2 max-h-[46vh] overflow-y-auto p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="text-sm">
                {compileResult === null
                  ? "Compiling the change"
                  : diffSummaryOf(compileResult.diff)}
              </h3>
              <button
                type="button"
                aria-label="Close result"
                className="btn btn--quiet btn--sm px-1.5"
                onClick={() => setDrawerOpen(false)}
              >
                <X size={14} />
              </button>
            </div>

            {compiling ? (
              <p className="flex items-center gap-2 py-6 text-sm" role="status">
                <Loader2 size={16} className="animate-spin text-[var(--r-accent)]" />
                Compiling with {MODEL_LABELS[modelSlot]}
              </p>
            ) : null}

            {compileError === null ? null : (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-3 rounded-[var(--r-radius-control)] bg-[var(--r-danger-soft)] px-3 py-2 text-xs font-semibold"
              >
                <span className="dot" style={{ background: "var(--r-danger)" }} />
                <span className="flex-1">{compileError}</span>
                {liveInference && presetMode === "live" && presetId !== undefined ? (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setPresetMode("preset");
                      onCompile({ prompt, presetId, mode: "preset", modelSlot });
                    }}
                  >
                    Run the instant preset instead
                  </button>
                ) : null}
              </div>
            )}

            {compileResult === null ? null : (
              <div className="grid gap-5 md:grid-cols-3">
                <section>
                  <StepHeading step={1} title="Inspect and compile" />
                  <div className="grid grid-cols-2 gap-3">
                    <Metric
                      label="Snapshot size"
                      value={`${compileResult.snapshot.estimatedTokens} tokens`}
                    />
                    <Metric label="Graph version" value={`v${compileResult.version}`} />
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
                  <p className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    <span className="chip">
                      <span
                        className="dot"
                        style={{
                          background:
                            compileResult.mode === "live" ? "var(--r-success)" : "var(--r-warning)",
                        }}
                      />
                      {RESULT_MODE_LABELS[compileResult.mode]}
                    </span>
                    <span className="truncate">
                      {compileResult.modelId ?? MODEL_LABELS[compileResult.modelSlot]}
                    </span>
                  </p>
                  <details className="mt-3">
                    <summary className="cursor-pointer text-xs font-semibold">
                      Show the graph snapshot
                    </summary>
                    <pre className="scroll-thin mt-2 max-h-36 overflow-auto rounded-[var(--r-radius-control)] border border-[var(--r-border)] bg-[var(--r-surface-alt)] p-2 font-mono text-[10px] leading-relaxed">
                      {compileResult.snapshot.text}
                    </pre>
                  </details>
                </section>

                <section>
                  <StepHeading step={2} title="Deterministic verify()" />
                  <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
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
                          className="rounded-[var(--r-radius-control)] bg-[var(--r-danger-soft)] px-2 py-1.5 text-xs"
                        >
                          <span className="font-mono font-bold">{error.code}</span>
                          <span> {error.message}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section>
                  <StepHeading step={3} title="Activate" />
                  <button
                    type="button"
                    disabled={!compileResult.verification.ok}
                    className="btn btn--primary w-full"
                    onClick={() => onActivate(compileResult)}
                  >
                    <Check size={14} />
                    Activate as v{compileResult.version + 1}
                  </button>
                  <label className="mt-2 flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-[var(--r-accent)]"
                      checked={autoApply}
                      onChange={onToggleAutoApply}
                    />
                    Activate automatically when verify() passes
                  </label>

                  <details className="mt-3">
                    <summary className="cursor-pointer text-xs font-semibold">
                      {diffOpsOf(compileResult.diff).length} operations in the atomic diff
                    </summary>
                    <ul className="scroll-thin mt-2 max-h-32 space-y-1 overflow-auto font-mono text-[10px]">
                      {diffOpsOf(compileResult.diff).map((op, index) => (
                        <OpLine key={index} op={op} />
                      ))}
                    </ul>
                  </details>
                </section>
              </div>
            )}
          </section>
        ) : null}

        <div className="popover p-2">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles size={16} className="ml-1.5 shrink-0 text-[var(--r-accent)]" />

            {pinnedLabel === null ? null : (
              <span className="chip max-w-56 font-mono" title={pinnedLabel}>
                <span className="dot" style={{ background: "var(--r-accent)" }} />
                <span className="truncate">{pinnedLabel}</span>
              </span>
            )}

            <input
              ref={inputRef}
              type="text"
              value={prompt}
              aria-label="Describe the change"
              placeholder="Describe the change to the app"
              className="input min-w-48 flex-1 border-transparent shadow-none focus:shadow-none"
              onChange={(event) => {
                setPrompt(event.target.value);

                if (presetId !== undefined) {
                  setPresetId(undefined);
                }
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") {
                  return;
                }

                runCompile(prompt, undefined);
              }}
            />

            <kbd className="chip hidden gap-0.5 text-[10px] sm:inline-flex">
              <Command size={10} />K
            </kbd>

            <select
              value={modelSlot}
              aria-label="Model"
              className="input w-auto"
              onChange={(event) => setModelSlot(event.target.value as ModelSlot)}
            >
              {Object.entries(MODEL_LABELS).map(([slot, label]) => (
                <option key={slot} value={slot}>
                  {label}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={compiling || prompt.trim().length === 0}
              className="btn btn--primary"
              onClick={() => runCompile(prompt, undefined)}
            >
              {compiling ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <CornerDownLeft size={14} />
              )}
              Compile
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--r-border)] px-1 pt-2">
            <span className="mr-1 text-[11px] text-[var(--r-text-muted)]">Try</span>

            {liveInference ? (
              <div
                role="group"
                aria-label="Preset mode"
                className="mr-1 flex rounded-full border border-[var(--r-border)] p-0.5"
              >
                {(["live", "preset"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={presetMode === mode}
                    className={[
                      "h-6 rounded-full px-2.5 text-[11px] font-semibold",
                      presetMode === mode ? "bg-[var(--r-text)] text-[var(--r-surface)]" : "",
                    ].join(" ")}
                    onClick={() => setPresetMode(mode)}
                  >
                    {MODE_LABELS[mode]}
                  </button>
                ))}
              </div>
            ) : null}

            {COMPILE_PRESETS.map((preset) => {
              const missing = missingPresetEntities(preset, entityIds);
              const unavailable = missing.length > 0;

              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={compiling || unavailable}
                  title={unavailable ? preset.missingHint : preset.prompt}
                  className="btn btn--ghost btn--sm rounded-full"
                  onClick={() => runCompile(preset.prompt, preset.id)}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
