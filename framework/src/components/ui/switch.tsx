"use client";

import { cn } from "@/lib/ui/cn";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
}

const TRACK_CLASSES =
  "inline-flex h-[18px] w-8 shrink-0 items-center rounded-full border border-border-strong bg-surface-alt p-[2px] transition-colors duration-150";

const TRACK_CHECKED_CLASSES = "border-transparent bg-primary";

export function Switch({ checked, onCheckedChange, disabled, id, ...props }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      disabled={disabled}
      data-state={checked ? "checked" : "unchecked"}
      className={cn(
        TRACK_CLASSES,
        checked ? TRACK_CHECKED_CLASSES : "",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--r-accent)]",
        "disabled:cursor-not-allowed disabled:opacity-50",
      )}
      onClick={() => onCheckedChange(!checked)}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none block size-3 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.35)] transition-transform duration-150",
          checked ? "translate-x-[14px]" : "translate-x-0",
        )}
      />
    </button>
  );
}
