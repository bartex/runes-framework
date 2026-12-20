"use client";

import { useMemo, useState } from "react";
import type { DashboardBlockDef } from "@/lib/runes/schema";
import { matchesAssetFilter } from "@/lib/ui/record-view";
import { labelForRecordId } from "@/lib/ui/records";
import { seriesColor } from "@/lib/ui/theme";
import { useRunes } from "../runes-context";
import { BlockHeader } from "./BlockHeader";

type TimeseriesBlockDef = Extract<DashboardBlockDef, { type: "timeseries" }>;

interface TimeseriesBlockProps {
  block: TimeseriesBlockDef;
}

interface SeriesPoint {
  ts: string;
  value: number;
}

interface Series {
  assetId: string;
  label: string;
  points: SeriesPoint[];
}

interface HoverState {
  index: number;
  leftPercent: number;
}

const VIEW_WIDTH = 640;
const VIEW_HEIGHT = 200;
const TARGET_TICKS = 4;
const NICE_STEPS = [1, 2, 2.5, 5, 10];
const VALUE_DECIMALS = 1;
const TOOLTIP_EDGE_PERCENT = 12;

interface AxisScale {
  min: number;
  max: number;
  ticks: number[];
}

function niceStep(rawStep: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const step = NICE_STEPS.find((candidate) => candidate >= normalized) ?? 10;

  return step * magnitude;
}

function niceScale(lowest: number, highest: number): AxisScale {
  const span = highest - lowest === 0 ? Math.abs(highest) || 1 : highest - lowest;
  const step = niceStep(span / TARGET_TICKS);
  const min = Math.floor(lowest / step) * step;
  const max = Math.ceil(highest / step) * step;
  const ticks: number[] = [];

  for (let tick = min; tick <= max + step / 2; tick += step) {
    ticks.push(Number(tick.toFixed(6)));
  }

  return { min, max, ticks };
}

function formatTick(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }

  return value.toFixed(1);
}

function latestValue(entry: Series): number {
  return entry.points.at(-1)?.value ?? Number.NEGATIVE_INFINITY;
}

function pickHeadlineSeries(series: readonly Series[], threshold: number | undefined) {
  const ranked = [...series].sort((first, second) => latestValue(second) - latestValue(first));

  if (threshold === undefined) {
    return ranked[0];
  }

  const breaching = ranked.find((entry) => latestValue(entry) > threshold);

  return breaching ?? ranked[0];
}

function formatTime(ts: string): string {
  return new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function toX(index: number, count: number): number {
  const denominator = Math.max(count - 1, 1);

  return (index / denominator) * VIEW_WIDTH;
}

function toY(value: number, min: number, max: number): number {
  const span = max - min === 0 ? 1 : max - min;

  return (1 - (value - min) / span) * VIEW_HEIGHT;
}

function buildPath(points: readonly SeriesPoint[], min: number, max: number): string {
  return points
    .map((point, index) => {
      const command = index === 0 ? "M" : "L";
      const x = toX(index, points.length).toFixed(2);
      const y = toY(point.value, min, max).toFixed(2);

      return `${command} ${x} ${y}`;
    })
    .join(" ");
}

function tooltipLeft(leftPercent: number): string {
  const clamped = Math.min(Math.max(leftPercent, TOOLTIP_EDGE_PERCENT), 100 - TOOLTIP_EDGE_PERCENT);

  return `${clamped}%`;
}

export function TimeseriesBlock({ block }: TimeseriesBlockProps) {
  const { telemetry, records } = useRunes();
  const [hover, setHover] = useState<HoverState | null>(null);
  const threshold = block.config.threshold;
  const unit = block.config.unit ?? "";
  const assetFilter = block.config.assetIds;

  const series = useMemo<Series[]>(() => {
    const byAsset = new Map<string, SeriesPoint[]>();

    for (const point of telemetry) {
      if (point.metricKey !== block.metricKey) {
        continue;
      }

      const existing = byAsset.get(point.assetId) ?? [];
      existing.push({ ts: point.ts, value: point.value });
      byAsset.set(point.assetId, existing);
    }

    const entries = [...byAsset.entries()].map(([assetId, points]) => ({
      assetId,
      label: labelForRecordId(records, assetId),
      points: [...points].sort((first, second) => first.ts.localeCompare(second.ts)),
    }));
    const shown = entries.filter((entry) =>
      matchesAssetFilter(entry.assetId, entry.label, assetFilter),
    );

    return shown.sort((first, second) => latestValue(second) - latestValue(first));
  }, [telemetry, records, block.metricKey, assetFilter]);

  const range = useMemo<AxisScale>(() => {
    const values = series.flatMap((entry) => entry.points.map((point) => point.value));

    if (threshold !== undefined) {
      values.push(threshold);
    }

    if (values.length === 0) {
      return niceScale(0, 1);
    }

    return niceScale(Math.min(...values), Math.max(...values));
  }, [series, threshold]);

  const headline = pickHeadlineSeries(series, threshold);
  const headlineValue = headline === undefined ? null : latestValue(headline);
  const breached = threshold !== undefined && headlineValue !== null && headlineValue > threshold;
  const timeline = series[0]?.points ?? [];
  const gridValues = range.ticks;
  const caption =
    threshold === undefined ? "Last 60 minutes" : `Last 60 minutes, limit ${threshold} ${unit}`;

  let headlineAside;

  if (headline !== undefined && headlineValue !== null) {
    headlineAside = (
      <div className="text-right">
        <p className="num text-xl leading-none font-bold">
          {headlineValue.toFixed(VALUE_DECIMALS)}
          <span className="ml-1 text-xs font-normal">{unit}</span>
        </p>
        <p className="mt-1 flex items-center justify-end gap-1.5 text-xs">
          {breached ? <span className="dot" style={{ background: "var(--r-danger)" }} /> : null}
          {headline.label}
          {breached ? " over limit" : ""}
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <BlockHeader title={block.title} caption={caption} aside={headlineAside} />

      <div className="flex min-h-0 flex-1 gap-2">
        <div className="num flex w-9 shrink-0 flex-col-reverse justify-between text-right text-[10px] leading-none text-[var(--r-text-muted)]">
          {gridValues.map((value) => (
            <span key={value} className="h-0 leading-none">
              <span className="relative -top-1.5">{formatTick(value)}</span>
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          <svg
            viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
            preserveAspectRatio="none"
            className="h-full w-full overflow-visible"
            role="img"
            aria-label={`${block.title} for ${series.length} assets`}
            onMouseLeave={() => setHover(null)}
            onMouseMove={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();

              if (bounds.width === 0 || timeline.length === 0) {
                return;
              }

              const ratio = (event.clientX - bounds.left) / bounds.width;
              const clamped = Math.max(0, Math.min(1, ratio));
              const index = Math.round(clamped * (timeline.length - 1));

              setHover({ index, leftPercent: clamped * 100 });
            }}
          >
            {gridValues.map((value) => (
              <line
                key={value}
                x1={0}
                x2={VIEW_WIDTH}
                y1={toY(value, range.min, range.max)}
                y2={toY(value, range.min, range.max)}
                stroke="var(--r-border)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}

            {threshold === undefined ? null : (
              <line
                x1={0}
                x2={VIEW_WIDTH}
                y1={toY(threshold, range.min, range.max)}
                y2={toY(threshold, range.min, range.max)}
                stroke="var(--r-danger)"
                strokeDasharray="5 4"
                strokeWidth={1.25}
                vectorEffect="non-scaling-stroke"
              />
            )}

            {series.map((entry, index) => (
              <path
                key={entry.assetId}
                d={buildPath(entry.points, range.min, range.max)}
                fill="none"
                stroke={seriesColor(index)}
                strokeWidth={index === 0 ? 2 : 1.4}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}

            {hover === null ? null : (
              <line
                x1={toX(hover.index, timeline.length)}
                x2={toX(hover.index, timeline.length)}
                y1={0}
                y2={VIEW_HEIGHT}
                stroke="var(--r-text-muted)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>

          {threshold === undefined ? null : (
            <BreachMarkers series={series} threshold={threshold} min={range.min} max={range.max} />
          )}

          {hover === null ? null : (
            <div
              className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded-[var(--r-radius-control)] border border-border bg-surface px-2.5 py-2 text-xs shadow-[0_10px_28px_-10px_color-mix(in_srgb,var(--r-text)_30%,transparent)]"
              style={{ left: tooltipLeft(hover.leftPercent) }}
            >
              <p className="mb-1 font-bold">{formatTime(timeline[hover.index]?.ts ?? "")}</p>
              {series.map((entry, index) => {
                const point = entry.points[hover.index];

                return (
                  <p key={entry.assetId} className="flex items-center gap-2 whitespace-nowrap">
                    <span className="dot" style={{ background: seriesColor(index) }} />
                    {entry.label}
                    <span className="num ml-auto pl-3 font-bold">
                      {point?.value.toFixed(VALUE_DECIMALS)} {unit}
                    </span>
                  </p>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="num mt-1 flex justify-between pl-11 text-[10px] text-[var(--r-text-muted)]">
        <span>{timeline.length === 0 ? "" : formatTime(timeline[0].ts)}</span>
        <span>{timeline.length === 0 ? "" : formatTime(timeline[timeline.length - 1].ts)}</span>
      </div>

      <div className="mt-1.5 pl-11">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {series.map((entry, index) => (
            <span key={entry.assetId} className="flex items-center gap-1.5">
              <span
                className="inline-block h-0.5 w-3 rounded-full"
                style={{ background: seriesColor(index) }}
              />
              {entry.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function BreachMarkers({
  series,
  threshold,
  min,
  max,
}: {
  series: readonly Series[];
  threshold: number;
  min: number;
  max: number;
}) {
  const markers = series.flatMap((entry) =>
    entry.points
      .map((point, index) => ({ point, index }))
      .filter(({ point }) => point.value > threshold)
      .map(({ point, index }) => ({
        key: `${entry.assetId}-${point.ts}`,
        left: (toX(index, entry.points.length) / VIEW_WIDTH) * 100,
        top: (toY(point.value, min, max) / VIEW_HEIGHT) * 100,
      })),
  );

  return (
    <>
      {markers.map((marker) => (
        <span
          key={marker.key}
          className="pointer-events-none absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--r-danger)]"
          style={{ left: `${marker.left}%`, top: `${marker.top}%` }}
        />
      ))}
    </>
  );
}
