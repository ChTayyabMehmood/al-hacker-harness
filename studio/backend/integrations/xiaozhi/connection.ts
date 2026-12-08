import type {
  XiaozhiConnectionState,
  XiaozhiDiagnostics,
  XiaozhiDiscoveredTool,
  XiaozhiStatusSnapshot,
} from "../../../shared/types.ts";
import {
  extractXiaozhiUrlSecrets,
  maskXiaozhiEndpoint,
  type StudioSecurity,
  validateXiaozhiEndpointUrl,
} from "../../security.ts";
import { XiaozhiStdioTransport } from "./transport.ts";

export interface XiaozhiConnectionConfig {
  endpointUrl?: string;
  allowInsecureLocalWs: boolean;
  autoConnect: boolean;
  autoReconnect: boolean;
  clientId: string;
  maxReconnectAttempts: number;
  reconnectBaseMs: number;
  reconnectMaxMs: number;
  connectTimeoutMs?: number;
  keepaliveIntervalMs: number;
  inactivityTimeoutMs?: number;
  maxMessageBytes: number;
}

export interface XiaozhiConnectionDeps {
  security: StudioSecurity;
  harnessRoot: string;
  binCmd: string[];
  envOverrides?: Record<string, string | undefined>;
  getToken: () => string | undefined;
  getConfig: () => XiaozhiConnectionConfig;
  getPythonFallbacks: () => { count: number; pids: number[] };
  onSnapshot?: (snapshot: XiaozhiStatusSnapshot) => void;
}

const READ_TOOLS = new Set([
  "get_task_status",
  "get_task_result",
  "list_tasks",
  "list_projects",
  "get_system_info",
  "recall",
  "list_pending_approvals",
]);

const MIXED_TOOLS = new Set(["submit_task", "continue_task"]);

export function classifyToolCapability(name: string): "read" | "write" | "mixed" {
  if (READ_TOOLS.has(name)) return "read";
  if (MIXED_TOOLS.has(name)) return "mixed";
  return "write";
}

function idKey(id: unknown): string | null {
  if (typeof id === "string") return `s:${id}`;
  if (typeof id === "number" && Number.isFinite(id)) return `n:${id}`;
  return null;
}

function isAuthErrorReason(message: string, closeCode?: number): boolean {
  if (closeCode === 4001 || closeCode === 4003 || closeCode === 1008) return true;
  if (/status code:\s*(401|403)\b/i.test(message)) return true;
  if (/PERMISSION_DENIED/i.test(message)) return true;
  return /\b(unauthorized|forbidden|invalid[-_\s]?token|auth(entication)?[-_\s]?failed)\b/i.test(
    message,
  );
}

export class XiaozhiWebSocketConnection {
  private ws: WebSocket | null = null;
  private transport: XiaozhiStdioTransport | null = null;
  private connGen = 0;
  private manualDisconnect = false;
  private state: XiaozhiConnectionState = "not_configured";
  private mcpInitialized = false;
  private ready = false;
  private serverInfo: { name: string; version: string } | null = null;
  private discoveredTools: XiaozhiDiscoveredTool[] = [];
  private authorizedProjects: string[] = [];
  private selectedProject: string | null = null;
  private lastConnectedAt: string | null = null;
  private lastDisconnectedAt: string | null = null;
  private lastError: string | null = null;
  private reconnectAttempts = 0;
  private nextReconnectAt: string | null = null;
  private messagesFromWs = 0;
  private messagesToWs = 0;
  private pingRequestsForwarded = 0;
  private lastWsPingAt: string | null = null;
  private lastMcpPingAt: string | null = null;
  private lastToolCallAt: string | null = null;
  private lastToolName: string | null = null;
  private lastStderrLines: string[] = [];
  private lastActivityMs = 0;

  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private inactivityTimer: ReturnType<typeof setInterval> | null = null;
  private fallbackProbeTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly pendingClientMethods = new Map<string, string>();
  private readonly pendingProbes = new Map<
    string,
    { kind: "tools" | "projects"; resolve: (msg: Record<string, unknown>) => void }
  >();
  private probeSeq = 0;
  private lastWsErrorDetail = "";
  private activeAttemptPromise: Promise<void> | null = null;

  constructor(private readonly deps: XiaozhiConnectionDeps) {
    this.syncInitialState();
  }

  syncInitialState(): void {
    const cfg = this.deps.getConfig();
    if (!cfg.endpointUrl && (this.state === "not_configured" || this.state === "disconnected")) {
      this.state = "not_configured";
    } else if (cfg.endpointUrl && this.state === "not_configured") {
      this.state = "disconnected";
    }
  }

  getState(): XiaozhiConnectionState {
    return this.state;
  }

  getSnapshot(): XiaozhiStatusSnapshot {
    const cfg = this.deps.getConfig();
    const token = this.deps.getToken();
    const fallbacks = this.deps.getPythonFallbacks();

    let maskedInfo: { masked: string; host: string; protocol: "wss" | "ws" } | null = null;
    if (cfg.endpointUrl) {
      try {
        maskedInfo = maskXiaozhiEndpoint(cfg.endpointUrl);
      } catch {
        maskedInfo = null;
      }
    }

    const toolNames = new Set(this.discoveredTools.map((t) => t.name));
    const capabilities = {
      read: this.discoveredTools.some((t) => t.capability === "read" || t.capability === "mixed"),
      write: this.discoveredTools.some((t) => t.capability === "write" || t.capability === "mixed"),
      backgroundTasks: toolNames.has("submit_task") && toolNames.has("get_task_status"),
      memory: toolNames.has("remember") && toolNames.has("recall"),
      automation:
        toolNames.has("automation_create") ||
        toolNames.has("automation_manage") ||
        toolNames.has("automation_workflow"),
      approvals: toolNames.has("list_pending_approvals"),
    };

    const diagnostics: XiaozhiDiagnostics = {
      transportSpawned: Boolean(this.transport?.isAlive),
      childPid: this.transport?.pid ?? null,
      childCommand: this.transport?.getCommandDisplay() ?? `${this.deps.binCmd.join(" ")} mcp serve`,
      reconnectAttempts: this.reconnectAttempts,
      nextReconnectAt: this.nextReconnectAt,
      messagesFromWs: this.messagesFromWs,
      messagesToWs: this.messagesToWs,
      pingRequestsForwarded: this.pingRequestsForwarded,
      lastWsPingAt: this.lastWsPingAt,
      lastMcpPingAt: this.lastMcpPingAt,
      lastToolCallAt: this.lastToolCallAt,
      lastToolName: this.lastToolName,
      lastStderrLines: this.transport?.getStderrTail() ?? [...this.lastStderrLines],
      pythonFallbackProcessCount: fallbacks.count,
      pythonFallbackPids: fallbacks.pids,
    };

    return {
      state: this.state,
      mcpInitialized: this.mcpInitialized,
      ready: this.ready,
      config: {
        configured: Boolean(cfg.endpointUrl),
        endpointMasked: maskedInfo?.masked ?? null,
        endpointHost: maskedInfo?.host ?? null,
        protocol: maskedInfo?.protocol ?? null,
        allowInsecureLocalWs: cfg.allowInsecureLocalWs,
        autoConnect: cfg.autoConnect,
        autoReconnect: cfg.autoReconnect,
        clientId: cfg.clientId,
        hasClientCredential: Boolean(token),
        maxReconnectAttempts: cfg.maxReconnectAttempts,
        reconnectBaseMs: cfg.reconnectBaseMs,
        reconnectMaxMs: cfg.reconnectMaxMs,
        keepaliveIntervalMs: cfg.keepaliveIntervalMs,
        maxMessageBytes: cfg.maxMessageBytes,
      },
      discoveredTools: [...this.discoveredTools],
      authorizedProjects: [...this.authorizedProjects],
      selectedProject: this.selectedProject,
      capabilities,
      lastConnectedAt: this.lastConnectedAt,
      lastDisconnectedAt: this.lastDisconnectedAt,
      lastError: this.lastError ? this.deps.security.redact(this.lastError) : null,
      serverInfo: this.serverInfo,
      diagnostics,
    };
  }

  setAuthorizedProjectsCache(projects: string[], selectedProject?: string | null): void {
    this.authorizedProjects = [...projects];
    if (selectedProject !== undefined) {
      this.selectedProject = selectedProject;
    }
    this.emitSnapshot();
  }

  async connect(): Promise<void> {
    if (
      this.state === "ws_connected" ||
      this.state === "mcp_initialized" ||
      this.state === "ready" ||
      this.state === "connecting"
    ) {
      return this.activeAttemptPromise ?? Promise.resolve();
    }
    this.reconnectAttempts = 0;
    this.nextReconnectAt = null;
    this.lastError = null;
    this.manualDisconnect = false;
    await this.startConnectionAttempt();
  }

  async reconnectNow(): Promise<void> {
    await this.disconnect("Reconnecting cleanly");
    await this.connect();
  }

  async disconnect(reason = "Disconnected by operator"): Promise<void> {
    this.manualDisconnect = true;
    this.connGen += 1;
    this.clearAllTimers();
    this.nextReconnectAt = null;
    this.reconnectAttempts = 0;
    this.activeAttemptPromise = null;
    this.clearPendingProbes();
    this.pendingClientMethods.clear();

    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, reason.slice(0, 100));
        }
      } catch {
        // Ignore close errors.
      }
    }

    const transport = this.transport;
    this.transport = null;
    if (transport) {
      this.lastStderrLines = transport.getStderrTail();
      await transport.stop().catch(() => {});
    }

    if (this.lastConnectedAt && !this.lastDisconnectedAt) {
      this.lastDisconnectedAt = new Date().toISOString();
    }
    this.mcpInitialized = false;
    this.ready = false;
    this.discoveredTools = [];
    this.serverInfo = null;
    this.state = this.deps.getConfig().endpointUrl ? "disconnected" : "not_configured";
    this.emitSnapshot();
  }

  async refreshCapabilities(): Promise<void> {
    if (!this.transport?.isAlive || !this.mcpInitialized) return;
    await Promise.all([this.probeTools(this.connGen), this.probeProjects(this.connGen)]).catch(
      () => {},
    );
  }

  private async startConnectionAttempt(): Promise<void> {
    const cfg = this.deps.getConfig();
    if (!cfg.endpointUrl) {
      this.state = "not_configured";
      this.lastError = "No Xiaozhi WebSocket endpoint configured.";
      this.emitSnapshot();
      throw new Error(this.lastError);
    }

    let validatedUrl: URL;
    try {
      validatedUrl = validateXiaozhiEndpointUrl(cfg.endpointUrl, cfg.allowInsecureLocalWs);
    } catch (err) {
      this.state = "connection_failed";
      this.lastError = this.deps.security.redact(
        err instanceof Error ? err.message : String(err),
      );
      this.emitSnapshot();
      throw new Error(this.lastError);
    }

    const token = this.deps.getToken();
    if (!token) {
      this.state = "auth_failed";
      this.lastError = `Missing ALHACKER daemon client credential for "${cfg.clientId}". Start the daemon or configure XIAOZHI_MCP_TOKEN.`;
      this.emitSnapshot();
      throw new Error(this.lastError);
    }

    for (const secret of extractXiaozhiUrlSecrets(cfg.endpointUrl)) {
      this.deps.security.registerSecret(secret);
    }
    this.deps.security.registerSecret(token);

    this.clearReconnectTimer();
    const gen = ++this.connGen;
    this.manualDisconnect = false;
    this.lastWsErrorDetail = "";
    this.mcpInitialized = false;
    this.ready = false;
    this.discoveredTools = [];
    this.serverInfo = null;
    this.pendingClientMethods.clear();
    this.clearPendingProbes();
    this.state = "connecting";
    this.emitSnapshot();

    this.activeAttemptPromise = new Promise<void>((resolveAttempt, rejectAttempt) => {
      let settled = false;
      const settle = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (this.connGen === gen) {
          this.activeAttemptPromise = null;
        }
        if (err) rejectAttempt(err);
        else resolveAttempt();
      };

      const connectTimeoutMs = cfg.connectTimeoutMs ?? 15_000;
      const ws = new WebSocket(validatedUrl.toString());
      this.ws = ws;

      this.connectTimer = setTimeout(() => {
        if (this.connGen !== gen) return;
        this.lastWsErrorDetail = `WebSocket connection timeout after ${connectTimeoutMs}ms`;
        try {
          ws.close(1011, "Connection timeout");
        } catch {
          // Ignore close error.
        }
        this.handleDisconnectOrError(gen, {
          reason: this.lastWsErrorDetail,
          code: 1006,
          authFailure: false,
        });
        settle(new Error(this.lastWsErrorDetail));
      }, connectTimeoutMs);

      ws.onopen = () => {
        if (this.connGen !== gen) {
          try {
            ws.close(1000, "Stale generation");
          } catch {
            // Ignore.
          }
          settle();
          return;
        }
        this.clearConnectTimer();
        this.lastConnectedAt = new Date().toISOString();
        this.lastActivityMs = Date.now();
        this.reconnectAttempts = 0;
        this.nextReconnectAt = null;
        this.lastError = null;

        const transport = new XiaozhiStdioTransport({
          binCmd: this.deps.binCmd,
          cwd: this.deps.harnessRoot,
          token,
          env: this.deps.envOverrides,
          security: this.deps.security,
          maxMessageBytes: cfg.maxMessageBytes,
          onMessage: (message, rawJson) => {
            this.handleChildMessage(gen, message, rawJson);
          },
          onStderr: () => {
            if (this.connGen !== gen) return;
            this.lastStderrLines = transport.getStderrTail();
          },
          onMalformedOutput: (detail) => {
            if (this.connGen !== gen) return;
            this.lastError = `Ignored non-JSON stdout from MCP server: ${detail}`;
            this.emitSnapshot();
          },
          onOversizedMessage: (bytes) => {
            if (this.connGen !== gen) return;
            this.lastError = `Dropped oversized stdio message (${bytes} bytes > ${cfg.maxMessageBytes}).`;
            this.emitSnapshot();
          },
          onExit: ({ code, signal }) => {
            if (this.connGen !== gen || this.manualDisconnect) return;
            this.lastStderrLines = transport.getStderrTail();
            const tail = this.lastStderrLines.join(" | ");
            const exitDetail = tail
              ? `Local alhacker mcp serve exited (${code ?? signal ?? "unknown"}): ${tail}`
              : `Local alhacker mcp serve exited cleanly/unexpectedly (${code ?? signal ?? "unknown"}).`;
            const authFailed = isAuthErrorReason(tail);
            try {
              if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
                ws.close(1011, "MCP stdio process exited");
              }
            } catch {
              // Ignore.
            }
            this.handleDisconnectOrError(gen, {
              reason: exitDetail,
              code: 1011,
              authFailure: authFailed,
            });
          },
        });

        this.transport = transport;
        try {
          transport.start();
        } catch (err) {
          const msg = this.deps.security.redact(
            err instanceof Error ? err.message : String(err),
          );
          try {
            ws.close(1011, "Failed to spawn MCP server");
          } catch {
            // Ignore.
          }
          this.handleDisconnectOrError(gen, {
            reason: `Failed to spawn alhacker mcp serve: ${msg}`,
            code: 1011,
            authFailure: false,
          });
          settle(new Error(msg));
          return;
        }

        this.state = "ws_connected";
        this.startKeepaliveAndWatchdog(gen, ws, cfg);
        this.emitSnapshot();
        settle();
      };

      ws.onmessage = (event) => {
        if (this.connGen !== gen) return;
        this.lastActivityMs = Date.now();
        this.handleWsMessage(gen, ws, event.data, cfg.maxMessageBytes);
      };

      ws.onerror = (event) => {
        if (this.connGen !== gen) return;
        const msgProp = (event as unknown as { message?: unknown }).message;
        const rawErr = typeof msgProp === "string" ? msgProp : "WebSocket transport error";
        this.lastWsErrorDetail = this.deps.security.redact(rawErr);
      };

      ws.onclose = (event) => {
        if (this.connGen !== gen || this.manualDisconnect) {
          settle();
          return;
        }
        const reason =
          event.reason?.trim() ||
          this.lastWsErrorDetail ||
          `WebSocket closed (code ${event.code || 1006})`;
        const authFailure = isAuthErrorReason(
          `${this.lastWsErrorDetail} ${event.reason ?? ""}`,
          event.code,
        );
        this.handleDisconnectOrError(gen, {
          reason,
          code: event.code,
          authFailure,
        });
        if (!settled) {
          settle(new Error(this.lastError ?? reason));
        }
      };
    });

    return this.activeAttemptPromise;
  }

  private startKeepaliveAndWatchdog(
    gen: number,
    ws: WebSocket,
    cfg: XiaozhiConnectionConfig,
  ): void {
    this.clearKeepaliveTimers();
    if (cfg.keepaliveIntervalMs > 0) {
      this.keepaliveTimer = setInterval(() => {
        if (this.connGen !== gen || ws.readyState !== WebSocket.OPEN) return;
        try {
          const pingFn = (ws as WebSocket & { ping?: (data?: string) => void }).ping;
          if (typeof pingFn === "function") {
            pingFn.call(ws, "xiaozhi-hb");
            this.lastWsPingAt = new Date().toISOString();
          }
        } catch {
          // Ignore transient ping error; onclose handles closed socket.
        }
      }, cfg.keepaliveIntervalMs);
    }

    const inactivityMs = cfg.inactivityTimeoutMs ?? 0;
    if (inactivityMs > 0) {
      const checkEvery = Math.max(100, Math.min(5_000, Math.floor(inactivityMs / 3)));
      this.inactivityTimer = setInterval(() => {
        if (this.connGen !== gen || ws.readyState !== WebSocket.OPEN) return;
        if (Date.now() - this.lastActivityMs > inactivityMs) {
          this.lastWsErrorDetail = `WebSocket inactivity timeout (${inactivityMs}ms without traffic)`;
          try {
            ws.close(1011, "Inactivity timeout");
          } catch {
            // Ignore.
          }
        }
      }, checkEvery);
    }
  }

  private handleWsMessage(
    gen: number,
    ws: WebSocket,
    data: string | ArrayBuffer | Blob | Uint8Array,
    maxMessageBytes: number,
  ): void {
    void (async () => {
      let text: string;
      let bytesLen: number;
      if (typeof data === "string") {
        text = data;
        bytesLen = Buffer.byteLength(text, "utf8");
      } else if (data instanceof Blob) {
        const ab = await data.arrayBuffer();
        if (this.connGen !== gen) return;
        bytesLen = ab.byteLength;
        text = new TextDecoder("utf-8", { fatal: false }).decode(ab);
      } else {
        const view = data instanceof Uint8Array ? data : new Uint8Array(data);
        bytesLen = view.byteLength;
        text = new TextDecoder("utf-8", { fatal: false }).decode(view);
      }

      if (bytesLen > maxMessageBytes) {
        this.lastError = `Rejected oversized incoming WebSocket message (${bytesLen} bytes > ${maxMessageBytes}).`;
        this.emitSnapshot();
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        this.lastError = "Rejected malformed JSON-RPC frame from WebSocket peer.";
        this.emitSnapshot();
        return;
      }

      if (typeof parsed !== "object" || parsed === null) {
        this.lastError = "Rejected non-object JSON-RPC payload from WebSocket peer.";
        this.emitSnapshot();
        return;
      }

      this.messagesFromWs += 1;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (typeof item === "object" && item !== null) {
          this.inspectIncomingRpc(gen, item as Record<string, unknown>);
        }
      }

      if (!this.transport?.isAlive) {
        this.lastError = "Cannot forward WebSocket message: MCP stdio transport is not alive.";
        this.emitSnapshot();
        return;
      }

      try {
        await this.transport.writeMessage(parsed as Record<string, unknown> | unknown[]);
      } catch (err) {
        if (this.connGen !== gen) return;
        const msg = this.deps.security.redact(err instanceof Error ? err.message : String(err));
        this.lastError = `Failed writing WebSocket message to stdio: ${msg}`;
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1011, "Stdio write failure");
        }
      }
    })();
  }

  private inspectIncomingRpc(gen: number, msg: Record<string, unknown>): void {
    const method = typeof msg.method === "string" ? msg.method : undefined;
    if (!method) return;

    const k = idKey(msg.id);
    if (k) {
      this.pendingClientMethods.set(k, method);
      if (this.pendingClientMethods.size > 512) {
        const oldest = this.pendingClientMethods.keys().next().value;
        if (oldest) this.pendingClientMethods.delete(oldest);
      }
    }

    if (method === "ping") {
      this.pingRequestsForwarded += 1;
      this.lastMcpPingAt = new Date().toISOString();
    } else if (method === "tools/call") {
      const params = msg.params as { name?: unknown } | undefined;
      this.lastToolCallAt = new Date().toISOString();
      if (typeof params?.name === "string") {
        this.lastToolName = params.name;
      }
    } else if (method === "notifications/initialized") {
      this.mcpInitialized = true;
      if (this.state === "ws_connected") {
        this.state = "mcp_initialized";
        this.emitSnapshot();
      }
      this.scheduleFallbackProbe(gen);
    }
  }

  private handleChildMessage(
    gen: number,
    message: Record<string, unknown> | unknown[],
    rawJson: string,
  ): void {
    if (this.connGen !== gen) return;
    this.lastActivityMs = Date.now();

    if (!Array.isArray(message)) {
      const k = idKey(message.id);
      if (typeof message.id === "string" && this.pendingProbes.has(message.id)) {
        const probe = this.pendingProbes.get(message.id)!;
        this.pendingProbes.delete(message.id);
        this.applyProbeResult(probe.kind, message);
        probe.resolve(message);
        return;
      }

      if (k && this.pendingClientMethods.has(k)) {
        const method = this.pendingClientMethods.get(k)!;
        this.pendingClientMethods.delete(k);
        this.inspectOutgoingRpcReply(gen, method, message);
      }
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(rawJson);
      this.messagesToWs += 1;
      this.emitSnapshot();
    }
  }

  private inspectOutgoingRpcReply(
    gen: number,
    method: string,
    msg: Record<string, unknown>,
  ): void {
    if (msg.error) return;
    const result = msg.result as Record<string, unknown> | undefined;
    if (!result) return;

    if (method === "initialize") {
      this.mcpInitialized = true;
      const info = result.serverInfo as { name?: unknown; version?: unknown } | undefined;
      if (info && typeof info.name === "string") {
        this.serverInfo = {
          name: info.name,
          version: typeof info.version === "string" ? info.version : "0.0.0",
        };
      }
      if (this.state === "ws_connected") {
        this.state = "mcp_initialized";
      }
      this.emitSnapshot();
      this.scheduleFallbackProbe(gen);
      return;
    }

    if (method === "tools/list" && Array.isArray(result.tools)) {
      this.updateDiscoveredTools(result.tools);
      this.ready = true;
      this.state = "ready";
      this.emitSnapshot();
      void this.probeProjects(gen).catch(() => {});
      return;
    }

    if (method === "tools/call") {
      this.tryExtractProjectsFromToolResult(result);
    }
  }

  private updateDiscoveredTools(tools: unknown[]): void {
    const parsed: XiaozhiDiscoveredTool[] = [];
    for (const item of tools) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as { name?: unknown; description?: unknown };
      if (typeof rec.name !== "string") continue;
      parsed.push({
        name: rec.name,
        description: typeof rec.description === "string" ? rec.description : "",
        capability: classifyToolCapability(rec.name),
      });
    }
    this.discoveredTools = parsed;
  }

  private tryExtractProjectsFromToolResult(result: Record<string, unknown>): void {
    const content = result.content;
    if (!Array.isArray(content)) return;
    const firstText = content.find(
      (part): part is { type: string; text: string } =>
        typeof part === "object" &&
        part !== null &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string",
    )?.text;
    if (!firstText) return;

    try {
      const data = JSON.parse(firstText) as {
        projects?: Array<{ id?: string } | string>;
        selected?: string | null;
        project?: string | null;
        taskId?: unknown;
      };
      if (Array.isArray(data.projects)) {
        this.authorizedProjects = data.projects
          .map((p) => (typeof p === "string" ? p : p.id ?? ""))
          .filter(Boolean);
        if (typeof data.selected === "string" || data.selected === null) {
          this.selectedProject = data.selected;
        }
        this.emitSnapshot();
      } else if (typeof data.selected === "string") {
        this.selectedProject = data.selected;
        this.emitSnapshot();
      } else if (typeof data.project === "string" && data.taskId === undefined) {
        this.selectedProject = data.project;
        this.emitSnapshot();
      }
    } catch {
      // Non-JSON tool output; ignore quietly.
    }
  }

  private scheduleFallbackProbe(gen: number): void {
    if (this.fallbackProbeTimer) {
      clearTimeout(this.fallbackProbeTimer);
    }
    this.fallbackProbeTimer = setTimeout(() => {
      this.fallbackProbeTimer = null;
      if (this.connGen !== gen || !this.transport?.isAlive || !this.mcpInitialized) return;
      if (this.discoveredTools.length === 0) {
        void this.probeTools(gen)
          .then(() => this.probeProjects(gen))
          .catch(() => {});
      } else if (this.authorizedProjects.length === 0) {
        void this.probeProjects(gen).catch(() => {});
      }
    }, 350);
  }

  private async probeTools(gen: number): Promise<void> {
    if (this.connGen !== gen || !this.transport?.isAlive || !this.mcpInitialized) return;
    await this.sendInternalProbe(gen, "tools", "tools/list", {});
  }

  private async probeProjects(gen: number): Promise<void> {
    if (this.connGen !== gen || !this.transport?.isAlive || !this.mcpInitialized) return;
    await this.sendInternalProbe(gen, "projects", "tools/call", {
      name: "list_projects",
      arguments: {},
    });
  }

  private sendInternalProbe(
    gen: number,
    kind: "tools" | "projects",
    method: string,
    params: Record<string, unknown>,
  ): Promise<void> {
    if (this.connGen !== gen || !this.transport?.isAlive) return Promise.resolve();
    const id = `__studio_probe_${++this.probeSeq}`;
    return new Promise<void>((resolveProbe) => {
      const timer = setTimeout(() => {
        this.pendingProbes.delete(id);
        resolveProbe();
      }, 3_000);
      this.pendingProbes.set(id, {
        kind,
        resolve: () => {
          clearTimeout(timer);
          resolveProbe();
        },
      });
      this.transport
        ?.writeMessage({
          jsonrpc: "2.0",
          id,
          method,
          params,
        })
        .catch(() => {
          clearTimeout(timer);
          this.pendingProbes.delete(id);
          resolveProbe();
        });
    });
  }

  private applyProbeResult(kind: "tools" | "projects", message: Record<string, unknown>): void {
    if (message.error) return;
    const result = message.result as Record<string, unknown> | undefined;
    if (!result) return;
    if (kind === "tools" && Array.isArray(result.tools)) {
      this.updateDiscoveredTools(result.tools);
      this.ready = true;
      if (this.state === "mcp_initialized" || this.state === "ws_connected") {
        this.state = "ready";
      }
      this.emitSnapshot();
    } else if (kind === "projects") {
      this.tryExtractProjectsFromToolResult(result);
    }
  }

  private handleDisconnectOrError(
    gen: number,
    info: { reason: string; code: number; authFailure: boolean },
  ): void {
    if (this.connGen !== gen || this.manualDisconnect) return;
    // Advance generation immediately so stale child-exit / socket-close pairs never double-trigger.
    const nextGen = ++this.connGen;

    this.clearActiveAttemptTimers();
    this.clearPendingProbes();
    this.pendingClientMethods.clear();

    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {
        // Ignore.
      }
    }

    const transport = this.transport;
    this.transport = null;
    if (transport) {
      this.lastStderrLines = transport.getStderrTail();
      void transport.stop().catch(() => {});
    }

    this.lastDisconnectedAt = new Date().toISOString();
    this.mcpInitialized = false;
    this.ready = false;
    this.discoveredTools = [];
    this.serverInfo = null;
    this.lastError = this.deps.security.redact(info.reason);

    if (info.authFailure) {
      this.nextReconnectAt = null;
      this.state = "auth_failed";
      this.emitSnapshot();
      return;
    }

    const cfg = this.deps.getConfig();
    const canRetry =
      cfg.autoReconnect &&
      (cfg.maxReconnectAttempts === 0 || this.reconnectAttempts < cfg.maxReconnectAttempts);

    if (!canRetry) {
      this.nextReconnectAt = null;
      this.state = "connection_failed";
      this.emitSnapshot();
      return;
    }

    this.reconnectAttempts += 1;
    const exp = Math.min(
      cfg.reconnectBaseMs * 2 ** (this.reconnectAttempts - 1),
      cfg.reconnectMaxMs,
    );
    const jittered = Math.round(exp * (0.8 + Math.random() * 0.4));
    const minDelay = Math.min(50, Math.max(10, cfg.reconnectBaseMs));
    const delayMs = Math.max(minDelay, Math.min(cfg.reconnectMaxMs, jittered));

    this.state = "reconnecting";
    this.nextReconnectAt = new Date(Date.now() + delayMs).toISOString();
    this.emitSnapshot();

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.connGen !== nextGen || this.manualDisconnect) return;
      void this.startConnectionAttempt().catch(() => {
        // Reconnect failures are recorded cleanly on state transitions.
      });
    }, delayMs);
  }

  private clearConnectTimer(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private clearKeepaliveTimers(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    if (this.inactivityTimer) {
      clearInterval(this.inactivityTimer);
      this.inactivityTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearActiveAttemptTimers(): void {
    this.clearConnectTimer();
    this.clearKeepaliveTimers();
    if (this.fallbackProbeTimer) {
      clearTimeout(this.fallbackProbeTimer);
      this.fallbackProbeTimer = null;
    }
  }

  private clearAllTimers(): void {
    this.clearActiveAttemptTimers();
    this.clearReconnectTimer();
  }

  private clearPendingProbes(): void {
    for (const p of this.pendingProbes.values()) {
      p.resolve({ jsonrpc: "2.0", error: { code: -32000, message: "Connection closed" } });
    }
    this.pendingProbes.clear();
  }

  private emitSnapshot(): void {
    this.deps.onSnapshot?.(this.getSnapshot());
  }
}
