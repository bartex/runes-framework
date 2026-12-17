"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { NavItem, StoredRecord } from "@/lib/runes/schema";
import { navIcon } from "@/lib/ui/icons";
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

const ICON_SIZE = 16;

function badgeCount(item: NavItem, records: readonly StoredRecord[]): number | null {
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

function selectItem(item: NavItem, onSelect: (view: ActiveView) => void): void {
  if (item.targetType === "entity" && item.entityId !== undefined) {
    onSelect({ type: "entity", entityId: item.entityId, navItemId: item.id });
    return;
  }

  onSelect({ type: "dashboard", navItemId: item.id });
}

export function isActiveItem(item: NavItem, activeView: ActiveView): boolean {
  if (item.targetType === "entity") {
    return activeView.type === "entity" && activeView.entityId === item.entityId;
  }

  if (activeView.type !== "dashboard") {
    return false;
  }

  if (activeView.navItemId === undefined) {
    return item.id === "overview";
  }

  return activeView.navItemId === item.id;
}

function IconRail({
  items,
  activeView,
  onSelect,
  onExpand,
}: {
  items: NavItem[];
  activeView: ActiveView;
  onSelect: (view: ActiveView) => void;
  onExpand: () => void;
}) {
  return (
    <RuneSurface
      runeId="shell_sidebar"
      kind="shell"
      className="flex w-14 shrink-0 flex-col items-center gap-1 py-2"
    >
      <Button
        variant="ghost"
        size="sm"
        aria-label="Expand navigation"
        title="Expand navigation"
        className="mb-2 px-2"
        onClick={onExpand}
      >
        <PanelLeftOpen size={ICON_SIZE} />
      </Button>
      {items.map((item) => {
        const Icon = navIcon(item.icon);
        const active = isActiveItem(item, activeView);

        return (
          <RuneSurface
            key={item.id}
            runeId={`nav_${item.id}`}
            kind="nav"
            title={item.label}
            className="block rounded-[var(--r-radius-control)]"
            onClick={() => selectItem(item, onSelect)}
          >
            <button
              type="button"
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              className="nav-item w-10 justify-center px-0"
            >
              <Icon size={ICON_SIZE} strokeWidth={active ? 2.2 : 1.8} />
            </button>
          </RuneSurface>
        );
      })}
    </RuneSurface>
  );
}

export function SideNav({ activeView, onSelect }: SideNavProps) {
  const { graph, records } = useRunes();
  const [expandedByUser, setExpandedByUser] = useState(false);
  const navigation = graph.navigation;

  if (!navigation.sidebarVisible) {
    return null;
  }

  const collapsed = navigation.sidebarPosition === "collapsed" && !expandedByUser;

  if (collapsed) {
    return (
      <IconRail
        items={navigation.items}
        activeView={activeView}
        onSelect={onSelect}
        onExpand={() => setExpandedByUser(true)}
      />
    );
  }

  const canCollapse = navigation.sidebarPosition === "collapsed";

  return (
    <RuneSurface
      runeId="shell_sidebar"
      kind="shell"
      className="flex w-56 shrink-0 flex-col gap-0.5 px-3 py-2"
    >
      <div className="mb-2 flex h-6 items-center justify-between px-2.5">
        <span className="text-[11px] text-[var(--r-text-muted)]">Navigation</span>
        {canCollapse ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label="Collapse navigation"
            title="Collapse navigation"
            className="px-1.5"
            onClick={() => setExpandedByUser(false)}
          >
            <PanelLeftClose size={14} />
          </Button>
        ) : null}
      </div>

      <nav className="flex flex-col gap-0.5">
        {navigation.items.map((item) => {
          const Icon = navIcon(item.icon);
          const active = isActiveItem(item, activeView);
          const badge = badgeCount(item, records);

          return (
            <RuneSurface
              key={item.id}
              runeId={`nav_${item.id}`}
              kind="nav"
              className="block rounded-[var(--r-radius-control)]"
              onClick={() => selectItem(item, onSelect)}
            >
              <button
                type="button"
                aria-current={active ? "page" : undefined}
                className="nav-item w-full text-left"
              >
                <Icon size={ICON_SIZE} strokeWidth={active ? 2.2 : 1.8} />
                <span className="flex-1 truncate">{item.label}</span>
                {badge === null || badge === 0 ? null : (
                  <Badge
                    variant="default"
                    className="num min-w-5 justify-center rounded-full px-1.5"
                  >
                    {badge}
                  </Badge>
                )}
              </button>
            </RuneSurface>
          );
        })}
      </nav>

      <div className="mt-auto px-2.5 pb-1 text-[11px] leading-relaxed text-[var(--r-text-muted)]">
        <p className="num">
          {graph.dashboardBlocks.length} blocks, {graph.actions.length} actions
        </p>
        <p className="num">Graph version {graph.version}</p>
      </div>
    </RuneSurface>
  );
}
