import type { CSSProperties } from "react";
import type { Theme } from "@/lib/runes/schema";

const RADIUS_PX: Record<Theme["radius"], string> = {
  none: "0px",
  sm: "5px",
  md: "10px",
  lg: "18px",
};

const DENSITY_GAP: Record<Theme["density"], string> = {
  compact: "8px",
  comfortable: "14px",
};

const DENSITY_ROW: Record<Theme["density"], string> = {
  compact: "30px",
  comfortable: "38px",
};

export type ThemeStyle = CSSProperties & Record<`--r-${string}`, string>;

export function themeToCssVars(theme: Theme): ThemeStyle {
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
    "--r-gap": DENSITY_GAP[theme.density],
    "--r-row": DENSITY_ROW[theme.density],
    background: theme.background,
    color: theme.text,
  };
}

export const SEVERITY_COLORS: Record<string, string> = {
  critical: "var(--r-danger)",
  warning: "var(--r-warning)",
  info: "var(--r-text-muted)",
};

export const SERIES_COLORS = ["var(--r-accent)", "var(--r-success)", "var(--r-warning)"];

export function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}
