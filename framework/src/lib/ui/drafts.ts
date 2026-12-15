import type { AppGraph, RecordData, Scalar } from "@/lib/runes/schema";

export interface DraftEntry {
  entityId: string;
  values: RecordData;
}

export type Drafts = Record<string, DraftEntry>;

export type DraftAction =
  | { type: "set"; formKey: string; entityId: string; field: string; value: Scalar }
  | { type: "clear"; formKey: string }
  | { type: "reset" };

export function formDraftKey(blockId: string): string {
  return `block_${blockId}`;
}

export function recordActionDraftKey(actionId: string, recordId: string): string {
  return `${actionId}:${recordId}`;
}

export function draftsReducer(drafts: Drafts, action: DraftAction): Drafts {
  switch (action.type) {
    case "set": {
      const existing = drafts[action.formKey];
      const values = { ...(existing?.values ?? {}), [action.field]: action.value };

      return { ...drafts, [action.formKey]: { entityId: action.entityId, values } };
    }
    case "clear": {
      if (drafts[action.formKey] === undefined) {
        return drafts;
      }

      const next = { ...drafts };
      delete next[action.formKey];

      return next;
    }
    case "reset": {
      return {};
    }
  }
}

export function pruneDrafts(drafts: Drafts, graph: AppGraph): Drafts {
  const pruned: Drafts = {};

  for (const [formKey, entry] of Object.entries(drafts)) {
    const entity = graph.entities.find((candidate) => candidate.id === entry.entityId);

    if (entity === undefined) {
      continue;
    }

    const knownFields = new Set(entity.fields.map((field) => field.id));
    const values: RecordData = {};

    for (const [field, value] of Object.entries(entry.values)) {
      if (knownFields.has(field)) {
        values[field] = value;
      }
    }

    pruned[formKey] = { entityId: entry.entityId, values };
  }

  return pruned;
}

function isFilled(value: Scalar | undefined): boolean {
  if (value === undefined || value === null) {
    return false;
  }

  if (typeof value === "string") {
    return value.length > 0;
  }

  return true;
}

export function hasDraftContent(drafts: Drafts): boolean {
  return Object.values(drafts).some((entry) => Object.values(entry.values).some(isFilled));
}

export function draftPayload(entry: DraftEntry | undefined): RecordData {
  const payload: RecordData = {};

  if (entry === undefined) {
    return payload;
  }

  for (const [field, value] of Object.entries(entry.values)) {
    if (isFilled(value)) {
      payload[field] = value;
    }
  }

  return payload;
}
