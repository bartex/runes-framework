"use client";

import { useMemo } from "react";
import type { KpiBlock as KpiBlockDef, Scalar } from "@/lib/runes/schema";
import { useRunes } from "../runes-context";

interface KpiBlockProps {
  block: KpiBlockDef;
}

function matchesWhere(data: Record<string, Scalar>, where: Record<string, Scalar>): boolean {
  return Object.entries(where).every(([key, expected]) => data[key] === expected);
}

function formatValue(value: number): string {
  if (Math.abs(value) >= 1000) {
    return Math.round(value).toLocaleString();
  }

  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function KpiBlock({ block }: KpiBlockProps) {
  const { records, telemetry } = useRunes();

  const outcome = useMemo(() => {
    const aggregate = block.config.aggregate ?? "count";

    if (aggregate === "count") {
      const where = block.config.where ?? {};
      const entityRecords = records.filter(
        (record) => record.entityId === block.entityId && matchesWhere(record.data, where),
      );

      return {
        value: entityRecords.length,
        subtitle:
          Object.keys(where).length === 0
            ? "count"
            : `count where ${Object.entries(where)
                .map(([key, value]) => `${key}=${String(value)}`)
                .join(", ")}`,
      };
    }

    const series = telemetry
      .filter((point) => point.metricKey === block.metricKey)
      .sort((first, second) => first.ts.localeCompare(second.ts));

    if (series.length === 0) {
      return { value: null, subtitle: aggregate };
    }

    if (aggregate === "latest") {
      return { value: series[series.length - 1].value, subtitle: `latest ${block.metricKey}` };
    }

    const sum = series.reduce((total, point) => total + point.value, 0);

    if (aggregate === "sum") {
      return { value: sum, subtitle: `sum ${block.metricKey}` };
    }

    return { value: sum / series.length, subtitle: `avg ${block.metricKey}` };
  }, [block, records, telemetry]);

  return (
    <div className="flex h-full flex-col justify-between gap-1 overflow-hidden">
      <p className="text-sm font-medium text-[var(--r-text)]">{block.title}</p>
      <p className="truncate text-3xl font-semibold tracking-tight text-[var(--r-text)]">
        {outcome.value === null ? "-" : formatValue(outcome.value)}
        <span className="ml-1 text-sm font-normal text-[var(--r-text-muted)]">
          {block.config.unit ?? ""}
        </span>
      </p>
      <p className="truncate font-mono text-[10px] uppercase tracking-wider text-[var(--r-text-muted)]">
        {outcome.subtitle}
      </p>
    </div>
  );
}
