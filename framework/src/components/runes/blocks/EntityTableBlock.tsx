"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  ActionDef,
  AppGraph,
  DashboardBlockDef,
  EntityDef,
  FieldDef,
  RecordData,
  Scalar,
  StoredRecord,
} from "@/lib/runes/schema";
import { draftPayload, recordActionDraftKey } from "@/lib/ui/drafts";
import { useRunes } from "../runes-context";
import { FieldInput, type FieldOption } from "./FieldInput";

type EntityTableBlockDef = Extract<DashboardBlockDef, { type: "entity_table" }>;

interface EntityTableBlockProps {
  block: EntityTableBlockDef;
}

const MAX_COLUMNS = 6;

interface ModalState {
  action: ActionDef;
  record: StoredRecord;
}

function labelOf(record: StoredRecord): string {
  const label = record.data.name ?? record.data.title ?? record.data.label;

  return typeof label === "string" ? label : record.id;
}

export function EntityTableBlock({ block }: EntityTableBlockProps) {
  const { graph, records } = useRunes();
  const [modal, setModal] = useState<ModalState | null>(null);

  const entity = graph.entities.find((candidate) => candidate.id === block.entityId);

  const rows = useMemo(
    () => records.filter((record) => record.entityId === block.entityId),
    [records, block.entityId],
  );

  if (entity === undefined) {
    return (
      <p className="p-3 font-mono text-xs text-[var(--r-text-muted)]">
        unknown entity {block.entityId}
      </p>
    );
  }

  const columns = (block.config.columns ?? entity.fields.map((field) => field.id)).slice(
    0,
    MAX_COLUMNS,
  );
  const columnFields = columns
    .map((fieldId) => entity.fields.find((field) => field.id === fieldId))
    .filter((field): field is FieldDef => field !== undefined);

  const entityActions = graph.actions.filter(
    (action) => action.entityId === entity.id && action.mutationType !== "create",
  );

  const draftOptions = referenceOptions(graph, records, entity);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="mb-2 flex items-baseline justify-between">
        <p className="text-sm font-medium text-[var(--r-text)]">{block.title}</p>
        <p className="font-mono text-[10px] text-[var(--r-text-muted)]">{rows.length} rows</p>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--r-border)]">
              {columnFields.map((field) => (
                <th
                  key={field.id}
                  className="py-1 pr-3 font-mono text-[10px] font-normal uppercase tracking-wider text-[var(--r-text-muted)]"
                >
                  {field.label}
                </th>
              ))}
              {entityActions.length === 0 ? null : <th className="py-1" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((record) => (
              <tr key={record.id} className="border-b border-[var(--r-border)] last:border-b-0">
                {columnFields.map((field) => (
                  <td key={field.id} className="max-w-0 truncate py-1.5 pr-3 text-[var(--r-text)]">
                    <Cell
                      field={field}
                      value={record.data[field.id]}
                      graph={graph}
                      records={records}
                    />
                  </td>
                ))}
                {entityActions.length === 0 ? null : (
                  <td className="py-1.5 text-right">
                    <div className="flex justify-end gap-1">
                      {entityActions.map((action) => (
                        <button
                          key={action.id}
                          type="button"
                          data-rune-id={`action_${action.id}`}
                          className="rounded-[calc(var(--r-radius)*0.5)] border border-[var(--r-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--r-text-muted)] transition-colors hover:border-[var(--r-accent)] hover:text-[var(--r-accent)]"
                          onClick={() => setModal({ action, record })}
                        >
                          {action.label}
                        </button>
                      ))}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal === null ? null : (
        <ActionModal
          key={recordActionDraftKey(modal.action.id, modal.record.id)}
          entity={entity}
          action={modal.action}
          record={modal.record}
          options={draftOptions}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}

function Cell({
  field,
  value,
  graph,
  records,
}: {
  field: FieldDef;
  value: Scalar | undefined;
  graph: AppGraph;
  records: readonly StoredRecord[];
}) {
  if (field.type === "reference" && typeof value === "string") {
    const relation = graph.relations.find((candidate) => candidate.fromField === field.id);

    if (relation !== undefined) {
      const target = records.find(
        (record) => record.id === value && record.entityId === relation.toEntity,
      );

      return (
        <span className="text-[var(--r-text)]">
          {target === undefined ? value : labelOf(target)}
        </span>
      );
    }
  }

  if (value === null || value === undefined || value === "") {
    return <span className="text-[var(--r-text-muted)]">-</span>;
  }

  if (typeof value === "boolean") {
    return <span className="font-mono">{String(value)}</span>;
  }

  if (field.type === "datetime") {
    return (
      <span className="font-mono text-[var(--r-text-muted)]">{String(value).slice(0, 16)}</span>
    );
  }

  if (field.type === "enum") {
    return (
      <span className="rounded-[calc(var(--r-radius)*0.5)] bg-[var(--r-surface-alt)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--r-text-muted)]">
        {String(value)}
      </span>
    );
  }

  return <span>{String(value)}</span>;
}

function referenceOptions(
  graph: AppGraph,
  records: readonly StoredRecord[],
  entity: EntityDef,
): Map<string, FieldOption[]> {
  const options = new Map<string, FieldOption[]>();

  for (const field of entity.fields) {
    if (field.type !== "reference") {
      continue;
    }

    const relation = graph.relations.find(
      (candidate) => candidate.fromEntity === entity.id && candidate.fromField === field.id,
    );

    if (relation === undefined) {
      continue;
    }

    const targets = records.filter((record) => record.entityId === relation.toEntity);
    const fieldOptions = targets.map((target) => ({
      value: target.id,
      label: labelOf(target),
    }));

    options.set(field.id, fieldOptions);
  }

  return options;
}

function modalFields(entity: EntityDef, action: ActionDef): FieldDef[] {
  if (action.mutationType !== "transition") {
    return entity.fields;
  }

  const guardFields = new Set(
    action.guards.filter((guard) => guard.type !== "forbid_when").map((guard) => guard.field),
  );

  return entity.fields.filter(
    (field) => guardFields.has(field.id) && field.id !== action.targetField,
  );
}

interface ActionModalProps {
  entity: EntityDef;
  action: ActionDef;
  record: StoredRecord;
  options: Map<string, FieldOption[]>;
  onClose: () => void;
}

function ActionModal({ entity, action, record, options, onClose }: ActionModalProps) {
  const { drafts, setDraft, clearDraft, runAction } = useRunes();
  const [error, setError] = useState<{ message: string; fields: string[] } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const draftKey = recordActionDraftKey(action.id, record.id);
  const values: RecordData = drafts[draftKey]?.values ?? {};
  const fields = modalFields(entity, action);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const submit = async () => {
    if (submitting) {
      return;
    }

    setSubmitting(true);

    try {
      const outcome = await runAction(action.id, record.id, draftPayload(drafts[draftKey]));

      if (outcome.ok) {
        clearDraft(draftKey);
        onClose();
        return;
      }

      setError({ message: outcome.message ?? "Rejected", fields: outcome.fields ?? [] });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={action.label}
        className="w-full max-w-md rounded-[var(--r-radius)] border border-[var(--r-border)] bg-[var(--r-surface)] p-4 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="mb-1 text-sm font-medium text-[var(--r-text)]">{action.label}</p>
        <p className="mb-3 font-mono text-[10px] text-[var(--r-text-muted)]">{labelOf(record)}</p>

        {fields.length === 0 ? (
          <p className="text-xs text-[var(--r-text-muted)]">No input needed for this action.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {fields.map((field) => (
              <FieldInput
                key={field.id}
                field={field}
                value={values[field.id]}
                options={options.get(field.id)}
                invalid={error?.fields.includes(field.id) === true}
                onChange={(value: Scalar) => setDraft(draftKey, entity.id, field.id, value)}
              />
            ))}
          </div>
        )}

        {error === null ? null : (
          <p className="mt-3 font-mono text-[11px] text-[var(--r-danger)]">{error.message}</p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className="rounded-[calc(var(--r-radius)*0.5)] border border-[var(--r-border)] px-3 py-1 text-xs text-[var(--r-text-muted)]"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            className="rounded-[calc(var(--r-radius)*0.5)] border border-[var(--r-accent)] bg-[var(--r-accent)] px-3 py-1 text-xs text-[var(--r-bg)] disabled:opacity-40"
            onClick={() => void submit()}
          >
            {submitting ? "…" : action.label}
          </button>
        </div>
      </div>
    </div>
  );
}
