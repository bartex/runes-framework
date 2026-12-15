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
    const highlightColor = override.accent ?? "var(--r-accent)";
    surfaceStyle.borderColor = highlightColor;
    surfaceStyle.boxShadow = `0 0 0 3px color-mix(in srgb, ${highlightColor} 16%, transparent)`;
  }

  if (override?.emphasis === "muted") {
    surfaceStyle.opacity = 0.5;
  }

  const isPinned = pinnedRuneId === runeId;
  const interactive = inspectMode || onClick !== undefined;

  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!inspectMode) {
      return;
    }

    const target = event.target as HTMLElement;

    if (target.closest("[data-rune-ignore-inspect]") !== null) {
      return;
    }

    const owningSurface = target.closest("[data-rune-surface]");

    if (owningSurface !== event.currentTarget) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const nearestRune = target.closest<HTMLElement>("[data-rune-id]");
    const clickedRuneId = nearestRune?.dataset.runeId ?? runeId;

    pinRune(pinnedRuneId === clickedRuneId ? null : clickedRuneId);
  };

  const handleClick = () => {
    if (inspectMode) {
      return;
    }

    onClick?.();
  };

  const handleMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!inspectMode) {
      return;
    }

    const target = event.target as HTMLElement;

    if (target.closest("[data-rune-ignore-inspect]") !== null) {
      setHoverRune(null);
      return;
    }

    const owningSurface = target.closest("[data-rune-surface]");

    if (owningSurface !== event.currentTarget) {
      return;
    }

    const nearestRune = target.closest<HTMLElement>("[data-rune-id]");
    const hoveredRuneId = nearestRune?.dataset.runeId ?? runeId;

    setHoverRune({ runeId: hoveredRuneId, x: event.clientX, y: event.clientY });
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
    isPinned ? "rune-pinned" : "",
    inspectMode ? "rune-inspectable" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      data-rune-id={runeId}
      data-rune-kind={kind}
      data-rune-surface=""
      data-rune-pinned={isPinned ? "true" : undefined}
      className={classes}
      style={{ ...surfaceStyle, ...style }}
      onClickCapture={handleClickCapture}
      onClick={handleClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverRune(null)}
      title={resolvedTitle}
    >
      {children}
    </div>
  );
}
