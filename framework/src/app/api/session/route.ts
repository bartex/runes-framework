import type { NextRequest } from "next/server";
import { handleSessionRequest } from "@/lib/http/responses";
import { openSession } from "@/lib/server/runtime-service";

export async function GET(request: NextRequest) {
  return handleSessionRequest(request, (database, sessionId) => openSession(database, sessionId));
}
