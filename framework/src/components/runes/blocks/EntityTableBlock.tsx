"use client";

import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
import { sortRecords } from "@/lib/ui/record-view";
import { recordLabel } from "@/lib/ui/records";
import { humanize, STATUS_TONE } from "@/lib/ui/theme";
import { useRunes } from "../runes-context";
import { BlockHeader } from "./BlockHeader";
import { FieldInput, type FieldOption } from "./FieldInput";

type EntityTableBlockDef = Extract<DashboardBlockDef, { type: "entity_table" }>;

interface EntityTableBlockProps {
  block: EntityTableBlockDef;
}

const MAX_COLUMNS = 12;

interface ModalState {
  action: ActionDef;
  record: StoredRecord;
}

const LABEL_FIELD_IDS = ["name", "title", "label"];

function formatDateTime(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function EntityTableBlock({ block }: EntityTableBlockProps) {
  const { graph, records } = useRunes();
  const [modal, setModal] = useState<ModalState | null>(null);

  const entity = graph.entities.find((candidate) => candidate.id === block.entityId);

  const sortBy = block.config.sortBy;
  const sortDirection = block.config.sortDirection;

  const rows = useMemo(() => {
    const entityRecords = records.filter((record) => record.entityId === block.entityId);

    return sortRecords(entityRecords, sortBy, sortDirection);
  }, [records, block.entityId, sortBy, sortDirection]);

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

      {rows.length === 0 ? (
        <div className="flex h-full min-h-20 items-center justify-center rounded-[var(--r-radius-control)] border border-dashed border-border text-xs text-muted-foreground">
          No {entity.label.toLowerCase()} records yet
        </div>
      ) : (
        <Table wrapperClassName="min-h-0 flex-1" className="w-max min-w-full">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columnFields.map((field) => (
                <TableHead key={field.id} className="whitespace-nowrap">
                  {field.label}
                </TableHead>
              ))}
              {entityActions.length === 0 ? null : (
                <TableHead className="text-right">Actions</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((record) => (
              <TableRow key={record.id}>
                {columnFields.map((field) => (
                  <TableCell key={field.id} className="max-w-64 truncate whitespace-nowrap">
                    <Cell
                      field={field}
                      value={record.data[field.id]}
                      graph={graph}
                      records={records}
                    />
                  </TableCell>
                ))}
                {entityActions.length === 0 ? null : (
                  <TableCell>
                    <div className="flex justify-end gap-1.5">
                      {entityActions.map((action) => (
                        <Button
                          key={action.id}
                          variant="outline"
                          size="sm"
                          data-rune-id={`action_${action.id}`}
                          onClick={() => setModal({ action, record })}
                        >
                          {action.label}
                        </Button>
                      ))}
                    </div>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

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
      <Badge variant="secondary">
        {tone === undefined ? null : <span className="dot" style={{ background: tone }} />}
        {humanize(String(value))}
      </Badge>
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
    <Dialog
      open={true}
      onClose={onClose}
      title={action.label}
      description={recordLabel(record)}
      className="flex flex-col gap-4"
    >
      {fields.length === 0 ? (
        <p className="text-xs text-muted-foreground">No input needed for this action.</p>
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
          className="flex items-start gap-2 rounded-[var(--r-radius-control)] bg-danger-soft px-3 py-2 text-xs font-semibold"
        >
          <span className="dot mt-1" style={{ background: "var(--r-danger)" }} />
          {error.message}
        </p>
      )}

      <div className="mt-1 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="default" disabled={submitting} onClick={() => void submit()}>
          {submitting ? "…" : action.label}
        </Button>
      </div>
    </Dialog>
  );
}
