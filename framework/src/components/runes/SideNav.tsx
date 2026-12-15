"use client";

import type { NavItem } from "@/lib/runes/schema";
import { RuneSurface } from "./RuneSurface";
import { useRunes } from "./runes-context";

export interface ActiveView {
  type: "dashboard" | "entity";
  entityId?: string;
  navItemId?: string;
}

interface SideNavProps {
  activeView: ActiveView;
  onSelect: (view: ActiveView) => void;
}

const ICONS: Record<string, string> = {
  gauge: "◴",
  box: "▣",
  bell: "◔",
  wrench: "⚒",
  activity: "∿",
};

function badgeCount(
  item: NavItem,
  records: readonly { entityId: string; data: Record<string, unknown> }[],
): number | null {
  if (item.badgeEntityId === undefined) {
    return null;
  }

  return records.filter((record) => {
    if (record.entityId !== item.badgeEntityId) {
      return false;
    }

    if (item.badgeStatus === undefined) {
      return true;
    }

    return record.data.status === item.badgeStatus;
  }).length;
}

export function SideNav({ activeView, onSelect }: SideNavProps) {
  const { graph, records } = useRunes();
  const navigation = graph.navigation;

  if (!navigation.sidebarVisible || navigation.sidebarPosition === "collapsed") {
    return null;
  }

  return (
    <RuneSurface
      runeId="shell_sidebar"
      kind="shell"
      className="flex w-56 shrink-0 flex-col gap-1 border-r border-[var(--r-border)] bg-[var(--r-surface)] p-3"
    >
      <div className="mb-4 px-2 pt-1">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--r-accent)]">
          runes
        </p>
        <p className="text-sm font-semibold leading-tight text-[var(--r-text)]">
          {navigation.brandTitle}
        </p>
      </div>

      <nav className="flex flex-col gap-1">
        {navigation.items.map((item) => {
          const active =
            (item.targetType === "dashboard" &&
              activeView.type === "dashboard" &&
              activeView.navItemId === item.id) ||
            (item.targetType === "entity" &&
              activeView.type === "entity" &&
              activeView.entityId === item.entityId);
          const badge = badgeCount(item, records);

          return (
            <RuneSurface
              key={item.id}
              runeId={`nav_${item.id}`}
              kind="nav"
              className={[
                "flex items-center gap-2 rounded-[calc(var(--r-radius)*0.6)] px-2 py-1.5 text-sm transition-colors",
                active
                  ? "bg-[var(--r-surface-alt)] text-[var(--r-text)]"
                  : "text-[var(--r-text-muted)] hover:bg-[var(--r-surface-alt)] hover:text-[var(--r-text)]",
              ].join(" ")}
              onClick={() => {
                if (item.targetType === "entity" && item.entityId !== undefined) {
                  onSelect({ type: "entity", entityId: item.entityId, navItemId: item.id });
                  return;
                }

                onSelect({ type: "dashboard", navItemId: item.id });
              }}
            >
              <span className="w-4 text-center text-[var(--r-accent)]">
                {ICONS[item.icon] ?? "•"}
              </span>
              <span className="flex-1 truncate">{item.label}</span>
              {badge === null ? null : (
                <span className="rounded-full bg-[var(--r-accent)] px-1.5 font-mono text-[10px] text-[var(--r-bg)]">
                  {badge}
                </span>
              )}
            </RuneSurface>
          );
        })}
      </nav>

      <div className="mt-auto px-2 font-mono text-[10px] leading-relaxed text-[var(--r-text-muted)]">
        <p>{graph.dashboardBlocks.length} blocks</p>
        <p>{graph.actions.length} actions</p>
        <p>v{graph.version}</p>
      </div>
    </RuneSurface>
  );
}
