"use client";

import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { RuneSurface } from "./RuneSurface";
import { useRunes } from "./runes-context";

interface HeaderProps {
  viewLabel: string;
  draftNotice: string | null;
}

const HEADER_BADGE_CLASSES = "h-[22px] px-2 border-[var(--r-border)] bg-[var(--r-surface)]";

export function Header({ viewLabel, draftNotice }: HeaderProps) {
  const { graph } = useRunes();
  const brandInitial = graph.navigation.brandTitle.charAt(0).toUpperCase();

  return (
    <RuneSurface
      runeId="shell_header"
      kind="shell"
      className="flex h-14 shrink-0 items-center gap-4 px-4"
      style={{ background: "var(--r-bg)", color: "var(--r-text)" }}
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
          <Badge role="status" variant="outline" className={HEADER_BADGE_CLASSES}>
            <span className="dot" style={{ background: "var(--r-success)" }} />
            {draftNotice}
          </Badge>
        )}
      </div>
    </RuneSurface>
  );
}
