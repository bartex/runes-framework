"use client";

import type { FieldDef, Scalar } from "@/lib/runes/schema";
import { humanize } from "@/lib/ui/theme";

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

function toDateTimeLocal(value: Scalar | undefined): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.slice(0, 16);
}

function FieldControl({ field, value, onChange, options, invalid }: FieldInputProps) {
  const ariaInvalid = invalid === true ? "true" : undefined;

  if (field.type === "enum") {
    const enumValues = field.enumValues ?? [];

    return (
      <select
        className="input"
        aria-invalid={ariaInvalid}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select</option>
        {enumValues.map((option) => (
          <option key={option} value={option}>
            {humanize(option)}
          </option>
        ))}
      </select>
    );
  }

  if (field.type === "reference") {
    return (
      <select
        className="input"
        aria-invalid={ariaInvalid}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select</option>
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
        className="input num"
        aria-invalid={ariaInvalid}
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
        className="input"
        aria-invalid={ariaInvalid}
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
      className="input"
      aria-invalid={ariaInvalid}
      value={typeof value === "string" ? value : ""}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function FieldInput(props: FieldInputProps) {
  const { field, value, onChange } = props;

  if (field.type === "boolean") {
    return (
      <label className="flex items-center gap-2 text-xs font-semibold">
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

  return (
    <label className="field-label">
      <span>
        {field.label}
        {field.required ? <span aria-hidden="true"> *</span> : null}
      </span>
      <FieldControl {...props} />
    </label>
  );
}
