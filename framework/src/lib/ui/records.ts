import type { RecordData, StoredRecord } from "@/lib/runes/schema";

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
