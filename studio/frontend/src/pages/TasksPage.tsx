import { RefreshCw, Send, Square } from "lucide-react";
import { useState } from "react";
import type { StudioTaskRecord } from "../../../shared/types.ts";
import { MarkdownView } from "../components/MarkdownView.tsx";
import { EngineBadge, StatusBadge } from "../components/StatusBadge.tsx";
import { apiFetch } from "../services/api.ts";

export function TasksPage({
  tasks,
  onRefresh,
  onCancel,
}: {
  tasks: StudioTaskRecord[];
  onRefresh: () => Promise<void>;
  onCancel: (id: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<"all" | "alhacker" | "opencode" | "active" | "waiting_approval">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<StudioTaskRecord | null>(null);
  const [followUp, setFollowUp] = useState("");
  const [loadingDetail, setLoadingDetail] = useState(false);

  const filtered = tasks.filter((t) => {
    if (filter === "alhacker") return t.engine === "alhacker";
    if (filter === "opencode") return t.engine === "opencode";
    if (filter === "active") return ["queued", "running", "waiting_approval"].includes(t.status);
    if (filter === "waiting_approval") return t.status === "waiting_approval";
    return true;
  });

  const inspectTask = async (id: string) => {
    setSelectedId(id);
    setLoadingDetail(true);
    try {
      const res = await apiFetch<{ task: StudioTaskRecord }>(`/api/tasks/${encodeURIComponent(id)}`);
      setDetail(res.task);
    } catch {
      setDetail(tasks.find((t) => t.id === id) ?? null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleContinue = async () => {
    if (!selectedId || !followUp.trim()) return;
    await apiFetch(`/api/tasks/${encodeURIComponent(selectedId)}/continue`, {
      method: "POST",
      body: JSON.stringify({ objective: followUp.trim() }),
    });
    setFollowUp("");
    await onRefresh();
    await inspectTask(selectedId);
  };

  const inspected = detail ?? (selectedId ? tasks.find((t) => t.id === selectedId) : null);

  return (
    <div className="flex h-full flex-col gap-4 p-6 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#e9e5dd]">Tasks</h1>
          <p className="text-xs text-[#94908a]">
            Unified queue across ALHACKER daemon tasks, local runs, and isolated Smart Agent jobs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-[#2b2b33] bg-[#202027] p-0.5 text-xs">
            {(["all", "alhacker", "opencode", "active", "waiting_approval"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`rounded px-2.5 py-1 capitalize ${
                  filter === f ? "bg-[#d9a05b]/20 text-[#d9a05b]" : "text-[#94908a] hover:text-[#e9e5dd]"
                }`}
              >
                {f === "opencode" ? "Smart Agent" : f.replace("_", " ")}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1 rounded border border-[#2b2b33] bg-[#202027] px-2.5 py-1.5 text-xs text-[#e9e5dd] hover:border-[#d9a05b]/50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-2 lg:col-span-7">
          {filtered.length === 0 ? (
            <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-6 text-center text-xs text-[#94908a]">
              No matching tasks found. Submit a task from Assistant.
            </div>
          ) : (
            filtered.map((t) => {
              const active = ["queued", "running", "waiting_approval"].includes(t.status);
              return (
                <div
                  key={t.id}
                  onClick={() => void inspectTask(t.id)}
                  className={`cursor-pointer rounded-lg border p-3.5 transition ${
                    selectedId === t.id
                      ? "border-[#d9a05b]/60 bg-[#202027]"
                      : "border-[#2b2b33] bg-[#202027]/70 hover:border-[#3d3d48]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <EngineBadge engine={t.engine} />
                      <StatusBadge status={t.status} />
                      <span className="font-mono text-[11px] text-[#7d9bb5]">{t.id}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[#94908a]">
                      {typeof t.tokensUsed === "number" && <span className="font-mono">{t.tokensUsed} tok</span>}
                      {active && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onCancel(t.id);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[#d97a7a]/40 px-2 py-0.5 text-[#d97a7a] hover:bg-[#d97a7a]/15"
                        >
                          <Square className="h-2.5 w-2.5" /> Cancel
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 line-clamp-2 text-xs text-[#e9e5dd]">{t.objective || "(Continued task)"}</div>
                  {t.currentActivity && (
                    <div className="mt-1 font-mono text-[11px] text-[#94908a]">{t.currentActivity}</div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-5">
          {inspected ? (
            <div className="sticky top-0 space-y-3 rounded-lg border border-[#2b2b33] bg-[#202027] p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-[#7d9bb5]">{inspected.id}</span>
                <StatusBadge status={inspected.status} />
              </div>
              {loadingDetail && <div className="text-xs text-[#94908a]">Loading full task record…</div>}
              <div className="space-y-1 text-xs text-[#94908a]">
                <div>
                  Engine:{" "}
                  <span className="text-[#e9e5dd]">
                    {inspected.source === "opencode"
                      ? "Smart Agent"
                      : inspected.source === "alhacker-local"
                        ? "ALHACKER Local"
                        : inspected.source === "alhacker-mcp"
                          ? "ALHACKER Daemon"
                          : inspected.source}
                  </span>
                </div>
                {inspected.workspacePath && (
                  <div className="font-mono text-[11px] text-[#7d9bb5]">WS: {inspected.workspacePath}</div>
                )}
                {inspected.updatedAt && <div>Updated: {inspected.updatedAt}</div>}
                {typeof inspected.elapsedMs === "number" && (
                  <div>Elapsed: {(inspected.elapsedMs / 1000).toFixed(1)}s</div>
                )}
              </div>

              {inspected.events && inspected.events.length > 0 && (
                <div className="max-h-40 overflow-y-auto rounded border border-[#2b2b33] bg-[#1a1a1f] p-2.5 font-mono text-[11px] text-[#94908a]">
                  {inspected.events.map((ev) => (
                    <div key={ev.seq}>
                      [{ev.kind}] {ev.detail}
                    </div>
                  ))}
                </div>
              )}

              {inspected.error && (
                <div className="rounded border border-[#d97a7a]/40 bg-[#d97a7a]/10 p-2.5 text-xs text-[#d97a7a]">
                  {inspected.error}
                </div>
              )}

              {inspected.result?.summary && (
                <div className="rounded border border-[#2b2b33] bg-[#1a1a1f] p-3">
                  <MarkdownView content={inspected.result.summary} />
                </div>
              )}

              {inspected.result?.changedFiles && inspected.result.changedFiles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {inspected.result.changedFiles.map((f) => (
                    <span
                      key={f}
                      className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2 py-0.5 font-mono text-[11px] text-[#7d9bb5]"
                    >
                      {f}
                    </span>
                  ))}
                </div>
              )}

              {["completed", "partially_completed", "failed", "cancelled", "interrupted"].includes(inspected.status) &&
                inspected.source !== "alhacker-local" && (
                  <div className="flex items-center gap-2 pt-2">
                    <input
                      value={followUp}
                      onChange={(e) => setFollowUp(e.target.value)}
                      placeholder="Continue task with follow-up…"
                      className="flex-1 rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-xs text-[#e9e5dd] focus:border-[#d9a05b] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleContinue()}
                      disabled={!followUp.trim()}
                      className="inline-flex items-center gap-1 rounded bg-[#d9a05b] px-2.5 py-1.5 text-xs font-medium text-[#1a1a1f] disabled:opacity-40"
                    >
                      <Send className="h-3 w-3" /> Continue
                    </button>
                  </div>
                )}
            </div>
          ) : (
            <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-6 text-center text-xs text-[#94908a]">
              Select any task to inspect progress, events, artifacts, or continue its session.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
