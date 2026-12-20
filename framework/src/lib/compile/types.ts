import type { VerifyResult } from "@/lib/runes/engine";

export type ModelSlot = "slm" | "base" | "frontier";

export interface CompileResult {
  mode: "live" | "preset" | "offline-preset";
  modelSlot: ModelSlot;
  modelId: string | null;
  metrics: CompileMetrics | null;
  snapshot: {
    text: string;
    estimatedTokens: number;
  };
  dom: {
    nodeCount: number;
    text: string;
  } | null;
  version: number;
  diff: unknown;
  verification: VerifyResult;
}

export interface CompileMetrics {
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  tokensPerSec: number;
  attempts: number;
  repaired: boolean;
}

export interface CompileContext {
  targetRuneId?: string;
  selectedRecordId?: string;
  selectedEntityId?: string;
  activeView?: string;
}
