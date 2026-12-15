"use client";

import { useMemo, useState } from "react";
import type { TimeseriesBlock as TimeseriesBlockDef } from "@/lib/runes/schema";
import { seriesColor } from "@/lib/ui/theme";
import { useRunes } from "../runes-context";

interface TimeseriesBlockProps {
  block: TimeseriesBlockDef;
}

interface Series {
  assetId: string;
  points: { ts: string; value: number }[];
}

interface HoverPoint {
  assetId: string;
  ts: string;
  value: number;
  leftPercent: number;
}

const VIEW_WIDTH = 640;
const VIEW_HEIGHT = 200;
const PADDING_X = 8;
const PADDING_Y = 12;
const DEFAULT_POINTS = 60;

function buildPath(series: Series, min: number, max: number, count: number): string {
  const span = max - min === 0 ? 1 : max - min;
  const usableWidth = VIEW_WIDTH - PADDING_X * 2;
  const usableHeight = VIEW_HEIGHT - PADDING_Y * 2;

  return series.points
    .map((point, index) => {
      const denominator = Math.max(count - 1, 1);
      const x = PADDING_X + (index / denominator) * usableWidth;
      const y = PADDING_Y + (1 - (point.value - min) / span) * usableHeight;
      return `${index === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(" ");
}

function valueToY(value: number, min: number, max: number): number {
  const span = max - min === 0 ? 1 : max - min;
  const usableHeight = VIEW_HEIGHT - PADDING_Y * 2;

  return PADDING_Y + (1 - (value - min) / span) * usableHeight;
}

function shortAsset(assetId: string): string {
  return assetId.replace("asset-", "");
}

function latestValue(entry: Series): number {
  return entry.points.at(-1)?.value ?? Number.NEGATIVE_INFINITY;
}

function pickHeadlineSeries(series: readonly Series[], threshold: number | undefined) {
  if (series.length === 0) {
    return undefined;
  }

  const ranked = [...series].sort((first, second) => latestValue(second) - latestValue(first));

  if (threshold === undefined) {
    return ranked[0];
  }

  const breaching = ranked.find((entry) => latestValue(entry) > threshold);

  return breaching ?? ranked[0];
}

export function TimeseriesBlock({ block }: TimeseriesBlockProps) {
  const { telemetry } = useRunes();
  const [hover, setHover] = useState<HoverPoint | null>(null);

  const series = useMemo<Series[]>(() => {
    const byAsset = new Map<string, { ts: string; value: number }[]>();

    for (const point of telemetry) {
      if (point.metricKey !== block.metricKey) {
        continue;
      }

      const existing = byAsset.get(point.assetId) ?? [];
      existing.push({ ts: point.ts, value: point.value });
      byAsset.set(point.assetId, existing);
    }

    return [...byAsset.entries()]
      .map(([assetId, points]) => ({
        assetId,
        points: [...points].sort((first, second) => first.ts.localeCompare(second.ts)),
      }))
      .sort((first, second) => first.assetId.localeCompare(second.assetId));
  }, [telemetry, block.metricKey]);

  const threshold = block.config.threshold;

  const stats = useMemo(() => {
    const values = series.flatMap((entry) => entry.points.map((point) => point.value));

    if (values.length === 0) {
      return null;
    }

    const headline = pickHeadlineSeries(series, threshold);
    const headlineLatest = headline?.points.at(-1)?.value ?? null;

    return {
      min: Math.min(...values),
      max: Math.max(...values),
      latest: headlineLatest,
      latestAsset: headline?.assetId ?? null,
      breached: threshold !== undefined && headlineLatest !== null && headlineLatest > threshold,
    };
  }, [series, threshold]);

  const pointCount = Math.max(...series.map((entry) => entry.points.length), DEFAULT_POINTS);
  const lowest = stats === null ? 0 : Math.min(stats.min, threshold ?? stats.min);
  const highest = stats === null ? 1 : Math.max(stats.max, threshold ?? stats.max);
  const rangeMin = lowest === highest ? lowest - 1 : lowest;
  const rangeMax = lowest === highest ? highest + 1 : highest;

  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-[var(--r-text)]">{block.title}</p>
          <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--r-text-muted)]">
            {block.metricKey}
            {block.config.unit === undefined ? "" : ` · ${block.config.unit}`}
          </p>
        </div>
        {stats === null ? null : (
          <div className="flex gap-3 font-mono text-[10px] text-[var(--r-text-muted)]">
            <span>
              latest{" "}
              <span className={stats.breached ? "text-[var(--r-danger)]" : "text-[var(--r-text)]"}>
                {stats.latest?.toFixed(1)}
              </span>
              {stats.latestAsset === null ? null : (
                <span className="ml-1">{shortAsset(stats.latestAsset)}</span>
              )}
            </span>
            <span>
              min <span className="text-[var(--r-text)]">{stats.min.toFixed(1)}</span>
            </span>
            <span>
              max <span className="text-[var(--r-text)]">{stats.max.toFixed(1)}</span>
            </span>
          </div>
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        <svg
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          preserveAspectRatio="none"
          className="h-full w-full"
          onMouseLeave={() => setHover(null)}
          onMouseMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            if (bounds.width === 0) {
              return;
            }

            const ratio = (event.clientX - bounds.left) / bounds.width;
            const clamped = Math.max(0, Math.min(1, ratio));
            const index = Math.round(clamped * (pointCount - 1));
            const firstSeries = series[0];
            const point = firstSeries?.points[index];

            if (point === undefined) {
              return;
            }

            setHover({
              assetId: firstSeries.assetId,
              ts: point.ts,
              value: point.value,
              leftPercent: ratio * 100,
            });
          }}
        >
          {threshold === undefined ? null : (
            <line
              x1={0}
              x2={VIEW_WIDTH}
              y1={valueToY(threshold, rangeMin, rangeMax)}
              y2={valueToY(threshold, rangeMin, rangeMax)}
              stroke="var(--r-danger)"
              strokeDasharray="6 4"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          )}

          {series.map((entry, index) => {
            const color = seriesColor(index);
            const path = buildPath(entry, rangeMin, rangeMax, pointCount);
            const exceeded = entry.points.filter(
              (point) => threshold !== undefined && point.value > threshold,
            );

            return (
              <g key={entry.assetId}>
                <path
                  d={path}
                  fill="none"
                  stroke={color}
                  strokeWidth={1.6}
                  vectorEffect="non-scaling-stroke"
                />
                {exceeded.map((point) => {
                  const position = entry.points.indexOf(point);
                  const denominator = Math.max(pointCount - 1, 1);
                  const x = PADDING_X + (position / denominator) * (VIEW_WIDTH - PADDING_X * 2);
                  const y = valueToY(point.value, rangeMin, rangeMax);

                  return (
                    <line
                      key={`${entry.assetId}-${point.ts}`}
                      x1={x}
                      x2={x}
                      y1={y - 4}
                      y2={y + 4}
                      stroke="var(--r-danger)"
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                    />
                  );
                })}
              </g>
            );
          })}
        </svg>

        {hover === null ? null : (
          <div
            className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded border border-[var(--r-border)] bg-[var(--r-surface-alt)] px-2 py-1 font-mono text-[10px] text-[var(--r-text)] shadow"
            style={{ left: `${Math.min(Math.max(hover.leftPercent, 8), 92)}%` }}
          >
            {hover.assetId.replace("asset-", "")} · {hover.value.toFixed(1)} ·{" "}
            {hover.ts.slice(11, 16)}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-3 font-mono text-[10px] text-[var(--r-text-muted)]">
        {series.map((entry, index) => {
          const latest = entry.points.at(-1);

          return (
            <span key={entry.assetId} className="flex items-center gap-1">
              <span
                className="inline-block h-1.5 w-3 rounded-full"
                style={{ background: seriesColor(index) }}
              />
              {entry.assetId.replace("asset-", "")}
              <span className="text-[var(--r-text)]">{latest?.value.toFixed(1)}</span>
            </span>
          );
        })}
        {threshold === undefined ? null : (
          <span className="text-[var(--r-danger)]">limit {threshold}</span>
        )}
      </div>
    </div>
  );
}
