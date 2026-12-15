import type { NextRequest } from "next/server";
import { handleSessionRequest } from "@/lib/http/responses";
import { createRecord } from "@/lib/server/runtime-service";

export async function POST(request: NextRequest, context: RouteContext<"/api/records/[entityId]">) {
  const { entityId } = await context.params;

  return handleSessionRequest(request, (database, sessionId, body) =>
    createRecord(database, sessionId, entityId, body),
  );
}
