import { CheckCheck, Cpu, KeyRound, Plus, RefreshCw, Search, ShieldAlert, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import type {
  EngineChoice,
  StudioApprovalItem,
  StudioMcpStatus,
  StudioNotificationItem,
  StudioProject,
  StudioSettings,
  StudioTaskRecord,
} from "../../../shared/types.ts";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { XiaozhiConnection } from "../components/XiaozhiConnection.tsx";
import { apiFetch } from "../services/api.ts";

export function NotificationsPage({
  notifications,
  onMarkAllRead,
}: {
  notifications: StudioNotificationItem[];
  onMarkAllRead: () => Promise<void>;
}) {
  return (
    <div className="space-y-4 p-6 overflow-y-auto h-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-[#e9e5dd]">Notifications</h1>
          <p className="text-xs text-[#94908a]">
            Real persistent harness automation notifications and local Studio state updates.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onMarkAllRead()}
          className="inline-flex items-center gap-1.5 rounded border border-[#2b2b33] bg-[#202027] px-3 py-1.5 text-xs text-[#e9e5dd] hover:border-[#d9a05b]/50"
        >
          <CheckCheck className="h-3.5 w-3.5 text-[#8fbf9f]" /> Mark All Read
        </button>
      </div>

      <div className="space-y-2">
        {notifications.length === 0 ? (
          <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-6 text-center text-xs text-[#94908a]">
            No notifications recorded yet.
          </div>
        ) : (
          notifications.map((n) => (
            <div
              key={n.id}
              className={`rounded-lg border p-3.5 ${
                n.read ? "border-[#2b2b33] bg-[#202027]/50" : "border-[#d9a05b]/40 bg-[#202027]"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <StatusBadge status={n.outcome} />
                  <span className="rounded border border-[#2b2b33] px-1.5 py-0.5 font-mono text-[10px] text-[#7d9bb5]">
                    {n.source === "harness" ? "Persistent Harness" : "Local UI"}
                  </span>
                  {n.name && <span className="font-medium text-[#e9e5dd]">{n.name}</span>}
                </div>
                <span className="font-mono text-[11px] text-[#94908a]">{n.createdAt}</span>
              </div>
              <div className="mt-1.5 text-xs text-[#e9e5dd]">
                {n.message ?? `Automation run ${n.runId ?? ""} (${n.outcome}) in project ${n.project ?? ""}`}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function MemoryPage({ selectedProjectId }: { selectedProjectId?: string }) {
  const [memories, setMemories] = useState<Array<{ id: string; title: string; content: string; createdAt: string }>>([]);
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = async (q = query) => {
    setError(null);
    const res = await apiFetch<{ memories?: typeof memories; error?: string }>(
      `/api/memory${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`,
    );
    if (res.error) setError(res.error);
    setMemories(res.memories ?? []);
  };

  useEffect(() => {
    void load("");
  }, [selectedProjectId]);

  const handleSave = async () => {
    if (!title.trim() || !content.trim()) return;
    setError(null);
    try {
      await apiFetch("/api/memory", {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), content: content.trim() }),
      });
      setTitle("");
      setContent("");
      await load("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-5 p-6 overflow-y-auto h-full">
      <div>
        <h1 className="text-lg font-semibold text-[#e9e5dd]">Persistent Memory</h1>
        <p className="text-xs text-[#94908a]">
          Project-scoped memory stored in ALHACKER Harness ({selectedProjectId ? `project: ${selectedProjectId}` : "select a project first"}).
        </p>
      </div>

      {error && (
        <div className="rounded border border-[#d97a7a]/40 bg-[#d97a7a]/10 px-3 py-2 text-xs text-[#d97a7a]">
          {error}
        </div>
      )}

      <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-4 space-y-2.5 text-xs">
        <div className="font-semibold text-[#e9e5dd]">Remember Decision or Note</div>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Memory title (e.g. API versioning policy)"
          className="w-full rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-1.5 text-[#e9e5dd]"
        />
        <textarea
          rows={2}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Content to remember for this project…"
          className="w-full rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-1.5 text-[#e9e5dd]"
        />
        <button
          type="button"
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1 rounded bg-[#d9a05b] px-3 py-1.5 font-medium text-[#1a1a1f]"
        >
          <Plus className="h-3.5 w-3.5" /> Store Memory
        </button>
      </div>

      <div className="flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search memories…"
          className="flex-1 rounded border border-[#2b2b33] bg-[#202027] px-3 py-1.5 text-xs text-[#e9e5dd]"
        />
        <button
          type="button"
          onClick={() => void load(query)}
          className="inline-flex items-center gap-1 rounded border border-[#2b2b33] bg-[#202027] px-3 py-1.5 text-xs text-[#e9e5dd]"
        >
          <Search className="h-3.5 w-3.5" /> Search
        </button>
      </div>

      <div className="space-y-2">
        {memories.map((m) => (
          <div key={m.id} className="rounded-lg border border-[#2b2b33] bg-[#202027] p-3.5 text-xs">
            <div className="flex justify-between">
              <span className="font-semibold text-[#d9a05b]">{m.title}</span>
              <span className="font-mono text-[11px] text-[#94908a]">{m.createdAt}</span>
            </div>
            <p className="mt-1 text-[#e9e5dd] whitespace-pre-wrap">{m.content}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AgentsPage() {
  const [data, setData] = useState<{
    alhacker?: {
      name: string;
      available: boolean;
      daemonRunning: boolean;
      mcpConnected: boolean;
      profiles: string[];
      provider: string;
      model: string;
      schemaVersion: number | null;
      isolationMode: string | null;
      activeTasks: number;
      capabilities: string[];
    };
    smartAgent?: {
      name: string;
      available: boolean;
      version: string | null;
      binPath: string | null;
      error: string | null;
      activeJobs: number;
      capabilities: string[];
    };
  }>({});

  useEffect(() => {
    void apiFetch<typeof data>("/api/agents").then(setData).catch(() => {});
  }, []);

  return (
    <div className="space-y-4 p-6 overflow-y-auto h-full">
      <div>
        <h1 className="text-lg font-semibold text-[#e9e5dd]">Execution Agents</h1>
        <p className="text-xs text-[#94908a]">Primary ALHACKER HARNESS runtime with the optional Smart Agent coding specialist.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#e9e5dd]">
              <span className="text-[#d9a05b]">✻</span>
              <span>{data.alhacker?.name ?? "ALHACKER Harness"}</span>
            </div>
            <StatusBadge status={data.alhacker?.mcpConnected ? "connected" : "offline"} />
          </div>
          <div className="space-y-1 text-[#94908a]">
            <div>Provider / Model: <span className="font-mono text-[#e9e5dd]">{data.alhacker?.provider} / {data.alhacker?.model}</span></div>
            <div>Profiles: <span className="font-mono text-[#7d9bb5]">{data.alhacker?.profiles.join(", ")}</span></div>
            <div>Active tasks: <span className="font-mono text-[#e9e5dd]">{data.alhacker?.activeTasks ?? 0}</span></div>
            {data.alhacker?.isolationMode && (
              <div className="text-[11px] text-[#625f5a]">{data.alhacker.isolationMode}</div>
            )}
          </div>
          <ul className="space-y-1 border-t border-[#2b2b33] pt-2.5 text-[#e9e5dd]">
            {(data.alhacker?.capabilities ?? []).map((cap) => (
              <li key={cap}>• {cap}</li>
            ))}
          </ul>
        </div>

        <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#e9e5dd]">
              <Cpu className="h-4 w-4 text-[#7d9bb5]" />
              <span>{data.smartAgent?.name ?? "Smart Agent"}</span>
            </div>
            <StatusBadge status={data.smartAgent?.available ? "active" : "unavailable"} />
          </div>
          <div className="space-y-1 text-[#94908a]">
            <div>Installed version: <span className="font-mono text-[#e9e5dd]">{data.smartAgent?.version ?? "not detected"}</span></div>
            <div>Binary: <span className="font-mono text-[#7d9bb5]">{data.smartAgent?.binPath ?? "-"}</span></div>
            <div>Active delegated jobs: <span className="font-mono text-[#e9e5dd]">{data.smartAgent?.activeJobs ?? 0}</span></div>
            {data.smartAgent?.error && <div className="text-[#d97a7a]">{data.smartAgent.error}</div>}
          </div>
          <ul className="space-y-1 border-t border-[#2b2b33] pt-2.5 text-[#e9e5dd]">
            {(data.smartAgent?.capabilities ?? []).map((cap) => (
              <li key={cap}>• {cap}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

export function SkillsToolsPage() {
  const [data, setData] = useState<{
    skills: Array<{ id: string; name: string; status: string; trusted: boolean; description: string }>;
    mcpTools: Array<{ name: string; description: string }>;
    customCommands: Array<{ name: string; description: string }>;
  }>({ skills: [], mcpTools: [], customCommands: [] });

  useEffect(() => {
    void apiFetch<typeof data>("/api/skills").then(setData).catch(() => {});
  }, []);

  return (
    <div className="space-y-6 p-6 overflow-y-auto h-full">
      <div>
        <h1 className="text-lg font-semibold text-[#e9e5dd]">Skills & Discovered Tools</h1>
        <p className="text-xs text-[#94908a]">
          Discovered live from harness MCP tools/list and runtime CLI (`alhacker skills list`).
        </p>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-[#e9e5dd]">Daemon MCP Tools ({data.mcpTools.length})</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {data.mcpTools.map((t) => (
            <div key={t.name} className="rounded border border-[#2b2b33] bg-[#202027] p-3 text-xs">
              <div className="flex items-center gap-1.5 font-mono text-[#7d9bb5]">
                <Wrench className="h-3.5 w-3.5 text-[#d9a05b]" /> {t.name}
              </div>
              <div className="mt-1 text-[#94908a]">{t.description}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-[#e9e5dd]">Harness Skills ({data.skills.length})</h2>
        <div className="space-y-2">
          {data.skills.map((s) => (
            <div key={s.id} className="rounded border border-[#2b2b33] bg-[#202027] p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono font-medium text-[#e9e5dd]">{s.id}</span>
                <StatusBadge status={s.status} />
              </div>
              <div className="mt-1 text-[#94908a]">{s.description}</div>
            </div>
          ))}
        </div>
        <div className="text-[11px] text-[#625f5a]">
          Manage skills in terminal via <code className="font-mono text-[#7d9bb5]">alhacker skills enable|disable|install</code>.
        </div>
      </section>
    </div>
  );
}

export function McpPage() {
  const [status, setStatus] = useState<StudioMcpStatus | null>(null);

  const load = async () => {
    const res = await apiFetch<StudioMcpStatus>("/api/mcp");
    setStatus(res);
  };

  useEffect(() => {
    void load();
  }, []);

  const reconnect = async () => {
    const res = await apiFetch<StudioMcpStatus>("/api/mcp/reconnect", { method: "POST", body: "{}" });
    setStatus(res);
  };

  return (
    <div className="space-y-5 p-6 overflow-y-auto h-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-[#e9e5dd]">MCP Integration</h1>
          <p className="text-xs text-[#94908a]">
            Studio backend MCP client connection to ALHACKER daemon (credentials stay server-side).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void reconnect()}
          className="inline-flex items-center gap-1 rounded border border-[#2b2b33] bg-[#202027] px-3 py-1.5 text-xs text-[#e9e5dd] hover:border-[#d9a05b]"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Reconnect MCP
        </button>
      </div>

      {status && (
        <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-4 space-y-2 text-xs">
          <div className="flex items-center gap-2">
            <StatusBadge status={status.connected ? "connected" : "disconnected"} />
            <span className="font-mono text-[#7d9bb5]">{status.url}</span>
            <span className="text-[#94908a]">client: {status.clientId}</span>
          </div>
          {status.error && <div className="text-[#d97a7a]">{status.error}</div>}
          <div className="text-[#94908a]">Discovered MCP tools: {status.tools.length}</div>
          {status.externalServersRaw && (
            <div className="mt-2 rounded border border-[#2b2b33] bg-[#1a1a1f] p-2.5 font-mono text-[11px] text-[#94908a] whitespace-pre-wrap">
              Local CLI External MCP Configs:{"\n"}
              {status.externalServersRaw}
            </div>
          )}
        </div>
      )}

      <XiaozhiConnection />
    </div>
  );
}

export function ApprovalsPage({
  approvals,
  onDecide,
  onRefresh,
}: {
  approvals: StudioApprovalItem[];
  onDecide: (id: string, allow: boolean) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const [confirmItem, setConfirmItem] = useState<{ item: StudioApprovalItem; allow: boolean } | null>(null);

  return (
    <div className="space-y-4 p-6 overflow-y-auto h-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-[#e9e5dd]">Pending Approvals</h1>
          <p className="text-xs text-[#94908a]">
            Sensitive operations pause until explicitly confirmed by a human operator (one operation per approval).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onRefresh()}
          className="inline-flex items-center gap-1 rounded border border-[#2b2b33] bg-[#202027] px-2.5 py-1.5 text-xs text-[#e9e5dd]"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {approvals.length === 0 ? (
        <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-6 text-center text-xs text-[#94908a]">
          No operations awaiting human approval.
        </div>
      ) : (
        approvals.map((a) => (
          <div key={a.approvalId} className="rounded-lg border border-[#d9b26a]/40 bg-[#202027] p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-[#d9b26a]">
                <ShieldAlert className="h-4 w-4" />
                <span>{a.toolName ?? a.operation ?? "Operation"}</span>
                <span className="font-mono text-[#7d9bb5]">{a.approvalId}</span>
              </div>
              <span className="font-mono text-[11px] text-[#94908a]">task: {a.taskId}</span>
            </div>
            {a.target && <div className="font-mono text-[#e9e5dd]">Target: {a.target}</div>}
            {a.reason && <div className="text-[#94908a]">Reason: {a.reason}</div>}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmItem({ item: a, allow: true })}
                className="rounded border border-[#8fbf9f]/40 bg-[#8fbf9f]/15 px-3 py-1 font-medium text-[#8fbf9f]"
              >
                Approve Once
              </button>
              <button
                type="button"
                onClick={() => setConfirmItem({ item: a, allow: false })}
                className="rounded border border-[#d97a7a]/40 bg-[#d97a7a]/15 px-3 py-1 font-medium text-[#d97a7a]"
              >
                Deny
              </button>
              <span className="font-mono text-[11px] text-[#625f5a]">
                alhacker approvals allow {a.approvalId}
              </span>
            </div>
          </div>
        ))
      )}

      {confirmItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#2b2b33] bg-[#202027] p-5">
            <h3 className="text-sm font-semibold text-[#e9e5dd]">
              Human Operator Confirmation
            </h3>
            <p className="mt-2 text-xs text-[#94908a]">
              Confirm {confirmItem.allow ? "ALLOW ONCE" : "DENY"} for{" "}
              <span className="font-mono text-[#7d9bb5]">{confirmItem.item.approvalId}</span>?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmItem(null)}
                className="rounded border border-[#2b2b33] px-3 py-1.5 text-xs text-[#94908a]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const chosen = confirmItem;
                  setConfirmItem(null);
                  void onDecide(chosen.item.approvalId, chosen.allow);
                }}
                className={`rounded px-3 py-1.5 text-xs font-medium ${
                  confirmItem.allow ? "bg-[#8fbf9f] text-[#1a1a1f]" : "bg-[#d97a7a] text-[#1a1a1f]"
                }`}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function UsagePage() {
  const [usage, setUsage] = useState<{
    alhacker: {
      tasks: number;
      totalTokens: number;
      localInputTokens: number | null;
      localOutputTokens: number | null;
      modelSteps: number;
    };
    smartAgent: {
      jobs: number;
      input: number;
      output: number;
      reasoning: number;
      cacheRead: number;
      costUsd: number;
    };
    totalElapsedMs: number;
    tasks: StudioTaskRecord[];
  } | null>(null);

  useEffect(() => {
    void apiFetch<NonNullable<typeof usage>>("/api/usage").then(setUsage).catch(() => {});
  }, []);

  return (
    <div className="space-y-5 p-6 overflow-y-auto h-full">
      <div>
        <h1 className="text-lg font-semibold text-[#e9e5dd]">Usage & Telemetry</h1>
        <p className="text-xs text-[#94908a]">Measured execution metrics separated by engine (no fabricated estimates).</p>
      </div>

      {usage && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-4 space-y-1.5 text-xs">
            <div className="font-semibold text-[#d9a05b]">✻ ALHACKER Native</div>
            <div>Tasks recorded: <span className="font-mono text-[#e9e5dd]">{usage.alhacker.tasks}</span></div>
            <div>Model steps: <span className="font-mono text-[#e9e5dd]">{usage.alhacker.modelSteps}</span></div>
            <div>Total tokens: <span className="font-mono text-[#e9e5dd]">{usage.alhacker.totalTokens}</span></div>
          </div>

          <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-4 space-y-1.5 text-xs">
            <div className="font-semibold text-[#7d9bb5]">Smart Agent</div>
            <div>Delegated jobs: <span className="font-mono text-[#e9e5dd]">{usage.smartAgent.jobs}</span></div>
            <div>Input / Output: <span className="font-mono text-[#e9e5dd]">{usage.smartAgent.input} / {usage.smartAgent.output}</span></div>
            <div>Cached Read / Reasoning: <span className="font-mono text-[#e9e5dd]">{usage.smartAgent.cacheRead} / {usage.smartAgent.reasoning}</span></div>
            <div>Reported cost USD: <span className="font-mono text-[#e9e5dd]">{usage.smartAgent.costUsd.toFixed(6)}</span></div>
          </div>
        </div>
      )}
    </div>
  );
}

export function SettingsPage({
  settings,
  onSave,
}: {
  settings: StudioSettings;
  onSave: (patch: Partial<StudioSettings>) => Promise<void>;
}) {
  const [mcpUrl, setMcpUrl] = useState(settings.mcpUrl);
  const [defaultEngine, setDefaultEngine] = useState<EngineChoice>(settings.defaultEngine);
  const [allowWrites, setAllowWrites] = useState(settings.allowOpenCodeWritesInDemoWorkspaces);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setMcpUrl(settings.mcpUrl);
    setDefaultEngine(settings.defaultEngine);
    setAllowWrites(settings.allowOpenCodeWritesInDemoWorkspaces);
  }, [settings]);

  const handleSave = async () => {
    await onSave({
      mcpUrl: mcpUrl.trim(),
      defaultEngine,
      allowOpenCodeWritesInDemoWorkspaces: allowWrites,
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  };

  return (
    <div className="space-y-4 p-6 overflow-y-auto h-full max-w-2xl">
      <div>
        <h1 className="text-lg font-semibold text-[#e9e5dd]">Settings</h1>
        <p className="text-xs text-[#94908a]">Studio backend preferences (harness credentials remain server-side).</p>
      </div>

      <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-4 space-y-3 text-xs">
        <label className="block space-y-1">
          <span className="text-[#94908a]">ALHACKER Daemon MCP URL</span>
          <input
            value={mcpUrl}
            onChange={(e) => setMcpUrl(e.target.value)}
            className="w-full rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-1.5 font-mono text-[#e9e5dd]"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[#94908a]">Default Execution Engine</span>
          <select
            value={defaultEngine}
            onChange={(e) => setDefaultEngine(e.target.value as EngineChoice)}
            className="w-full rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-1.5 text-[#e9e5dd]"
          >
            <option value="auto">Auto (Intelligent Router)</option>
            <option value="alhacker">ALHACKER Harness</option>
            <option value="opencode">Smart Agent</option>
          </select>
        </label>

        <label className="flex items-center gap-2 text-[#e9e5dd]">
          <input
            type="checkbox"
            checked={allowWrites}
            onChange={(e) => setAllowWrites(e.target.checked)}
            className="accent-[#d9a05b]"
          />
          <span>Allow Smart Agent workspace writes inside isolated demo workspaces (non-harness only)</span>
        </label>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded bg-[#d9a05b] px-4 py-1.5 font-medium text-[#1a1a1f]"
          >
            <KeyRound className="h-3.5 w-3.5" /> Save Settings
          </button>
          {saved && <span className="text-[#8fbf9f]">Saved cleanly.</span>}
        </div>
      </div>
    </div>
  );
}
