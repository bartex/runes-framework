"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DashboardBlockDef, StoredRecord } from "@/lib/runes/schema";
import { labelForRecordId } from "@/lib/ui/records";
import { humanize, SEVERITY_TONE, STATUS_TONE } from "@/lib/ui/theme";
import { useRunes } from "../runes-context";
import { BlockHeader } from "./BlockHeader";

type AlarmTableBlockDef = Extract<DashboardBlockDef, { type: "alarm_table" }>;

interface AlarmTableBlockProps {
  block: AlarmTableBlockDef;
}

interface RowError {
  recordId: string;
  message: string;
}

const ROW_ACTIONS_LIMIT = 2;
const SEVERITY_ORDER = ["critical", "warning", "info"];

function severityRank(record: StoredRecord): number {
  const index = SEVERITY_ORDER.indexOf(String(record.data.severity ?? "info"));

  return index === -1 ? SEVERITY_ORDER.length : index;
}

function raisedAt(record: StoredRecord): string {
  return String(record.data.raised_at ?? "");
}

function formatRaised(value: string): string {
  if (value === "") {
    return "";
  }

  return new Date(value).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function AlarmTableBlock({ block }: AlarmTableBlockProps) {
  const { graph, records, runAction, evolveFrom } = useRunes();
  const [error, setError] = useState<RowError | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const entityId = block.entityId ?? "";

  const alarms = records
    .filter((record) => record.entityId === entityId)
    .slice()
    .sort((first, second) => {
      const bySeverity = severityRank(first) - severityRank(second);

      if (bySeverity !== 0) {
        return bySeverity;
      }

      return raisedAt(second).localeCompare(raisedAt(first));
    });

  const openCount = alarms.filter((alarm) => alarm.data.status === "open").length;
  const transitions = graph.actions
    .filter((action) => action.entityId === entityId && action.mutationType === "transition")
    .slice(0, ROW_ACTIONS_LIMIT);

  const runRowAction = async (actionId: string, alarmId: string) => {
    setPendingId(alarmId);

    try {
      const outcome = await runAction(actionId, alarmId, {});

      if (outcome.ok) {
        setError(null);
        return;
      }

      setError({ recordId: alarmId, message: outcome.message ?? "Rejected" });
    } finally {
      setPendingId(null);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <BlockHeader title={block.title} caption={`${openCount} open of ${alarms.length}`} />

      <Table wrapperClassName="min-h-0 flex-1">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Severity</TableHead>
            <TableHead>Alarm</TableHead>
            <TableHead className="text-right">Value / limit</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {alarms.map((alarm) => {
            const severity = String(alarm.data.severity ?? "info");
            const status = String(alarm.data.status ?? "open");
            const rowError = error?.recordId === alarm.id ? error.message : null;
            const assetName = labelForRecordId(records, String(alarm.data.asset_id ?? ""));

            return (
              <TableRow key={alarm.id}>
                <TableCell className="whitespace-nowrap">
                  <span className="flex items-center gap-2 font-semibold">
                    <span
                      className="dot"
                      style={{ background: SEVERITY_TONE[severity] ?? "var(--r-text-muted)" }}
                    />
                    {humanize(severity)}
                  </span>
                </TableCell>
                <TableCell className="w-full max-w-0">
                  <p className="truncate font-bold">{String(alarm.data.title ?? alarm.id)}</p>
                  <p className="truncate text-xs">
                    {assetName}, raised {formatRaised(raisedAt(alarm))}
                  </p>
                  {rowError === null ? null : (
                    <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold">
                      <span className="dot" style={{ background: "var(--r-danger)" }} />
                      {rowError}
                    </p>
                  )}
                </TableCell>
                <TableCell className="num whitespace-nowrap text-right">
                  <span className="font-bold">{String(alarm.data.value ?? "-")}</span>
                  <span> / {String(alarm.data.threshold ?? "-")}</span>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <Badge variant="secondary">
                    <span
                      className="dot"
                      style={{ background: STATUS_TONE[status] ?? "var(--r-text-muted)" }}
                    />
                    {humanize(status)}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1.5">
                    {transitions.map((action) => (
                      <Button
                        key={action.id}
                        variant="outline"
                        size="sm"
                        data-rune-id={`action_${action.id}`}
                        disabled={pendingId === alarm.id}
                        onClick={() => void runRowAction(action.id, alarm.id)}
                      >
                        {action.label}
                      </Button>
                    ))}
                    <Button
                      variant="ghost"
                      size="sm"
                      title="Use this alarm as context in the runes bar"
                      onClick={() =>
                        evolveFrom(alarm.id, entityId, String(alarm.data.title ?? alarm.id))
                      }
                    >
                      Evolve
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
