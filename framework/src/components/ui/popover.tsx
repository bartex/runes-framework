"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/ui/cn";

export interface PopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactNode;
  children: ReactNode;
  align?: "start" | "end";
  className?: string;
}

const CONTENT_CLASSES =
  "absolute z-30 mt-1 min-w-max rounded-[var(--r-radius-control)] border border-border bg-surface p-1 text-[13px] text-foreground shadow-[0_18px_44px_-16px_color-mix(in_srgb,var(--r-text)_32%,transparent)]";

export function Popover({
  open,
  onOpenChange,
  trigger,
  children,
  align = "start",
  className,
}: PopoverProps) {
  const onOpenChangeRef = useRef(onOpenChange);

  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  });

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        onOpenChangeRef.current(false);
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement;

      if (target.closest("[data-popover-root]") !== null) {
        return;
      }

      onOpenChangeRef.current(false);
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [open]);

  const alignClass = align === "end" ? "right-0" : "left-0";

  return (
    <div className="relative" data-popover-root="">
      {trigger}
      {open ? (
        <div role="dialog" className={cn(CONTENT_CLASSES, alignClass, className)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
