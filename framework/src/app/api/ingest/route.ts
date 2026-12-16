import type { NextRequest } from "next/server";
import { handleSessionRequest } from "@/lib/http/responses";
import { ingestData } from "@/lib/server/ingest-service";

export async function POST(request: NextRequest) {
  return handleSessionRequest(request, ingestData);
}
