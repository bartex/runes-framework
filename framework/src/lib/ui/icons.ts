import {
  Activity,
  Bell,
  Box,
  Circle,
  ClipboardList,
  Cpu,
  Factory,
  Gauge,
  LayoutDashboard,
  Thermometer,
  Wrench,
  type LucideIcon,
} from "lucide-react";

const NAV_ICONS: Record<string, LucideIcon> = {
  activity: Activity,
  bell: Bell,
  box: Box,
  clipboard: ClipboardList,
  cpu: Cpu,
  dashboard: LayoutDashboard,
  factory: Factory,
  gauge: Gauge,
  thermometer: Thermometer,
  wrench: Wrench,
};

export function navIcon(name: string): LucideIcon {
  return NAV_ICONS[name] ?? Circle;
}
