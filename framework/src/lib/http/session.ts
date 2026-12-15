import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

export const SESSION_COOKIE = "runes_session";
export const SESSION_HEADER = "x-runes-session";

const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface ResolvedSession {
  id: string;
  isNew: boolean;
}

export function isValidSessionId(candidate: string | null | undefined): candidate is string {
  if (candidate === null || candidate === undefined) {
    return false;
  }

  return SESSION_ID_PATTERN.test(candidate);
}

export function resolveSession(request: NextRequest): ResolvedSession {
  const fromHeader = request.headers.get(SESSION_HEADER);
  if (isValidSessionId(fromHeader)) {
    return { id: fromHeader, isNew: false };
  }

  const fromCookie = request.cookies.get(SESSION_COOKIE)?.value;
  if (isValidSessionId(fromCookie)) {
    return { id: fromCookie, isNew: false };
  }

  return { id: randomUUID(), isNew: true };
}
