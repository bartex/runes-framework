import { findField } from "./integrity";
import type { AppGraph, EntityDef, RecordData, StoredRecord } from "./schema";
import { describeExpectedValue, isEmptyValue, isValueCompatible } from "./values";

export interface FieldProblem {
  field: string;
  message: string;
}

export function validatePayload(entity: EntityDef, payload: RecordData): FieldProblem[] {
  const problems: FieldProblem[] = [];

  for (const [fieldId, value] of Object.entries(payload)) {
    const field = findField(entity, fieldId);

    if (field === undefined) {
      problems.push({ field: fieldId, message: `${entity.label} has no field "${fieldId}"` });
      continue;
    }

    if (!isValueCompatible(field, value)) {
      const expected = describeExpectedValue(field);
      problems.push({ field: fieldId, message: `${field.label} must be ${expected}` });
    }
  }

  return problems;
}

export function applyDefaults(entity: EntityDef, data: RecordData): RecordData {
  const withDefaults: RecordData = { ...data };

  for (const field of entity.fields) {
    const missing = withDefaults[field.id] === undefined;

    if (missing && field.defaultValue !== undefined) {
      withDefaults[field.id] = field.defaultValue;
    }
  }

  return withDefaults;
}

export function findMissingRequired(entity: EntityDef, data: RecordData): FieldProblem[] {
  return entity.fields
    .filter((field) => field.required && isEmptyValue(data[field.id]))
    .map((field) => ({ field: field.id, message: `${field.label} is required` }));
}

export function findUniquenessProblems(
  graph: AppGraph,
  entity: EntityDef,
  data: RecordData,
  records: readonly StoredRecord[],
  currentRecordId?: string,
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const oneToOneRelations = graph.relations.filter(
    (relation) => relation.fromEntity === entity.id && relation.cardinality === "one_to_one",
  );

  for (const relation of oneToOneRelations) {
    const candidate = data[relation.fromField];

    if (typeof candidate !== "string") {
      continue;
    }

    const taken = records.some((record) => {
      if (record.entityId !== entity.id || record.id === currentRecordId) {
        return false;
      }

      return record.data[relation.fromField] === candidate;
    });

    if (taken) {
      const message = `${entity.label} already links to ${relation.toEntity} "${candidate}" one to one`;
      problems.push({ field: relation.fromField, message });
    }
  }

  return problems;
}

const LABEL_FIELDS = ["name", "title", "label"] as const;

export function recordLabel(record: { id: string; data: RecordData }): string {
  for (const field of LABEL_FIELDS) {
    const value = record.data[field];

    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }

  return record.id;
}

export function labelForRecordId(records: readonly StoredRecord[], recordId: string): string {
  const record = records.find((candidate) => candidate.id === recordId);

  if (record === undefined) {
    return recordId;
  }

  return recordLabel(record);
}

export function findReferenceProblems(
  graph: AppGraph,
  entity: EntityDef,
  data: RecordData,
  records: readonly StoredRecord[],
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const outgoingRelations = graph.relations.filter((relation) => relation.fromEntity === entity.id);

  for (const relation of outgoingRelations) {
    const referencedId = data[relation.fromField];

    if (typeof referencedId !== "string") {
      continue;
    }

    const targetExists = records.some(
      (record) => record.id === referencedId && record.entityId === relation.toEntity,
    );

    if (!targetExists) {
      const message = `No ${relation.toEntity} record with id "${referencedId}"`;
      problems.push({ field: relation.fromField, message });
    }
  }

  return problems;
}
