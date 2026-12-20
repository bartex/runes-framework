"use client";

import { ChevronRight, RotateCcw, ScanSearch } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RuneSurface } from "./RuneSurface";
import { useRunes } from "./runes-context";

interface HeaderProps {
  viewLabel: string;
  inspectMode: boolean;
  onToggleInspect: () => void;
  onReset: () => void;
  draftNotice: string | null;
  busy: boolean;
}

const HEADER_BADGE_CLASSES = "h-[22px] px-2 border-[var(--brand-line)] bg-[var(--brand-surface)]";

export function Header({
  viewLabel,
  inspectMode,
  onToggleInspect,
  onReset,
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
          <Badge role="status" variant="outline" className={HEADER_BADGE_CLASSES}>
            <span className="dot" style={{ background: "var(--brand-ok)" }} />
            {draftNotice}
          </Badge>
        )}

        <Button
          variant={inspectMode ? "default" : "outline"}
          aria-pressed={inspectMode}
          onClick={onToggleInspect}
        >
          <ScanSearch size={14} />
          Inspect
        </Button>

        <Button variant="outline" disabled={busy} onClick={onReset}>
          <RotateCcw size={14} />
          Reset demo
        </Button>
      </div>
    </RuneSurface>
  );
}
