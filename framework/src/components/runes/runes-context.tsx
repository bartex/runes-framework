"use client";

import { createContext, useContext } from "react";
import type { TelemetryPoint } from "@/lib/presets/telemetry";
import type { AppGraph, RecordData, Scalar, StoredRecord } from "@/lib/runes/schema";
import type { Drafts } from "@/lib/ui/drafts";

export interface ActionOutcome {
  ok: boolean;
  message?: string;
  fields?: string[];
}

export interface HoverRune {
  runeId: string;
  x: number;
  y: number;
}

export interface RunesContextValue {
  graph: AppGraph;
  records: StoredRecord[];
  telemetry: TelemetryPoint[];
  drafts: Drafts;
  setDraft: (formKey: string, entityId: string, field: string, value: Scalar) => void;
  clearDraft: (formKey: string) => void;
  runAction: (
    actionId: string,
    recordId: string | undefined,
    payload: RecordData,
  ) => Promise<ActionOutcome>;
  createRecord: (entityId: string, data: RecordData) => Promise<ActionOutcome>;
  inspectMode: boolean;
  pinnedRuneId: string | null;
  pinRune: (runeId: string | null) => void;
  hoverRune: HoverRune | null;
  setHoverRune: (hover: HoverRune | null) => void;
  evolveFrom: (recordId: string, entityId: string, label: string) => void;
}

const RunesContext = createContext<RunesContextValue | null>(null);

export const RunesProvider = RunesContext.Provider;

export function useRunes(): RunesContextValue {
  const value = useContext(RunesContext);

  if (value === null) {
    throw new Error("useRunes must be used inside RunesProvider");
  }

  return value;
}
