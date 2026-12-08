import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { XiaozhiStatusSnapshot } from "../../../shared/types.ts";
import type { LocalOperatorAdapter } from "../../adapters/local-operator.ts";
import {
  extractXiaozhiUrlSecrets,
  type StudioSecurity,
  validateXiaozhiEndpointUrl,
} from "../../security.ts";
import {
  type XiaozhiConnectionConfig,
  XiaozhiWebSocketConnection,
} from "./connection.ts";
import { resolveAlhackerCommand, XiaozhiStdioTransport } from "./transport.ts";

export interface XiaozhiConfigPatch {
  endpointUrl?: string;
  clearEndpoint?: boolean;
  allowInsecureLocalWs?: boolean;
  autoConnect?: boolean;
  autoReconnect?: boolean;
  clientId?: string;
  maxReconnectAttempts?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  keepaliveIntervalMs?: number;
  maxMessageBytes?: number;
  connectNow?: boolean;
}

export interface XiaozhiBridgeOptions {
  dataDir: string;
  harnessRoot: string;
  security: StudioSecurity;
  operator: LocalOperatorAdapter;
  emitEvent: (event: string, data: unknown) => void;
  explicitBin?: string;
  envOverrides?: Record<string, string | undefined>;
  defaultConfig?: Partial<XiaozhiConnectionConfig>;
  explicitToken?: string;
}

interface StoredConfigFile extends Partial<XiaozhiConnectionConfig> {
  updatedAt?: string;
}

export class XiaozhiBridgeManager {
  private readonly configPath: string;
  private readonly clientCredPath: string;
  private readonly binCmd: string[];
  private readonly connection: XiaozhiWebSocketConnection;
  private config: XiaozhiConnectionConfig;
  private clientToken: string | undefined;
  private pythonFallbacks: { count: number; pids: number[] } = { count: 0, pids: [] };
  private fallbackCheckedAt = 0;
  private inspectPromise: Promise<void> | null = null;

  constructor(private readonly opts: XiaozhiBridgeOptions) {
    mkdirSync(opts.dataDir, { recursive: true, mode: 0o700 });
    this.configPath = join(opts.dataDir, "xiaozhi-config.json");
    this.clientCredPath = join(opts.dataDir, "xiaozhi-client.json");
    this.binCmd = resolveAlhackerCommand(opts.harnessRoot, opts.explicitBin);

    const envEndpoint = process.env.XIAOZHI_MCP_ENDPOINT?.trim() || undefined;
    const baseConfig: XiaozhiConnectionConfig = {
      endpointUrl: envEndpoint,
      allowInsecureLocalWs:
        process.env.XIAOZHI_ALLOW_INSECURE_LOCAL_WS === "1" ||
        Boolean(opts.defaultConfig?.allowInsecureLocalWs),
      autoConnect:
        process.env.XIAOZHI_AUTO_CONNECT === "1" ||
        Boolean(opts.defaultConfig?.autoConnect),
      autoReconnect:
        process.env.XIAOZHI_AUTO_RECONNECT !== "0" &&
        (opts.defaultConfig?.autoReconnect ?? true),
      clientId: process.env.XIAOZHI_CLIENT_ID?.trim() || opts.defaultConfig?.clientId || "xiaozhi",
      maxReconnectAttempts:
        opts.defaultConfig?.maxReconnectAttempts ??
        Number(process.env.XIAOZHI_MAX_RECONNECT_ATTEMPTS ?? 0),
      reconnectBaseMs:
        opts.defaultConfig?.reconnectBaseMs ??
        Number(process.env.XIAOZHI_RECONNECT_BASE_MS ?? 1_000),
      reconnectMaxMs:
        opts.defaultConfig?.reconnectMaxMs ??
        Number(process.env.XIAOZHI_RECONNECT_MAX_MS ?? 60_000),
      connectTimeoutMs: opts.defaultConfig?.connectTimeoutMs ?? 15_000,
      keepaliveIntervalMs:
        opts.defaultConfig?.keepaliveIntervalMs ??
        Number(process.env.XIAOZHI_KEEPALIVE_INTERVAL_MS ?? 30_000),
      inactivityTimeoutMs: opts.defaultConfig?.inactivityTimeoutMs ?? 0,
      maxMessageBytes:
        opts.defaultConfig?.maxMessageBytes ??
        Number(process.env.XIAOZHI_MAX_MESSAGE_BYTES ?? 4 * 1024 * 1024),
    };

    this.config = this.loadPersistedConfig(baseConfig);
    if (this.config.endpointUrl) {
      this.registerUrlSecrets(this.config.endpointUrl);
    }

    this.clientToken = this.loadStoredToken();
    if (this.clientToken) {
      this.opts.security.registerSecret(this.clientToken);
    }

    this.connection = new XiaozhiWebSocketConnection({
      security: opts.security,
      harnessRoot: opts.harnessRoot,
      binCmd: this.binCmd,
      envOverrides: opts.envOverrides,
      getToken: () => this.clientToken,
      getConfig: () => this.config,
      getPythonFallbacks: () => this.pythonFallbacks,
      onSnapshot: (snap) => {
        this.opts.emitEvent("xiaozhi.updated", snap);
      },
    });
  }

  getSnapshot(): XiaozhiStatusSnapshot {
    return this.connection.getSnapshot();
  }

  async getStatusWithDiagnostics(): Promise<XiaozhiStatusSnapshot> {
    await this.refreshPythonFallbackDetection(false);
    return this.connection.getSnapshot();
  }

  async start(): Promise<void> {
    await this.refreshPythonFallbackDetection(true);
    await this.ensureClientCredential().catch(() => undefined);
    await this.inspectAuthorizedProjectsOffline().catch(() => undefined);
    if (this.config.endpointUrl && this.config.autoConnect) {
      void this.connection.connect().catch(() => {
        // Error state already captured and emitted cleanly.
      });
    }
  }

  async stop(): Promise<void> {
    await this.connection.disconnect("Studio shutting down");
  }

  async ensureClientCredential(): Promise<string | undefined> {
    if (this.opts.explicitToken?.trim()) {
      this.clientToken = this.opts.explicitToken.trim();
      this.opts.security.registerSecret(this.clientToken);
      return this.clientToken;
    }

    const envTok = process.env.XIAOZHI_MCP_TOKEN?.trim();
    if (envTok) {
      this.clientToken = envTok;
      this.opts.security.registerSecret(envTok);
      return envTok;
    }

    const existing = this.loadStoredToken();
    if (existing) {
      this.clientToken = existing;
      this.opts.security.registerSecret(existing);
      return existing;
    }

    const token = await this.opts.operator
      .ensureClientCredentialFile(this.clientCredPath, this.config.clientId)
      .catch(() => undefined);
    if (token) {
      this.clientToken = token;
      this.opts.security.registerSecret(token);
    }
    return token;
  }

  async saveConfig(patch: XiaozhiConfigPatch): Promise<XiaozhiStatusSnapshot> {
    const nextAllowInsecure =
      patch.allowInsecureLocalWs !== undefined
        ? patch.allowInsecureLocalWs
        : this.config.allowInsecureLocalWs;

    let nextEndpoint = this.config.endpointUrl;
    let endpointChanged = false;

    if (patch.clearEndpoint) {
      nextEndpoint = undefined;
      endpointChanged = Boolean(this.config.endpointUrl);
    } else if (patch.endpointUrl !== undefined && patch.endpointUrl.trim() !== "") {
      const parsed = validateXiaozhiEndpointUrl(patch.endpointUrl, nextAllowInsecure);
      nextEndpoint = parsed.toString();
      this.registerUrlSecrets(nextEndpoint);
      endpointChanged = nextEndpoint !== this.config.endpointUrl;
    } else if (nextEndpoint) {
      // Re-validate stored endpoint if allowInsecureLocalWs was toggled off.
      validateXiaozhiEndpointUrl(nextEndpoint, nextAllowInsecure);
    }

    const nextClientId = patch.clientId?.trim() || this.config.clientId;
    const clientChanged = nextClientId !== this.config.clientId;

    this.config = {
      ...this.config,
      endpointUrl: nextEndpoint,
      allowInsecureLocalWs: nextAllowInsecure,
      autoConnect: patch.autoConnect ?? this.config.autoConnect,
      autoReconnect: patch.autoReconnect ?? this.config.autoReconnect,
      clientId: nextClientId,
      maxReconnectAttempts: patch.maxReconnectAttempts ?? this.config.maxReconnectAttempts,
      reconnectBaseMs: patch.reconnectBaseMs ?? this.config.reconnectBaseMs,
      reconnectMaxMs: patch.reconnectMaxMs ?? this.config.reconnectMaxMs,
      keepaliveIntervalMs: patch.keepaliveIntervalMs ?? this.config.keepaliveIntervalMs,
      maxMessageBytes: patch.maxMessageBytes ?? this.config.maxMessageBytes,
    };

    this.persistConfig();

    if (clientChanged) {
      this.clientToken = this.loadStoredToken();
      if (!this.clientToken) {
        await this.ensureClientCredential().catch(() => undefined);
      }
    }

    this.connection.syncInitialState();

    if (patch.clearEndpoint) {
      await this.connection.disconnect("Endpoint cleared by operator");
    } else if (patch.connectNow) {
      await this.connect();
    } else if (
      (endpointChanged || clientChanged) &&
      (this.connection.getState() === "ready" ||
        this.connection.getState() === "mcp_initialized" ||
        this.connection.getState() === "ws_connected" ||
        this.connection.getState() === "reconnecting")
    ) {
      await this.connection.reconnectNow().catch(() => {});
    }

    this.opts.emitEvent("xiaozhi.updated", this.getSnapshot());
    return this.getStatusWithDiagnostics();
  }

  async connect(): Promise<XiaozhiStatusSnapshot> {
    await this.ensureClientCredential().catch(() => undefined);
    try {
      await this.connection.connect();
    } catch {
      // Errors are captured cleanly in snapshot.lastError & state.
    }
    return this.getStatusWithDiagnostics();
  }

  async disconnect(): Promise<XiaozhiStatusSnapshot> {
    await this.connection.disconnect("Disconnected from Studio UI");
    return this.getStatusWithDiagnostics();
  }

  async reconnect(): Promise<XiaozhiStatusSnapshot> {
    await this.ensureClientCredential().catch(() => undefined);
    try {
      await this.connection.reconnectNow();
    } catch {
      // Captured in snapshot.
    }
    return this.getStatusWithDiagnostics();
  }

  async refresh(): Promise<XiaozhiStatusSnapshot> {
    await this.refreshPythonFallbackDetection(true);
    await this.ensureClientCredential().catch(() => undefined);
    const snap = this.connection.getSnapshot();
    if (snap.mcpInitialized) {
      await this.connection.refreshCapabilities();
    } else {
      await this.inspectAuthorizedProjectsOffline().catch(() => undefined);
    }
    const updated = this.getSnapshot();
    this.opts.emitEvent("xiaozhi.updated", updated);
    return updated;
  }

  async setProjectAccess(
    projectId: string,
    action: "grant" | "revoke",
  ): Promise<XiaozhiStatusSnapshot> {
    const trimmed = projectId.trim();
    if (!trimmed) throw new Error("Project ID is required.");
    await this.ensureClientCredential();
    await this.opts.operator.setMcpClientProjectGrant(this.config.clientId, trimmed, action);
    return this.refresh();
  }

  /**
   * Non-intrusive pre-flight query of daemon `list_projects` using dedicated `xiaozhi` MCP client
   * when the WebSocket is not yet connected. Leaves zero child processes behind.
   */
  private async inspectAuthorizedProjectsOffline(): Promise<void> {
    if (this.inspectPromise) return this.inspectPromise;
    const token = this.clientToken;
    if (!token) return;
    const daemon = await this.opts.operator.daemonStatus().catch(() => ({ running: false }));
    if (!daemon.running) return;

    this.inspectPromise = (async () => {
      let resolved = false;
      let finishProbe: (() => void) | undefined;
      const donePromise = new Promise<void>((res) => {
        finishProbe = () => {
          if (resolved) return;
          resolved = true;
          res();
        };
      });

      const transport = new XiaozhiStdioTransport({
        binCmd: this.binCmd,
        cwd: this.opts.harnessRoot,
        token,
        env: this.opts.envOverrides,
        security: this.opts.security,
        onMessage: (msg) => {
          if (Array.isArray(msg)) return;
          if (msg.id === "__inspect_init") {
            void transport
              .writeMessage({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })
              .then(() =>
                transport.writeMessage({
                  jsonrpc: "2.0",
                  id: "__inspect_projects",
                  method: "tools/call",
                  params: { name: "list_projects", arguments: {} },
                }),
              )
              .catch(() => finishProbe?.());
            return;
          }
          if (msg.id === "__inspect_projects") {
            const content = (msg.result as { content?: Array<{ text?: string }> } | undefined)
              ?.content;
            const text = content?.[0]?.text;
            if (text) {
              try {
                const parsed = JSON.parse(text) as {
                  projects?: Array<{ id?: string } | string>;
                  selected?: string | null;
                };
                if (Array.isArray(parsed.projects)) {
                  const ids = parsed.projects
                    .map((p) => (typeof p === "string" ? p : p.id ?? ""))
                    .filter(Boolean);
                  this.connection.setAuthorizedProjectsCache(ids, parsed.selected ?? null);
                }
              } catch {
                // Ignore non-JSON result.
              }
            }
            finishProbe?.();
          }
        },
        onExit: () => finishProbe?.(),
      });

      const timeout = setTimeout(() => finishProbe?.(), 3_500);
      try {
        transport.start();
        await transport.writeMessage({
          jsonrpc: "2.0",
          id: "__inspect_init",
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "alhacker-studio-inspector", version: "0.1.0" },
          },
        });
        await donePromise;
      } catch {
        // Offline / incompatible check ignored cleanly.
      } finally {
        clearTimeout(timeout);
        await transport.stop().catch(() => {});
        this.inspectPromise = null;
      }
    })();

    return this.inspectPromise;
  }

  private async refreshPythonFallbackDetection(force: boolean): Promise<void> {
    if (!force && Date.now() - this.fallbackCheckedAt < 2_000) return;
    this.fallbackCheckedAt = Date.now();
    try {
      const proc = Bun.spawn(["pgrep", "-f", "mcp_pipe\\.py"], {
        stdout: "pipe",
        stderr: "ignore",
      });
      const out = await Promise.race([
        new Response(proc.stdout).text(),
        new Promise<string>((res) => setTimeout(() => res(""), 800)),
      ]);
      await proc.exited.catch(() => {});
      const pids = out
        .split(/\s+/)
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
      this.pythonFallbacks = { count: pids.length, pids };
    } catch {
      this.pythonFallbacks = { count: 0, pids: [] };
    }
  }

  private registerUrlSecrets(rawUrl: string): void {
    for (const s of extractXiaozhiUrlSecrets(rawUrl)) {
      this.opts.security.registerSecret(s);
    }
  }

  private loadPersistedConfig(defaults: XiaozhiConnectionConfig): XiaozhiConnectionConfig {
    if (!existsSync(this.configPath)) {
      return defaults;
    }
    try {
      const raw = JSON.parse(readFileSync(this.configPath, "utf8")) as StoredConfigFile;
      return {
        ...defaults,
        endpointUrl:
          typeof raw.endpointUrl === "string" && raw.endpointUrl.trim()
            ? raw.endpointUrl.trim()
            : defaults.endpointUrl,
        allowInsecureLocalWs:
          typeof raw.allowInsecureLocalWs === "boolean"
            ? raw.allowInsecureLocalWs
            : defaults.allowInsecureLocalWs,
        autoConnect: typeof raw.autoConnect === "boolean" ? raw.autoConnect : defaults.autoConnect,
        autoReconnect:
          typeof raw.autoReconnect === "boolean" ? raw.autoReconnect : defaults.autoReconnect,
        clientId:
          typeof raw.clientId === "string" && raw.clientId.trim()
            ? raw.clientId.trim()
            : defaults.clientId,
        maxReconnectAttempts:
          typeof raw.maxReconnectAttempts === "number"
            ? raw.maxReconnectAttempts
            : defaults.maxReconnectAttempts,
        reconnectBaseMs:
          typeof raw.reconnectBaseMs === "number" ? raw.reconnectBaseMs : defaults.reconnectBaseMs,
        reconnectMaxMs:
          typeof raw.reconnectMaxMs === "number" ? raw.reconnectMaxMs : defaults.reconnectMaxMs,
        keepaliveIntervalMs:
          typeof raw.keepaliveIntervalMs === "number"
            ? raw.keepaliveIntervalMs
            : defaults.keepaliveIntervalMs,
        maxMessageBytes:
          typeof raw.maxMessageBytes === "number" ? raw.maxMessageBytes : defaults.maxMessageBytes,
      };
    } catch {
      return defaults;
    }
  }

  private persistConfig(): void {
    const payload: StoredConfigFile = {
      endpointUrl: this.config.endpointUrl,
      allowInsecureLocalWs: this.config.allowInsecureLocalWs,
      autoConnect: this.config.autoConnect,
      autoReconnect: this.config.autoReconnect,
      clientId: this.config.clientId,
      maxReconnectAttempts: this.config.maxReconnectAttempts,
      reconnectBaseMs: this.config.reconnectBaseMs,
      reconnectMaxMs: this.config.reconnectMaxMs,
      keepaliveIntervalMs: this.config.keepaliveIntervalMs,
      maxMessageBytes: this.config.maxMessageBytes,
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(this.configPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
  }

  private loadStoredToken(): string | undefined {
    if (!existsSync(this.clientCredPath)) return undefined;
    try {
      const parsed = JSON.parse(readFileSync(this.clientCredPath, "utf8")) as {
        clientId?: string;
        token?: string;
      };
      const tok = parsed.token?.trim();
      if (
        tok &&
        !tok.includes("[REDACTED") &&
        /^[A-Za-z0-9._-]{24,}$/.test(tok) &&
        (!parsed.clientId || parsed.clientId === this.config.clientId)
      ) {
        return tok;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }
}
