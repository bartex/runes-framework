import type { NextRequest } from "next/server";
import { handleSessionRequest } from "@/lib/http/responses";
import { runAction } from "@/lib/server/runtime-service";

export async function POST(request: NextRequest, context: RouteContext<"/api/actions/[actionId]">) {
  const { actionId } = await context.params;

  return handleSessionRequest(request, (database, sessionId, body) =>
    runAction(database, sessionId, actionId, body),
  );
}
