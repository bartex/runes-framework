import type { AppGraph, StoredRecord } from "@/lib/runes/schema";
import type { TelemetryPoint } from "./telemetry";

export interface PresetSeed {
  records: StoredRecord[];
  telemetry: TelemetryPoint[];
}

export interface Preset {
  id: string;
  graph: AppGraph;
  buildSeed(now: Date): PresetSeed;
}
