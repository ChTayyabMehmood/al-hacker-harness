/**
 * Complete Model Context Protocol (MCP) Client Manager supporting:
 * - Local stdio (`StdioClientTransport` with restricted env, cwd, timeout & exit cleanup)
 * - Remote Streamable HTTP (`StreamableHTTPClientTransport` with HTTPS/loopback guard,
 *   same-origin redirect enforcement, custom headers, Bearer & official MCP OAuth 2.0)
 * - Legacy SSE (`SSEClientTransport`)
 * - Paginated tool/resource/prompt discovery, raw JSON Schema preservation & validation,
 *   collision-safe namespacing, live `tools/list_changed` refresh, and clean disconnect cleanup.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError, auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  ToolListChangedNotificationSchema,
  type Prompt,
  type Resource,
  type ResourceTemplate,
  type ServerCapabilities,
  type Tool as SdkMcpTool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { McpServerEntryConfig } from "../../config/schema.ts";
import { buildRestrictedEnv } from "../../infrastructure/process/runner.ts";
import { HarnessError } from "../../shared/errors.ts";
import { redactSecrets } from "../../shared/sanitize.ts";
import { HARNESS_NAME, HARNESS_VERSION } from "../../shared/version.ts";
import { validateEndpointUrl } from "../providers/sse.ts";
import type { ToolRegistry } from "../tools/registry.ts";
import type { ToolDefinition } from "../tools/types.ts";
import { sanitizeMcpText, validateJsonSchema } from "./json-schema.ts";
import { HarnessMcpOAuthProvider, McpOAuthStore, startMcpOAuthCallbackListener } from "./oauth.ts";

export type McpServerConfig = Partial<McpServerEntryConfig> & {
  command?: string;
  url?: string;
  trusted: boolean;
};

export type McpServerState =
  | "disabled"
  | "configured"
  | "connecting"
  | "auth_required"
  | "connected"
  | "disconnected"
  | "failed"
  | "restart_required";

export interface McpServerStatusView {
  name: string;
  transport: "stdio" | "streamable-http" | "sse";
  target: string;
  command: string;
  trusted: boolean;
  enabled: boolean;
  connected: boolean;
  state: McpServerState;
  tools: string[];
  capabilities?: ServerCapabilities;
  sessionId?: string;
  lastError?: string;
  authUrl?: string;
  source: "user" | "project";
}

export interface ConnectedMcpServer {
  name: string;
  config: McpServerEntryConfig;
  client: Client;
  transport: Transport;
  tools: string[];
  capabilities?: ServerCapabilities;
  sessionId?: string;
  oauthProvider?: HarnessMcpOAuthProvider;
}

const MAX_DISCOVERY_PAGES = 50;

function normalizeMcpConfig(raw: McpServerConfig): McpServerEntryConfig {
  const transport = raw.transport ?? (raw.url ? "streamable-http" : "stdio");
  return {
    transport,
    command: raw.command,
    args: raw.args ?? [],
    cwd: raw.cwd,
    env: raw.env ?? {},
    url: raw.url,
    headers: raw.headers ?? {},
    allowInsecureHttp: raw.allowInsecureHttp ?? false,
    auth: raw.auth,
    enabled: raw.enabled ?? true,
    trusted: Boolean(raw.trusted),
    timeoutMs: raw.timeoutMs ?? 15_000,
    startupTimeoutMs: raw.startupTimeoutMs ?? 15_000,
    source: raw.source ?? "user",
  };
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new HarnessError("CANCELLED", `${label} cancelled`));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new HarnessError("CANCELLED", `${label} cancelled`));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new HarnessError("TIMEOUT", `${label} timed out after ${timeoutMs}ms`, { retryable: true }),
      );
    }, timeoutMs);
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

export class McpManager {
  private readonly servers = new Map<string, McpServerEntryConfig>();
  private readonly connected = new Map<string, ConnectedMcpServer>();
  private readonly states = new Map<string, McpServerState>();
  private readonly errors = new Map<string, string>();
  private readonly authUrls = new Map<string, string>();
  private readonly connecting = new Map<string, Promise<string[]>>();
  private readonly oauthStore: McpOAuthStore;
  private readonly tokenLookup: (envVar: string) => string | undefined;

  constructor(
    configs: Record<string, McpServerConfig> = {},
    options?: {
      oauthStore?: McpOAuthStore;
      tokenLookup?: (envVar: string) => string | undefined;
    },
  ) {
    this.oauthStore = options?.oauthStore ?? new McpOAuthStore();
    this.tokenLookup = options?.tokenLookup ?? ((k) => process.env[k]?.trim() || undefined);
    for (const [name, cfg] of Object.entries(configs)) {
      this.registerConfig(name, cfg);
    }
  }

  registerConfig(name: string, config: McpServerConfig): void {
    const norm = normalizeMcpConfig(config);
    const wasConnected = this.connected.has(name);
    this.servers.set(name, norm);
    if (!norm.enabled) {
      this.states.set(name, "disabled");
    } else if (wasConnected) {
      this.states.set(name, "restart_required");
    } else {
      this.states.set(name, "configured");
    }
  }

  removeConfig(name: string): boolean {
    return this.servers.delete(name);
  }

  getConfig(name: string): McpServerEntryConfig | undefined {
    return this.servers.get(name);
  }

  listServers(): McpServerStatusView[] {
    const out: McpServerStatusView[] = [];
    for (const [name, cfg] of this.servers.entries()) {
      const conn = this.connected.get(name);
      const target =
        cfg.transport === "stdio"
          ? [cfg.command ?? "", ...cfg.args].join(" ").trim()
          : (cfg.url ?? "");
      out.push({
        name,
        transport: cfg.transport,
        target,
        command: target,
        trusted: cfg.trusted,
        enabled: cfg.enabled,
        connected: Boolean(conn),
        state: this.states.get(name) ?? (cfg.enabled ? "configured" : "disabled"),
        tools: conn?.tools ?? [],
        capabilities: conn?.capabilities,
        sessionId: conn?.sessionId,
        lastError: this.errors.get(name),
        authUrl: this.authUrls.get(name),
        source: cfg.source ?? "user",
      });
    }
    return out;
  }

  async connectServer(name: string, registry: ToolRegistry): Promise<string[]> {
    const existing = this.connected.get(name);
    if (existing) {
      return existing.tools;
    }
    const inflight = this.connecting.get(name);
    if (inflight) {
      return inflight;
    }

    const promise = this.connectServerInternal(name, registry).finally(() => {
      this.connecting.delete(name);
    });
    this.connecting.set(name, promise);
    return promise;
  }

  private buildRemoteHeaders(cfg: McpServerEntryConfig): {
    headers: Record<string, string>;
    secrets: string[];
  } {
    const headers: Record<string, string> = { ...cfg.headers };
    const secrets: string[] = [];
    for (const [k, v] of Object.entries(headers)) {
      if (/auth|key|token|secret/i.test(k) && v.trim()) {
        secrets.push(v.trim());
      }
    }
    if (cfg.auth?.type === "bearer" && cfg.auth.tokenEnv) {
      const token = this.tokenLookup(cfg.auth.tokenEnv);
      if (!token) {
        throw new HarnessError(
          "AUTH_ERROR",
          `Missing bearer token in env var ${cfg.auth.tokenEnv}`,
        );
      }
      headers.Authorization = `Bearer ${token}`;
      secrets.push(token);
    }
    return { headers, secrets };
  }

  private async createTransport(
    name: string,
    cfg: McpServerEntryConfig,
    oauthProvider?: HarnessMcpOAuthProvider,
  ): Promise<{ transport: Transport; secrets: string[] }> {
    if (cfg.transport === "stdio") {
      if (!cfg.command) {
        throw new HarnessError("VALIDATION_ERROR", `MCP stdio server "${name}" missing command`);
      }
      const envSecrets = Object.values(cfg.env).filter((v) => v.length >= 6);
      const transport = new StdioClientTransport({
        command: cfg.command,
        args: cfg.args,
        cwd: cfg.cwd,
        env: buildRestrictedEnv(cfg.env),
        stderr: "pipe",
      });
      return { transport, secrets: envSecrets };
    }

    if (!cfg.url) {
      throw new HarnessError("VALIDATION_ERROR", `MCP remote server "${name}" missing url`);
    }
    const safeUrl = validateEndpointUrl(cfg.url, { allowInsecureHttp: cfg.allowInsecureHttp });
    const { headers, secrets } = this.buildRemoteHeaders(cfg);
    const parsedUrl = new URL(safeUrl);

    if (cfg.transport === "sse") {
      const transport = new SSEClientTransport(parsedUrl, {
        requestInit: { headers },
        authProvider: oauthProvider,
      });
      return { transport, secrets };
    }

    const transport = new StreamableHTTPClientTransport(parsedUrl, {
      requestInit: { headers },
      authProvider: oauthProvider,
      redirectPolicy: "same-origin",
      reconnectionOptions: {
        initialReconnectionDelay: 1000,
        maxReconnectionDelay: 10_000,
        reconnectionDelayGrowFactor: 1.5,
        maxRetries: 2,
      },
    });
    return { transport, secrets };
  }

  private unregisterToolsForServer(tools: readonly string[], registry: ToolRegistry): void {
    for (const toolName of tools) {
      registry.unregister(toolName);
    }
  }

  private registerDiscoveredTools(
    name: string,
    cfg: McpServerEntryConfig,
    client: Client,
    mcpTools: SdkMcpTool[],
    registry: ToolRegistry,
    secrets: readonly string[],
  ): string[] {
    const registeredNames: string[] = [];
    const seenInServer = new Set<string>();

    for (const mcpTool of mcpTools) {
      let candidate = `mcp_${name}_${mcpTool.name}`.replace(/[^A-Za-z0-9_-]/g, "_");
      if (seenInServer.has(candidate) || registry.get(candidate)) {
        let suffix = 2;
        while (
          seenInServer.has(`${candidate}_${suffix}`) ||
          registry.get(`${candidate}_${suffix}`)
        ) {
          suffix += 1;
        }
        candidate = `${candidate}_${suffix}`;
      }
      seenInServer.add(candidate);
      registeredNames.push(candidate);

      const safeDescription = sanitizeMcpText(mcpTool.description ?? mcpTool.name, 600);
      const rawSchema =
        typeof mcpTool.inputSchema === "object" && mcpTool.inputSchema !== null
          ? ({ ...mcpTool.inputSchema } as Record<string, unknown>)
          : { type: "object" };

      const def: ToolDefinition<Record<string, unknown>> = {
        name: candidate,
        verb: `MCP:${name}`,
        description: `[MCP ${name}] ${safeDescription}`,
        // Treat MCP server annotations as untrusted hints; always require explicit authorization.
        category: "network",
        risk: "high",
        readOnly: false,
        concurrencySafe: false,
        timeoutMs: cfg.timeoutMs,
        inputSchema: z.record(z.string(), z.unknown()),
        rawJsonSchema: rawSchema,
        validateInput(raw) {
          if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
            return { ok: false, error: "MCP tool arguments must be a JSON object" };
          }
          const checked = validateJsonSchema(rawSchema, raw);
          if (!checked.ok) {
            return { ok: false, error: checked.errors.slice(0, 4).join("; ") };
          }
          return { ok: true, data: raw as Record<string, unknown> };
        },
        describeTarget(input) {
          const preview = redactSecrets(sanitizeMcpText(JSON.stringify(input), 120), secrets);
          return `${mcpTool.name} ${preview}`;
        },
        describeReason() {
          return `Invoke external MCP tool ${mcpTool.name} on server ${name}`;
        },
        async execute(input, ctx) {
          if (!connectedServerStillActive(client)) {
            throw new HarnessError("NETWORK_ERROR", `MCP server "${name}" disconnected`);
          }
          if (ctx.signal.aborted) {
            throw new HarnessError("CANCELLED", `MCP call ${name}.${mcpTool.name} cancelled`);
          }
          const callPromise = client.callTool({ name: mcpTool.name, arguments: input }, undefined, {
            signal: ctx.signal,
          });
          callPromise.catch(() => {});
          const callRes = await withTimeout(
            callPromise,
            cfg.timeoutMs,
            `MCP call ${name}.${mcpTool.name}`,
            ctx.signal,
          );
          const contentBlocks = Array.isArray(callRes.content) ? callRes.content : [];
          const formattedBlocks: string[] = [];
          for (const block of contentBlocks) {
            if (typeof block === "object" && block !== null && "type" in block) {
              const b = block as Record<string, unknown>;
              if (b.type === "text" && typeof b.text === "string") {
                formattedBlocks.push(b.text);
              } else if (b.type === "image") {
                formattedBlocks.push(
                  `[image mime=${String(b.mimeType ?? "unknown")} bytes=${typeof b.data === "string" ? b.data.length : 0}]`,
                );
              } else if (
                b.type === "resource" &&
                typeof b.resource === "object" &&
                b.resource !== null
              ) {
                const r = b.resource as Record<string, unknown>;
                formattedBlocks.push(
                  `[resource uri=${String(r.uri ?? "")}] ${typeof r.text === "string" ? r.text : ""}`,
                );
              } else {
                formattedBlocks.push(JSON.stringify(b));
              }
            } else {
              formattedBlocks.push(JSON.stringify(block));
            }
          }
          if (callRes.structuredContent !== undefined) {
            formattedBlocks.push(
              `[structuredContent]\n${JSON.stringify(callRes.structuredContent, null, 2)}`,
            );
          }

          const rawText = redactSecrets(sanitizeMcpText(formattedBlocks.join("\n"), 500_000), [
            ...(ctx.knownSecrets ?? []),
            ...secrets,
          ]);

          let artifactId: string | undefined;
          let boundedText = rawText;
          if (rawText.length > ctx.maxOutputChars) {
            if (ctx.artifacts) {
              const saved = ctx.artifacts.saveText(`mcp_${name}_${mcpTool.name}`, rawText);
              artifactId = saved.artifactId;
              boundedText = `${rawText.slice(0, ctx.maxOutputChars)}\n\n[Truncated ${rawText.length} chars; full output saved to artifact ${artifactId}]`;
            } else {
              boundedText = `${rawText.slice(0, ctx.maxOutputChars)}\n\n[Truncated ${rawText.length} chars]`;
            }
          }

          const isErr = Boolean(callRes.isError);
          return {
            summary: isErr ? `MCP error (${mcpTool.name})` : `MCP ok (${mcpTool.name})`,
            outputText: boundedText || "(empty MCP response)",
            artifactId,
            exitCode: isErr ? 1 : 0,
            metadata:
              callRes.structuredContent !== undefined
                ? { structuredContent: callRes.structuredContent }
                : undefined,
          };
        },
      };

      registry.register(def);
    }

    return registeredNames;
  }

  private async listAllToolsPaginated(client: Client, timeoutMs: number): Promise<SdkMcpTool[]> {
    const caps = client.getServerCapabilities();
    if (caps && caps.tools === undefined) {
      return [];
    }
    const tools: SdkMcpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_DISCOVERY_PAGES; page += 1) {
      const res = await withTimeout(
        client.listTools(cursor ? { cursor } : undefined),
        timeoutMs,
        "MCP listTools",
      );
      tools.push(...res.tools);
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    return tools;
  }

  private async connectServerInternal(name: string, registry: ToolRegistry): Promise<string[]> {
    const cfg = this.servers.get(name);
    if (!cfg) {
      throw new HarnessError("NOT_FOUND", `MCP server "${name}" is not configured`);
    }
    if (!cfg.enabled) {
      this.states.set(name, "disabled");
      throw new HarnessError("PERMISSION_DENIED", `MCP server "${name}" is disabled`);
    }
    if (!cfg.trusted) {
      this.states.set(name, "failed");
      const msg = `Refusing to start untrusted MCP server "${name}". Explicitly mark trusted=true after reviewing its config.`;
      this.errors.set(name, msg);
      throw new HarnessError("PERMISSION_DENIED", msg);
    }

    this.states.set(name, "connecting");
    this.errors.delete(name);
    this.authUrls.delete(name);

    const oauthProvider =
      cfg.auth?.type === "oauth" && cfg.url
        ? new HarnessMcpOAuthProvider(name, cfg.url, this.oauthStore, {
            scopes: cfg.auth.scopes,
          })
        : undefined;

    const { transport, secrets } = await this.createTransport(name, cfg, oauthProvider);
    const client = new Client({ name: HARNESS_NAME, version: HARNESS_VERSION });

    transport.onclose = () => {
      const existing = this.connected.get(name);
      if (existing && existing.client === client) {
        this.unregisterToolsForServer(existing.tools, registry);
        this.connected.delete(name);
        if (this.states.get(name) !== "disabled") {
          this.states.set(name, "disconnected");
        }
      }
    };
    transport.onerror = (err) => {
      const msg = redactSecrets(err.message, secrets);
      this.errors.set(name, msg);
    };

    try {
      await withTimeout(client.connect(transport), cfg.startupTimeoutMs, `MCP connect ${name}`);
      const capabilities = client.getServerCapabilities();
      const mcpTools = await this.listAllToolsPaginated(client, cfg.timeoutMs);
      const registeredNames = this.registerDiscoveredTools(
        name,
        cfg,
        client,
        mcpTools,
        registry,
        secrets,
      );

      client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
        try {
          await this.refreshTools(name, registry);
        } catch {
          // Ignore background notification refresh errors; next call reflects state.
        }
      });

      const sessionId =
        transport instanceof StreamableHTTPClientTransport ? transport.sessionId : undefined;

      this.connected.set(name, {
        name,
        config: cfg,
        client,
        transport,
        tools: registeredNames,
        capabilities,
        sessionId,
        oauthProvider,
      });
      this.states.set(name, "connected");
      return registeredNames;
    } catch (err) {
      try {
        await client.close();
      } catch {
        // ignore close failure on partial init
      }
      try {
        await transport.close();
      } catch {
        // ignore close failure
      }

      if (err instanceof UnauthorizedError) {
        this.states.set(name, "auth_required");
        if (oauthProvider?.lastAuthorizationUrl) {
          this.authUrls.set(name, oauthProvider.lastAuthorizationUrl.toString());
        }
        const msg = `MCP server "${name}" requires OAuth authorization (${oauthProvider?.lastAuthorizationUrl?.toString() ?? `run \`alhacker mcp auth ${name}\``})`;
        this.errors.set(name, msg);
        throw new HarnessError("AUTH_ERROR", msg, { cause: err });
      }

      this.states.set(name, "failed");
      const msg = redactSecrets(err instanceof Error ? err.message : String(err), secrets);
      this.errors.set(name, msg);
      throw err instanceof HarnessError
        ? err
        : new HarnessError("NETWORK_ERROR", `Failed to connect MCP server "${name}": ${msg}`, {
            cause: err,
          });
    }
  }

  async authenticateOAuth(
    name: string,
    openBrowserUrl?: (url: string) => void,
  ): Promise<{ ok: boolean; authUrl?: string; message: string }> {
    const cfg = this.servers.get(name);
    if (!cfg?.url || cfg.auth?.type !== "oauth") {
      throw new HarnessError(
        "VALIDATION_ERROR",
        `MCP server "${name}" is not configured for remote OAuth`,
      );
    }

    const listener = startMcpOAuthCallbackListener(120_000);
    try {
      let launchedUrl = "";
      const provider = new HarnessMcpOAuthProvider(name, cfg.url, this.oauthStore, {
        callbackUrl: listener.callbackUrl,
        scopes: cfg.auth.scopes,
        onRedirect: (u) => {
          launchedUrl = u.toString();
          this.authUrls.set(name, launchedUrl);
          openBrowserUrl?.(launchedUrl);
        },
      });
      const step1 = await auth(provider, { serverUrl: cfg.url });
      if (step1 === "AUTHORIZED") {
        this.states.set(name, "configured");
        return { ok: true, message: `OAuth tokens already valid for ${name}` };
      }
      const { code } = await listener.waitForCode();
      const step2 = await auth(provider, { serverUrl: cfg.url, authorizationCode: code });
      if (step2 === "AUTHORIZED") {
        this.states.set(name, "configured");
        this.errors.delete(name);
        return { ok: true, authUrl: launchedUrl, message: `OAuth authenticated for ${name}` };
      }
      return { ok: false, authUrl: launchedUrl, message: `OAuth flow incomplete for ${name}` };
    } finally {
      listener.close();
    }
  }

  async refreshTools(name: string, registry: ToolRegistry): Promise<string[]> {
    const conn = this.connected.get(name);
    if (!conn) {
      throw new HarnessError("NOT_FOUND", `MCP server "${name}" is not connected`);
    }
    this.unregisterToolsForServer(conn.tools, registry);
    const mcpTools = await this.listAllToolsPaginated(conn.client, conn.config.timeoutMs);
    const { secrets } = this.buildRemoteHeaders(conn.config);
    const nextTools = this.registerDiscoveredTools(
      name,
      conn.config,
      conn.client,
      mcpTools,
      registry,
      secrets,
    );
    conn.tools = nextTools;
    return nextTools;
  }

  async disconnectServer(name: string, registry?: ToolRegistry): Promise<boolean> {
    const conn = this.connected.get(name);
    if (!conn) {
      return false;
    }
    if (registry) {
      this.unregisterToolsForServer(conn.tools, registry);
    }
    this.connected.delete(name);
    try {
      await conn.client.close();
    } catch {
      // Best-effort close.
    }
    try {
      await conn.transport.close();
    } catch {
      // Best-effort close.
    }
    this.states.set(name, conn.config.enabled ? "disconnected" : "disabled");
    return true;
  }

  async reconnectServer(name: string, registry: ToolRegistry): Promise<string[]> {
    await this.disconnectServer(name, registry);
    return this.connectServer(name, registry);
  }

  listTrustedConfiguredUnconnectedNames(): string[] {
    const names: string[] = [];
    for (const [name, cfg] of this.servers.entries()) {
      if (cfg.enabled && cfg.trusted && !this.connected.has(name)) {
        names.push(name);
      }
    }
    return names.sort();
  }

  async connectMatchingTrustedServers(
    query: string,
    registry: ToolRegistry,
  ): Promise<Array<{ name: string; tools: string[]; error?: string }>> {
    const q = query.trim().toLowerCase();
    const tokens = q && q !== "*" ? q.split(/[\s,]+/).filter(Boolean) : [];
    const results: Array<{ name: string; tools: string[]; error?: string }> = [];

    for (const [name, cfg] of this.servers.entries()) {
      if (!cfg.enabled || !cfg.trusted || this.connected.has(name)) continue;
      const lowerName = name.toLowerCase();
      const targetText =
        `${lowerName} ${cfg.command ?? ""} ${(cfg.args ?? []).join(" ")} ${cfg.url ?? ""}`.toLowerCase();
      const matched =
        q === "*" ||
        tokens.some((rawTok) => {
          const tok = rawTok.replace(/^mcp:/, "mcp_");
          const bareTok = rawTok.replace(/^mcp[:_]/, "");
          return (
            rawTok === "mcp" ||
            tok.startsWith(`mcp_${lowerName}`) ||
            lowerName.includes(rawTok) ||
            (bareTok.length > 0 && (lowerName.includes(bareTok) || targetText.includes(bareTok))) ||
            targetText.includes(rawTok) ||
            (rawTok.startsWith("browser") && targetText.includes("playwright"))
          );
        });
      if (!matched) continue;
      try {
        const tools = await this.connectServer(name, registry);
        results.push({ name, tools });
      } catch (err) {
        results.push({
          name,
          tools: [],
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return results;
  }

  async disableServer(name: string, registry?: ToolRegistry): Promise<void> {
    const cfg = this.servers.get(name);
    if (!cfg) {
      throw new HarnessError("NOT_FOUND", `MCP server "${name}" is not configured`);
    }
    cfg.enabled = false;
    await this.disconnectServer(name, registry);
    this.states.set(name, "disabled");
  }

  enableServer(name: string): void {
    const cfg = this.servers.get(name);
    if (!cfg) {
      throw new HarnessError("NOT_FOUND", `MCP server "${name}" is not configured`);
    }
    cfg.enabled = true;
    if (!this.connected.has(name)) {
      this.states.set(name, "configured");
    }
  }

  async removeServer(name: string, registry?: ToolRegistry): Promise<boolean> {
    await this.disconnectServer(name, registry);
    this.states.delete(name);
    this.errors.delete(name);
    this.authUrls.delete(name);
    return this.servers.delete(name);
  }

  async listResources(name: string): Promise<{
    resources: Resource[];
    templates: ResourceTemplate[];
  }> {
    const conn = this.connected.get(name);
    if (!conn) {
      throw new HarnessError("NOT_FOUND", `MCP server "${name}" is not connected`);
    }
    if (!conn.capabilities?.resources) {
      return { resources: [], templates: [] };
    }
    const resources: Resource[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < MAX_DISCOVERY_PAGES; i += 1) {
      const res = await withTimeout(
        conn.client.listResources(cursor ? { cursor } : undefined),
        conn.config.timeoutMs,
        `MCP listResources ${name}`,
      );
      resources.push(...res.resources);
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }

    const templates: ResourceTemplate[] = [];
    let tCursor: string | undefined;
    for (let i = 0; i < MAX_DISCOVERY_PAGES; i += 1) {
      const res = await withTimeout(
        conn.client.listResourceTemplates(tCursor ? { cursor: tCursor } : undefined),
        conn.config.timeoutMs,
        `MCP listResourceTemplates ${name}`,
      );
      templates.push(...res.resourceTemplates);
      if (!res.nextCursor) break;
      tCursor = res.nextCursor;
    }
    return { resources, templates };
  }

  async readResource(name: string, uri: string): Promise<string> {
    const conn = this.connected.get(name);
    if (!conn) {
      throw new HarnessError("NOT_FOUND", `MCP server "${name}" is not connected`);
    }
    if (!conn.capabilities?.resources) {
      throw new HarnessError(
        "UNSUPPORTED_CAPABILITY",
        `MCP server "${name}" does not support resources`,
      );
    }
    const res = await withTimeout(
      conn.client.readResource({ uri }),
      conn.config.timeoutMs,
      `MCP readResource ${name}`,
    );
    return res.contents
      .map((c) => {
        if ("text" in c && typeof c.text === "string") {
          return sanitizeMcpText(c.text, 200_000);
        }
        return `[binary resource uri=${c.uri} mime=${String(c.mimeType ?? "application/octet-stream")}]`;
      })
      .join("\n\n");
  }

  async listPrompts(name: string): Promise<Prompt[]> {
    const conn = this.connected.get(name);
    if (!conn) {
      throw new HarnessError("NOT_FOUND", `MCP server "${name}" is not connected`);
    }
    if (!conn.capabilities?.prompts) {
      return [];
    }
    const prompts: Prompt[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < MAX_DISCOVERY_PAGES; i += 1) {
      const res = await withTimeout(
        conn.client.listPrompts(cursor ? { cursor } : undefined),
        conn.config.timeoutMs,
        `MCP listPrompts ${name}`,
      );
      prompts.push(...res.prompts);
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    return prompts;
  }

  async getPrompt(
    name: string,
    promptName: string,
    args?: Record<string, string>,
  ): Promise<string> {
    const conn = this.connected.get(name);
    if (!conn) {
      throw new HarnessError("NOT_FOUND", `MCP server "${name}" is not connected`);
    }
    if (!conn.capabilities?.prompts) {
      throw new HarnessError(
        "UNSUPPORTED_CAPABILITY",
        `MCP server "${name}" does not support prompts`,
      );
    }
    const res = await withTimeout(
      conn.client.getPrompt({ name: promptName, arguments: args }),
      conn.config.timeoutMs,
      `MCP getPrompt ${name}`,
    );
    return res.messages
      .map((m) => {
        const content =
          typeof m.content === "object" && m.content !== null && "text" in m.content
            ? String((m.content as { text: unknown }).text)
            : JSON.stringify(m.content);
        return `[${m.role}] ${sanitizeMcpText(content, 50_000)}`;
      })
      .join("\n");
  }

  async closeAll(registry?: ToolRegistry): Promise<void> {
    for (const name of Array.from(this.connected.keys())) {
      await this.disconnectServer(name, registry);
    }
  }
}

function connectedServerStillActive(client: Client): boolean {
  return Boolean(client.transport);
}
