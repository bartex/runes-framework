import { NextResponse, type NextRequest } from "next/server";
import { getDatabase, type RunesDatabase } from "@/lib/db/connection";
import { fail, type ServiceResult } from "@/lib/server/result";
import { resolveSession, SESSION_COOKIE, SESSION_HEADER, type ResolvedSession } from "./session";

const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
const HTTP_BAD_REQUEST = 400;
const HTTP_INTERNAL_ERROR = 500;

export type SessionHandler<T> = (
  database: RunesDatabase,
  sessionId: string,
  body: unknown,
) => ServiceResult<T>;

export function toResponse<T>(result: ServiceResult<T>, session: ResolvedSession): NextResponse {
  const response = result.ok
    ? NextResponse.json(result.data)
    : NextResponse.json({ error: result.error }, { status: result.error.status });

  response.headers.set(SESSION_HEADER, session.id);
  response.headers.set("Cache-Control", "no-store");

  if (session.isNew) {
    response.cookies.set(SESSION_COOKIE, session.id, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
    });
  }

  return response;
}

export async function readJsonBody(request: NextRequest): Promise<ServiceResult<unknown>> {
  const text = await request.text();

  if (text.trim().length === 0) {
    return { ok: true, data: {} };
  }

  try {
    const body: unknown = JSON.parse(text);
    return { ok: true, data: body };
  } catch {
    return fail(HTTP_BAD_REQUEST, "invalid_json", "Request body is not valid JSON");
  }
}

export async function handleSessionRequest<T>(
  request: NextRequest,
  handler: SessionHandler<T>,
): Promise<NextResponse> {
  const session = resolveSession(request);
  const body = await readJsonBody(request);

  if (!body.ok) {
    return toResponse(body, session);
  }

  try {
    const database = getDatabase();
    const result = handler(database, session.id, body.data);
    return toResponse(result, session);
  } catch (error) {
    console.error("[runes] request failed", error);
    const result = fail(
      HTTP_INTERNAL_ERROR,
      "internal_error",
      "Something went wrong on the server",
    );
    return toResponse(result, session);
  }
}
