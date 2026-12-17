import type { InputHTMLAttributes } from "react";
import { cn } from "@/lib/ui/cn";

const INPUT_CLASSES =
  "h-[var(--r-control-h)] w-full rounded-[var(--r-radius-control)] border border-border-strong bg-surface px-2.5 text-[13px] text-foreground transition-[border-color,box-shadow] duration-150 outline-none focus:border-[var(--r-accent)] focus:ring-[3px] focus:ring-accent-soft aria-invalid:border-danger aria-invalid:ring-danger-soft";

const DISABLED_CLASSES =
  "disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-alt disabled:text-muted-foreground";

export function Input({
  className,
  type = "text",
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input type={type} className={cn(INPUT_CLASSES, DISABLED_CLASSES, className)} {...props} />
  );
}
