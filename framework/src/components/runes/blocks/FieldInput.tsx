"use client";

import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, type SelectOption } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { FieldDef, Scalar } from "@/lib/runes/schema";
import { humanize } from "@/lib/ui/theme";

export type FieldOption = SelectOption;

interface FieldInputProps {
  field: FieldDef;
  value: Scalar | undefined;
  onChange: (value: Scalar) => void;
  options?: FieldOption[];
  invalid?: boolean;
}

interface FieldControlProps extends FieldInputProps {
  id: string;
}

const EMPTY_OPTION: SelectOption = { value: "", label: "Select" };

function toDateTimeLocal(value: Scalar | undefined): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.slice(0, 16);
}

function FieldControl({ id, field, value, onChange, options, invalid }: FieldControlProps) {
  const ariaInvalid = invalid === true ? "true" : undefined;

  if (field.type === "enum") {
    const enumValues = field.enumValues ?? [];
    const enumOptions = [
      EMPTY_OPTION,
      ...enumValues.map((option) => ({ value: option, label: humanize(option) })),
    ];

    return (
      <Select
        id={id}
        options={enumOptions}
        value={typeof value === "string" ? value : ""}
        invalid={invalid === true}
        onValueChange={(next) => onChange(next)}
      />
    );
  }

  if (field.type === "reference") {
    return (
      <Select
        id={id}
        options={[EMPTY_OPTION, ...(options ?? [])]}
        value={typeof value === "string" ? value : ""}
        invalid={invalid === true}
        onValueChange={(next) => onChange(next)}
      />
    );
  }

  if (field.type === "number") {
    return (
      <Input
        id={id}
        type="number"
        className="num"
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
      <Input
        id={id}
        type="datetime-local"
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
    <Input
      id={id}
      type="text"
      aria-invalid={ariaInvalid}
      value={typeof value === "string" ? value : ""}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function FieldInput(props: FieldInputProps) {
  const { field, value, onChange } = props;
  const controlId = useId();

  if (field.type === "boolean") {
    return (
      <div className="flex items-center gap-2">
        <Switch
          id={controlId}
          checked={value === true}
          onCheckedChange={(checked) => onChange(checked)}
        />
        <Label htmlFor={controlId}>{field.label}</Label>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={controlId}>
        {field.label}
        {field.required ? <span aria-hidden="true"> *</span> : null}
      </Label>
      <FieldControl {...props} id={controlId} />
    </div>
  );
}
