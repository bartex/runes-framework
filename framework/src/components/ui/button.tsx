"use client";

import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/ui/cn";

export type ButtonVariant = "default" | "outline" | "ghost" | "destructive";
export type ButtonSize = "default" | "sm";

const BASE_CLASSES =
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--r-radius-control)] font-semibold transition-colors duration-150";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  default:
    "border border-transparent bg-primary text-primary-foreground hover:bg-[color-mix(in_srgb,var(--r-accent)_84%,black)]",
  outline: "border border-border-strong bg-surface text-foreground hover:border-[var(--r-accent)]",
  ghost: "border border-transparent bg-transparent text-foreground hover:bg-hover",
  destructive:
    "border border-[color-mix(in_srgb,var(--r-danger)_40%,var(--r-border))] bg-surface text-danger hover:bg-danger-soft",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  default: "h-[var(--r-control-h)] px-3 text-xs",
  sm: "h-[26px] px-2.5 text-[11px]",
};

const DISABLED_CLASSES =
  "disabled:pointer-events-none disabled:border-border disabled:bg-surface-alt disabled:text-muted-foreground";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant = "outline",
  size = "default",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        BASE_CLASSES,
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        DISABLED_CLASSES,
        className,
      )}
      {...props}
    />
  );
}
