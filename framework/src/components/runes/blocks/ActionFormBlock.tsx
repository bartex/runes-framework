"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import type { DashboardBlockDef, RecordData, Scalar, StoredRecord } from "@/lib/runes/schema";
import { draftPayload, formDraftKey } from "@/lib/ui/drafts";
import { recordLabel } from "@/lib/ui/records";
import { useRunes } from "../runes-context";
import { BlockHeader } from "./BlockHeader";
import { FieldInput, type FieldOption } from "./FieldInput";

type ActionFormBlockDef = Extract<DashboardBlockDef, { type: "action_form" }>;

interface ActionFormBlockProps {
  block: ActionFormBlockDef;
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
    return <p className="text-xs">The action behind this form is not in the graph.</p>;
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
      .map((record) => ({ value: record.id, label: recordLabel(record) }));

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
      className="@container flex h-full min-h-0 flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <BlockHeader title={block.title} />

      <div className="scroll-thin -mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1 pb-1">
        {needsRecord ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${formKey}_target`}>{entity.label}</Label>
            <Select
              id={`${formKey}_target`}
              value={targetRecordId}
              options={[
                { value: "", label: `Choose a ${entity.label.toLowerCase()}` },
                ...targetRecords.map((record) => ({
                  value: record.id,
                  label: recordLabel(record),
                })),
              ]}
              onValueChange={setTargetRecordId}
            />
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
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
        </div>

        {error === null ? null : (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-[var(--r-radius-control)] bg-danger-soft px-3 py-2 text-xs font-semibold"
          >
            <span className="dot mt-1" style={{ background: "var(--r-danger)" }} />
            {error.message}
          </p>
        )}

        {notice === null ? null : (
          <p
            role="status"
            className="flex items-center gap-2 rounded-[var(--r-radius-control)] bg-success-soft px-3 py-2 text-xs font-semibold"
          >
            <span className="dot" style={{ background: "var(--r-success)" }} />
            {notice}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 pt-1">
        <span className="text-xs">
          {Object.keys(payload).length === 0 ? "" : "Draft is kept while the app changes"}
        </span>
        <Button
          type="submit"
          variant="default"
          disabled={submitting || missingTarget}
          title={missingTarget ? `Choose a ${entity.label.toLowerCase()} first` : undefined}
        >
          {submitting ? "…" : action.label}
        </Button>
      </div>
    </form>
  );
}
