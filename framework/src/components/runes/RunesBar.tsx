"use client";

import { useEffect, useRef, useState } from "react";
import { COMPILE_PRESETS, missingPresetEntities } from "@/lib/compile/presets";
import type { CompileResult, ModelSlot } from "@/lib/compile/types";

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
  live: "live",
  preset: "instant preset",
  "offline-preset": "offline preset",
};

const MODE_LABELS: Record<CompileModeView, string> = {
  live: "live LLM",
  preset: "instant preset",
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

function checkPillClass(status: string): string {
  if (status === "passed") {
    return "bg-[color-mix(in_srgb,var(--r-success)_20%,transparent)] text-[var(--r-success)]";
  }

  if (status === "failed") {
    return "bg-[color-mix(in_srgb,var(--r-danger)_20%,transparent)] text-[var(--r-danger)]";
  }

  return "bg-[var(--r-surface-alt)] text-[var(--r-text-muted)]";
}

function diffOpsOf(diff: unknown): Record<string, unknown>[] {
  if (typeof diff !== "object" || diff === null) {
    return [];
  }

  const ops = (diff as { ops?: unknown }).ops;

  return Array.isArray(ops) ? (ops as Record<string, unknown>[]) : [];
}

function OpLine({ op }: { op: Record<string, unknown> }) {
  const parts = Object.entries(op)
    .filter(([key]) => key !== "op")
    .map(([key, value]) => `${key}=${JSON.stringify(value).slice(0, 60)}`);

  return (
    <li className="truncate">
      <span className="text-[var(--r-accent)]">{String(op.op)}</span>{" "}
      <span className="text-[var(--r-text-muted)]">{parts.join(" ")}</span>
    </li>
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

  return (
    <div className="fixed inset-x-0 bottom-0 z-30">
      {drawerOpen && hasResult ? (
        <div className="mx-auto max-w-6xl overflow-hidden rounded-t-[var(--r-radius)] border border-b-0 border-[var(--r-border)] bg-[var(--r-surface)] px-4 py-3 text-xs shadow-2xl">
          <div className="mb-2 flex items-center justify-between">
            <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--r-text-muted)]">
              inspect → compile → verify → activate
            </p>
            <button
              type="button"
              className="font-mono text-[10px] text-[var(--r-text-muted)]"
              onClick={() => setDrawerOpen(false)}
            >
              close
            </button>
          </div>

          {compiling ? (
            <p className="py-4 text-center text-[var(--r-text-muted)]">compiling…</p>
          ) : null}

          {compileError === null ? null : (
            <div className="py-2 font-mono text-[11px] text-[var(--r-danger)]">
              <p>{compileError}</p>
              {liveInference && presetMode === "live" && presetId !== undefined ? (
                <button
                  type="button"
                  className="mt-1 underline text-[var(--r-accent)]"
                  onClick={() => {
                    setPresetMode("preset");
                    onCompile({ prompt, presetId, mode: "preset", modelSlot });
                  }}
                >
                  run the instant preset instead
                </button>
              ) : null}
            </div>
          )}

          {compileResult === null ? null : (
            <div className="grid max-h-72 gap-4 overflow-auto md:grid-cols-2">
              <section>
                <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-[var(--r-text-muted)]">
                  1 · inspect
                </p>
                <p className="font-mono text-[11px] text-[var(--r-text)]">
                  snapshot ≈ {compileResult.snapshot.estimatedTokens} tokens · graph v
                  {compileResult.version}
                </p>
                <details className="mt-1">
                  <summary className="cursor-pointer font-mono text-[10px] text-[var(--r-text-muted)]">
                    show snapshot
                  </summary>
                  <pre className="mt-1 max-h-32 overflow-auto rounded border border-[var(--r-border)] bg-[var(--r-bg)] p-2 font-mono text-[10px] leading-relaxed text-[var(--r-text-muted)]">
                    {compileResult.snapshot.text}
                  </pre>
                </details>

                <p className="mt-3 mb-1 font-mono text-[10px] uppercase tracking-wider text-[var(--r-text-muted)]">
                  2 · compile
                </p>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  <span
                    className={[
                      "rounded-full border px-2 py-0.5 text-[10px]",
                      compileResult.mode === "live"
                        ? "border-[var(--r-accent)] text-[var(--r-accent)]"
                        : "border-[var(--r-warning)] text-[var(--r-warning)]",
                    ].join(" ")}
                  >
                    {RESULT_MODE_LABELS[compileResult.mode]}
                  </span>
                  <span className="text-[var(--r-text)]">
                    {compileResult.modelId ?? MODEL_LABELS[compileResult.modelSlot]}
                  </span>
                  {compileResult.metrics === null ? null : (
                    <>
                      <span className="text-[var(--r-text-muted)]">
                        {compileResult.metrics.latencyMs} ms
                      </span>
                      <span className="text-[var(--r-text-muted)]">
                        {compileResult.metrics.completionTokens} tok
                      </span>
                      <span className="text-[var(--r-text-muted)]">
                        {compileResult.metrics.tokensPerSec} tok/s
                      </span>
                    </>
                  )}
                </div>
              </section>

              <section>
                <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-[var(--r-text-muted)]">
                  3 · verify()
                </p>
                <div className="flex flex-wrap gap-1">
                  {compileResult.verification.checks.map((check) => (
                    <span
                      key={check.name}
                      title={check.name}
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${checkPillClass(check.status)}`}
                    >
                      {check.name}
                    </span>
                  ))}
                </div>

                {compileResult.verification.errors.length === 0 ? null : (
                  <ul className="mt-2 space-y-1">
                    {compileResult.verification.errors.map((error, index) => (
                      <li key={index} className="font-mono text-[10px] text-[var(--r-danger)]">
                        [{error.code}] {error.message}
                      </li>
                    ))}
                  </ul>
                )}

                <p className="mt-3 mb-1 font-mono text-[10px] uppercase tracking-wider text-[var(--r-text-muted)]">
                  4 · activate
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!compileResult.verification.ok}
                    className="rounded-[calc(var(--r-radius)*0.6)] border border-[var(--r-accent)] bg-[var(--r-accent)] px-3 py-1 text-xs text-[var(--r-bg)] disabled:opacity-30"
                    onClick={() => onActivate(compileResult)}
                  >
                    Live Activate → v{compileResult.version + 1}
                  </button>
                  <label className="flex items-center gap-1 font-mono text-[10px] text-[var(--r-text-muted)]">
                    <input
                      type="checkbox"
                      className="h-3 w-3 accent-[var(--r-accent)]"
                      checked={autoApply}
                      onChange={onToggleAutoApply}
                    />
                    auto-apply
                  </label>
                </div>

                <details className="mt-2">
                  <summary className="cursor-pointer font-mono text-[10px] text-[var(--r-text-muted)]">
                    atomic diff ops
                  </summary>
                  <ul className="mt-1 max-h-28 space-y-0.5 overflow-auto font-mono text-[10px]">
                    {diffOpsOf(compileResult.diff).map((op, index) => (
                      <OpLine key={index} op={op} />
                    ))}
                  </ul>
                </details>
              </section>
            </div>
          )}
        </div>
      ) : null}

      <div className="border-t border-[var(--r-border)] bg-[var(--r-surface)]/95 px-4 py-2 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {pinnedLabel === null ? null : (
              <span className="max-w-40 truncate rounded-full border border-[var(--r-accent)] px-2 py-0.5 font-mono text-[10px] text-[var(--r-accent)]">
                {pinnedLabel}
              </span>
            )}

            <input
              ref={inputRef}
              type="text"
              value={prompt}
              placeholder="describe the change… (Cmd+K)"
              className="min-w-48 flex-1 rounded-[var(--r-radius)] border border-[var(--r-border)] bg-[var(--r-bg)] px-3 py-1.5 text-sm text-[var(--r-text)] outline-none placeholder:text-[var(--r-text-muted)] focus:border-[var(--r-accent)]"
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

            <select
              value={modelSlot}
              className="rounded-[calc(var(--r-radius)*0.6)] border border-[var(--r-border)] bg-[var(--r-bg)] px-2 py-1.5 font-mono text-[11px] text-[var(--r-text)] outline-none focus:border-[var(--r-accent)]"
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
              className="rounded-[calc(var(--r-radius)*0.6)] border border-[var(--r-accent)] bg-[var(--r-accent)] px-3 py-1.5 font-mono text-[11px] text-[var(--r-bg)] disabled:opacity-30"
              onClick={() => runCompile(prompt, undefined)}
            >
              {compiling ? "…" : "compile ⌁"}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {liveInference ? (
              <div className="mr-1 flex overflow-hidden rounded-full border border-[var(--r-border)]">
                {(["live", "preset"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={[
                      "px-2 py-0.5 font-mono text-[10px]",
                      presetMode === mode
                        ? "bg-[var(--r-accent)] text-[var(--r-bg)]"
                        : "text-[var(--r-text-muted)]",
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
                  className="rounded-full border border-[var(--r-border)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--r-text-muted)] transition-colors hover:border-[var(--r-accent)] hover:text-[var(--r-accent)] disabled:cursor-not-allowed disabled:opacity-30"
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
