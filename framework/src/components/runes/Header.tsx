"use client";

import { ChevronRight, RotateCcw, ScanSearch } from "lucide-react";
import type { HostingMode } from "@/lib/compile/model-router";
import { HOSTING_INFO } from "@/lib/ui/runes-bar";
import { RuneSurface } from "./RuneSurface";
import { useRunes } from "./runes-context";

interface HeaderProps {
  viewLabel: string;
  inspectMode: boolean;
  onToggleInspect: () => void;
  onReset: () => void;
  hostingMode: HostingMode;
  draftNotice: string | null;
  busy: boolean;
}

const HOSTING_TONE: Record<HostingMode, string> = {
  fireworks: "var(--brand-ok)",
  "self-hosted": "var(--brand-ok)",
  "offline-preset": "var(--brand-warn)",
};

export function Header({
  viewLabel,
  inspectMode,
  onToggleInspect,
  onReset,
  hostingMode,
  draftNotice,
  busy,
}: HeaderProps) {
  const { graph } = useRunes();
  const brandInitial = graph.navigation.brandTitle.charAt(0).toUpperCase();

  return (
    <RuneSurface
      runeId="shell_header"
      kind="shell"
      className="flex h-14 shrink-0 items-center gap-4 px-4"
      style={{ background: "var(--brand-ground)", color: "var(--brand-ink)" }}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--r-radius-control)] bg-[var(--brand-ink)] text-sm font-bold text-[var(--brand-surface)]"
        >
          {brandInitial}
        </span>
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
          <span className="truncate font-bold">{graph.navigation.brandTitle}</span>
          <ChevronRight size={14} className="shrink-0 text-[var(--brand-muted)]" />
          <span className="truncate">{viewLabel}</span>
        </nav>
      </div>

      <div data-rune-ignore-inspect="" className="ml-auto flex min-w-0 items-center gap-2">
        {draftNotice === null ? null : (
          <span role="status" className="chip border-[var(--brand-line)] bg-[var(--brand-surface)]">
            <span className="dot" style={{ background: "var(--brand-ok)" }} />
            {draftNotice}
          </span>
        )}

        <span
          className="chip border-[var(--brand-line)] bg-[var(--brand-surface)]"
          title={HOSTING_INFO[hostingMode].description}
        >
          <span className="dot" style={{ background: HOSTING_TONE[hostingMode] }} />
          {HOSTING_INFO[hostingMode].label}
        </span>

        <button
          type="button"
          aria-pressed={inspectMode}
          onClick={onToggleInspect}
          className={[
            "btn",
            inspectMode
              ? "border-transparent bg-[var(--brand-deep)] text-white"
              : "border-[var(--brand-line-strong)] bg-[var(--brand-surface)] text-[var(--brand-ink)] hover:border-[var(--brand-deep)]",
          ].join(" ")}
        >
          <ScanSearch size={14} />
          Inspect
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={onReset}
          className="btn border-[var(--brand-line-strong)] bg-[var(--brand-surface)] text-[var(--brand-ink)] hover:border-[var(--brand-deep)]"
        >
          <RotateCcw size={14} />
          Reset demo
        </button>
      </div>
    </RuneSurface>
  );
}
