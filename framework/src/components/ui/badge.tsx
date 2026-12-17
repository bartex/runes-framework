import type { HTMLAttributes } from "react";
import { cn } from "@/lib/ui/cn";

export type BadgeVariant =
  "default" | "secondary" | "outline" | "success" | "warning" | "destructive";

const BASE_CLASSES =
  "inline-flex h-5 items-center gap-1.5 rounded-[var(--r-radius-control)] border px-1.5 text-[11px] font-semibold whitespace-nowrap";

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  default: "border-transparent bg-accent-soft text-primary",
  secondary: "border-border bg-surface-alt text-foreground",
  outline: "border-border bg-surface text-foreground",
  success: "border-transparent bg-success-soft text-success",
  warning: "border-transparent bg-warning-soft text-warning",
  destructive: "border-transparent bg-danger-soft text-danger",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({ variant = "secondary", className, ...props }: BadgeProps) {
  return <span className={cn(BASE_CLASSES, VARIANT_CLASSES[variant], className)} {...props} />;
}
