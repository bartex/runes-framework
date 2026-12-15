import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { CRITICAL_TURBINE_ALARM_ID } from "@/lib/presets/industrial-plant";
import { workOrdersDiff } from "@/lib/presets/industrial-plant-diffs";
import { SESSION_COOKIE, SESSION_HEADER } from "@/lib/http/session";
import { POST as runActionRoute } from "./actions/[actionId]/route";
import { POST as applyRoute } from "./graph/apply/route";
import { POST as resetRoute } from "./session/reset/route";
import { GET as sessionRoute } from "./session/route";

const BASE_URL = "http://localhost:3000";

function jsonRequest(path: string, sessionId: string, body: unknown): NextRequest {
  return new NextRequest(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", [SESSION_HEADER]: sessionId },
    body: JSON.stringify(body),
  });
}

async function startSession(): Promise<string> {
  const response = await sessionRoute(new NextRequest(`${BASE_URL}/api/session`));
  const sessionId = response.headers.get(SESSION_HEADER);

  if (sessionId === null) {
    throw new Error("session header missing");
  }

  return sessionId;
}

describe("API routes", () => {
  it("creates a session cookie on the first visit", async () => {
    const response = await sessionRoute(new NextRequest(`${BASE_URL}/api/session`));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.cookies.get(SESSION_COOKIE)?.httpOnly).toBe(true);
    expect(body.graph.version).toBe(1);
  });

  it("ignores a forged session id and starts a fresh session", async () => {
    const request = new NextRequest(`${BASE_URL}/api/session`, {
      headers: { [SESSION_HEADER]: "../../etc/passwd" },
    });
    const response = await sessionRoute(request);

    expect(response.headers.get(SESSION_HEADER)).not.toBe("../../etc/passwd");
    expect(response.cookies.get(SESSION_COOKIE)).toBeDefined();
  });

  it("returns 400 for a body that is not JSON", async () => {
    const sessionId = await startSession();
    const request = new NextRequest(`${BASE_URL}/api/graph/apply`, {
      method: "POST",
      headers: { [SESSION_HEADER]: sessionId },
      body: "{not json",
    });
    const response = await applyRoute(request);

    expect(response.status).toBe(400);
  });

  it("runs the hero flow over HTTP with the guard returning 422", async () => {
    const sessionId = await startSession();

    const applyResponse = await applyRoute(
      jsonRequest("/api/graph/apply", sessionId, { diff: workOrdersDiff, expectedVersion: 1 }),
    );
    expect(applyResponse.status).toBe(200);

    const openRequest = jsonRequest("/api/actions/open_work_order", sessionId, {
      payload: { title: "Inspect T1", alarm_id: CRITICAL_TURBINE_ALARM_ID },
    });
    const openResponse = await runActionRoute(openRequest, {
      params: Promise.resolve({ actionId: "open_work_order" }),
    });
    const opened = await openResponse.json();
    expect(openResponse.status).toBe(200);

    const closeRequest = jsonRequest("/api/actions/close_work_order", sessionId, {
      recordId: opened.record.id,
    });
    const closeResponse = await runActionRoute(closeRequest, {
      params: Promise.resolve({ actionId: "close_work_order" }),
    });
    const closeBody = await closeResponse.json();

    expect(closeResponse.status).toBe(422);
    expect(closeBody.error.code).toBe("guard_violation");
    expect(closeBody.error.details[0].message).toBe("Root cause is required to close a work order");

    const resetResponse = await resetRoute(jsonRequest("/api/session/reset", sessionId, {}));
    const resetBody = await resetResponse.json();
    expect(resetBody.graph.version).toBe(1);
  });
});
