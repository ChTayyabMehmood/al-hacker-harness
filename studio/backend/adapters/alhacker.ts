import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  StudioApprovalItem,
  StudioAutomationItem,
  StudioMcpStatus,
  StudioNotificationItem,
  StudioProject,
  StudioTaskRecord,
} from "../../shared/types.ts";

interface DiscoveredTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export class AlhackerMcpAdapter {
  private client: Client | null = null;
  private transport: StreamableHTTPClientTransport | null = null;
  private tools: DiscoveredTool[] = [];
  private lastError: string | undefined;
  private selectedProject: string | undefined;
  private connectPromise: Promise<void> | null = null;

  constructor(
    private url: string,
    private token: string | undefined,
    private clientId = "studio",
  ) {}

  configure(opts: { url?: string; token?: string; clientId?: string }): void {
    const changed =
      (opts.url && opts.url !== this.url) ||
      (opts.token !== undefined && opts.token !== this.token) ||
      (opts.clientId && opts.clientId !== this.clientId);
    if (opts.url) this.url = opts.url;
    if (opts.token !== undefined) this.token = opts.token;
    if (opts.clientId) this.clientId = opts.clientId;
    if (changed && this.client) {
      void this.disconnect();
    }
  }

  hasCredential(): boolean {
    return Boolean(this.token && this.token.trim().length > 0);
  }

  async connect(): Promise<void> {
    if (this.client) return;
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = (async () => {
      if (!this.token) {
        this.lastError =
          "Missing ALHACKER_MCP_TOKEN. Configure a daemon client credential for Studio.";
        throw new Error(this.lastError);
      }

      const client = new Client({
        name: `alhacker-studio-${this.clientId}`,
        version: "0.1.0",
      });
      const transport = new StreamableHTTPClientTransport(new URL(this.url), {
        requestInit: {
          headers: {
            Authorization: `Bearer ${this.token}`,
          },
        },
      });
      try {
        await client.connect(transport);
        const listRes = await client.listTools();
        this.tools = listRes.tools.map((t) => ({
          name: t.name,
          description: t.description ?? "",
          inputSchema: (t.inputSchema as Record<string, unknown>) ?? { type: "object" },
        }));
        this.client = client;
        this.transport = transport;
        this.lastError = undefined;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
        await client.close().catch(() => {});
        throw new Error(this.lastError);
      } finally {
        this.connectPromise = null;
      }
    })();

    return this.connectPromise;
  }

  async reconnect(): Promise<StudioMcpStatus> {
    await this.disconnect();
    try {
      await this.connect();
    } catch {
      // Status reflects lastError cleanly.
    }
    return this.getStatus();
  }

  async disconnect(): Promise<void> {
    const oldClient = this.client;
    const oldTransport = this.transport;
    this.client = null;
    this.transport = null;
    this.tools = [];
    if (oldTransport) {
      await oldTransport.close().catch(() => {});
    }
    if (oldClient) {
      await oldClient.close().catch(() => {});
    }
  }

  getStatus(): StudioMcpStatus {
    return {
      connected: Boolean(this.client),
      url: this.url,
      clientId: this.clientId,
      selectedProject: this.selectedProject,
      error: this.lastError,
      tools: this.tools,
    };
  }

  private async ensureConnected(): Promise<Client> {
    if (!this.client) {
      await this.connect();
    }
    if (!this.client) {
      throw new Error(this.lastError ?? "Not connected to ALHACKER MCP daemon");
    }
    return this.client;
  }

  async callTool<T extends Record<string, unknown>>(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<T> {
    let client = await this.ensureConnected();
    try {
      return await this.invokeOnce<T>(client, name, args);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/session not found|404|transport|closed/i.test(msg)) {
        await this.disconnect();
        client = await this.ensureConnected();
        return await this.invokeOnce<T>(client, name, args);
      }
      this.lastError = msg;
      throw err;
    }
  }

  private async invokeOnce<T extends Record<string, unknown>>(
    client: Client,
    name: string,
    args: Record<string, unknown>,
  ): Promise<T> {
    if (this.tools.length > 0 && !this.tools.some((t) => t.name === name)) {
      throw new Error(`MCP tool "${name}" is not exposed by the connected harness daemon`);
    }
    const res = await client.callTool({ name, arguments: args });
    const firstText = Array.isArray(res.content)
      ? res.content
          .filter(
            (b): b is { type: "text"; text: string } =>
              typeof b === "object" && b !== null && b.type === "text" && typeof b.text === "string",
          )
          .map((b) => b.text)
          .join("\n")
      : "";
    if (res.isError) {
      throw new Error(firstText || `MCP tool "${name}" failed`);
    }
    if (res.structuredContent && typeof res.structuredContent === "object") {
      return res.structuredContent as T;
    }
    if (firstText.trim().startsWith("{")) {
      return JSON.parse(firstText) as T;
    }
    return { text: firstText } as unknown as T;
  }

  async listProjects(): Promise<StudioProject[]> {
    const out = await this.callTool<{
      projects: Array<{
        id: string;
        name: string;
        profile: "unified" | "coding" | "personal";
        mode: "plan" | "build";
        aliases: string[];
      }>;
    }>("list_projects", {});
    return (out.projects ?? []).map((p) => ({ ...p, source: "harness" }));
  }

  async selectProject(projectId: string): Promise<string> {
    const out = await this.callTool<{ project: string }>("select_project", { project: projectId });
    this.selectedProject = out.project;
    return out.project;
  }

  async submitTask(objective: string, project?: string, requestKey?: string) {
    return this.callTool<{
      taskId: string;
      status: string;
      project: string;
      sessionId: string;
    }>("submit_task", {
      objective,
      ...(project ? { project } : {}),
      ...(requestKey ? { requestKey } : {}),
    });
  }

  async getTaskStatus(taskId: string) {
    return this.callTool<{
      taskId: string;
      status: string;
      currentActivity?: string;
      sessionId?: string;
      completedModelSteps?: number;
      completedTools?: number;
      tokensUsed?: number;
      updatedAt?: string;
      error?: string;
    }>("get_task_status", { taskId });
  }

  async getTaskResult(taskId: string): Promise<StudioTaskRecord> {
    const out = await this.callTool<{
      taskId: string;
      status: string;
      currentActivity?: string;
      sessionId?: string;
      completedModelSteps?: number;
      completedTools?: number;
      tokensUsed?: number;
      updatedAt?: string;
      error?: string;
      artifacts?: Array<{ id: string; kind: string; bytes: number }>;
      result?: { outcome?: string; summary?: string; changedFiles?: string[] } | null;
    }>("get_task_result", { taskId });
    return {
      id: out.taskId,
      source: "alhacker-mcp",
      engine: "alhacker",
      objective: "",
      sessionId: out.sessionId,
      status: out.status,
      currentActivity: out.currentActivity,
      completedModelSteps: out.completedModelSteps,
      completedTools: out.completedTools,
      tokensUsed: out.tokensUsed,
      updatedAt: out.updatedAt,
      artifacts: out.artifacts ?? [],
      result: out.result ?? null,
      error: out.error,
    };
  }

  async listTasks(): Promise<StudioTaskRecord[]> {
    const out = await this.callTool<{
      tasks: Array<{
        taskId: string;
        objective: string;
        status: string;
        currentActivity?: string;
        sessionId?: string;
        completedModelSteps?: number;
        completedTools?: number;
        tokensUsed?: number;
        updatedAt?: string;
        error?: string;
      }>;
    }>("list_tasks", {});
    return (out.tasks ?? []).map((t) => ({
      id: t.taskId,
      source: "alhacker-mcp",
      engine: "alhacker",
      objective: t.objective,
      sessionId: t.sessionId,
      status: t.status,
      currentActivity: t.currentActivity,
      completedModelSteps: t.completedModelSteps,
      completedTools: t.completedTools,
      tokensUsed: t.tokensUsed,
      updatedAt: t.updatedAt,
      error: t.error,
    }));
  }

  async cancelTask(taskId: string) {
    return this.callTool<{ taskId: string; cancellation: unknown }>("cancel_task", { taskId });
  }

  async continueTask(taskId: string, objective: string, requestKey?: string) {
    return this.callTool<{
      taskId: string;
      status: string;
      project: string;
      sessionId: string;
    }>("continue_task", {
      taskId,
      objective,
      ...(requestKey ? { requestKey } : {}),
    });
  }

  async listPendingApprovals(): Promise<StudioApprovalItem[]> {
    const out = await this.callTool<{
      approvals: Array<{
        approvalId: string;
        taskId: string;
        toolName?: string;
        operation?: string;
        target?: string;
        cwd?: string;
        scope?: string;
        risk?: string;
        reason?: string;
        canApproveSession?: boolean;
      }>;
    }>("list_pending_approvals", {});
    return (out.approvals ?? []).map((a) => ({ ...a, source: "mcp" }));
  }

  async remember(title: string, content: string) {
    return this.callTool<{ memoryId: string }>("remember", { title, content });
  }

  async recall(query?: string) {
    return this.callTool<{
      memories: Array<{
        id: string;
        title: string;
        content: string;
        scope: string;
        createdAt: string;
      }>;
    }>("recall", query ? { query } : {});
  }

  async getSystemInfo() {
    return this.callTool<{ platform: string; architecture: string; bun: string }>(
      "get_system_info",
      {},
    );
  }

  async listAutomations(): Promise<StudioAutomationItem[]> {
    const out = await this.callTool<{ automations: StudioAutomationItem[] }>("automation_manage", {
      action: "list",
    });
    return out.automations ?? [];
  }

  async createAutomation(input: {
    definition?: Record<string, unknown>;
    natural?: { request: string; project?: string; timezone?: string; name?: string };
  }): Promise<StudioAutomationItem> {
    return this.callTool<StudioAutomationItem & Record<string, unknown>>(
      "automation_create",
      input as Record<string, unknown>,
    );
  }

  async manageAutomation(input: {
    action: "show" | "edit" | "pause" | "resume" | "cancel" | "history";
    automationId: string;
    patch?: Record<string, unknown>;
  }) {
    return this.callTool<Record<string, unknown>>("automation_manage", input);
  }

  async listAutomationNotifications(markRead = false): Promise<StudioNotificationItem[]> {
    const out = await this.callTool<{
      notifications: Array<{
        runId: string;
        automationId?: string;
        project: string;
        name: string;
        outcome: string;
        createdAt: string;
      }>;
    }>("automation_manage", { action: "notifications", markRead });
    return (out.notifications ?? []).map((n) => ({
      id: n.runId,
      source: "harness",
      runId: n.runId,
      automationId: n.automationId,
      project: n.project,
      name: n.name,
      outcome: n.outcome,
      createdAt: n.createdAt,
      read: markRead,
    }));
  }

  async listWorkflows(project?: string) {
    return this.callTool<{ workflows: Array<{ id: string; steps: string[] }> }>(
      "automation_workflow",
      { action: "list", ...(project ? { project } : {}) },
    );
  }

  async saveWorkflow(id: string, steps: string[], project?: string) {
    return this.callTool<{ id: string; project: string; steps: string[] }>("automation_workflow", {
      action: "save",
      id,
      steps,
      ...(project ? { project } : {}),
    });
  }

  async emitAutomationEvent(event: string, eventKey: string, project?: string) {
    return this.callTool<{ deliveries: unknown[] }>("automation_emit", {
      event,
      eventKey,
      ...(project ? { project } : {}),
    });
  }
}
