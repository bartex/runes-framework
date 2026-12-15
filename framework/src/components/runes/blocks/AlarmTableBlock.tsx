"use client";

import { useState } from "react";
import type { DashboardBlockDef, StoredRecord } from "@/lib/runes/schema";

type AlarmTableBlockDef = Extract<DashboardBlockDef, { type: "alarm_table" }>;
import { SEVERITY_COLORS } from "@/lib/ui/theme";
import { useRunes } from "../runes-context";

interface AlarmTableBlockProps {
  block: AlarmTableBlockDef;
}

const ROW_ACTIONS_LIMIT = 2;
const SEVERITY_ORDER = ["critical", "warning", "info"];

interface RowError {
  recordId: string;
  message: string;
}

function severityRank(record: StoredRecord): number {
  const index = SEVERITY_ORDER.indexOf(String(record.data.severity ?? "info"));

  return index === -1 ? SEVERITY_ORDER.length : index;
}

function displayOf(records: readonly StoredRecord[], recordId: string): string {
  const record = records.find((candidate) => candidate.id === recordId);
  const label = record?.data.name ?? record?.data.title ?? record?.data.label;

  return typeof label === "string" ? label : recordId;
}

export function AlarmTableBlock({ block }: AlarmTableBlockProps) {
  const { graph, records, runAction, evolveFrom } = useRunes();
  const [error, setError] = useState<RowError | null>(null);
  const entityId = block.entityId ?? "";

  const alarms = records
    .filter((record) => record.entityId === entityId)
    .slice()
    .sort((first, second) => {
      const bySeverity = severityRank(first) - severityRank(second);

      if (bySeverity !== 0) {
        return bySeverity;
      }

      const firstRaised = String(first.data.raised_at ?? "");
      const secondRaised = String(second.data.raised_at ?? "");

      return secondRaised.localeCompare(firstRaised);
    });

  const transitions = graph.actions
    .filter((action) => action.entityId === entityId && action.mutationType === "transition")
    .slice(0, ROW_ACTIONS_LIMIT);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <p className="mb-2 text-sm font-medium text-[var(--r-text)]">{block.title}</p>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-xs">
          <tbody>
            {alarms.map((alarm) => {
              const severity = String(alarm.data.severity ?? "info");
              const status = String(alarm.data.status ?? "open");
              const rowError = error?.recordId === alarm.id ? error.message : null;

              return (
                <tr key={alarm.id} className="border-b border-[var(--r-border)] align-middle">
                  <td className="w-2 py-1.5 pr-2">
                    <span
                      className="inline-block h-6 w-1 rounded-full"
                      style={{ background: SEVERITY_COLORS[severity] ?? "var(--r-text-muted)" }}
                    />
                  </td>
                  <td className="py-1.5 pr-2">
                    <span
                      className="rounded-[calc(var(--r-radius)*0.5)] px-1.5 py-0.5 font-mono text-[10px] uppercase"
                      style={{
                        color: SEVERITY_COLORS[severity] ?? "var(--r-text-muted)",
                        background: "var(--r-surface-alt)",
                      }}
                    >
                      {severity}
                    </span>
                  </td>
                  <td className="max-w-0 truncate py-1.5 pr-2 text-[var(--r-text)]">
                    {String(alarm.data.title ?? alarm.id)}
                    <span className="ml-2 font-mono text-[10px] text-[var(--r-text-muted)]">
                      {displayOf(records, String(alarm.data.asset_id ?? ""))}
                    </span>
                    {rowError === null ? null : (
                      <p className="mt-0.5 font-mono text-[10px] text-[var(--r-danger)]">
                        {rowError}
                      </p>
                    )}
                  </td>
                  <td className="py-1.5 whitespace-nowrap pr-2 font-mono text-[10px] text-[var(--r-text-muted)]">
                    {String(alarm.data.value ?? "-")} / {String(alarm.data.threshold ?? "-")}
                  </td>
                  <td className="py-1.5 pr-2 font-mono text-[10px] text-[var(--r-text-muted)]">
                    {status}
                  </td>
                  <td className="py-1.5">
                    <div className="flex justify-end gap-1">
                      {transitions.map((action) => (
                        <button
                          key={action.id}
                          type="button"
                          data-rune-id={`action_${action.id}`}
                          className="rounded-[calc(var(--r-radius)*0.5)] border border-[var(--r-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--r-text-muted)] transition-colors hover:border-[var(--r-accent)] hover:text-[var(--r-accent)]"
                          onClick={async () => {
                            const outcome = await runAction(action.id, alarm.id, {});
                            if (outcome.ok) {
                              setError(null);
                              return;
                            }
                            setError({
                              recordId: alarm.id,
                              message: outcome.message ?? "Rejected",
                            });
                          }}
                        >
                          {action.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="rounded-[calc(var(--r-radius)*0.5)] border border-[var(--r-accent)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--r-accent)]"
                        onClick={() =>
                          evolveFrom(alarm.id, entityId, String(alarm.data.title ?? alarm.id))
                        }
                      >
                        evolve
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
