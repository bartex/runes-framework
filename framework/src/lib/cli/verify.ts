import { apply, verify, type VerifyResult } from "@/lib/runes/engine";
import {
  AppGraphSchema,
  RecordDataSchema,
  type AppGraph,
  type StoredRecord,
} from "@/lib/runes/schema";

export interface CliInput {
  graph: unknown;
  diff: unknown;
  metrics?: unknown;
  records?: unknown;
}

export type CliResult =
  | {
      ok: true;
      verification: VerifyResult;
      applied: { version: number; graph: AppGraph };
    }
  | {
      ok: false;
      verification: VerifyResult | null;
      error: { code: string; message: string };
    };

function failure(code: string, message: string): CliResult {
  return { ok: false, verification: null, error: { code, message } };
}

function readRecords(rawRecords: unknown): StoredRecord[] | null {
  if (rawRecords === undefined) {
    return [];
  }

  if (!Array.isArray(rawRecords)) {
    return null;
  }

  const records: StoredRecord[] = [];

  for (const rawRecord of rawRecords) {
    if (typeof rawRecord !== "object" || rawRecord === null) {
      return null;
    }

    const candidate = rawRecord as { id?: unknown; entityId?: unknown; data?: unknown };
    const parsedData = RecordDataSchema.safeParse(candidate.data);

    if (typeof candidate.id !== "string" || typeof candidate.entityId !== "string") {
      return null;
    }

    if (!parsedData.success) {
      return null;
    }

    records.push({ id: candidate.id, entityId: candidate.entityId, data: parsedData.data });
  }

  return records;
}

function readMetrics(rawMetrics: unknown): string[] | undefined | null {
  if (rawMetrics === undefined) {
    return undefined;
  }

  if (!Array.isArray(rawMetrics)) {
    return null;
  }

  const metrics = rawMetrics.filter((entry): entry is string => typeof entry === "string");

  return metrics.length === rawMetrics.length ? metrics : null;
}

export function isBatchInput(input: unknown): input is unknown[] {
  return Array.isArray(input);
}

export function runCli(input: CliInput): CliResult {
  if (typeof input !== "object" || input === null) {
    return failure("invalid_input", "input must be an object with graph and diff");
  }

  const parsedGraph = AppGraphSchema.safeParse(input.graph);

  if (!parsedGraph.success) {
    const issues = parsedGraph.error.issues
      .map((issue) => `${issue.path.map(String).join(".")}: ${issue.message}`)
      .join("; ");
    return failure("invalid_graph", issues);
  }

  const records = readRecords(input.records);
  if (records === null) {
    return failure("invalid_records", "records must be an array of { id, entityId, data }");
  }

  const metrics = readMetrics(input.metrics);
  if (metrics === null) {
    return failure("invalid_metrics", "metrics must be an array of strings");
  }

  const verification = verify(parsedGraph.data, input.diff, records, metrics);

  if (!verification.ok) {
    return { ok: false, verification, error: { code: "verify_failed", message: "diff rejected" } };
  }

  const applied = apply(parsedGraph.data, input.diff, records, metrics);

  if (!applied.ok) {
    return {
      ok: false,
      verification: applied.verification,
      error: { code: "apply_failed", message: "diff verified but could not be applied" },
    };
  }

  return {
    ok: true,
    verification: applied.verification,
    applied: { version: applied.graph.version, graph: applied.graph },
  };
}

export function runCliBatch(items: readonly unknown[]): CliResult[] {
  return items.map((item) => runCli(item as CliInput));
}
