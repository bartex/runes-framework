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
import { recordLabel } from "@/lib/ui/records";
import { humanize, STATUS_TONE } from "@/lib/ui/theme";
import { useRunes } from "../runes-context";
import { BlockHeader } from "./BlockHeader";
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

const LABEL_FIELD_IDS = ["name", "title", "label"];

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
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
    return <p className="text-xs">This view shows an entity that is not in the graph.</p>;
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
    <div className="flex h-full flex-col">
      <BlockHeader
        title={block.title}
        caption={`${rows.length} ${rows.length === 1 ? "record" : "records"}`}
      />

      <div className="scroll-thin min-h-0 flex-1 overflow-auto">
        {rows.length === 0 ? (
          <div className="flex h-full min-h-20 items-center justify-center rounded-[var(--r-radius-control)] border border-dashed border-[var(--r-border)] text-xs">
            No {entity.label.toLowerCase()} records yet
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                {columnFields.map((field) => (
                  <th key={field.id}>{field.label}</th>
                ))}
                {entityActions.length === 0 ? null : <th className="text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((record) => (
                <tr key={record.id}>
                  {columnFields.map((field) => (
                    <td key={field.id} className="max-w-0 truncate">
                      <Cell
                        field={field}
                        value={record.data[field.id]}
                        graph={graph}
                        records={records}
                      />
                    </td>
                  ))}
                  {entityActions.length === 0 ? null : (
                    <td>
                      <div className="flex justify-end gap-1.5">
                        {entityActions.map((action) => (
                          <button
                            key={action.id}
                            type="button"
                            data-rune-id={`action_${action.id}`}
                            className="btn btn--ghost btn--sm"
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
        )}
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

      return <span>{target === undefined ? value : recordLabel(target)}</span>;
    }
  }

  if (value === null || value === undefined || value === "") {
    return <span aria-label="empty">-</span>;
  }

  if (typeof value === "boolean") {
    return <span>{value ? "Yes" : "No"}</span>;
  }

  if (typeof value === "number") {
    return <span className="num">{value.toLocaleString("en-GB")}</span>;
  }

  if (field.type === "datetime") {
    return <span className="num">{formatDateTime(String(value))}</span>;
  }

  if (field.type === "enum") {
    const tone = STATUS_TONE[String(value)];

    return (
      <span className="tag">
        {tone === undefined ? null : <span className="dot" style={{ background: tone }} />}
        {humanize(String(value))}
      </span>
    );
  }

  if (LABEL_FIELD_IDS.includes(field.id)) {
    return <span className="font-bold">{String(value)}</span>;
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
      label: recordLabel(target),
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
      className="fixed inset-0 z-40 flex items-center justify-center bg-[color-mix(in_srgb,var(--r-text)_28%,transparent)] p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={action.label}
        className="popover w-full max-w-md p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="text-base leading-tight">{action.label}</h2>
        <p className="mt-1 mb-4 text-xs">{recordLabel(record)}</p>

        {fields.length === 0 ? (
          <p className="text-xs">No input needed for this action.</p>
        ) : (
          <div className="flex flex-col gap-3">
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
          <p
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-[var(--r-radius-control)] bg-[var(--r-danger-soft)] px-3 py-2 text-xs font-semibold"
          >
            <span className="dot mt-1" style={{ background: "var(--r-danger)" }} />
            {error.message}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            className="btn btn--primary"
            onClick={() => void submit()}
          >
            {submitting ? "…" : action.label}
          </button>
        </div>
      </div>
    </div>
  );
}
