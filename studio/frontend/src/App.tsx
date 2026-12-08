import {
  Activity,
  Bell,
  Bot,
  Brain,
  CalendarClock,
  FolderGit2,
  ListChecks,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Settings,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  StudioApprovalItem,
  StudioAutomationItem,
  StudioConversation,
  StudioMessage,
  StudioNotificationItem,
  StudioProject,
  StudioSettings,
  StudioTaskRecord,
} from "../../shared/types.ts";
import { AssistantPage } from "./pages/AssistantPage.tsx";
import { AutomationPage } from "./pages/AutomationPage.tsx";
import {
  AgentsPage,
  ApprovalsPage,
  McpPage,
  MemoryPage,
  NotificationsPage,
  SettingsPage,
  SkillsToolsPage,
  UsagePage,
} from "./pages/OperationsPages.tsx";
import { ProjectsPage } from "./pages/ProjectsPage.tsx";
import { TasksPage } from "./pages/TasksPage.tsx";
import { apiFetch, setCsrfToken } from "./services/api.ts";

type NavId =
  | "assistant"
  | "tasks"
  | "projects"
  | "automation"
  | "notifications"
  | "memory"
  | "agents"
  | "skills"
  | "mcp"
  | "approvals"
  | "usage"
  | "settings";

const NAV_ITEMS: Array<{ id: NavId; label: string; icon: typeof MessageSquare; primary?: boolean }> = [
  { id: "assistant", label: "Assistant", icon: MessageSquare, primary: true },
  { id: "tasks", label: "Tasks", icon: ListChecks, primary: true },
  { id: "projects", label: "Projects", icon: FolderGit2, primary: true },
  { id: "automation", label: "Automation", icon: CalendarClock, primary: true },
  { id: "agents", label: "Agents", icon: Bot, primary: true },
  { id: "approvals", label: "Approvals", icon: ShieldCheck, primary: true },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "memory", label: "Memory", icon: Brain },
  { id: "skills", label: "Skills & Tools", icon: Wrench },
  { id: "mcp", label: "MCP", icon: Plug },
  { id: "usage", label: "Usage", icon: Activity },
  { id: "settings", label: "Settings", icon: Settings },
];

export function App() {
  const [authReady, setAuthReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  const [nav, setNav] = useState<NavId>("assistant");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [health, setHealth] = useState<{
    mcpConnected?: boolean;
    smartAgentAvailable?: boolean;
    xiaozhiState?: string;
    xiaozhiReady?: boolean;
  }>({});
  const [conversations, setConversations] = useState<StudioConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | undefined>();
  const [messages, setMessages] = useState<StudioMessage[]>([]);
  const [tasks, setTasks] = useState<StudioTaskRecord[]>([]);
  const [approvals, setApprovals] = useState<StudioApprovalItem[]>([]);
  const [harnessProjects, setHarnessProjects] = useState<StudioProject[]>([]);
  const [demoWorkspaces, setDemoWorkspaces] = useState<StudioProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | undefined>();
  const [selectedWorkspacePath, setSelectedWorkspacePath] = useState<string | undefined>();
  const [automations, setAutomations] = useState<StudioAutomationItem[]>([]);
  const [workflows, setWorkflows] = useState<Array<{ id: string; steps: string[] }>>([]);
  const [notifications, setNotifications] = useState<StudioNotificationItem[]>([]);
  const [settings, setSettings] = useState<StudioSettings>({
    mcpUrl: "http://127.0.0.1:7410/mcp",
    clientId: "studio",
    defaultEngine: "auto",
    compactMode: false,
    allowOpenCodeWritesInDemoWorkspaces: true,
  });

  const loginWithToken = async (tok: string) => {
    setAuthError(null);
    try {
      const res = await apiFetch<{ csrfToken: string }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ token: tok }),
      });
      setCsrfToken(res.csrfToken);
      setAuthenticated(true);
      setTokenInput("");
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : String(e));
      setAuthenticated(false);
    }
  };

  useEffect(() => {
    const bootAuth = async () => {
      const hashMatch = /^#token=(.+)$/.exec(window.location.hash);
      if (hashMatch?.[1]) {
        const tok = decodeURIComponent(hashMatch[1]);
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        await loginWithToken(tok);
        setAuthReady(true);
        return;
      }
      try {
        const sess = await apiFetch<{ authenticated: boolean; csrfToken?: string }>("/api/auth/session");
        if (sess.authenticated && sess.csrfToken) {
          setCsrfToken(sess.csrfToken);
          setAuthenticated(true);
        }
      } catch {
        setAuthenticated(false);
      }
      setAuthReady(true);
    };
    void bootAuth();
  }, []);

  const loadConversation = useCallback(async (id?: string) => {
    setActiveConvId(id);
    if (!id) {
      setMessages([]);
      return;
    }
    const res = await apiFetch<{ messages: StudioMessage[] }>(`/api/conversations/${encodeURIComponent(id)}`);
    setMessages(res.messages ?? []);
  }, []);

  const refreshInFlightRef = useRef(false);
  const refreshPendingRef = useRef(false);
  const activeConvIdRef = useRef<string | undefined>(undefined);
  activeConvIdRef.current = activeConvId;

  const refreshAll = useCallback(async () => {
    if (!authenticated) return;
    if (refreshInFlightRef.current) {
      refreshPendingRef.current = true;
      return;
    }
    refreshInFlightRef.current = true;
    try {
      const [h, convRes, taskRes, projRes, appRes, autoRes, noteRes, setRes] = await Promise.all([
        apiFetch<typeof health>("/api/health").catch(() => ({})),
        apiFetch<{ conversations: StudioConversation[] }>("/api/conversations").catch(() => ({
          conversations: [],
        })),
        apiFetch<{ tasks: StudioTaskRecord[] }>("/api/tasks").catch(() => ({ tasks: [] })),
        apiFetch<{
          harnessProjects: StudioProject[];
          demoWorkspaces: StudioProject[];
          selectedHarnessProject?: string;
        }>("/api/projects").catch(() => ({ harnessProjects: [], demoWorkspaces: [] })),
        apiFetch<{ approvals: StudioApprovalItem[] }>("/api/approvals").catch(() => ({
          approvals: [],
        })),
        apiFetch<{
          automations: StudioAutomationItem[];
          workflows: Array<{ id: string; steps: string[] }>;
        }>("/api/automations").catch(() => ({ automations: [], workflows: [] })),
        apiFetch<{ notifications: StudioNotificationItem[] }>("/api/notifications").catch(() => ({
          notifications: [],
        })),
        apiFetch<{ settings: StudioSettings }>("/api/settings").catch(() => ({
          settings: undefined,
        })),
      ]);

      setHealth(h);
      setConversations(convRes.conversations);
      setTasks(taskRes.tasks);
      setHarnessProjects(projRes.harnessProjects);
      setDemoWorkspaces(projRes.demoWorkspaces);
      setSelectedProjectId((prev) => {
        const ids = new Set(projRes.harnessProjects.map((project) => project.id));
        if (prev && ids.has(prev)) return prev;
        const preferred =
          "selectedHarnessProject" in projRes ? projRes.selectedHarnessProject : undefined;
        if (preferred && ids.has(preferred)) return preferred;
        return projRes.harnessProjects[0]?.id;
      });
      setSelectedWorkspacePath((prev) => {
        const paths = new Set(
          projRes.demoWorkspaces
            .map((workspace) => workspace.path)
            .filter((path): path is string => Boolean(path)),
        );
        if (prev && paths.has(prev)) return prev;
        return projRes.demoWorkspaces[0]?.path;
      });
      setApprovals(appRes.approvals);
      setAutomations(autoRes.automations);
      setWorkflows(autoRes.workflows);
      setNotifications(noteRes.notifications);
      if (setRes.settings) setSettings(setRes.settings);
    } finally {
      refreshInFlightRef.current = false;
      if (refreshPendingRef.current) {
        refreshPendingRef.current = false;
        setTimeout(() => {
          void refreshAll();
        }, 250);
      }
    }
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated) return;
    void refreshAll();
    const sse = new EventSource("/api/events");
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) return;
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void refreshAll();
        if (activeConvIdRef.current) {
          void loadConversation(activeConvIdRef.current);
        }
      }, 350);
    };
    const handleXiaozhi = () => {
      void apiFetch<typeof health>("/api/health")
        .then(setHealth)
        .catch(() => {});
    };
    sse.addEventListener("task.updated", scheduleRefresh);
    sse.addEventListener("conversation.updated", scheduleRefresh);
    sse.addEventListener("approval.resolved", scheduleRefresh);
    sse.addEventListener("xiaozhi.updated", handleXiaozhi);
    const poll = setInterval(() => {
      void refreshAll();
      if (activeConvIdRef.current) {
        void loadConversation(activeConvIdRef.current);
      }
    }, 10_000);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      sse.close();
      clearInterval(poll);
    };
  }, [authenticated, refreshAll, loadConversation]);

  if (!authReady) {
    return (
      <div className="flex h-full items-center justify-center bg-[#1a1a1f] text-xs text-[#94908a]">
        Initializing ALHACKER Studio…
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="flex h-full items-center justify-center bg-[#1a1a1f] p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loginWithToken(tokenInput);
          }}
          className="w-full max-w-md rounded-xl border border-[#2b2b33] bg-[#202027] p-6 space-y-4"
        >
          <div className="flex items-center gap-2 text-lg font-semibold text-[#e9e5dd]">
            <span className="text-[#d9a05b]">✻</span>
            <span>ALHACKER Studio</span>
          </div>
          <p className="text-xs text-[#94908a]">
            Enter the Studio local access token shown in your terminal startup output (or open the authenticated URL directly).
          </p>
          {authError && (
            <div className="rounded border border-[#d97a7a]/40 bg-[#d97a7a]/10 px-3 py-1.5 text-xs text-[#d97a7a]">
              {authError}
            </div>
          )}
          <input
            type="password"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="Studio local access token"
            className="w-full rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-2 font-mono text-xs text-[#e9e5dd] focus:border-[#d9a05b] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!tokenInput.trim()}
            className="w-full rounded bg-[#d9a05b] py-2 text-xs font-semibold text-[#1a1a1f] disabled:opacity-40"
          >
            Unlock Studio
          </button>
        </form>
      </div>
    );
  }

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="flex h-full bg-[#1a1a1f] text-[#e9e5dd]">
      {mobileNavOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
          className="fixed inset-0 z-30 bg-black/60 md:hidden"
        />
      )}
      {/* Sidebar */}
      <aside
        className={`${
          mobileNavOpen ? "fixed inset-y-0 left-0 z-40 flex md:static" : "hidden md:flex"
        } ${collapsed ? "w-16" : "w-56"} shrink-0 flex-col border-r border-[#2b2b33] bg-[#17171c] transition-all`}
      >
        <div className="flex h-12 items-center justify-between border-b border-[#2b2b33] px-3">
          {!collapsed && (
            <div className="flex items-center gap-2 text-sm font-semibold text-[#e9e5dd]">
              <span className="text-[#d9a05b]">✻</span>
              <span>Studio</span>
            </div>
          )}
          <button
            type="button"
            aria-label="Toggle sidebar"
            onClick={() => setCollapsed((c) => !c)}
            className="rounded p-1.5 text-[#94908a] hover:bg-[#202027] hover:text-[#e9e5dd]"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {NAV_ITEMS.map((item, idx) => {
            const Icon = item.icon;
            const active = nav === item.id;
            const showDivider = idx === 6;
            const badge =
              item.id === "approvals" && approvals.length > 0
                ? approvals.length
                : item.id === "notifications" && unreadCount > 0
                  ? unreadCount
                  : 0;
            return (
              <div key={item.id}>
                {showDivider && <div className="my-2 border-t border-[#2b2b33]" />}
                <button
                  type="button"
                  onClick={() => {
                    setNav(item.id);
                    setMobileNavOpen(false);
                  }}
                  title={item.label}
                  className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-xs transition ${
                    active
                      ? "bg-[#202027] font-medium text-[#d9a05b]"
                      : "text-[#94908a] hover:bg-[#202027]/70 hover:text-[#e9e5dd]"
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon className="h-4 w-4 shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && badge > 0 && (
                    <span className="rounded-full bg-[#d9b26a]/20 px-1.5 py-0.5 font-mono text-[10px] text-[#d9b26a]">
                      {badge}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </nav>

        <div className="border-t border-[#2b2b33] p-3 text-[11px] text-[#94908a]">
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${health.mcpConnected ? "bg-[#8fbf9f]" : "bg-[#d9b26a]"}`} />
            {!collapsed && <span>{health.mcpConnected ? "Daemon MCP Ready" : "Daemon Offline"}</span>}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${health.smartAgentAvailable ? "bg-[#7d9bb5]" : "bg-[#625f5a]"}`} />
            {!collapsed && <span>{health.smartAgentAvailable ? "Smart Agent Ready" : "Smart Agent N/A"}</span>}
          </div>
          {health.xiaozhiState && health.xiaozhiState !== "not_configured" && (
            <div className="mt-1 flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  health.xiaozhiReady || health.xiaozhiState === "mcp_initialized"
                    ? "bg-[#8fbf9f]"
                    : health.xiaozhiState === "auth_failed" ||
                        health.xiaozhiState === "connection_failed"
                      ? "bg-[#d97a7a]"
                      : health.xiaozhiState === "disconnected"
                        ? "bg-[#625f5a]"
                        : "bg-[#d9b26a]"
                }`}
              />
              {!collapsed && <span>Xiaozhi: {health.xiaozhiState}</span>}
            </div>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-[#2b2b33] px-3 py-2 md:hidden">
          <button
            type="button"
            aria-label="Open navigation menu"
            onClick={() => setMobileNavOpen((o) => !o)}
            className="rounded p-1.5 text-[#e9e5dd] hover:bg-[#202027]"
          >
            <Menu className="h-4 w-4" />
          </button>
          <span className="text-xs font-semibold text-[#e9e5dd]">✻ ALHACKER Studio</span>
          <span className="w-6" />
        </div>

        <div className="min-h-0 flex-1">
          {nav === "assistant" && (
            <AssistantPage
              conversations={conversations}
              activeConversationId={activeConvId}
              messages={messages}
              tasks={tasks}
              approvals={approvals}
              harnessProjects={harnessProjects}
              demoWorkspaces={demoWorkspaces}
              selectedProjectId={selectedProjectId}
              selectedWorkspacePath={selectedWorkspacePath}
              defaultEngine={settings.defaultEngine}
              onSelectConversation={(id) => void loadConversation(id)}
              onSelectProject={(id) => {
                setSelectedProjectId(id);
                void apiFetch("/api/projects/select", {
                  method: "POST",
                  body: JSON.stringify({ projectId: id, source: "harness" }),
                }).then(refreshAll);
              }}
              onSelectWorkspacePath={(p) => setSelectedWorkspacePath(p)}
              onConversationUpdated={async (id) => {
                await refreshAll();
                await loadConversation(id);
              }}
              onDecideApproval={async (id, allow) => {
                await apiFetch(`/api/approvals/${encodeURIComponent(id)}/decide`, {
                  method: "POST",
                  body: JSON.stringify({ allow, confirmedByHuman: true }),
                });
                await refreshAll();
                if (activeConvId) await loadConversation(activeConvId);
              }}
              onCancelTask={async (id) => {
                await apiFetch(`/api/tasks/${encodeURIComponent(id)}/cancel`, {
                  method: "POST",
                  body: "{}",
                });
                await refreshAll();
                if (activeConvId) await loadConversation(activeConvId);
              }}
            />
          )}

          {nav === "tasks" && (
            <TasksPage
              tasks={tasks}
              onRefresh={refreshAll}
              onCancel={async (id) => {
                await apiFetch(`/api/tasks/${encodeURIComponent(id)}/cancel`, { method: "POST", body: "{}" });
                await refreshAll();
              }}
            />
          )}

          {nav === "projects" && (
            <ProjectsPage
              harnessProjects={harnessProjects}
              demoWorkspaces={demoWorkspaces}
              selectedProjectId={selectedProjectId}
              selectedWorkspacePath={selectedWorkspacePath}
              onSelectProject={async (id) => {
                setSelectedProjectId(id);
                await apiFetch("/api/projects/select", {
                  method: "POST",
                  body: JSON.stringify({ projectId: id, source: "harness" }),
                });
                await refreshAll();
              }}
              onSelectWorkspacePath={(p) => setSelectedWorkspacePath(p)}
              onRefresh={refreshAll}
            />
          )}

          {nav === "automation" && (
            <AutomationPage
              automations={automations}
              workflows={workflows}
              projects={harnessProjects}
              selectedProjectId={selectedProjectId}
              onRefresh={refreshAll}
            />
          )}

          {nav === "notifications" && (
            <NotificationsPage
              notifications={notifications}
              onMarkAllRead={async () => {
                const res = await apiFetch<{ notifications: StudioNotificationItem[] }>(
                  "/api/notifications?markRead=1",
                );
                setNotifications(res.notifications);
              }}
            />
          )}

          {nav === "memory" && <MemoryPage selectedProjectId={selectedProjectId} />}
          {nav === "agents" && <AgentsPage />}
          {nav === "skills" && <SkillsToolsPage />}
          {nav === "mcp" && <McpPage />}
          {nav === "approvals" && (
            <ApprovalsPage
              approvals={approvals}
              onRefresh={refreshAll}
              onDecide={async (id, allow) => {
                await apiFetch(`/api/approvals/${encodeURIComponent(id)}/decide`, {
                  method: "POST",
                  body: JSON.stringify({ allow, confirmedByHuman: true }),
                });
                await refreshAll();
              }}
            />
          )}
          {nav === "usage" && <UsagePage />}
          {nav === "settings" && (
            <SettingsPage
              settings={settings}
              onSave={async (patch) => {
                const res = await apiFetch<{ settings: StudioSettings }>("/api/settings", {
                  method: "POST",
                  body: JSON.stringify(patch),
                });
                setSettings(res.settings);
                await refreshAll();
              }}
            />
          )}
        </div>
      </main>
    </div>
  );
}
