"use client";

import { useState } from "react";
import type { VersionSummary } from "@/lib/db/session-store";
import { RuneSurface } from "./RuneSurface";
import { useRunes } from "./runes-context";

interface HeaderProps {
  history: VersionSummary[];
  inspectMode: boolean;
  onToggleInspect: () => void;
  onRollback: (version: number) => void;
  onReset: () => void;
  liveInference: boolean;
  draftNotice: string | null;
  busy: boolean;
}

interface PendingRollback {
  version: number;
  removedRecords: number;
  removedEntities: string[];
}

export function Header({
  history,
  inspectMode,
  onToggleInspect,
  onRollback,
  onReset,
  liveInference,
  draftNotice,
  busy,
}: HeaderProps) {
  const { graph, records } = useRunes();
  const [pending, setPending] = useState<PendingRollback | null>(null);

  const requestRollback = (version: number, targetEntityIds: readonly string[]) => {
    const removed = records.filter((record) => !targetEntityIds.includes(record.entityId));

    if (removed.length === 0) {
      setPending(null);
      onRollback(version);
      return;
    }

    const removedEntities = [...new Set(removed.map((record) => record.entityId))];
    setPending({ version, removedRecords: removed.length, removedEntities });
  };

  return (
    <RuneSurface
      runeId="shell_header"
      kind="shell"
      className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-[var(--r-border)] bg-[var(--r-surface)] px-4 py-2"
    >
      <div className="flex items-baseline gap-2">
        <span className="text-sm font-semibold tracking-tight text-[var(--r-text)]">
          {graph.name}
        </span>
        <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--r-text-muted)]">
          v{graph.version}
        </span>
      </div>

      {draftNotice === null ? null : (
        <span className="rounded-full border border-[var(--r-success)] px-2 py-0.5 font-mono text-[10px] text-[var(--r-success)]">
          {draftNotice}
        </span>
      )}

      <span
        className={[
          "rounded-full border px-2 py-0.5 font-mono text-[10px]",
          liveInference
            ? "border-[var(--r-accent)] text-[var(--r-accent)]"
            : "border-[var(--r-warning)] text-[var(--r-warning)]",
        ].join(" ")}
        title={
          liveInference
            ? "A model key is configured, so compile calls the model"
            : "Set FIREWORKS_API_KEY for live inference; the presets still run"
        }
      >
        {liveInference ? "live inference" : "offline demo mode"}
      </span>

      <div className="ml-auto flex items-center gap-1 overflow-x-auto">
        {history.map((entry) => {
          const isCurrent = entry.version === graph.version;

          return (
            <button
              key={entry.version}
              type="button"
              disabled={busy || isCurrent}
              title={entry.summary}
              onClick={() => requestRollback(entry.version, entry.entityIds)}
              className={[
                "rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors",
                isCurrent
                  ? "border-[var(--r-accent)] bg-[var(--r-accent)] text-[var(--r-bg)]"
                  : "border-[var(--r-border)] text-[var(--r-text-muted)] hover:border-[var(--r-accent)] hover:text-[var(--r-accent)]",
              ].join(" ")}
            >
              v{entry.version}
            </button>
          );
        })}
      </div>

      {pending === null ? null : (
        <div
          role="alertdialog"
          className="flex items-center gap-2 rounded-full border border-[var(--r-warning)] px-2 py-0.5 font-mono text-[10px] text-[var(--r-warning)]"
        >
          <span>
            v{pending.version} removes {pending.removedRecords} {pending.removedEntities.join(", ")}{" "}
            record{pending.removedRecords === 1 ? "" : "s"}
          </span>
          <button
            type="button"
            className="underline"
            onClick={() => {
              const version = pending.version;
              setPending(null);
              onRollback(version);
            }}
          >
            roll back
          </button>
          <button
            type="button"
            className="text-[var(--r-text-muted)]"
            onClick={() => setPending(null)}
          >
            keep
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={onToggleInspect}
        className={[
          "rounded-[calc(var(--r-radius)*0.6)] border px-2.5 py-1 font-mono text-[11px] transition-colors",
          inspectMode
            ? "border-[var(--r-accent)] bg-[var(--r-accent)] text-[var(--r-bg)]"
            : "border-[var(--r-border)] text-[var(--r-text-muted)] hover:border-[var(--r-accent)] hover:text-[var(--r-accent)]",
        ].join(" ")}
      >
        inspect dom
      </button>

      <button
        type="button"
        disabled={busy}
        onClick={onReset}
        className="rounded-[calc(var(--r-radius)*0.6)] border border-[var(--r-danger)] px-2.5 py-1 font-mono text-[11px] text-[var(--r-danger)] transition-opacity hover:opacity-80 disabled:opacity-40"
      >
        reset demo
      </button>
    </RuneSurface>
  );
}
