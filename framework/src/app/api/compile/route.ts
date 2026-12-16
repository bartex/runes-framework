import type { NextRequest } from "next/server";
import { z } from "zod";
import { compileDiff, type CompileRequest } from "@/lib/compile/compile-service";
import { handleSessionRequest } from "@/lib/http/responses";
import { fail } from "@/lib/server/result";

const DomRectSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
});

const DomNodeSchema = z.strictObject({
  runeId: z.string().min(1).max(80),
  kind: z.string().min(1).max(32),
  parentRuneId: z.string().min(1).max(80).nullable(),
  label: z.string().max(120),
  rect: DomRectSchema,
  visible: z.boolean(),
});

const MAX_DOM_SNAPSHOT_NODES = 80;

const CompileRequestSchema = z.strictObject({
  prompt: z.string().min(1).max(2000),
  presetId: z.string().min(1).max(64).optional(),
  mode: z.enum(["live", "preset"]).optional(),
  modelSlot: z.enum(["slm", "base", "frontier"]).default("slm"),
  targetRuneId: z.string().min(1).max(128).optional(),
  selectedRecordId: z.string().min(1).max(128).optional(),
  expectedVersion: z.number().int().min(1).optional(),
  domSnapshot: z.array(DomNodeSchema).max(MAX_DOM_SNAPSHOT_NODES).optional(),
});

export async function POST(request: NextRequest) {
  return handleSessionRequest(request, async (database, sessionId, body, incoming) => {
    const parsed = CompileRequestSchema.safeParse(body);

    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        message: issue.message,
      }));
      return fail(400, "invalid_request", "Request body is invalid", issues);
    }

    const compileRequest: CompileRequest = parsed.data;

    return compileDiff(database, sessionId, compileRequest, { signal: incoming.signal });
  });
}
