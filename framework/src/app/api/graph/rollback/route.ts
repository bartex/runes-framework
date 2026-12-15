import type { NextRequest } from "next/server";
import { handleSessionRequest } from "@/lib/http/responses";
import { rollbackGraph } from "@/lib/server/runtime-service";

export async function POST(request: NextRequest) {
  return handleSessionRequest(request, rollbackGraph);
}
