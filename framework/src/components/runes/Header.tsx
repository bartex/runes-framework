"use client";

import { ChevronRight, History, RotateCcw, ScanSearch } from "lucide-react";
import { useState } from "react";
import type { HostingMode } from "@/lib/compile/model-router";
import type { VersionSummary } from "@/lib/db/session-store";
import { RuneSurface } from "./RuneSurface";
import { useRunes } from "./runes-context";

interface HeaderProps {
  history: VersionSummary[];
  viewLabel: string;
  inspectMode: boolean;
  onToggleInspect: () => void;
  onRollback: (version: number) => void;
  onReset: () => void;
  hostingMode: HostingMode;
  draftNotice: string | null;
  busy: boolean;
}

interface PendingRollback {
  version: number;
  removedRecords: number;
  removedEntities: string[];
}

const VISIBLE_VERSIONS = 6;

interface HostingStatus {
  label: string;
  tone: string;
  hint: string;
}

const HOSTING_STATUS: Record<HostingMode, HostingStatus> = {
  fireworks: {
    label: "Fireworks SMI",
    tone: "var(--r-success)",
    hint: "Compile calls the Runes SLM on Fireworks serverless",
  },
  "self-hosted": {
    label: "Self-hosted SLM",
    tone: "var(--r-success)",
    hint: "Compile calls the model at RUNES_MODEL_BASE_URL, no API key needed",
  },
  "offline-preset": {
    label: "Offline demo mode",
    tone: "var(--r-warning)",
    hint: "Set FIREWORKS_API_KEY or RUNES_MODEL_BASE_URL for live inference; the demo presets still run",
  },
};

export function Header({
  history,
  viewLabel,
  inspectMode,
  onToggleInspect,
  onRollback,
  onReset,
  hostingMode,
  draftNotice,
  busy,
}: HeaderProps) {
  const { graph, records } = useRunes();
  const [pending, setPending] = useState<PendingRollback | null>(null);
  const visibleHistory = history.slice(-VISIBLE_VERSIONS);
  const brandInitial = graph.navigation.brandTitle.charAt(0).toUpperCase();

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
      className="flex h-14 shrink-0 items-center gap-4 px-4"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--r-radius-control)] bg-[var(--r-text)] text-sm font-bold text-[var(--r-surface)]"
        >
          {brandInitial}
        </span>
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
          <span className="truncate font-bold">{graph.navigation.brandTitle}</span>
          <ChevronRight size={14} className="shrink-0 text-[var(--r-text-muted)]" />
          <span className="truncate">{viewLabel}</span>
        </nav>
      </div>

      <div data-rune-ignore-inspect="" className="ml-auto flex min-w-0 items-center gap-2">
        {draftNotice === null ? null : (
          <span role="status" className="chip">
            <span className="dot" style={{ background: "var(--r-success)" }} />
            {draftNotice}
          </span>
        )}

        <span className="chip" title={HOSTING_STATUS[hostingMode].hint}>
          <span className="dot" style={{ background: HOSTING_STATUS[hostingMode].tone }} />
          {HOSTING_STATUS[hostingMode].label}
        </span>

        {pending === null ? (
          <div
            role="group"
            aria-label="Graph versions"
            className="flex items-center gap-0.5 rounded-full border border-[var(--r-border)] bg-[var(--r-surface)] p-0.5"
          >
            <History size={13} className="mx-1.5 text-[var(--r-text-muted)]" aria-hidden="true" />
            {visibleHistory.map((entry) => {
              const isCurrent = entry.version === graph.version;
              const title = isCurrent
                ? `${entry.summary} (current)`
                : `Roll back to: ${entry.summary}`;

              return (
                <button
                  key={entry.version}
                  type="button"
                  disabled={busy || isCurrent}
                  title={title}
                  aria-current={isCurrent ? "true" : undefined}
                  onClick={() => requestRollback(entry.version, entry.entityIds)}
                  className={[
                    "num h-6 min-w-8 rounded-full px-2 text-[11px] font-bold transition-colors",
                    isCurrent
                      ? "cursor-default bg-[var(--r-text)] text-[var(--r-surface)]"
                      : "hover:bg-[var(--r-hover)] disabled:cursor-not-allowed",
                  ].join(" ")}
                >
                  v{entry.version}
                </button>
              );
            })}
          </div>
        ) : (
          <div
            role="alertdialog"
            aria-label="Confirm rollback"
            className="flex items-center gap-2 rounded-full border border-[var(--r-border)] bg-[var(--r-warning-soft)] py-0.5 pr-0.5 pl-3 text-xs"
          >
            <span className="dot" style={{ background: "var(--r-warning)" }} />
            <span>
              Rolling back to v{pending.version} removes {pending.removedRecords}{" "}
              {pending.removedEntities.join(", ")}{" "}
              {pending.removedRecords === 1 ? "record" : "records"}
            </span>
            <button
              type="button"
              className="btn btn--ghost btn--sm rounded-full"
              onClick={() => setPending(null)}
            >
              Keep
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm rounded-full"
              onClick={() => {
                const version = pending.version;
                setPending(null);
                onRollback(version);
              }}
            >
              Roll back
            </button>
          </div>
        )}

        <button
          type="button"
          aria-pressed={inspectMode}
          onClick={onToggleInspect}
          className={inspectMode ? "btn btn--primary" : "btn btn--ghost"}
        >
          <ScanSearch size={14} />
          Inspect
        </button>

        <button type="button" disabled={busy} onClick={onReset} className="btn btn--ghost">
          <RotateCcw size={14} />
          Reset demo
        </button>
      </div>
    </RuneSurface>
  );
}
