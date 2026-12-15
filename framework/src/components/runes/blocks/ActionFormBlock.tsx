"use client";

import { useState } from "react";
import type { ActionFormBlock as ActionFormBlockDef, RecordData, Scalar } from "@/lib/runes/schema";
import { useRunes } from "../runes-context";
import { FieldInput, type FieldOption } from "./FieldInput";

interface ActionFormBlockProps {
  block: ActionFormBlockDef;
}

const SKIPPED_TYPES = ["datetime"];

function labelOf(record: { id: string; data: RecordData }): string {
  const label = record.data.name ?? record.data.title ?? record.data.label;

  return typeof label === "string" ? label : record.id;
}

export function ActionFormBlock({ block }: ActionFormBlockProps) {
  const { graph, records, drafts, setDraft, clearDraft, runAction } = useRunes();
  const [error, setError] = useState<{ message: string; fields: string[] } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const action = graph.actions.find((candidate) => candidate.id === block.config.actionId);
  const entity = graph.entities.find(
    (candidate) => candidate.id === (action?.entityId ?? block.entityId),
  );

  if (action === undefined || entity === undefined) {
    return (
      <p className="p-3 font-mono text-xs text-[var(--r-text-muted)]">
        action {block.config.actionId} is not available
      </p>
    );
  }

  const formKey = `block_${block.id}`;
  const draft = drafts[formKey] ?? {};
  const fields = (block.config.fields ?? entity.fields.map((field) => field.id))
    .map((fieldId) => entity.fields.find((field) => field.id === fieldId))
    .filter((field) => field !== undefined)
    .filter((field) => !SKIPPED_TYPES.includes(field.type));

  const options = new Map<string, FieldOption[]>();

  for (const field of fields) {
    if (field.type !== "reference") {
      continue;
    }

    const relation = graph.relations.find(
      (candidate) => candidate.fromEntity === entity.id && candidate.fromField === field.id,
    );

    if (relation === undefined) {
      continue;
    }

    options.set(
      field.id,
      records
        .filter((record) => record.entityId === relation.toEntity)
        .map((record) => ({ value: record.id, label: labelOf(record) })),
    );
  }

  const payload: RecordData = {};
  for (const [key, value] of Object.entries(draft)) {
    if (value !== undefined) {
      payload[key] = value;
    }
  }

  return (
    <form
      className="flex h-full flex-col gap-2 overflow-auto"
      onSubmit={async (event) => {
        event.preventDefault();
        setNotice(null);
        const outcome = await runAction(action.id, undefined, payload);

        if (outcome.ok) {
          clearDraft(formKey);
          setError(null);
          setNotice(`${action.label} applied`);
          return;
        }

        setNotice(null);
        setError({ message: outcome.message ?? "Rejected", fields: outcome.fields ?? [] });
      }}
    >
      <p className="text-sm font-medium text-[var(--r-text)]">{block.title}</p>

      {fields.map((field) => (
        <FieldInput
          key={field.id}
          field={field}
          value={draft[field.id]}
          options={options.get(field.id)}
          invalid={error?.fields.includes(field.id) === true}
          onChange={(value: Scalar) => setDraft(formKey, field.id, value)}
        />
      ))}

      {error === null ? null : (
        <p className="font-mono text-[11px] text-[var(--r-danger)]">{error.message}</p>
      )}

      {notice === null ? null : (
        <p className="font-mono text-[11px] text-[var(--r-success)]">{notice}</p>
      )}

      <div className="mt-auto flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] text-[var(--r-text-muted)]">
          {Object.keys(payload).length === 0 ? "draft empty" : "draft kept across graph changes"}
        </span>
        <button
          type="submit"
          className="rounded-[calc(var(--r-radius)*0.5)] border border-[var(--r-accent)] bg-[var(--r-accent)] px-3 py-1 text-xs text-[var(--r-bg)]"
        >
          {action.label}
        </button>
      </div>
    </form>
  );
}
