"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "@/lib/ui/cn";

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  side?: "left" | "right" | "bottom";
  className?: string;
  children: ReactNode;
}

const OVERLAY_CLASSES = "fixed inset-0 z-40 bg-[color-mix(in_srgb,var(--r-text)_28%,transparent)]";

const PANEL_CLASSES =
  "fixed z-50 flex flex-col gap-2 border-border bg-surface text-foreground shadow-[0_18px_44px_-16px_color-mix(in_srgb,var(--r-text)_32%,transparent)]";

const SIDE_CLASSES: Record<NonNullable<SheetProps["side"]>, string> = {
  left: "inset-y-0 left-0 w-80 max-w-[90vw] border-r",
  right: "inset-y-0 right-0 w-80 max-w-[90vw] border-l",
  bottom: "inset-x-0 bottom-0 max-h-[80vh] rounded-t-[var(--r-radius)] border-t",
};

export function Sheet({ open, onClose, title, side = "right", className, children }: SheetProps) {
  const titleId = useId();
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) {
      return;
    }

    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseRef.current();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.documentElement.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <>
      <div className={OVERLAY_CLASSES} onMouseDown={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          PANEL_CLASSES,
          SIDE_CLASSES[side],
          "animate-[sheet-in_160ms_ease-out] p-4",
          className,
        )}
      >
        <header className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-sm font-bold">
            {title}
          </h2>
        </header>
        {children}
      </section>
    </>
  );
}
