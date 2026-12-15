"use client";

import type { CSSProperties, ReactNode } from "react";
import { useRunes } from "./runes-context";

interface RuneSurfaceProps {
  runeId: string;
  kind: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  onClick?: () => void;
  title?: string;
}

export function RuneSurface({
  runeId,
  kind,
  children,
  className,
  style,
  onClick,
  title,
}: RuneSurfaceProps) {
  const { graph, inspectMode, pinnedRuneId, pinRune, setHoverRune } = useRunes();
  const override = graph.surfaces[runeId];

  if (override?.hidden === true) {
    return null;
  }

  const surfaceStyle: CSSProperties = {};

  if (override?.background !== undefined) {
    surfaceStyle.background = override.background;
  }

  if (override?.accent !== undefined) {
    surfaceStyle.borderColor = override.accent;
  }

  if (override?.emphasis === "highlight") {
    surfaceStyle.outline = `1px solid ${override.accent ?? "var(--r-accent)"}`;
    surfaceStyle.outlineOffset = "1px";
  }

  if (override?.emphasis === "muted") {
    surfaceStyle.opacity = 0.55;
  }

  const isPinned = pinnedRuneId === runeId;
  const interactive = inspectMode || onClick !== undefined;

  const handleClick = () => {
    if (inspectMode) {
      pinRune(isPinned ? null : runeId);
      return;
    }

    onClick?.();
  };

  const handleMouseMove = (event: React.MouseEvent) => {
    if (!inspectMode) {
      return;
    }

    setHoverRune({ runeId, x: event.clientX, y: event.clientY });
  };

  let resolvedTitle = title ?? undefined;

  if (override?.label !== undefined) {
    resolvedTitle = override.label;
  }

  if (inspectMode) {
    resolvedTitle = runeId;
  }

  const classes = [
    className,
    interactive ? "cursor-pointer" : "",
    isPinned ? "ring-1 ring-[var(--r-accent)]" : "",
    inspectMode ? "hover:ring-1 hover:ring-[var(--r-accent)]" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      data-rune-id={runeId}
      data-rune-kind={kind}
      data-rune-pinned={isPinned ? "true" : undefined}
      className={classes}
      style={{ ...surfaceStyle, ...style }}
      onClick={handleClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverRune(null)}
      title={resolvedTitle}
    >
      {children}
    </div>
  );
}
