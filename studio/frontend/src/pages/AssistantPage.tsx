import {
  Check,
  Copy,
  FolderGit2,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type {
  EngineChoice,
  RouteDecision,
  StudioApprovalItem,
  StudioConversation,
  StudioMessage,
  StudioProject,
  StudioTaskRecord,
} from "../../../shared/types.ts";
import { MarkdownView } from "../components/MarkdownView.tsx";
import { EngineBadge, StatusBadge } from "../components/StatusBadge.tsx";
import { apiFetch } from "../services/api.ts";

const SUGGESTIONS = [
  "Tell me about my computer.",
  "Create a folder called ALHACKER-Demo.",
  "Analyze my project",
  "Find and fix the bug in this Python program.",
  "Build a small task management application.",
  "Remember a project decision",
  "Every 1 minute, inspect the demo project",
  "Every morning at 9 AM, review my project.",
];

export function AssistantPage(props: {
  conversations: StudioConversation[];
  activeConversationId?: string;
  messages: StudioMessage[];
  tasks: StudioTaskRecord[];
  approvals: StudioApprovalItem[];
  harnessProjects: StudioProject[];
  demoWorkspaces: StudioProject[];
  selectedProjectId?: string;
  selectedWorkspacePath?: string;
  defaultEngine: EngineChoice;
  onSelectConversation: (id?: string) => void;
  onSelectProject: (id: string) => void;
  onSelectWorkspacePath: (path: string) => void;
  onConversationUpdated: (conversationId: string) => Promise<void>;
  onDecideApproval: (approvalId: string, allow: boolean) => Promise<void>;
  onCancelTask: (taskId: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [engine, setEngine] = useState<EngineChoice>(props.defaultEngine);
  const [routePreview, setRoutePreview] = useState<RouteDecision | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmApproval, setConfirmApproval] = useState<{ item: StudioApprovalItem; allow: boolean } | null>(
    null,
  );
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEngine(props.defaultEngine);
  }, [props.defaultEngine]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [props.messages.length]);

  useEffect(() => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setRoutePreview(null);
      return;
    }
    const timer = setTimeout(() => {
      void apiFetch<{ decision: RouteDecision }>("/api/route/preview", {
        method: "POST",
        body: JSON.stringify({
          objective: trimmed,
          engine,
          projectId: props.selectedProjectId,
          workspacePath: props.selectedWorkspacePath,
        }),
      })
        .then((res) => setRoutePreview(res.decision))
        .catch(() => {});
    }, 180);
    return () => clearTimeout(timer);
  }, [draft, engine, props.selectedProjectId, props.selectedWorkspacePath]);

  const handleSubmit = async (promptOverride?: string) => {
    const text = (promptOverride ?? draft).trim();
    if (!text || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ conversationId: string }>("/api/assistant/submit", {
        method: "POST",
        body: JSON.stringify({
          conversationId: props.activeConversationId,
          objective: text,
          engine,
          projectId: props.selectedProjectId,
          workspacePath: props.selectedWorkspacePath,
        }),
      });
      if (!promptOverride) setDraft("");
      setRoutePreview(null);
      await props.onConversationUpdated(res.conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="flex h-full flex-col">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2b2b33] bg-[#1a1a1f] px-5 py-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => props.onSelectConversation(undefined)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2b2b33] bg-[#202027] px-2.5 py-1.5 text-xs font-medium text-[#e9e5dd] hover:border-[#d9a05b]/50"
          >
            <Plus className="h-3.5 w-3.5 text-[#d9a05b]" />
            <span>New chat</span>
          </button>

          <select
            aria-label="Conversation history"
            value={props.activeConversationId ?? ""}
            onChange={(e) => props.onSelectConversation(e.target.value || undefined)}
            className="max-w-[220px] rounded-md border border-[#2b2b33] bg-[#202027] px-2.5 py-1.5 text-xs text-[#e9e5dd] focus:border-[#d9a05b] focus:outline-none"
          >
            <option value="">Current / New session</option>
            {props.conversations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1.5 text-[#94908a]">
            <FolderGit2 className="h-3.5 w-3.5 text-[#7d9bb5]" />
            <span>Project:</span>
            <select
              aria-label="Harness Project"
              value={props.selectedProjectId ?? ""}
              onChange={(e) => e.target.value && props.onSelectProject(e.target.value)}
              className="rounded border border-[#2b2b33] bg-[#202027] px-2 py-1 text-xs text-[#e9e5dd] focus:border-[#d9a05b] focus:outline-none"
            >
              <option value="">(None / Select project)</option>
              {props.harnessProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.mode})
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-1.5 text-[#94908a]">
            <span>Demo WS:</span>
            <select
              aria-label="Delegation Workspace"
              value={props.selectedWorkspacePath ?? ""}
              onChange={(e) => props.onSelectWorkspacePath(e.target.value)}
              className="rounded border border-[#2b2b33] bg-[#202027] px-2 py-1 font-mono text-[11px] text-[#7d9bb5] focus:border-[#d9a05b] focus:outline-none"
            >
              {props.demoWorkspaces.map((w) => (
                <option key={w.id} value={w.path}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {/* Main Conversation Stream */}
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-3xl space-y-6">
          {props.messages.length === 0 ? (
            <div className="py-10">
              <div className="mb-8 space-y-2">
                <div className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-[#e9e5dd]">
                  <span className="text-[#d9a05b]">✻</span>
                  <span>ALHACKER Studio</span>
                </div>
                <p className="text-sm text-[#94908a]">
                  Unified assistant workspace connected to ALHACKER Harness and the Smart Agent coding specialist.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wider text-[#625f5a]">
                  Suggested tasks
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setDraft(item)}
                      className="flex items-center justify-between rounded-lg border border-[#2b2b33] bg-[#202027] px-3.5 py-2.5 text-left text-xs text-[#e9e5dd] transition hover:border-[#d9a05b]/50 hover:bg-[#25252d]"
                    >
                      <span>{item}</span>
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#94908a]" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            props.messages.map((msg) => {
              const liveTask = msg.taskId ? props.tasks.find((t) => t.id === msg.taskId) : undefined;
              const status = liveTask?.status ?? msg.status;
              const pendingApproval = msg.taskId
                ? props.approvals.find((a) => a.taskId === msg.taskId)
                : undefined;
              const active = status === "queued" || status === "running" || status === "waiting_approval";

              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="space-y-1">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-[#94908a]">
                      You
                    </div>
                    <div className="rounded-lg border border-[#2b2b33] bg-[#202027] px-4 py-3 text-sm text-[#e9e5dd] whitespace-pre-wrap">
                      {msg.text}
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="space-y-2 border-l-2 border-[#2b2b33] pl-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[#e9e5dd]">
                        {msg.engine === "opencode" ? "✻ Smart Agent" : "✻ ALHACKER"}
                      </span>
                      {msg.engine && <EngineBadge engine={msg.engine} />}
                      {status && <StatusBadge status={status} />}
                      {msg.taskId && (
                        <span className="rounded bg-[#202027] px-1.5 py-0.5 font-mono text-[11px] text-[#7d9bb5]">
                          {msg.taskId}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {active && msg.taskId && (
                        <button
                          type="button"
                          onClick={() => void props.onCancelTask(msg.taskId!)}
                          className="inline-flex items-center gap-1 rounded border border-[#d97a7a]/40 bg-[#d97a7a]/10 px-2 py-0.5 text-[11px] text-[#d97a7a] hover:bg-[#d97a7a]/20"
                        >
                          <Square className="h-3 w-3" />
                          <span>Cancel</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.text)}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[#94908a] hover:bg-[#202027] hover:text-[#e9e5dd]"
                      >
                        {copiedId === msg.id ? (
                          <Check className="h-3 w-3 text-[#8fbf9f]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedId === msg.id ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  </div>

                  {msg.metadata?.route && (
                    <div className="text-[11px] text-[#94908a]">{msg.metadata.route.reason}</div>
                  )}

                  {liveTask?.currentActivity && active && (
                    <div className="rounded border border-[#2b2b33] bg-[#202027] px-3 py-1.5 font-mono text-xs text-[#d9b26a]">
                      ▸ {liveTask.currentActivity}
                    </div>
                  )}

                  {pendingApproval && (
                    <div className="rounded-lg border border-[#d9b26a]/40 bg-[#202027] p-3.5">
                      <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-[#d9b26a]">
                        <ShieldAlert className="h-4 w-4" />
                        <span>Human Approval Required · {pendingApproval.toolName ?? pendingApproval.operation}</span>
                      </div>
                      <div className="space-y-1 font-mono text-xs text-[#e9e5dd]">
                        {pendingApproval.target && <div>Target: {pendingApproval.target}</div>}
                        {pendingApproval.reason && (
                          <div className="font-sans text-[#94908a]">{pendingApproval.reason}</div>
                        )}
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmApproval({ item: pendingApproval, allow: true })}
                          className="rounded border border-[#8fbf9f]/40 bg-[#8fbf9f]/15 px-3 py-1 text-xs font-medium text-[#8fbf9f] hover:bg-[#8fbf9f]/25"
                        >
                          Approve Once
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmApproval({ item: pendingApproval, allow: false })}
                          className="rounded border border-[#d97a7a]/40 bg-[#d97a7a]/15 px-3 py-1 text-xs font-medium text-[#d97a7a] hover:bg-[#d97a7a]/25"
                        >
                          Deny
                        </button>
                        <span className="font-mono text-[11px] text-[#625f5a]">
                          CLI: alhacker approvals allow {pendingApproval.approvalId}
                        </span>
                      </div>
                    </div>
                  )}

                  <MarkdownView content={msg.text} />

                  {(msg.metadata?.changedFiles?.length ||
                    liveTask?.result?.changedFiles?.length ||
                    msg.metadata?.tokens ||
                    liveTask?.tokensUsed) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-[#94908a]">
                      {(liveTask?.result?.changedFiles ?? msg.metadata?.changedFiles ?? []).map((f) => (
                        <span
                          key={f}
                          className="rounded border border-[#2b2b33] bg-[#202027] px-2 py-0.5 font-mono text-[#7d9bb5]"
                        >
                          {f}
                        </span>
                      ))}
                      {(liveTask?.tokensUsed || msg.metadata?.tokens) && (
                        <span className="font-mono text-[#94908a]">
                          tokens:{" "}
                          {liveTask?.tokensUsed ??
                            (msg.metadata?.tokens
                              ? msg.metadata.tokens.input + msg.metadata.tokens.output
                              : 0)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>
      </div>

      {/* Explicit Human Approval Modal */}
      {confirmApproval && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#2b2b33] bg-[#202027] p-5 shadow-2xl">
            <h3 className="text-sm font-semibold text-[#e9e5dd]">
              Confirm {confirmApproval.allow ? "Approval" : "Denial"}
            </h3>
            <p className="mt-2 text-xs text-[#94908a]">
              Authorizing operation via the local operator interface for{" "}
              <span className="font-mono text-[#7d9bb5]">{confirmApproval.item.approvalId}</span>:
            </p>
            <div className="mt-2 rounded border border-[#2b2b33] bg-[#1a1a1f] p-2.5 font-mono text-xs text-[#e9e5dd]">
              {confirmApproval.item.toolName} {confirmApproval.item.target}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmApproval(null)}
                className="rounded border border-[#2b2b33] px-3 py-1.5 text-xs text-[#94908a] hover:text-[#e9e5dd]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const current = confirmApproval;
                  setConfirmApproval(null);
                  void props.onDecideApproval(current.item.approvalId, current.allow);
                }}
                className={`rounded px-3 py-1.5 text-xs font-medium ${
                  confirmApproval.allow
                    ? "bg-[#8fbf9f] text-[#1a1a1f]"
                    : "bg-[#d97a7a] text-[#1a1a1f]"
                }`}
              >
                Confirm {confirmApproval.allow ? "Approve Once" : "Deny"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Composer */}
      <footer className="border-t border-[#2b2b33] bg-[#1a1a1f] px-4 py-3 sm:px-8">
        <div className="mx-auto max-w-3xl space-y-2">
          {error && (
            <div className="rounded border border-[#d97a7a]/40 bg-[#d97a7a]/10 px-3 py-1.5 text-xs text-[#d97a7a]">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-md border border-[#2b2b33] bg-[#202027] p-0.5 text-xs">
              {(["auto", "alhacker", "opencode"] as const).map((choice) => (
                <button
                  key={choice}
                  type="button"
                  onClick={() => setEngine(choice)}
                  className={`rounded px-2.5 py-1 capitalize transition ${
                    engine === choice
                      ? "bg-[#d9a05b]/20 text-[#d9a05b] font-medium"
                      : "text-[#94908a] hover:text-[#e9e5dd]"
                  }`}
                >
                  {choice === "alhacker" ? "ALHACKER Native" : choice === "opencode" ? "Smart Agent" : "Auto"}
                </button>
              ))}
            </div>

            {routePreview && (
              <div className="flex items-center gap-2 text-xs text-[#94908a]">
                <span>Route →</span>
                <EngineBadge engine={routePreview.engine} />
                <span className="hidden truncate sm:inline max-w-md" title={routePreview.reason}>
                  {routePreview.reason}
                </span>
              </div>
            )}
          </div>

          {engine === "opencode" && routePreview && routePreview.engine !== "opencode" && (
            <div className="rounded border border-[#d9b26a]/40 bg-[#d9b26a]/10 px-3 py-1.5 text-xs text-[#d9b26a]">
              Smart Agent is reserved for coding work. This task will run on the local ALHACKER
              runtime with browser, MCP and system tools.
            </div>
          )}

          <div className="flex items-end gap-2 rounded-xl border border-[#2b2b33] bg-[#202027] px-3 py-2 focus-within:border-[#d9a05b]/60">
            <span className="pb-1.5 font-mono text-sm text-[#d9a05b]">❯</span>
            <textarea
              rows={2}
              value={draft}
              disabled={submitting}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder="Ask ALHACKER or delegate coding to Smart Agent… (Enter to submit, Shift+Enter for newline)"
              className="max-h-40 min-h-[40px] flex-1 resize-y bg-transparent py-1 text-sm text-[#e9e5dd] placeholder-[#625f5a] focus:outline-none disabled:opacity-60"
            />
            <button
              type="button"
              disabled={submitting || !draft.trim()}
              onClick={() => void handleSubmit()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#d9a05b] px-3 text-xs font-semibold text-[#1a1a1f] transition hover:bg-[#e3ac68] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{submitting ? "Sending" : "Send"}</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
