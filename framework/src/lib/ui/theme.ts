import type { CSSProperties } from "react";
import type { Theme } from "@/lib/runes/schema";
import { relativeLuminance } from "@/lib/runes/values";

const RADIUS_PX: Record<Theme["radius"], string> = {
  none: "0px",
  sm: "6px",
  md: "12px",
  lg: "16px",
};

const CONTROL_RADIUS_PX: Record<Theme["radius"], string> = {
  none: "0px",
  sm: "4px",
  md: "7px",
  lg: "9px",
};

interface DensityScale {
  gap: string;
  pad: string;
  rowHeight: number;
  controlHeight: string;
  cellY: string;
}

const DENSITY: Record<Theme["density"], DensityScale> = {
  compact: { gap: "8px", pad: "12px", rowHeight: 72, controlHeight: "28px", cellY: "6px" },
  comfortable: { gap: "12px", pad: "16px", rowHeight: 84, controlHeight: "32px", cellY: "9px" },
};

const DARK_BACKGROUND_LUMINANCE = 0.4;

export type ThemeStyle = CSSProperties & Record<`--r-${string}`, string>;

export function canvasRowHeight(theme: Theme): number {
  return DENSITY[theme.density].rowHeight;
}

export function prefersDarkScheme(theme: Theme): boolean {
  return relativeLuminance(theme.background) < DARK_BACKGROUND_LUMINANCE;
}

export function themeToCssVars(theme: Theme): ThemeStyle {
  const density = DENSITY[theme.density];

  return {
    "--r-bg": theme.background,
    "--r-surface": theme.surface,
    "--r-surface-alt": theme.surfaceAlt,
    "--r-border": theme.border,
    "--r-text": theme.text,
    "--r-text-muted": theme.textMuted,
    "--r-accent": theme.accent,
    "--r-danger": theme.danger,
    "--r-warning": theme.warning,
    "--r-success": theme.success,
    "--r-radius": RADIUS_PX[theme.radius],
    "--r-radius-control": CONTROL_RADIUS_PX[theme.radius],
    "--r-gap": density.gap,
    "--r-pad": density.pad,
    "--r-control-h": density.controlHeight,
    "--r-cell-y": density.cellY,
    background: theme.background,
    color: theme.text,
    colorScheme: prefersDarkScheme(theme) ? "dark" : "light",
  };
}

export const SEVERITY_TONE: Record<string, string> = {
  critical: "var(--r-danger)",
  warning: "var(--r-warning)",
  info: "var(--r-text-muted)",
};

export const STATUS_TONE: Record<string, string> = {
  open: "var(--r-danger)",
  acknowledged: "var(--r-warning)",
  in_progress: "var(--r-warning)",
  requested: "var(--r-warning)",
  closed: "var(--r-success)",
  approved: "var(--r-success)",
  running: "var(--r-success)",
  degraded: "var(--r-warning)",
  stopped: "var(--r-danger)",
};

export const SERIES_COLORS = ["var(--r-accent)", "var(--r-text)", "var(--r-text-muted)"];

export function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}

export function humanize(value: string): string {
  const spaced = value.replaceAll("_", " ");

  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
