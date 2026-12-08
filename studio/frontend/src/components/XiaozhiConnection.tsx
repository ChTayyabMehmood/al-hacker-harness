import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Link2,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  Unplug,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { XiaozhiStatusSnapshot } from "../../../shared/types.ts";
import { apiFetch } from "../services/api.ts";
import { StatusBadge } from "./StatusBadge.tsx";

interface HarnessProjectRow {
  id: string;
  name: string;
  profile: "unified" | "coding" | "personal";
  mode: "plan" | "build";
}

interface XiaozhiStatusResponse extends XiaozhiStatusSnapshot {
  harnessProjects?: HarnessProjectRow[];
}

export function XiaozhiConnection() {
  const [status, setStatus] = useState<XiaozhiStatusResponse | null>(null);
  const [endpointInput, setEndpointInput] = useState("");
  const [allowInsecureLocalWs, setAllowInsecureLocalWs] = useState(false);
  const [autoConnect, setAutoConnect] = useState(false);
  const [autoReconnect, setAutoReconnect] = useState(true);
  const [clientId, setClientId] = useState("xiaozhi");
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [showAllTools, setShowAllTools] = useState(false);

  const loadStatus = useCallback(async (syncToggles = false) => {
    try {
      const res = await apiFetch<XiaozhiStatusResponse>("/api/xiaozhi/status");
      setStatus(res);
      if (syncToggles) {
        setAllowInsecureLocalWs(res.config.allowInsecureLocalWs);
        setAutoConnect(res.config.autoConnect);
        setAutoReconnect(res.config.autoReconnect);
        setClientId(res.config.clientId);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void loadStatus(true);
    const timer = setInterval(() => {
      void loadStatus(false);
    }, 5000);
    return () => clearInterval(timer);
  }, [loadStatus]);

  const runAction = async (
    label: string,
    path: string,
    body: Record<string, unknown> = {},
    clearInput = false,
  ) => {
    setBusy(label);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await apiFetch<{ ok?: boolean; error?: string; status?: XiaozhiStatusResponse }>(
        path,
        {
          method: "POST",
          body: JSON.stringify(body),
        },
      );
      if (res.error) {
        setActionError(res.error);
      } else {
        if (clearInput) setEndpointInput("");
        await loadStatus(false);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSaveConfig = async (connectNow: boolean) => {
    const trimmed = endpointInput.trim();
    if (!trimmed && !status?.config.configured) {
      setActionError("Paste your Xiaozhi MCP wss:// endpoint URL before saving.");
      return;
    }
    await runAction(
      connectNow ? "connectNow" : "save",
      "/api/xiaozhi/config",
      {
        ...(trimmed ? { endpointUrl: trimmed } : {}),
        allowInsecureLocalWs,
        autoConnect,
        autoReconnect,
        clientId: clientId.trim() || "xiaozhi",
        connectNow,
      },
      Boolean(trimmed),
    );
    if (trimmed) {
      setActionNotice(
        connectNow
          ? "Endpoint saved securely (server-side 0600) and connection initiated."
          : "Endpoint saved securely server-side (masked in UI).",
      );
    }
  };

  const isActive =
    status?.state === "connecting" ||
    status?.state === "ws_connected" ||
    status?.state === "mcp_initialized" ||
    status?.state === "ready" ||
    status?.state === "reconnecting";

  const authorizedSet = new Set(status?.authorizedProjects ?? []);
  const harnessProjects = status?.harnessProjects ?? [];
  const tools = status?.discoveredTools ?? [];
  const visibleTools = showAllTools ? tools : tools.slice(0, 8);

  return (
    <section className="space-y-4 rounded-xl border border-[#2b2b33] bg-[#202027]/70 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[#e9e5dd]">Xiaozhi Connections</h2>
            {status && <StatusBadge status={status.state} />}
            {status?.mcpInitialized && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#8fbf9f]/35 bg-[#8fbf9f]/10 px-2 py-0.5 font-mono text-[11px] text-[#8fbf9f]">
                <CheckCircle2 className="h-3 w-3" /> mcp initialized
              </span>
            )}
            {status?.ready && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#d9a05b]/40 bg-[#d9a05b]/10 px-2 py-0.5 font-mono text-[11px] text-[#d9a05b]">
                <PlugZap className="h-3 w-3" /> ready
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[#94908a]">
            Native TypeScript/Bun outbound WebSocket MCP bridge to Xiaozhi Cloud via{" "}
            <code className="font-mono text-[#7d9bb5]">alhacker mcp serve</code> (zero Python required).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isActive ? (
            <button
              type="button"
              disabled={busy !== null || !status?.config.configured}
              onClick={() => void runAction("connect", "/api/xiaozhi/connect")}
              className="inline-flex items-center gap-1.5 rounded bg-[#d9a05b] px-3 py-1.5 text-xs font-medium text-[#1a1a1f] disabled:opacity-40"
            >
              <Link2 className="h-3.5 w-3.5" />
              {busy === "connect" ? "Connecting…" : "Connect"}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runAction("disconnect", "/api/xiaozhi/disconnect")}
              className="inline-flex items-center gap-1.5 rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-1.5 text-xs text-[#e9e5dd] hover:border-[#d97a7a]"
            >
              <Unplug className="h-3.5 w-3.5 text-[#d97a7a]" />
              Disconnect
            </button>
          )}
          <button
            type="button"
            disabled={busy !== null || !status?.config.configured}
            onClick={() => void runAction("reconnect", "/api/xiaozhi/reconnect")}
            className="inline-flex items-center gap-1.5 rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-1.5 text-xs text-[#e9e5dd] hover:border-[#d9a05b] disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === "reconnect" ? "animate-spin" : ""}`} />
            Reconnect
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void runAction("refresh", "/api/xiaozhi/refresh")}
            className="inline-flex items-center gap-1.5 rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-1.5 text-xs text-[#94908a] hover:text-[#e9e5dd]"
          >
            <Activity className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {status && status.diagnostics.pythonFallbackProcessCount > 0 && (
        <div className="flex items-start gap-2.5 rounded-lg border border-[#d9b26a]/40 bg-[#d9b26a]/10 p-3 text-xs text-[#e9e5dd]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#d9b26a]" />
          <div>
            <div className="font-medium text-[#d9b26a]">
              Python fallback bridge detected (PID:{" "}
              {status.diagnostics.pythonFallbackPids.join(", ")})
            </div>
            <div className="mt-0.5 text-[#94908a]">
              Running both <code className="font-mono text-[#e9e5dd]">mcp_pipe.py</code> and Studio&apos;s native
              Xiaozhi bridge against the same agent endpoint simultaneously can split or race tool
              calls. Stop the Python fallback once native connectivity is verified.
            </div>
          </div>
        </div>
      )}

      {actionError && (
        <div className="rounded border border-[#d97a7a]/40 bg-[#d97a7a]/10 px-3 py-2 text-xs text-[#d97a7a]">
          {actionError}
        </div>
      )}

      {actionNotice && (
        <div className="rounded border border-[#8fbf9f]/40 bg-[#8fbf9f]/10 px-3 py-2 text-xs text-[#8fbf9f]">
          {actionNotice}
        </div>
      )}

      {status?.lastError && (
        <div className="rounded border border-[#d97a7a]/40 bg-[#d97a7a]/10 px-3 py-2 text-xs text-[#d97a7a]">
          <span className="font-semibold">Bridge Error:</span> {status.lastError}
        </div>
      )}

      {/* Endpoint & Security Configuration */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-[#2b2b33] bg-[#1a1a1f] p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#e9e5dd]">Endpoint Configuration</span>
            <span className="font-mono text-[11px] text-[#94908a]">
              {status?.config.configured ? "stored server-side (0600)" : "unconfigured"}
            </span>
          </div>

          <div className="rounded border border-[#2b2b33] bg-[#202027] px-3 py-2 font-mono text-[11px] text-[#7d9bb5] break-all">
            {status?.config.endpointMasked ?? "No endpoint saved yet"}
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] text-[#94908a]" htmlFor="xiaozhi-endpoint-input">
              {status?.config.configured
                ? "Replace Xiaozhi WSS Endpoint URL (optional)"
                : "Xiaozhi WSS Endpoint URL"}
            </label>
            <input
              id="xiaozhi-endpoint-input"
              type="password"
              autoComplete="off"
              value={endpointInput}
              onChange={(e) => setEndpointInput(e.target.value)}
              placeholder="wss://api.xiaozhi.me/mcp/?token=..."
              className="w-full rounded border border-[#2b2b33] bg-[#202027] px-3 py-1.5 font-mono text-xs text-[#e9e5dd] placeholder:text-[#625f5a]"
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] text-[#94908a]" htmlFor="xiaozhi-client-id">
                Daemon MCP Client ID
              </label>
              <input
                id="xiaozhi-client-id"
                type="text"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="mt-1 w-full rounded border border-[#2b2b33] bg-[#202027] px-2.5 py-1 font-mono text-xs text-[#e9e5dd]"
              />
            </div>
            <div className="flex items-end pb-1">
              <span className="text-[11px] text-[#94908a]">
                Daemon credential:{" "}
                <span
                  className={
                    status?.config.hasClientCredential
                      ? "font-mono text-[#8fbf9f]"
                      : "font-mono text-[#d9b26a]"
                  }
                >
                  {status?.config.hasClientCredential ? "provisioned" : "pending daemon"}
                </span>
              </span>
            </div>
          </div>

          <div className="space-y-1.5 pt-1 text-[11px] text-[#94908a]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoConnect}
                onChange={(e) => setAutoConnect(e.target.checked)}
                className="accent-[#d9a05b]"
              />
              <span>Auto-connect when Studio backend starts</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoReconnect}
                onChange={(e) => setAutoReconnect(e.target.checked)}
                className="accent-[#d9a05b]"
              />
              <span>Auto-reconnect on network drop (exponential backoff)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allowInsecureLocalWs}
                onChange={(e) => setAllowInsecureLocalWs(e.target.checked)}
                className="accent-[#d9a05b]"
              />
              <span>Allow plain ws:// for localhost / 127.0.0.1 testing only</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleSaveConfig(false)}
              className="rounded border border-[#2b2b33] bg-[#202027] px-3 py-1.5 text-xs text-[#e9e5dd] hover:border-[#d9a05b]"
            >
              {busy === "save" ? "Saving…" : "Save Config"}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleSaveConfig(true)}
              className="rounded bg-[#d9a05b] px-3 py-1.5 text-xs font-medium text-[#1a1a1f]"
            >
              {busy === "connectNow" ? "Connecting…" : "Save & Connect"}
            </button>
            {status?.config.configured && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  void runAction("clear", "/api/xiaozhi/config", { clearEndpoint: true }, true)
                }
                className="ml-auto inline-flex items-center gap-1 rounded border border-[#2b2b33] px-2.5 py-1.5 text-[11px] text-[#94908a] hover:border-[#d97a7a] hover:text-[#d97a7a]"
              >
                <Trash2 className="h-3 w-3" /> Clear
              </button>
            )}
          </div>
        </div>

        {/* Live Telemetry & Capabilities */}
        <div className="rounded-lg border border-[#2b2b33] bg-[#1a1a1f] p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#e9e5dd]">Connection Telemetry & Capabilities</span>
            {status?.serverInfo && (
              <span className="font-mono text-[11px] text-[#94908a]">
                {status.serverInfo.name} v{status.serverInfo.version}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
            <div className="text-[#94908a]">
              Last connected:{" "}
              <span className="font-mono text-[#e9e5dd]">
                {status?.lastConnectedAt ? new Date(status.lastConnectedAt).toLocaleTimeString() : "—"}
              </span>
            </div>
            <div className="text-[#94908a]">
              Reconnect attempts:{" "}
              <span className="font-mono text-[#e9e5dd]">
                {status?.diagnostics.reconnectAttempts ?? 0}
              </span>
            </div>
            <div className="text-[#94908a]">
              Messages (WS ↔ Stdio):{" "}
              <span className="font-mono text-[#e9e5dd]">
                {status?.diagnostics.messagesFromWs ?? 0} / {status?.diagnostics.messagesToWs ?? 0}
              </span>
            </div>
            <div className="text-[#94908a]">
              Pings forwarded:{" "}
              <span className="font-mono text-[#e9e5dd]">
                {status?.diagnostics.pingRequestsForwarded ?? 0}
              </span>
            </div>
            <div className="text-[#94908a]">
              Last tool call:{" "}
              <span className="font-mono text-[#7d9bb5]">
                {status?.diagnostics.lastToolName ?? "—"}
              </span>
            </div>
            <div className="text-[#94908a]">
              Child MCP PID:{" "}
              <span className="font-mono text-[#e9e5dd]">
                {status?.diagnostics.childPid ?? "not running"}
              </span>
            </div>
          </div>

          <div className="space-y-1.5 border-t border-[#2b2b33] pt-2.5">
            <div className="text-[11px] text-[#94908a]">Verified Capability Surface</div>
            <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
              {[
                { key: "read", label: "Read Operations", on: status?.capabilities.read },
                { key: "write", label: "Write (Policy Gated)", on: status?.capabilities.write },
                {
                  key: "tasks",
                  label: "Background Tasks",
                  on: status?.capabilities.backgroundTasks,
                },
                { key: "memory", label: "Memory", on: status?.capabilities.memory },
                { key: "automation", label: "Automations", on: status?.capabilities.automation },
                { key: "approvals", label: "Approvals", on: status?.capabilities.approvals },
              ].map((cap) => (
                <span
                  key={cap.key}
                  className={`rounded border px-2 py-0.5 ${
                    cap.on
                      ? "border-[#8fbf9f]/35 bg-[#8fbf9f]/10 text-[#8fbf9f]"
                      : "border-[#2b2b33] bg-[#202027] text-[#625f5a]"
                  }`}
                >
                  {cap.label}
                </span>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 border-t border-[#2b2b33] pt-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1 text-[#94908a]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#d9a05b]" />
                Authorized Projects for <code className="font-mono text-[#e9e5dd]">{clientId}</code>
              </span>
              {status?.selectedProject && (
                <span className="font-mono text-[10px] text-[#7d9bb5]">
                  selected: {status.selectedProject}
                </span>
              )}
            </div>

            {harnessProjects.length === 0 ? (
              <div className="text-[11px] text-[#625f5a]">
                No daemon projects discovered. Register a project in{" "}
                <span className="text-[#94908a]">Projects</span> or start the ALHACKER daemon.
              </div>
            ) : (
              <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                {harnessProjects.map((proj) => {
                  const granted = authorizedSet.has(proj.id);
                  return (
                    <div
                      key={proj.id}
                      className="flex items-center justify-between rounded border border-[#2b2b33] bg-[#202027] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-medium text-[#e9e5dd]">{proj.id}</span>{" "}
                        <span className="text-[#625f5a]">
                          ({proj.profile}/{proj.mode})
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() =>
                          void runAction(
                            `grant:${proj.id}`,
                            "/api/xiaozhi/projects/grant",
                            { project: proj.id, action: granted ? "revoke" : "grant" },
                          )
                        }
                        className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[10px] ${
                          granted
                            ? "border-[#8fbf9f]/40 bg-[#8fbf9f]/10 text-[#8fbf9f] hover:border-[#d97a7a] hover:text-[#d97a7a]"
                            : "border-[#2b2b33] bg-[#1a1a1f] text-[#94908a] hover:border-[#d9a05b] hover:text-[#d9a05b]"
                        }`}
                      >
                        {granted ? "Granted ✓" : "Grant"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Discovered Tools & Diagnostics */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-[#2b2b33] bg-[#1a1a1f] p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-[#e9e5dd]">
              <Wrench className="h-3.5 w-3.5 text-[#d9a05b]" />
              Discovered Xiaozhi MCP Tools ({tools.length})
            </span>
            {tools.length > 8 && (
              <button
                type="button"
                onClick={() => setShowAllTools((v) => !v)}
                className="text-[11px] text-[#d9a05b] hover:underline"
              >
                {showAllTools ? "Show fewer" : `Show all (${tools.length})`}
              </button>
            )}
          </div>
          {tools.length === 0 ? (
            <div className="text-[11px] text-[#625f5a]">
              Tools populate once the Xiaozhi WebSocket peer completes MCP initialization &amp;{" "}
              <code className="font-mono">tools/list</code>.
            </div>
          ) : (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {visibleTools.map((t) => (
                <div
                  key={t.name}
                  className="rounded border border-[#2b2b33] bg-[#202027] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[#7d9bb5] truncate">{t.name}</span>
                    <span
                      className={`font-mono text-[10px] ${
                        t.capability === "read"
                          ? "text-[#8fbf9f]"
                          : t.capability === "mixed"
                            ? "text-[#d9b26a]"
                            : "text-[#d9a05b]"
                      }`}
                    >
                      {t.capability}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-[#2b2b33] bg-[#1a1a1f] p-4 space-y-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-[#e9e5dd]">
            <Terminal className="h-3.5 w-3.5 text-[#7d9bb5]" />
            Stdio Transport &amp; Diagnostics
          </div>
          <div className="rounded border border-[#2b2b33] bg-[#202027] px-2.5 py-1.5 font-mono text-[10px] text-[#94908a] break-all">
            $ {status?.diagnostics.childCommand ?? "alhacker mcp serve"}
          </div>
          <div className="max-h-28 overflow-y-auto rounded border border-[#2b2b33] bg-[#16161a] p-2 font-mono text-[10px] text-[#94908a] space-y-0.5">
            {(status?.diagnostics.lastStderrLines ?? []).length === 0 ? (
              <div className="text-[#625f5a]">No stderr diagnostic lines recorded.</div>
            ) : (
              status?.diagnostics.lastStderrLines.map((line, i) => (
                <div key={`${i}-${line.slice(0, 12)}`}>{line}</div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
