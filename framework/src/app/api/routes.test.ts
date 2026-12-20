import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CRITICAL_TURBINE_ALARM_ID } from "@/lib/presets/industrial-plant";
import { workOrdersDiff } from "@/lib/presets/industrial-plant-diffs";
import { SESSION_COOKIE, SESSION_HEADER } from "@/lib/http/session";
import { POST as runActionRoute } from "./actions/[actionId]/route";
import { POST as compileRoute } from "./compile/route";
import { POST as connectionTestRoute } from "./connection/test/route";
import { POST as transcribeRoute } from "./transcribe/route";
import { POST as ingestRoute } from "./ingest/route";
import { POST as applyRoute } from "./graph/apply/route";
import { POST as rollbackRoute } from "./graph/rollback/route";
import { POST as resetRoute } from "./session/reset/route";
import { GET as sessionRoute } from "./session/route";

const BASE_URL = "http://localhost:3000";
const TEST_SESSION = "44444444-4444-4444-8444-444444444444";

function jsonRequest(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function sessionHeaders(sessionId: string): Record<string, string> {
  return { [SESSION_HEADER]: sessionId };
}

describe("session isolation over HTTP", () => {
  it("issues an httpOnly cookie on the first visit", async () => {
    const response = await sessionRoute(new NextRequest(`${BASE_URL}/api/session`));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.cookies.get(SESSION_COOKIE)?.httpOnly).toBe(true);
    expect(body).not.toHaveProperty("sessionId");
    expect(body.graph.version).toBe(1);
  });

  it("ignores a forged header and starts a fresh session", async () => {
    const request = new NextRequest(`${BASE_URL}/api/session`, {
      headers: sessionHeaders("../../etc/passwd"),
    });
    const response = await sessionRoute(request);

    expect(response.headers.get(SESSION_HEADER)).not.toBe("../../etc/passwd");
    expect(response.cookies.get(SESSION_COOKIE)).toBeDefined();
  });

  it("prefers the cookie over a conflicting header", async () => {
    const request = new NextRequest(`${BASE_URL}/api/session`, {
      headers: {
        ...sessionHeaders("55555555-5555-4555-8555-555555555555"),
        cookie: `${SESSION_COOKIE}=${TEST_SESSION}`,
      },
    });
    const response = await sessionRoute(request);

    expect(response.headers.get(SESSION_HEADER)).toBe(TEST_SESSION);
  });

  it("rejects a body that is not JSON", async () => {
    const request = new NextRequest(`${BASE_URL}/api/graph/apply`, {
      method: "POST",
      headers: { ...sessionHeaders(TEST_SESSION), "content-type": "application/json" },
      body: "{not json",
    });
    const response = await applyRoute(request);

    expect(response.status).toBe(400);
  });

  it("rejects a body without a JSON content type", async () => {
    const request = new NextRequest(`${BASE_URL}/api/graph/apply`, {
      method: "POST",
      headers: { ...sessionHeaders(TEST_SESSION), "content-type": "text/plain" },
      body: JSON.stringify({ diff: workOrdersDiff }),
    });
    const response = await applyRoute(request);

    expect(response.status).toBe(415);
  });

  it("rejects a body over 256 KB", async () => {
    const padding = "x".repeat(300 * 1024);
    const request = new NextRequest(`${BASE_URL}/api/graph/apply`, {
      method: "POST",
      headers: { ...sessionHeaders(TEST_SESSION), "content-type": "application/json" },
      body: JSON.stringify({ diff: workOrdersDiff, padding }),
    });
    const response = await applyRoute(request);

    expect(response.status).toBe(413);
  });
});

describe("hero flow over HTTP", () => {
  it("compiles an offline preset and refuses null context fields", async () => {
    const ok = await compileRoute(
      jsonRequest(
        "/api/compile",
        { prompt: "Add work orders", presetId: "work-orders-module", modelSlot: "slm" },
        sessionHeaders(TEST_SESSION),
      ),
    );
    const okBody = await ok.json();

    expect(ok.status).toBe(200);
    expect(okBody.mode).toBe("offline-preset");
    expect(okBody.verification.ok).toBe(true);

    const withNull = await compileRoute(
      jsonRequest(
        "/api/compile",
        { prompt: "x", presetId: "work-orders-module", targetRuneId: null },
        sessionHeaders(TEST_SESSION),
      ),
    );

    expect(withNull.status).toBe(400);
  });

  it("accepts a bounded DOM snapshot and rejects an oversized one", async () => {
    const node = {
      runeId: "shell_header",
      kind: "shell",
      parentRuneId: null,
      label: "Runes Plant Ops",
      rect: { x: 0, y: 0, w: 1440, h: 56 },
      visible: true,
    };
    const ok = await compileRoute(
      jsonRequest(
        "/api/compile",
        {
          prompt: "Add work orders",
          presetId: "work-orders-module",
          domSnapshot: [node],
        },
        sessionHeaders(TEST_SESSION),
      ),
    );
    const okBody = await ok.json();

    expect(ok.status).toBe(200);
    expect(okBody.dom).toEqual({
      nodeCount: 1,
      text: expect.stringContaining("LIVE DOM TREE (1 nodes"),
    });

    const oversized = await compileRoute(
      jsonRequest(
        "/api/compile",
        {
          prompt: "Add work orders",
          presetId: "work-orders-module",
          domSnapshot: Array.from({ length: 81 }, (_, index) => ({
            ...node,
            runeId: `block_${index}`,
          })),
        },
        sessionHeaders(TEST_SESSION),
      ),
    );

    expect(oversized.status).toBe(400);
  });

  it("applies the diff, opens a work order and blocks closing it without a root cause", async () => {
    const applyResponse = await applyRoute(
      jsonRequest(
        "/api/graph/apply",
        { diff: workOrdersDiff, expectedVersion: 1 },
        sessionHeaders(TEST_SESSION),
      ),
    );
    expect(applyResponse.status).toBe(200);

    const openResponse = await runActionRoute(
      jsonRequest(
        "/api/actions/open_work_order",
        { payload: { title: "Inspect T1", alarm_id: CRITICAL_TURBINE_ALARM_ID } },
        sessionHeaders(TEST_SESSION),
      ),
      { params: Promise.resolve({ actionId: "open_work_order" }) },
    );
    const opened = await openResponse.json();
    expect(openResponse.status).toBe(200);

    const closeResponse = await runActionRoute(
      jsonRequest(
        "/api/actions/close_work_order",
        { recordId: opened.record.id },
        sessionHeaders(TEST_SESSION),
      ),
      { params: Promise.resolve({ actionId: "close_work_order" }) },
    );
    const closeBody = await closeResponse.json();

    expect(closeResponse.status).toBe(422);
    expect(closeBody.error.code).toBe("guard_violation");
    expect(closeBody.error.details[0].message).toBe("Root cause is required to close a work order");

    const resetResponse = await resetRoute(
      jsonRequest("/api/session/reset", {}, sessionHeaders(TEST_SESSION)),
    );
    const resetBody = await resetResponse.json();
    expect(resetBody.graph.version).toBe(1);
  });
});

describe("ingest over HTTP", () => {
  it("adds a record and a telemetry metric to the session", async () => {
    const response = await ingestRoute(
      jsonRequest(
        "/api/ingest",
        {
          records: [
            { id: "asset-p7", entityId: "asset", data: { name: "Pump-P7", kind: "compressor" } },
          ],
          telemetry: [
            {
              assetId: "asset-t1",
              metricKey: "torque",
              ts: "2026-12-16T12:00:00.000Z",
              value: 12.5,
            },
          ],
        },
        sessionHeaders(TEST_SESSION),
      ),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.records.added).toBe(1);
    expect(body.telemetry.added).toBe(1);
    expect(body.metrics).toContain("torque");
  });

  it("rejects an oversized body with 413", async () => {
    const padding = "x".repeat(300 * 1024);
    const response = await ingestRoute(
      jsonRequest("/api/ingest", { padding }, sessionHeaders(TEST_SESSION)),
    );

    expect(response.status).toBe(413);
  });
});

describe("connection test over HTTP", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers 200 with an offline payload when no live provider is configured", async () => {
    vi.stubEnv("FIREWORKS_API_KEY", "");
    vi.stubEnv("RUNES_MODEL_API_KEY", "");
    vi.stubEnv("RUNES_MODEL_BASE_URL", "");

    const request = new NextRequest(`${BASE_URL}/api/connection/test`, {
      method: "POST",
      headers: sessionHeaders(TEST_SESSION),
    });
    const response = await connectionTestRoute(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.ok).toBe(false);
    expect(body.status).toBe("offline");
    expect(body.hostingMode).toBe("offline-preset");
    expect(body.modelFound).toBe(false);
    expect(body.latencyMs).toBe(0);
  });
});

describe("rollback over HTTP", () => {
  it("truncates newer versions and the next apply becomes v2", async () => {
    await resetRoute(jsonRequest("/api/session/reset", {}, sessionHeaders(TEST_SESSION)));

    const applyResponse = await applyRoute(
      jsonRequest(
        "/api/graph/apply",
        { diff: workOrdersDiff, expectedVersion: 1 },
        sessionHeaders(TEST_SESSION),
      ),
    );
    expect(applyResponse.status).toBe(200);

    const rollbackResponse = await rollbackRoute(
      jsonRequest(
        "/api/graph/rollback",
        { targetVersion: 1, expectedVersion: 2 },
        sessionHeaders(TEST_SESSION),
      ),
    );
    const rollbackBody = await rollbackResponse.json();

    expect(rollbackResponse.status).toBe(200);
    expect(rollbackBody.newVersion).toBe(1);
    expect(rollbackBody.targetVersion).toBe(1);
    expect(rollbackBody.graph.version).toBe(1);

    const sessionResponse = await sessionRoute(
      new NextRequest(`${BASE_URL}/api/session`, { headers: sessionHeaders(TEST_SESSION) }),
    );
    const sessionBody = await sessionResponse.json();
    expect(sessionBody.history.map((entry: { version: number }) => entry.version)).toEqual([1]);
    expect(sessionBody.graph.version).toBe(1);

    const staleResponse = await rollbackRoute(
      jsonRequest(
        "/api/graph/rollback",
        { targetVersion: 1, expectedVersion: 2 },
        sessionHeaders(TEST_SESSION),
      ),
    );
    expect(staleResponse.status).toBe(409);

    const nextApply = await applyRoute(
      jsonRequest(
        "/api/graph/apply",
        { diff: workOrdersDiff, expectedVersion: 1 },
        sessionHeaders(TEST_SESSION),
      ),
    );
    const nextBody = await nextApply.json();

    expect(nextApply.status).toBe(200);
    expect(nextBody.graph.version).toBe(2);
  });
});

describe("transcribe over HTTP", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers 503 stt_not_configured when RUNES_STT_BASE_URL is missing", async () => {
    vi.stubEnv("RUNES_STT_BASE_URL", "");
    const form = new FormData();
    form.append("file", new File([new Uint8Array(4)], "speech.webm", { type: "audio/webm" }));

    const response = await transcribeRoute(
      new NextRequest(`${BASE_URL}/api/transcribe`, { method: "POST", body: form }),
    );
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toEqual({
      error: "stt_not_configured",
      message: "Voice transcription endpoint is not configured. Set RUNES_STT_BASE_URL.",
    });
  });
});
