"use client";

import { ChevronDown, Check } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/ui/cn";

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  value: string;
  options: readonly SelectOption[];
  onValueChange: (value: string) => void;
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
}

const TRIGGER_CLASSES =
  "flex h-[var(--r-control-h)] w-full items-center justify-between gap-2 rounded-[var(--r-radius-control)] border border-border-strong bg-surface px-2.5 text-[13px] text-foreground transition-[border-color,box-shadow] duration-150 outline-none focus:border-[var(--r-accent)] focus:ring-[3px] focus:ring-accent-soft aria-invalid:border-danger aria-invalid:ring-danger-soft";

const LIST_MAX_HEIGHT_PX = 240;
const LIST_GAP_PX = 4;
const VIEWPORT_MARGIN_PX = 8;
const PORTAL_HOST_SELECTOR = ".runes-root";

interface ListPosition {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

function portalHostFor(trigger: HTMLElement): HTMLElement {
  const themed = trigger.closest<HTMLElement>(PORTAL_HOST_SELECTOR);

  return themed ?? document.body;
}

function listPositionFor(trigger: HTMLElement): ListPosition {
  const rect = trigger.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN_PX;
  const spaceAbove = rect.top - VIEWPORT_MARGIN_PX;
  const opensUp = spaceBelow < LIST_MAX_HEIGHT_PX && spaceAbove > spaceBelow;
  const available = opensUp ? spaceAbove : spaceBelow;
  const maxHeight = Math.max(Math.min(LIST_MAX_HEIGHT_PX, available - LIST_GAP_PX), 96);

  if (opensUp) {
    return {
      bottom: window.innerHeight - rect.top + LIST_GAP_PX,
      left: rect.left,
      width: rect.width,
      maxHeight,
    };
  }

  return { top: rect.bottom + LIST_GAP_PX, left: rect.left, width: rect.width, maxHeight };
}

const LIST_CLASSES =
  "fixed z-[60] overflow-auto rounded-[var(--r-radius-control)] border border-border bg-surface py-1 text-[13px] shadow-[0_18px_44px_-16px_color-mix(in_srgb,var(--r-text)_32%,transparent)]";

export function Select({
  value,
  options,
  onValueChange,
  placeholder = "Select",
  invalid,
  disabled,
  id,
  ...props
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState<ListPosition | null>(null);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listboxId = useId();

  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;

      if (rootRef.current?.contains(target) === true) {
        return;
      }

      if (listRef.current?.contains(target) === true) {
        return;
      }

      setOpen(false);
    };

    const handleReposition = () => {
      const trigger = triggerRef.current;

      if (trigger === null) {
        return;
      }

      setPosition(listPositionFor(trigger));
    };

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("scroll", handleReposition, true);
    window.addEventListener("resize", handleReposition);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("scroll", handleReposition, true);
      window.removeEventListener("resize", handleReposition);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const list = listRef.current;

    if (list === null) {
      return;
    }

    const selectedNode = list.querySelector<HTMLElement>('[aria-selected="true"]');

    if (selectedNode !== null) {
      selectedNode.scrollIntoView({ block: "nearest" });
    }
  }, [open]);

  if (options.length === 0) {
    return (
      <button type="button" disabled className={cn(TRIGGER_CLASSES, "opacity-60")} {...props}>
        <span className="truncate text-muted-foreground">{placeholder}</span>
      </button>
    );
  }

  const moveActive = (offset: number) => {
    const next = (activeIndex + offset + options.length) % options.length;
    setActiveIndex(next);

    const optionNode = listRef.current?.children[next] as HTMLElement | undefined;

    optionNode?.scrollIntoView({ block: "nearest" });
  };

  const choose = (index: number) => {
    onValueChange(options[index].value);
    setOpen(false);
  };

  const openWith = (index: number) => {
    const trigger = triggerRef.current;

    if (trigger !== null) {
      setPosition(listPositionFor(trigger));
      setPortalHost(portalHostFor(trigger));
    }

    setActiveIndex(index);
    setOpen(true);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();

      if (open) {
        moveActive(event.key === "ArrowDown" ? 1 : -1);
        return;
      }

      openWith(event.key === "ArrowDown" ? 0 : options.length - 1);
      return;
    }

    if (!open) {
      if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
        event.preventDefault();
        openWith(0);
      }

      return;
    }

    if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
      event.preventDefault();
      choose(activeIndex);
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      return;
    }

    if (event.key === "Home") {
      event.preventDefault();
      moveActive(-activeIndex);
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      moveActive(options.length - 1 - activeIndex);
      return;
    }

    if (event.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open ? `${listboxId}-${activeIndex}` : undefined}
        aria-invalid={invalid === true ? "true" : undefined}
        disabled={disabled}
        className={cn(
          TRIGGER_CLASSES,
          disabled ? "cursor-not-allowed border-border bg-surface-alt text-muted-foreground" : "",
        )}
        onKeyDown={handleKeyDown}
        onClick={() => {
          if (disabled) {
            return;
          }

          openWith(selected === undefined ? 0 : options.indexOf(selected));
        }}
        {...props}
      >
        <span className={cn("truncate", selected === undefined ? "text-muted-foreground" : "")}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={cn(
            "shrink-0 text-muted-foreground transition-transform duration-150",
            open ? "rotate-180" : "",
          )}
        />
      </button>

      {open && position !== null && portalHost !== null
        ? createPortal(
            <ul
              ref={listRef}
              role="listbox"
              id={listboxId}
              aria-label={props["aria-label"]}
              className={cn(LIST_CLASSES, "scroll-thin")}
              style={{
                top: position.top,
                bottom: position.bottom,
                left: position.left,
                width: position.width,
                maxHeight: position.maxHeight,
              }}
            >
              {options.map((option, index) => (
                <li
                  key={option.value}
                  role="option"
                  id={`${listboxId}-${index}`}
                  aria-selected={option.value === value}
                  className={cn(
                    "flex cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5",
                    index === activeIndex ? "bg-hover" : "",
                  )}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(index)}
                >
                  <span className={cn("truncate", option.value === value ? "font-semibold" : "")}>
                    {option.label}
                  </span>
                  {option.value === value ? (
                    <Check size={13} aria-hidden="true" className="shrink-0 text-primary" />
                  ) : null}
                </li>
              ))}
            </ul>,
            portalHost,
          )
        : null}
    </div>
  );
}
