"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/ui/cn";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  role?: "dialog" | "alertdialog";
  className?: string;
  children: ReactNode;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

const OVERLAY_CLASSES =
  "fixed inset-0 z-40 flex items-center justify-center bg-[color-mix(in_srgb,var(--r-text)_28%,transparent)] p-6";

const CONTENT_CLASSES =
  "w-full max-w-md rounded-[var(--r-radius)] border border-border bg-surface p-5 text-foreground shadow-[0_18px_44px_-16px_color-mix(in_srgb,var(--r-text)_32%,transparent)]";

export function Dialog({
  open,
  onClose,
  title,
  description,
  role = "dialog",
  className,
  children,
}: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) {
      return;
    }

    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";

    const content = contentRef.current;

    if (content !== null) {
      const firstFocusable = content.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);

      if (firstFocusable !== null) {
        firstFocusable.focus();
      } else {
        content.focus();
      }
    }

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCloseRef.current();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.documentElement.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const trapFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") {
      return;
    }

    const content = contentRef.current;

    if (content === null) {
      return;
    }

    const focusable = [...content.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];

    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
      return;
    }

    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className={OVERLAY_CLASSES} onMouseDown={onClose}>
      <div
        ref={contentRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description === undefined ? undefined : descriptionId}
        tabIndex={-1}
        className={cn(CONTENT_CLASSES, "outline-none", className)}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={trapFocus}
      >
        <h2 id={titleId} className="text-base leading-tight font-bold">
          {title}
        </h2>
        {description === undefined ? null : (
          <p id={descriptionId} className="mt-1 text-xs text-muted-foreground">
            {description}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}

export function AlertDialog(props: DialogProps) {
  return <Dialog {...props} role="alertdialog" />;
}
