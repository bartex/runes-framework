"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { cardClass } from "@/components/ui/card";
import type { ConnectionTestResult } from "@/lib/server/connection-service";
import type { SessionResponse } from "@/lib/server/runtime-service";
import type { CompileResult } from "@/lib/compile/types";
import type { RecordData, Scalar } from "@/lib/runes/schema";
import { cn } from "@/lib/ui/cn";
import { draftsReducer, hasDraftContent, pruneDrafts } from "@/lib/ui/drafts";
import {
  getAutoActivateSnapshot,
  setAutoActivatePreference,
  subscribeAutoActivate,
} from "@/lib/ui/preferences";
import { inspectDomTree } from "@/lib/ui/dom-inspector";
import { prefersDarkScheme, themeToCssVars } from "@/lib/ui/theme";
import { DashboardCanvas } from "./DashboardCanvas";
import { Header } from "./Header";
import { RunesBar, type ActivationInfo, type CompileRequestView } from "./RunesBar";
import { SideNav, type ActiveView } from "./SideNav";
import { EntityTableBlock } from "./blocks/EntityTableBlock";
import { RuneSurface } from "./RuneSurface";
import { RunesProvider, type ActionOutcome, type HoverRune } from "./runes-context";

interface ApiCall {
  ok: boolean;
  status: number;
  data: unknown;
}

const NOTICE_TIMEOUT_MS = 6000;

async function callApi(path: string, body?: unknown, method = "POST"): Promise<ApiCall> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });

  const data = (await response.json().catch(() => null)) as unknown;

  return { ok: response.ok, status: response.status, data };
}

interface DetailEntry {
  field?: unknown;
  message?: unknown;
}

function readDetails(details: unknown): DetailEntry[] {
  if (!Array.isArray(details)) {
    return [];
  }

  return details.filter(
    (entry): entry is DetailEntry => typeof entry === "object" && entry !== null,
  );
}

function errorOf(data: unknown): { ok: false; message: string; fields: string[] } {
  if (typeof data !== "object" || data === null) {
    return { ok: false, message: "Rejected", fields: [] };
  }

  const error = (data as { error?: { message?: string; details?: unknown } }).error;
  const entries = readDetails(error?.details);

  const fields = entries
    .map((entry) => entry.field)
    .filter((field): field is string => typeof field === "string");

  const specificMessages = entries
    .map((entry) => entry.message)
    .filter((message): message is string => typeof message === "string");

  const message =
    specificMessages.length > 0 ? specificMessages.join(" · ") : (error?.message ?? "Rejected");

  return { ok: false, message, fields };
}

const NETWORK_ERROR = "The server could not be reached; check your connection and try again";

export function RunesShell() {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [rawDrafts, dispatchDraft] = useReducer(draftsReducer, {});
  const [inspectMode, setInspectMode] = useState(false);
  const [pinnedRuneId, setPinnedRuneId] = useState<string | null>(null);
  const [hoverRune, setHoverRune] = useState<HoverRune | null>(null);
  const [pinnedRecord, setPinnedRecord] = useState<{ recordId: string; label: string } | null>(
    null,
  );
  const [activeView, setActiveView] = useState<ActiveView>({ type: "dashboard" });
  const [compileResult, setCompileResult] = useState<CompileResult | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compiling, setCompiling] = useState(false);
  const autoApply = useSyncExternalStore(
    subscribeAutoActivate,
    getAutoActivateSnapshot,
    () => false,
  );
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [activation, setActivation] = useState<ActivationInfo | null>(null);
  const [connectionTest, setConnectionTest] = useState<ConnectionTestResult | null>(null);
  const [connectionTesting, setConnectionTesting] = useState(false);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    const call = await callApi("/api/session", undefined, "GET");

    if (!call.ok) {
      setBanner("The session could not be loaded");
      return;
    }

    setSession(call.data as SessionResponse);
  }, []);

  useEffect(() => {
    let cancelled = false;

    callApi("/api/session", undefined, "GET").then((call) => {
      if (cancelled) {
        return;
      }

      if (!call.ok) {
        setBanner("The session could not be loaded");
        return;
      }

      setSession(call.data as SessionResponse);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const toggleAutoApply = () => {
    setAutoActivatePreference(!autoApply);
  };

  useEffect(() => {
    if (!inspectMode) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setInspectMode(false);
        setHoverRune(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [inspectMode]);

  useEffect(() => {
    return () => {
      if (noticeTimer.current !== null) {
        clearTimeout(noticeTimer.current);
      }
    };
  }, []);

  const graph = session?.graph ?? null;

  const drafts = useMemo(
    () => (graph === null ? rawDrafts : pruneDrafts(rawDrafts, graph)),
    [rawDrafts, graph],
  );

  useEffect(() => {
    if (graph === null) {
      return;
    }

    const root = document.documentElement;
    root.style.setProperty("--r-bg", graph.theme.background);
    root.style.setProperty("color-scheme", prefersDarkScheme(graph.theme) ? "dark" : "light");
  }, [graph]);

  const flashDraftNotice = useCallback(
    (version: number) => {
      if (!hasDraftContent(drafts)) {
        return;
      }

      setDraftNotice(`v${version} active · draft preserved`);

      if (noticeTimer.current !== null) {
        clearTimeout(noticeTimer.current);
      }

      noticeTimer.current = setTimeout(() => setDraftNotice(null), NOTICE_TIMEOUT_MS);
    },
    [drafts],
  );

  const applyDiff = useCallback(
    async (diff: unknown, expectedVersion: number): Promise<number | null> => {
      setBusy(true);

      try {
        const call = await callApi("/api/graph/apply", { diff, expectedVersion });

        if (!call.ok) {
          setBanner(errorOf(call.data).message);
          return null;
        }

        const applied = call.data as { graph: { version: number } };
        flashDraftNotice(applied.graph.version);
        await reload();
        return applied.graph.version;
      } catch {
        setBanner(NETWORK_ERROR);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [flashDraftNotice, reload],
  );

  const runAction = useCallback(
    async (
      actionId: string,
      recordId: string | undefined,
      payload: RecordData,
    ): Promise<ActionOutcome> => {
      try {
        const call = await callApi(`/api/actions/${actionId}`, { recordId, payload });

        if (!call.ok) {
          return errorOf(call.data);
        }

        await reload();
        return { ok: true };
      } catch {
        return { ok: false, message: NETWORK_ERROR, fields: [] };
      }
    },
    [reload],
  );

  const createRecord = useCallback(
    async (entityId: string, data: RecordData): Promise<ActionOutcome> => {
      try {
        const call = await callApi(`/api/records/${entityId}`, { data });

        if (!call.ok) {
          return errorOf(call.data);
        }

        await reload();
        return { ok: true };
      } catch {
        return { ok: false, message: NETWORK_ERROR, fields: [] };
      }
    },
    [reload],
  );

  const setDraft = useCallback(
    (formKey: string, entityId: string, field: string, value: Scalar) => {
      dispatchDraft({ type: "set", formKey, entityId, field, value });
    },
    [],
  );

  const clearDraft = useCallback((formKey: string) => {
    dispatchDraft({ type: "clear", formKey });
  }, []);

  const contextValue = useMemo(() => {
    if (graph === null) {
      return null;
    }

    return {
      graph,
      records: session?.records ?? [],
      telemetry: session?.telemetry ?? [],
      drafts,
      setDraft,
      clearDraft,
      runAction,
      createRecord,
      inspectMode,
      pinnedRuneId,
      pinRune: setPinnedRuneId,
      hoverRune,
      setHoverRune,
      evolveFrom: (recordId: string, entityId: string, label: string) => {
        setPinnedRecord({ recordId, label: `${label} (${entityId})` });
        setPinnedRuneId(null);
      },
    };
  }, [
    graph,
    session?.records,
    session?.telemetry,
    drafts,
    setDraft,
    clearDraft,
    runAction,
    createRecord,
    inspectMode,
    pinnedRuneId,
    hoverRune,
  ]);

  if (session === null || graph === null || contextValue === null) {
    return (
      <div className="flex h-full items-center justify-center text-sm">
        {banner === null ? "Loading the plant console" : banner}
      </div>
    );
  }

  const handleCompile = async (request: CompileRequestView): Promise<boolean> => {
    setCompiling(true);
    setCompileResult(null);
    setCompileError(null);
    setActivation(null);

    let result: CompileResult | null = null;
    const domSnapshot = appRef.current === null ? [] : inspectDomTree(appRef.current);

    try {
      const call = await callApi("/api/compile", {
        prompt: request.prompt,
        presetId: request.presetId,
        mode: request.mode,
        modelSlot: request.modelSlot,
        targetRuneId: pinnedRuneId ?? undefined,
        selectedRecordId: pinnedRecord?.recordId ?? undefined,
        expectedVersion: graph.version,
        domSnapshot,
      });

      if (!call.ok) {
        setCompileError(errorOf(call.data).message);

        if (call.status === 409) {
          await reload();
        }

        return false;
      }

      result = call.data as CompileResult;
      setCompileResult(result);
    } catch {
      setCompileError(NETWORK_ERROR);
      return false;
    } finally {
      setCompiling(false);
    }

    if (!autoApply || !result.verification.ok) {
      return false;
    }

    const version = await applyDiff(result.diff, result.version);

    if (version === null) {
      return false;
    }

    setActivation({ version, previousVersion: result.version });
    return true;
  };

  const handleActivate = async (result: CompileResult): Promise<boolean> => {
    const version = await applyDiff(result.diff, result.version);

    if (version === null) {
      return false;
    }

    setActivation({ version, previousVersion: result.version });
    return true;
  };

  const handleRollback = async (version: number) => {
    setBusy(true);

    try {
      const call = await callApi("/api/graph/rollback", {
        targetVersion: version,
        expectedVersion: graph.version,
      });

      if (!call.ok) {
        setBanner(errorOf(call.data).message);
        return;
      }

      setActivation(null);
      await reload();
    } catch {
      setBanner(NETWORK_ERROR);
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);

    let call: ApiCall;

    try {
      call = await callApi("/api/session/reset");
    } catch {
      setBanner(NETWORK_ERROR);
      return;
    } finally {
      setBusy(false);
    }

    if (!call.ok) {
      setBanner(errorOf(call.data).message);
      return;
    }

    dispatchDraft({ type: "reset" });
    setActivation(null);
    setCompileResult(null);
    setCompileError(null);
    setPinnedRecord(null);
    setPinnedRuneId(null);
    setSession(call.data as SessionResponse);
  };

  const handleTestConnection = async () => {
    setConnectionTesting(true);

    try {
      const call = await callApi("/api/connection/test");

      if (call.ok) {
        setConnectionTest(call.data as ConnectionTestResult);
      } else {
        setConnectionTest({
          ok: false,
          status: "error",
          hostingMode: session.runtime.hostingMode,
          modelId: session.runtime.models.slm,
          modelFound: false,
          latencyMs: 0,
          message: errorOf(call.data).message,
        });
      }

      await reload();
    } catch {
      setConnectionTest({
        ok: false,
        status: "error",
        hostingMode: session.runtime.hostingMode,
        modelId: session.runtime.models.slm,
        modelFound: false,
        latencyMs: 0,
        message: NETWORK_ERROR,
      });
    } finally {
      setConnectionTesting(false);
    }
  };

  const sidebarOnRight = graph.navigation.sidebarPosition === "right";
  const entityView =
    activeView.type === "entity" && activeView.entityId !== undefined
      ? graph.entities.find((entity) => entity.id === activeView.entityId)
      : undefined;
  const activeNavItem = graph.navigation.items.find((item) => item.id === activeView.navItemId);
  const viewLabel = entityView?.label ?? activeNavItem?.label ?? "Overview";

  return (
    <RunesProvider value={contextValue}>
      <div
        ref={appRef}
        className="runes-root flex h-full flex-col"
        style={themeToCssVars(graph.theme)}
      >
        <Header
          viewLabel={viewLabel}
          inspectMode={inspectMode}
          onToggleInspect={() => {
            setInspectMode((current) => !current);
            setHoverRune(null);
          }}
          onReset={handleReset}
          hostingMode={session.runtime.hostingMode}
          draftNotice={draftNotice}
          busy={busy}
        />

        {banner === null ? null : (
          <div
            role="alert"
            className="mx-3 mb-2 flex items-center gap-2 rounded-[var(--r-radius-control)] border border-border bg-danger-soft px-3 py-2 text-xs font-semibold"
          >
            <span className="dot" style={{ background: "var(--r-danger)" }} />
            <span className="flex-1">{banner}</span>
            <Button variant="ghost" size="sm" onClick={() => setBanner(null)}>
              Dismiss
            </Button>
          </div>
        )}

        <div className={`flex min-h-0 flex-1 ${sidebarOnRight ? "flex-row-reverse" : "flex-row"}`}>
          <SideNav activeView={activeView} onSelect={setActiveView} />

          <main className={`min-w-0 flex-1 pb-3 ${sidebarOnRight ? "pl-3" : "pr-3"}`}>
            <div
              className={cn(cardClass, "scroll-thin h-full overflow-y-auto p-[var(--r-pad)] pb-44")}
            >
              {entityView === undefined ? (
                <DashboardCanvas />
              ) : (
                <RuneSurface
                  runeId={
                    activeView.navItemId === undefined
                      ? "shell_sidebar"
                      : `nav_${activeView.navItemId}`
                  }
                  kind="view"
                  className="min-h-[60vh]"
                >
                  <EntityTableBlock
                    block={{
                      id: `entity_${entityView.id}`,
                      type: "entity_table",
                      title: entityView.label,
                      entityId: entityView.id,
                      position: { x: 0, y: 0, w: 12, h: 8 },
                      config: {},
                    }}
                  />
                </RuneSurface>
              )}
            </div>
          </main>
        </div>

        <RunesBar
          onCompile={handleCompile}
          onActivate={handleActivate}
          compiling={compiling}
          compileResult={compileResult}
          compileError={compileError}
          autoApply={autoApply}
          onToggleAutoApply={toggleAutoApply}
          pinnedLabel={pinnedRecord === null ? pinnedRuneId : `evolve · ${pinnedRecord.label}`}
          hostingMode={session.runtime.hostingMode}
          modelId={session.runtime.models.slm}
          endpoint={session.runtime.endpoint}
          sttConfigured={session.runtime.sttConfigured}
          sttModel={session.runtime.sttModel}
          entityIds={graph.entities.map((entity) => entity.id)}
          history={session.history}
          currentVersion={graph.version}
          records={session.records}
          onRollback={(version) => void handleRollback(version)}
          onReset={() => void handleReset()}
          activation={activation}
          lastLatencyMs={compileResult?.metrics?.latencyMs ?? null}
          onTestConnection={() => void handleTestConnection()}
          connectionTest={connectionTest}
          connectionTesting={connectionTesting}
        />

        {inspectMode && hoverRune !== null ? (
          <div
            className="pointer-events-none fixed z-50 rounded-[var(--r-radius-control)] bg-[var(--r-text)] px-2 py-1 text-[11px] text-[var(--r-surface)] shadow-lg"
            style={{ left: hoverRune.x + 14, top: hoverRune.y + 14 }}
          >
            <span className="font-mono font-bold">{hoverRune.runeId}</span>
            <span> · click to pin</span>
          </div>
        ) : null}
      </div>
    </RunesProvider>
  );
}
