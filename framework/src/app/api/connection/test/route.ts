import type { NextRequest } from "next/server";
import { handleSessionRequest } from "@/lib/http/responses";
import { testModelConnection } from "@/lib/server/connection-service";
import { succeed } from "@/lib/server/result";

export async function POST(request: NextRequest) {
  return handleSessionRequest(request, async () => {
    const result = await testModelConnection(process.env);
    return succeed(result);
  });
}
