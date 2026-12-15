"use client";

import type { FieldDef, Scalar } from "@/lib/runes/schema";

export interface FieldOption {
  value: string;
  label: string;
}

interface FieldInputProps {
  field: FieldDef;
  value: Scalar | undefined;
  onChange: (value: Scalar) => void;
  options?: FieldOption[];
  invalid?: boolean;
}

const INPUT_CLASS =
  "w-full rounded-[var(--r-radius)] border bg-[var(--r-bg)] px-2 py-1 text-sm text-[var(--r-text)] outline-none focus:border-[var(--r-accent)]";

function borderClass(invalid: boolean | undefined): string {
  if (invalid === true) {
    return "border-[var(--r-danger)] ring-1 ring-[var(--r-danger)]";
  }

  return "border-[var(--r-border)]";
}

function toDateTimeLocal(value: Scalar | undefined): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.slice(0, 16);
}

export function FieldInput({ field, value, onChange, options, invalid }: FieldInputProps) {
  const className = `${INPUT_CLASS} ${borderClass(invalid)}`;

  if (field.type === "boolean") {
    return (
      <label className="flex items-center gap-2 text-sm text-[var(--r-text-muted)]">
        <input
          type="checkbox"
          className="h-4 w-4 accent-[var(--r-accent)]"
          checked={value === true}
          onChange={(event) => onChange(event.target.checked)}
        />
        {field.label}
      </label>
    );
  }

  if (field.type === "enum") {
    const enumValues = field.enumValues ?? [];

    return (
      <select
        className={className}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{field.label}</option>
        {enumValues.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }

  if (field.type === "reference") {
    return (
      <select
        className={className}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{field.label}</option>
        {(options ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }

  if (field.type === "number") {
    return (
      <input
        type="number"
        className={className}
        placeholder={field.label}
        value={typeof value === "number" ? value : ""}
        onChange={(event) => {
          const raw = event.target.value;
          onChange(raw === "" ? null : Number(raw));
        }}
      />
    );
  }

  if (field.type === "datetime") {
    return (
      <input
        type="datetime-local"
        className={className}
        value={toDateTimeLocal(value)}
        onChange={(event) => {
          const raw = event.target.value;
          if (raw === "") {
            onChange(null);
            return;
          }
          onChange(new Date(raw).toISOString());
        }}
      />
    );
  }

  return (
    <input
      type="text"
      className={className}
      placeholder={field.label}
      value={typeof value === "string" ? value : ""}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
