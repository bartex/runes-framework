"use client";

import { cardClass } from "@/components/ui/card";
import type { DashboardBlockDef } from "@/lib/runes/schema";
import { cn } from "@/lib/ui/cn";
import { canvasRowHeight } from "@/lib/ui/theme";
import { RuneSurface } from "./RuneSurface";
import { ActionFormBlock } from "./blocks/ActionFormBlock";
import { AlarmTableBlock } from "./blocks/AlarmTableBlock";
import { EntityTableBlock } from "./blocks/EntityTableBlock";
import { KpiBlock } from "./blocks/KpiBlock";
import { TimeseriesBlock } from "./blocks/TimeseriesBlock";
import { useRunes } from "./runes-context";

const GRID_COLUMNS = 12;
const BLOCK_GUTTER = 6;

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
  const rowHeight = canvasRowHeight(graph.theme);
  const rows = blocks.reduce(
    (highest, block) => Math.max(highest, block.position.y + block.position.h),
    1,
  );

  return (
    <div className="relative -m-1.5 w-[calc(100%+12px)]" style={{ height: rows * rowHeight }}>
      {blocks.map((block) => {
        const { x, y, w, h } = block.position;

        return (
          <div
            key={block.id}
            className="absolute transition-[left,top,width,height] duration-500 ease-out"
            style={{
              left: `${(x / GRID_COLUMNS) * 100}%`,
              width: `${(w / GRID_COLUMNS) * 100}%`,
              top: y * rowHeight,
              height: h * rowHeight,
              padding: BLOCK_GUTTER,
            }}
          >
            <RuneSurface
              runeId={`block_${block.id}`}
              kind="block"
              className={cn(
                cardClass,
                "h-full w-full overflow-hidden p-[var(--r-pad)] transition-[border-color,box-shadow] duration-300",
              )}
            >
              <BlockBody block={block} />
            </RuneSurface>
          </div>
        );
      })}
    </div>
  );
}
