import type { NextRequest } from "next/server";
import { handleSessionRequest } from "@/lib/http/responses";
import { resetDemo } from "@/lib/server/runtime-service";

export async function POST(request: NextRequest) {
  return handleSessionRequest(request, (database, sessionId) => resetDemo(database, sessionId));
}
