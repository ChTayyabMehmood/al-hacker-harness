import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type {
  EngineChoice,
  RouteDecision,
  StudioMessage,
  StudioNotificationItem,
  StudioProject,
  StudioSettings,
  StudioTaskRecord,
} from "../shared/types.ts";
import type { AlhackerMcpAdapter } from "./adapters/alhacker.ts";
import type { LocalOperatorAdapter } from "./adapters/local-operator.ts";
import type { OpenCodeAdapter } from "./adapters/opencode.ts";
import type { StudioDatabase } from "./db.ts";
import { routeTask } from "./router.ts";
import type { StudioSecurity } from "./security.ts";

export interface SseListener {
  (event: string, data: unknown): void;
}

export class StudioOrchestrator {
  public readonly demoWorkspacesRoot: string;
  private readonly listeners = new Set<SseListener>();
  private readonly localRuns = new Map<string, StudioTaskRecord>();
  private readonly trackedNativeTasks = new Set<string>();
  private readonly pollers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    public readonly db: StudioDatabase,
    public readonly mcp: AlhackerMcpAdapter,
    public readonly operator: LocalOperatorAdapter,
    public readonly opencode: OpenCodeAdapter,
    public readonly security: StudioSecurity,
    public readonly defaultSettings: StudioSettings,
    demoWorkspacesRoot?: string,
  ) {
    this.demoWorkspacesRoot = resolve(
      demoWorkspacesRoot ??
        process.env.STUDIO_WORKSPACES_DIR ??
        join(homedir(), ".alhacker-studio", "workspaces"),
    );
    mkdirSync(this.demoWorkspacesRoot, { recursive: true });
    const defaultDemo = join(this.demoWorkspacesRoot, "sandbox-app");
    mkdirSync(defaultDemo, { recursive: true });
    this.db.registerAuthorizedWorkspace("sandbox-app", realpathSync(defaultDemo));
  }

  subscribe(listener: SseListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: string, data: unknown): void {
    for (const listener of this.listeners) {
      try {
        listener(event, data);
      } catch {
        // Drop failing SSE listener quietly on disconnect.
      }
    }
  }

  getSettings(): StudioSettings {
    return this.db.getSettings(this.defaultSettings);
  }

  saveSettings(patch: Partial<StudioSettings>): StudioSettings {
    const next = this.db.saveSettings(patch, this.defaultSettings);
    this.mcp.configure({ url: next.mcpUrl, clientId: next.clientId });
    return next;
  }

  createDemoWorkspace(name: string): { id: string; name: string; path: string } {
    const safeName = name.trim().replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!safeName) {
      throw new Error("Invalid workspace name");
    }
    const target = join(this.demoWorkspacesRoot, safeName);
    mkdirSync(target, { recursive: true });
    const canonical = realpathSync(target);
    return this.db.registerAuthorizedWorkspace(safeName, canonical);
  }

  getAllowedDelegationRoots(): string[] {
    const entries = this.db
      .listAuthorizedWorkspaces()
      .map((w) => w.path)
      .filter((path) => existsSync(path));
    return [...new Set([this.demoWorkspacesRoot, ...entries])];
  }

  private firstExistingWorkspace(): string | undefined {
    return this.db.listAuthorizedWorkspaces().find((w) => existsSync(w.path))?.path;
  }

  /**
   * Resolve a usable local workspace. Missing Studio-managed demo directories
   * are recreated; otherwise fall back to an existing workspace or sandbox-app.
   */
  private resolveLocalWorkspace(preferred?: string): string {
    const candidate =
      preferred && preferred.trim().length > 0 ? resolve(preferred) : undefined;
    if (candidate) {
      if (existsSync(candidate)) return realpathSync(candidate);
      const insideDemoRoot =
        candidate === this.demoWorkspacesRoot ||
        candidate.startsWith(`${this.demoWorkspacesRoot}/`);
      if (insideDemoRoot) {
        mkdirSync(candidate, { recursive: true });
        this.db.registerAuthorizedWorkspace(candidate.split("/").pop() ?? "workspace", candidate);
        return realpathSync(candidate);
      }
    }
    const existing = this.firstExistingWorkspace();
    if (existing) return realpathSync(existing);
    const sandbox = join(this.demoWorkspacesRoot, "sandbox-app");
    mkdirSync(sandbox, { recursive: true });
    this.db.registerAuthorizedWorkspace("sandbox-app", realpathSync(sandbox));
    return realpathSync(sandbox);
  }

  private async resolveHarnessProject(
    requested: string | undefined,
    conversationProject: string | undefined,
    preferred: string | undefined,
  ): Promise<string | undefined> {
    const projects = await this.mcp.listProjects().catch(() => []);
    const ids = new Set(projects.map((project) => project.id));
    for (const candidate of [requested, conversationProject, preferred]) {
      if (candidate && ids.has(candidate)) return candidate;
    }
    return projects[0]?.id;
  }

  async previewRoute(input: {
    objective: string;
    engine?: EngineChoice;
    projectId?: string;
    workspacePath?: string;
  }): Promise<RouteDecision> {
    const settings = this.getSettings();
    const requested = input.engine ?? settings.defaultEngine;
    const ocAvail = await this.opencode.getAvailability();
    const mcpStatus = this.mcp.getStatus();
    const hasDelegationWs =
      Boolean(input.workspacePath && existsSync(input.workspacePath)) ||
      this.db.listAuthorizedWorkspaces().some((workspace) => existsSync(workspace.path));
    return routeTask({
      objective: input.objective,
      requestedEngine: requested,
      openCodeAvailable: ocAvail.available,
      mcpConnected: mcpStatus.connected || this.mcp.hasCredential(),
      hasRegisteredProject: Boolean(input.projectId) || mcpStatus.connected,
      hasDelegationWorkspace: hasDelegationWs,
    });
  }

  async dispatchPrompt(input: {
    conversationId?: string;
    objective: string;
    engine?: EngineChoice;
    projectId?: string;
    workspacePath?: string;
    allowOpenCodeWrites?: boolean;
  }): Promise<{
    conversationId: string;
    route: RouteDecision;
    userMessage: StudioMessage;
    assistantMessage: StudioMessage;
    task: StudioTaskRecord;
  }> {
    const cleanObjective = input.objective.trim();
    if (!cleanObjective) throw new Error("Objective cannot be empty");

    const settings = this.getSettings();
    let conversation = input.conversationId
      ? this.db.getConversation(input.conversationId)
      : undefined;
    if (!conversation) {
      conversation = this.db.createConversation({
        title: cleanObjective.slice(0, 72),
        projectId: input.projectId ?? settings.preferredProjectId,
        workspacePath:
          input.workspacePath ??
          this.firstExistingWorkspace() ??
          this.resolveLocalWorkspace(input.workspacePath),
        preferredEngine: input.engine ?? settings.defaultEngine,
      });
    }

    const userMessage = this.db.addMessage({
      conversationId: conversation.id,
      role: "user",
      text: cleanObjective,
    });

    const route = await this.previewRoute({
      objective: cleanObjective,
      engine: input.engine ?? conversation.preferredEngine,
      projectId: input.projectId ?? conversation.projectId,
      workspacePath: input.workspacePath ?? conversation.workspacePath,
    });

    let task: StudioTaskRecord;

    if (route.channel === "opencode") {
      const wsPath = this.resolveLocalWorkspace(
        input.workspacePath ?? conversation.workspacePath,
      );
      const allowWrites =
        input.allowOpenCodeWrites ?? settings.allowOpenCodeWritesInDemoWorkspaces ?? true;
      // If user asks to continue inside the same conversation with an existing OpenCode session, reuse it.
      const prevOcMsg = this.db
        .getMessages(conversation.id)
        .filter((m) => m.engine === "opencode" && m.taskId)
        .at(-1);
      const prevOcSessionId = prevOcMsg?.taskId
        ? this.db.getDelegatedJob(prevOcMsg.taskId)?.sessionId
        : undefined;

      task = await this.opencode.startDelegatedJob({
        conversationId: conversation.id,
        workspacePath: wsPath,
        objective: cleanObjective,
        allowWrites,
        allowedDemoRoots: this.getAllowedDelegationRoots(),
        continueSessionId: prevOcSessionId,
      });
    } else if (route.channel === "alhacker-local") {
      if (process.env.STUDIO_ALLOW_LOCAL_PERSONAL_RUN === "0") {
        throw new Error("Local runtime execution is disabled by configuration.");
      }
      const safeCwd = this.resolveLocalWorkspace(
        input.workspacePath ?? conversation.workspacePath,
      );
      const profile = route.harnessProfile === "personal" ? "personal" : "unified";
      const mode = route.harnessMode ?? "build";
      const localId = `locrun_${randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      const localObjective =
        mode === "build"
          ? `${cleanObjective}\n\nStudio local execution note: for live web research, first use web_fetch on server-rendered pages and cite the source URL. For bus/train fare research, try the route page pattern https://pkbuses.com/bus-ticket-price/<origin>-to-<destination> (lowercase, dashes) with web_fetch before starting an interactive browser. Use the Playwright browser tools only when a page requires interaction. Do not use the web_search tool.`
          : cleanObjective;
      task = {
        id: localId,
        source: "alhacker-local",
        engine: "alhacker",
        objective: cleanObjective,
        workspacePath: safeCwd,
        status: "running",
        currentActivity: `Running ALHACKER ${profile} locally (${mode})`,
        createdAt: now,
        updatedAt: now,
      };
      this.localRuns.set(localId, task);
      void this.executeLocalTask(localId, localObjective, safeCwd, profile, mode);
    } else {
      const targetProject = await this.resolveHarnessProject(
        input.projectId,
        conversation.projectId,
        settings.preferredProjectId,
      );
      if (!targetProject) {
        throw new Error(
          "No ALHACKER harness project is available. Register or select a project in Projects first.",
        );
      }
      // Check if conversation already has an active/previous daemon task we should continue
      const priorNativeTask = this.db
        .getMessages(conversation.id)
        .filter((m) => m.channel === "alhacker-mcp" && m.taskId)
        .at(-1);
      let submitted: { taskId: string; status: string; project: string; sessionId: string };
      let canContinue = false;
      if (priorNativeTask?.taskId) {
        try {
          const st = await this.mcp.getTaskStatus(priorNativeTask.taskId);
          if (
            st.status === "completed" ||
            st.status === "partially_completed" ||
            st.status === "failed" ||
            st.status === "cancelled" ||
            st.status === "interrupted"
          ) {
            canContinue = true;
          }
        } catch {
          canContinue = false;
        }
      }

      const reqKey = `studio:${randomUUID().slice(0, 12)}`;
      if (canContinue && priorNativeTask?.taskId) {
        try {
          submitted = await this.mcp.continueTask(priorNativeTask.taskId, cleanObjective, reqKey);
        } catch {
          submitted = await this.mcp.submitTask(cleanObjective, targetProject, reqKey);
        }
      } else {
        submitted = await this.mcp.submitTask(cleanObjective, targetProject, reqKey);
      }

      task = {
        id: submitted.taskId,
        source: "alhacker-mcp",
        engine: "alhacker",
        objective: cleanObjective,
        projectId: submitted.project,
        sessionId: submitted.sessionId,
        status: submitted.status,
        currentActivity: "Queued on ALHACKER daemon",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      this.startPollingNativeTask(task.id);
    }

    const assistantMessage = this.db.addMessage({
      conversationId: conversation.id,
      role: "assistant",
      engine: route.engine,
      channel: route.channel,
      taskId: task.id,
      status: task.status,
      text:
        task.status === "running" || task.status === "queued"
          ? `Working via **${route.engine === "opencode" ? "Smart Agent" : "ALHACKER Harness"}**...`
          : (task.result?.summary ?? "Task queued."),
      metadata: { route },
    });

    this.emit("conversation.updated", { conversationId: conversation.id });

    return {
      conversationId: conversation.id,
      route,
      userMessage,
      assistantMessage,
      task,
    };
  }

  private async executeLocalTask(
    localId: string,
    objective: string,
    cwd: string,
    profile: "unified" | "personal",
    mode: "plan" | "build",
  ): Promise<void> {
    const started = Date.now();
    try {
      const res = await this.operator.runLocalUnified({
        prompt: objective,
        cwd,
        profile,
        mode,
      });
      const completedTask: StudioTaskRecord = {
        id: localId,
        source: "alhacker-local",
        engine: "alhacker",
        objective,
        workspacePath: cwd,
        sessionId: res.sessionId,
        status: res.outcome,
        completedModelSteps: res.steps,
        tokensUsed: res.usage?.totalTokens,
        tokenBreakdown: res.usage
          ? {
              input: res.usage.inputTokens,
              output: res.usage.outputTokens,
              reasoning: res.usage.reasoningTokens,
              cacheRead: res.usage.cachedInputTokens,
            }
          : null,
        elapsedMs: res.elapsedMs || Date.now() - started,
        updatedAt: new Date().toISOString(),
        result: { outcome: res.outcome, summary: res.summary },
        error: res.errorMessage,
      };
      this.localRuns.set(localId, completedTask);
      this.db.updateMessageByTaskId(localId, {
        status: res.outcome,
        text: res.summary || res.errorMessage || "Completed local run.",
        metadata: { tokens: completedTask.tokenBreakdown ?? undefined },
      });
      this.db.addLocalNotification({
        outcome: res.outcome,
        message: `Local ALHACKER task completed (${localId}).`,
      });
      this.emit("task.updated", { taskId: localId, engine: "alhacker", status: res.outcome });
    } catch (err) {
      const msg = this.security.redact(err instanceof Error ? err.message : String(err));
      const failed: StudioTaskRecord = {
        id: localId,
        source: "alhacker-local",
        engine: "alhacker",
        objective,
        workspacePath: cwd,
        status: "failed",
        elapsedMs: Date.now() - started,
        updatedAt: new Date().toISOString(),
        error: msg,
      };
      this.localRuns.set(localId, failed);
      this.db.updateMessageByTaskId(localId, {
        status: "failed",
        text: msg,
        metadata: { error: msg },
      });
      this.emit("task.updated", { taskId: localId, engine: "alhacker", status: "failed" });
    }
  }

  startPollingNativeTask(taskId: string): void {
    if (this.trackedNativeTasks.has(taskId)) return;
    this.trackedNativeTasks.add(taskId);

    const poll = async () => {
      try {
        const status = await this.mcp.getTaskStatus(taskId);
        const terminal =
          status.status === "completed" ||
          status.status === "partially_completed" ||
          status.status === "failed" ||
          status.status === "cancelled" ||
          status.status === "interrupted";

        if (terminal) {
          const full = await this.mcp.getTaskResult(taskId);
          this.db.updateMessageByTaskId(taskId, {
            status: full.status,
            text:
              full.result?.summary ||
              full.error ||
              `Task ${taskId} finished with status "${full.status}".`,
            metadata: {
              changedFiles: full.result?.changedFiles,
              tokens:
                typeof full.tokensUsed === "number"
                  ? { input: full.tokensUsed, output: 0 }
                  : undefined,
              error: full.error,
            },
          });
          this.db.addLocalNotification({
            outcome: full.status,
            message: `ALHACKER task ${taskId} ${full.status}.`,
          });
          this.emit("task.updated", { taskId, engine: "alhacker", status: full.status });
          this.trackedNativeTasks.delete(taskId);
          this.pollers.delete(taskId);
          return;
        }

        if (status.status === "waiting_approval") {
          this.db.updateMessageByTaskId(taskId, {
            status: "waiting_approval",
            text: `Waiting for human approval (${status.currentActivity ?? "tool operation"}). Open **Approvals** or review below.`,
          });
        } else {
          this.db.updateMessageByTaskId(taskId, {
            status: status.status,
          });
        }
        this.emit("task.updated", {
          taskId,
          engine: "alhacker",
          status: status.status,
          activity: status.currentActivity,
        });
      } catch {
        // Keep polling briefly if daemon temporarily busy; stop if disconnected cleanly.
      }

      if (this.trackedNativeTasks.has(taskId)) {
        const t = setTimeout(() => {
          void poll();
        }, 1200);
        this.pollers.set(taskId, t);
      }
    };

    const timer = setTimeout(() => {
      void poll();
    }, 600);
    this.pollers.set(taskId, timer);
  }

  async listAllTasks(): Promise<StudioTaskRecord[]> {
    let nativeTasks: StudioTaskRecord[] = [];
    try {
      nativeTasks = await this.mcp.listTasks();
    } catch {
      // Daemon may be offline; still surface Studio OpenCode and local tasks.
    }
    const delegated = this.db.listDelegatedJobs(50);
    const local = [...this.localRuns.values()];
    return [...nativeTasks, ...delegated, ...local].sort((a, b) =>
      String(b.updatedAt ?? b.createdAt ?? "").localeCompare(String(a.updatedAt ?? a.createdAt ?? "")),
    );
  }

  async getTask(taskId: string): Promise<StudioTaskRecord | undefined> {
    const oc = this.db.getDelegatedJob(taskId);
    if (oc) return oc;
    const loc = this.localRuns.get(taskId);
    if (loc) return loc;
    return this.mcp.getTaskResult(taskId);
  }

  async cancelAnyTask(taskId: string): Promise<unknown> {
    if (this.db.getDelegatedJob(taskId)) {
      const ok = await this.opencode.cancelJob(taskId);
      return { taskId, cancelled: ok, engine: "opencode" };
    }
    if (this.localRuns.has(taskId)) {
      return { taskId, cancelled: false, note: "Read-only local CLI queries run synchronously to completion." };
    }
    const res = await this.mcp.cancelTask(taskId);
    this.startPollingNativeTask(taskId);
    return res;
  }

  async listAllProjects(): Promise<{
    harnessProjects: StudioProject[];
    demoWorkspaces: StudioProject[];
  }> {
    let harnessProjects: StudioProject[] = [];
    try {
      harnessProjects = await this.mcp.listProjects();
    } catch {
      harnessProjects = [];
    }
    const demoWorkspaces: StudioProject[] = this.db
      .listAuthorizedWorkspaces()
      .filter((workspace) => existsSync(workspace.path))
      .map((w) => ({
        id: w.id,
        name: w.name,
        profile: "coding",
        mode: "build",
        aliases: [],
        source: "studio-demo",
        path: w.path,
      }));
    return { harnessProjects, demoWorkspaces };
  }

  async listAllNotifications(markRead = false): Promise<StudioNotificationItem[]> {
    let harnessNotes: StudioNotificationItem[] = [];
    try {
      harnessNotes = await this.mcp.listAutomationNotifications(markRead);
    } catch {
      harnessNotes = [];
    }
    const localNotes = this.db.listLocalNotifications(markRead);
    return [...harnessNotes, ...localNotes]
      .map((note) => ({
        ...note,
        message: (note.message ?? "").replace(/OpenCode/gi, "Smart Agent"),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  stop(): void {
    for (const timer of this.pollers.values()) {
      clearTimeout(timer);
    }
    this.pollers.clear();
    this.trackedNativeTasks.clear();
  }
}
