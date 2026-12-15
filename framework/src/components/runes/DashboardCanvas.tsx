"use client";

import type { DashboardBlockDef } from "@/lib/runes/schema";
import { RuneSurface } from "./RuneSurface";
import { ActionFormBlock } from "./blocks/ActionFormBlock";
import { AlarmTableBlock } from "./blocks/AlarmTableBlock";
import { EntityTableBlock } from "./blocks/EntityTableBlock";
import { KpiBlock } from "./blocks/KpiBlock";
import { TimeseriesBlock } from "./blocks/TimeseriesBlock";
import { useRunes } from "./runes-context";

const ROW_HEIGHT = 84;
const CANVAS_PADDING = 6;

function BlockBody({ block }: { block: DashboardBlockDef }) {
  switch (block.type) {
    case "timeseries": {
      return <TimeseriesBlock block={block} />;
    }
    case "kpi": {
      return <KpiBlock block={block} />;
    }
    case "alarm_table": {
      return <AlarmTableBlock block={block} />;
    }
    case "entity_table": {
      return <EntityTableBlock block={block} />;
    }
    case "action_form": {
      return <ActionFormBlock block={block} />;
    }
  }
}

export function DashboardCanvas() {
  const { graph } = useRunes();
  const blocks = graph.dashboardBlocks;
  const rows = blocks.reduce(
    (highest, block) => Math.max(highest, block.position.y + block.position.h),
    1,
  );

  return (
    <div className="relative w-full" style={{ height: rows * ROW_HEIGHT + CANVAS_PADDING * 2 }}>
      {blocks.map((block) => {
        const { x, y, w, h } = block.position;

        return (
          <div
            key={block.id}
            className="absolute transition-all duration-500 ease-out"
            style={{
              left: `${(x / 12) * 100}%`,
              width: `${(w / 12) * 100}%`,
              top: y * ROW_HEIGHT + CANVAS_PADDING,
              height: h * ROW_HEIGHT,
              padding: CANVAS_PADDING / 2,
            }}
          >
            <RuneSurface
              runeId={`block_${block.id}`}
              kind="block"
              className="h-full w-full overflow-hidden rounded-[var(--r-radius)] border border-[var(--r-border)] bg-[var(--r-surface)] p-3"
            >
              <BlockBody block={block} />
            </RuneSurface>
          </div>
        );
      })}
    </div>
  );
}
