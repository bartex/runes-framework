"use client";

import { useState } from "react";
import type { DashboardBlockDef, RecordData, Scalar, StoredRecord } from "@/lib/runes/schema";
import { draftPayload, formDraftKey } from "@/lib/ui/drafts";
import { useRunes } from "../runes-context";
import { FieldInput, type FieldOption } from "./FieldInput";

type ActionFormBlockDef = Extract<DashboardBlockDef, { type: "action_form" }>;

interface ActionFormBlockProps {
  block: ActionFormBlockDef;
}

const SELECT_CLASS =
  "w-full rounded-[var(--r-radius)] border border-[var(--r-border)] bg-[var(--r-bg)] px-2 py-1 text-sm text-[var(--r-text)] outline-none focus:border-[var(--r-accent)]";

function labelOf(record: { id: string; data: RecordData }): string {
  const label = record.data.name ?? record.data.title ?? record.data.label;

  return typeof label === "string" ? label : record.id;
}

export function ActionFormBlock({ block }: ActionFormBlockProps) {
  const { graph, records, drafts, setDraft, clearDraft, runAction } = useRunes();
  const [error, setError] = useState<{ message: string; fields: string[] } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [targetRecordId, setTargetRecordId] = useState("");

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

  const formKey = formDraftKey(block.id);
  const draft = drafts[formKey];
  const values: RecordData = draft?.values ?? {};
  const needsRecord = action.mutationType !== "create";
  const targetRecords: StoredRecord[] = records.filter((record) => record.entityId === entity.id);

  const fields = (block.config.fields ?? entity.fields.map((field) => field.id))
    .map((fieldId) => entity.fields.find((field) => field.id === fieldId))
    .filter((field) => field !== undefined)
    .filter((field) => field.id !== action.targetField);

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

    const fieldOptions = records
      .filter((record) => record.entityId === relation.toEntity)
      .map((record) => ({ value: record.id, label: labelOf(record) }));

    options.set(field.id, fieldOptions);
  }

  const payload = draftPayload(draft);
  const missingTarget = needsRecord && targetRecordId === "";

  const submit = async () => {
    if (submitting || missingTarget) {
      return;
    }

    setSubmitting(true);
    setNotice(null);

    try {
      const recordId = needsRecord ? targetRecordId : undefined;
      const outcome = await runAction(action.id, recordId, payload);

      if (outcome.ok) {
        clearDraft(formKey);
        setError(null);
        setNotice(`${action.label} applied`);
        return;
      }

      setError({ message: outcome.message ?? "Rejected", fields: outcome.fields ?? [] });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      className="flex h-full flex-col gap-2 overflow-auto"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p className="text-sm font-medium text-[var(--r-text)]">{block.title}</p>

      {needsRecord ? (
        <label className="flex flex-col gap-1 font-mono text-[10px] uppercase tracking-wider text-[var(--r-text-muted)]">
          {entity.label}
          <select
            className={SELECT_CLASS}
            value={targetRecordId}
            onChange={(event) => setTargetRecordId(event.target.value)}
          >
            <option value="">Choose a {entity.label.toLowerCase()}</option>
            {targetRecords.map((record) => (
              <option key={record.id} value={record.id}>
                {labelOf(record)}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {fields.map((field) => (
        <FieldInput
          key={field.id}
          field={field}
          value={values[field.id]}
          options={options.get(field.id)}
          invalid={error?.fields.includes(field.id) === true}
          onChange={(value: Scalar) => setDraft(formKey, entity.id, field.id, value)}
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
          disabled={submitting || missingTarget}
          title={missingTarget ? `Choose a ${entity.label.toLowerCase()} first` : undefined}
          className="rounded-[calc(var(--r-radius)*0.5)] border border-[var(--r-accent)] bg-[var(--r-accent)] px-3 py-1 text-xs text-[var(--r-bg)] disabled:opacity-40"
        >
          {submitting ? "…" : action.label}
        </button>
      </div>
    </form>
  );
}
