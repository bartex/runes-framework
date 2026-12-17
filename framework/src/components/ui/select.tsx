"use client";

import { ChevronDown, Check } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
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

const LIST_CLASSES =
  "absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-[var(--r-radius-control)] border border-border bg-surface py-1 text-[13px] shadow-[0_18px_44px_-16px_color-mix(in_srgb,var(--r-text)_32%,transparent)]";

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
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listboxId = useId();

  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current === null) {
        return;
      }

      if (rootRef.current.contains(event.target as Node)) {
        return;
      }

      setOpen(false);
    };

    document.addEventListener("mousedown", handlePointerDown);

    return () => document.removeEventListener("mousedown", handlePointerDown);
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

      {open ? (
        <ul
          ref={listRef}
          role="listbox"
          id={listboxId}
          aria-label={props["aria-label"]}
          className={cn(LIST_CLASSES, "scroll-thin")}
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
        </ul>
      ) : null}
    </div>
  );
}
