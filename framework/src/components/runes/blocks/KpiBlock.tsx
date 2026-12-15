"use client";

import { useMemo } from "react";
import type { DashboardBlockDef, Scalar } from "@/lib/runes/schema";
import { humanize } from "@/lib/ui/theme";
import { useRunes } from "../runes-context";

type KpiBlockDef = Extract<DashboardBlockDef, { type: "kpi" }>;

interface KpiBlockProps {
  block: KpiBlockDef;
}

interface KpiOutcome {
  value: number | null;
  caption: string;
}

const AGGREGATE_LABELS: Record<string, string> = {
  latest: "Latest reading",
  avg: "Average over the last hour",
  sum: "Total over the last hour",
};

function matchesWhere(data: Record<string, Scalar>, where: Record<string, Scalar>): boolean {
  return Object.entries(where).every(([key, expected]) => data[key] === expected);
}

function describeWhere(entityLabel: string, where: Record<string, Scalar>): string {
  const conditions = Object.entries(where).map(
    ([key, value]) => `${humanize(key).toLowerCase()} ${humanize(String(value)).toLowerCase()}`,
  );

  if (conditions.length === 0) {
    return `All ${entityLabel.toLowerCase()} records`;
  }

  return `${entityLabel} records with ${conditions.join(" and ")}`;
}

function formatValue(value: number): string {
  if (Number.isInteger(value)) {
    return value.toLocaleString("en-GB");
  }

  return value.toFixed(1);
}

export function KpiBlock({ block }: KpiBlockProps) {
  const { graph, records, telemetry } = useRunes();

  const outcome = useMemo<KpiOutcome>(() => {
    const aggregate = block.config.aggregate ?? "count";

    if (aggregate === "count") {
      const where = block.config.where ?? {};
      const entity = graph.entities.find((candidate) => candidate.id === block.entityId);
      const matching = records.filter(
        (record) => record.entityId === block.entityId && matchesWhere(record.data, where),
      );

      return { value: matching.length, caption: describeWhere(entity?.label ?? "", where) };
    }

    const series = telemetry
      .filter((point) => point.metricKey === block.metricKey)
      .sort((first, second) => first.ts.localeCompare(second.ts));
    const caption = AGGREGATE_LABELS[aggregate] ?? humanize(aggregate);

    if (series.length === 0) {
      return { value: null, caption };
    }

    if (aggregate === "latest") {
      return { value: series[series.length - 1].value, caption };
    }

    const sum = series.reduce((total, point) => total + point.value, 0);

    if (aggregate === "sum") {
      return { value: sum, caption };
    }

    return { value: sum / series.length, caption };
  }, [block, graph.entities, records, telemetry]);

  return (
    <div className="flex h-full flex-col justify-between gap-2">
      <h3 className="text-sm leading-tight">{block.title}</h3>
      <p className="num text-3xl leading-none font-bold tracking-tight">
        {outcome.value === null ? "No data" : formatValue(outcome.value)}
        {block.config.unit === undefined ? null : (
          <span className="ml-1.5 text-sm font-normal">{block.config.unit}</span>
        )}
      </p>
      <p className="truncate text-xs">{outcome.caption}</p>
    </div>
  );
}
