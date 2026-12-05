import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { buildRestrictedEnv } from "../../infrastructure/process/runner.ts";
import { HarnessError } from "../../shared/errors.ts";
import { HARNESS_NAME, HARNESS_VERSION } from "../../shared/version.ts";
import type { ToolRegistry } from "../tools/registry.ts";
import type { ToolDefinition } from "../tools/types.ts";

export interface McpServerConfig {
  command: string;
  args: string[];
  env: Record<string, string>;
  trusted: boolean;
}

export interface ConnectedMcpServer {
  name: string;
  client: Client;
  transport: StdioClientTransport;
  tools: string[];
}

export class McpManager {
  private readonly servers = new Map<string, McpServerConfig>();
  private readonly connected = new Map<string, ConnectedMcpServer>();

  constructor(configs: Record<string, McpServerConfig> = {}) {
    for (const [name, cfg] of Object.entries(configs)) {
      this.servers.set(name, cfg);
    }
  }

  registerConfig(name: string, config: McpServerConfig): void {
    this.servers.set(name, config);
  }

  listServers(): Array<{
    name: string;
    command: string;
    trusted: boolean;
    connected: boolean;
    tools: string[];
  }> {
    const out: Array<{
      name: string;
      command: string;
      trusted: boolean;
      connected: boolean;
      tools: string[];
    }> = [];
    for (const [name, cfg] of this.servers.entries()) {
      const conn = this.connected.get(name);
      out.push({
        name,
        command: cfg.command,
        trusted: cfg.trusted,
        connected: Boolean(conn),
        tools: conn?.tools ?? [],
      });
    }
    return out;
  }

  async connectServer(name: string, registry: ToolRegistry): Promise<string[]> {
    const existing = this.connected.get(name);
    if (existing) return existing.tools;

    const cfg = this.servers.get(name);
    if (!cfg) {
      throw new HarnessError("NOT_FOUND", `MCP server "${name}" is not configured`);
    }
    if (!cfg.trusted) {
      throw new HarnessError(
        "PERMISSION_DENIED",
        `Refusing to start untrusted MCP server "${name}". Explicitly mark trusted=true after reviewing its command.`,
      );
    }

    const transport = new StdioClientTransport({
      command: cfg.command,
      args: cfg.args,
      env: buildRestrictedEnv(cfg.env),
      stderr: "pipe",
    });

    const client = new Client({
      name: HARNESS_NAME,
      version: HARNESS_VERSION,
    });

    await client.connect(transport);
    const listed = await client.listTools();
    const registeredNames: string[] = [];

    for (const mcpTool of listed.tools) {
      const namespaced = `mcp_${name}_${mcpTool.name}`.replace(/[^A-Za-z0-9_-]/g, "_");
      registeredNames.push(namespaced);

      const def: ToolDefinition<Record<string, unknown>> = {
        name: namespaced,
        verb: `MCP:${name}`,
        description: `[MCP ${name}] ${mcpTool.description ?? mcpTool.name}`,
        // Treat MCP annotations as hints only; route through permission gate deterministically.
        category: "network",
        risk: "high",
        readOnly: false,
        concurrencySafe: false,
        inputSchema: z.record(z.string(), z.unknown()),
        describeTarget(input) {
          const preview = JSON.stringify(input).slice(0, 80);
          return `${mcpTool.name} ${preview}`;
        },
        describeReason() {
          return `Invoke external MCP tool ${mcpTool.name} on server ${name}`;
        },
        async execute(input, ctx) {
          const callRes = await client.callTool(
            { name: mcpTool.name, arguments: input },
            undefined,
            { signal: ctx.signal },
          );
          const contentBlocks = Array.isArray(callRes.content) ? callRes.content : [];
          const textParts = contentBlocks
            .map((c) => {
              if (
                typeof c === "object" &&
                c !== null &&
                "text" in c &&
                typeof c.text === "string"
              ) {
                return c.text;
              }
              return JSON.stringify(c);
            })
            .join("\n");

          const isErr = Boolean(callRes.isError);
          return {
            summary: isErr ? `MCP error (${mcpTool.name})` : `MCP ok (${mcpTool.name})`,
            outputText: textParts || "(empty MCP response)",
            exitCode: isErr ? 1 : 0,
          };
        },
      };

      registry.register(def);
    }

    this.connected.set(name, {
      name,
      client,
      transport,
      tools: registeredNames,
    });

    return registeredNames;
  }

  async closeAll(): Promise<void> {
    for (const conn of this.connected.values()) {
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
    }
    this.connected.clear();
  }
}
