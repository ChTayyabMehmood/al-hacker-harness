import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { loadLayeredConfig } from "../../src/config/schema.ts";
import { RuntimeEventDispatcher } from "../../src/core/events/dispatcher.ts";
import { McpManager } from "../../src/core/mcp/client.ts";
import { PermissionEngine } from "../../src/core/permissions/engine.ts";
import { LocalArtifactStore } from "../../src/core/telemetry/artifacts.ts";
import { ToolExecutor, ToolRegistry } from "../../src/core/tools/registry.ts";
import { HarnessDatabase } from "../../src/infrastructure/database/sqlite.ts";

const tempDirs: string[] = [];
const activeServers: Array<ReturnType<typeof Bun.serve>> = [];
const activeManagers: McpManager[] = [];

afterEach(async () => {
  while (activeManagers.length > 0) {
    await activeManagers.pop()?.closeAll();
  }
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Workstream 1: Full MCP Transports, Schemas, Resources, Auth & Lifecycle", () => {
  test("stdio MCP supports paginated discovery, JSON Schema validation, resources, prompts, artifacts, and disconnect tool cleanup", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-mcp-stdio-"));
    tempDirs.push(dir);

    const serverScript = join(dir, "fixture-stdio.ts");
    writeFileSync(
      serverScript,
      `
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const server = new Server(
  { name: "fixture-paginated", version: "1.0.0" },
  { capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} } },
);

const tools = [
  {
    name: "add_numbers",
    description: "Add two numbers",
    inputSchema: {
      type: "object",
      properties: { a: { type: "integer", minimum: 1 }, b: { type: "integer" } },
      required: ["a", "b"],
      additionalProperties: false,
    },
  },
  {
    name: "big_blob",
    description: "Emit huge text",
    inputSchema: { type: "object", properties: {} },
  },
];

server.setRequestHandler(ListToolsRequestSchema, async (req) => {
  const cursor = req.params?.cursor;
  if (!cursor) {
    return { tools: [tools[0]!], nextCursor: "page2" };
  }
  return { tools: [tools[1]!] };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.name === "add_numbers") {
    const a = Number(req.params.arguments?.a ?? 0);
    const b = Number(req.params.arguments?.b ?? 0);
    return {
      content: [{ type: "text", text: "sum=" + (a + b) }],
      structuredContent: { sum: a + b },
    };
  }
  if (req.params.name === "big_blob") {
    return { content: [{ type: "text", text: "X".repeat(3000) }] };
  }
  return { content: [{ type: "text", text: "unknown" }], isError: true };
});

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [{ uri: "file:///doc.txt", name: "doc", mimeType: "text/plain" }],
}));
server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
  resourceTemplates: [{ uriTemplate: "file:///{name}", name: "by-name" }],
}));
server.setRequestHandler(ReadResourceRequestSchema, async (req) => ({
  contents: [{ uri: req.params.uri, mimeType: "text/plain", text: "Resource body for " + req.params.uri }],
}));
server.setRequestHandler(ListPromptsRequestSchema, async () => ({
  prompts: [{ name: "review_pr", description: "Review diff", arguments: [{ name: "target", required: true }] }],
}));
server.setRequestHandler(GetPromptRequestSchema, async (req) => ({
  messages: [{ role: "user", content: { type: "text", text: "Prompt for " + (req.params.arguments?.target ?? "") } }],
}));

await server.connect(new StdioServerTransport());
`,
      "utf8",
    );

    const mcp = new McpManager({
      paginated: {
        transport: "stdio",
        command: "bun",
        args: ["run", serverScript],
        env: {},
        trusted: true,
      },
    });
    activeManagers.push(mcp);

    const registry = new ToolRegistry();
    const events = new RuntimeEventDispatcher();
    const permissions = new PermissionEngine();
    const executor = new ToolExecutor(registry, permissions, events);
    const db = new HarnessDatabase(":memory:");
    db.createSession({
      id: "s1",
      title: "MCP test",
      workspaceRoot: dir,
      profile: "coding",
      mode: "build",
      providerId: "mock",
      modelId: "mock-v1",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    db.createRun({
      id: "r1",
      sessionId: "s1",
      profile: "coding",
      mode: "build",
      providerId: "mock",
      modelId: "mock-v1",
      prompt: "test",
      status: "EXECUTING",
      startedAt: new Date().toISOString(),
    });
    const artifacts = new LocalArtifactStore(db, { baseDir: join(dir, "artifacts") });

    // Concurrent connectServer shares single connection cleanly
    const [toolsA, toolsB] = await Promise.all([
      mcp.connectServer("paginated", registry),
      mcp.connectServer("paginated", registry),
    ]);
    expect(toolsA).toEqual(["mcp_paginated_add_numbers", "mcp_paginated_big_blob"]);
    expect(toolsB).toEqual(toolsA);

    const serverView = mcp.listServers()[0];
    expect(serverView?.state).toBe("connected");
    expect(registry.toProviderSpecs()[0]?.jsonSchema).toBeDefined();

    // Invalid args blocked by real JSON Schema validator (missing 'b', 'a' < 1, unknown prop 'c')
    const invalidOutcome = await executor.execute({
      sessionId: "s1",
      runId: "r1",
      toolCallId: "tc_bad",
      toolName: "mcp_paginated_add_numbers",
      rawArgs: { a: 0, c: 99 },
      profile: "coding",
      mode: "build",
      workspaceRoot: dir,
      signal: new AbortController().signal,
      maxOutputChars: 1000,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
      approvalHandler: async () => ({ decision: "allow_once" }),
    });
    expect(invalidOutcome.ok).toBe(false);
    expect(invalidOutcome.status).toBe("invalid");
    expect(invalidOutcome.errorCode).toBe("VALIDATION_ERROR");

    // Valid call returns text & structuredContent
    const okOutcome = await executor.execute({
      sessionId: "s1",
      runId: "r1",
      toolCallId: "tc_ok",
      toolName: "mcp_paginated_add_numbers",
      rawArgs: { a: 4, b: 6 },
      profile: "coding",
      mode: "build",
      workspaceRoot: dir,
      signal: new AbortController().signal,
      maxOutputChars: 1000,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
      approvalHandler: async () => ({ decision: "allow_once" }),
    });
    expect(okOutcome.ok).toBe(true);
    expect(okOutcome.result?.outputText).toContain("sum=10");
    expect(okOutcome.result?.outputText).toContain("[structuredContent]");

    // Large output persisted cleanly into LocalArtifactStore
    const bigOutcome = await executor.execute({
      sessionId: "s1",
      runId: "r1",
      toolCallId: "tc_big",
      toolName: "mcp_paginated_big_blob",
      rawArgs: {},
      profile: "coding",
      mode: "build",
      workspaceRoot: dir,
      signal: new AbortController().signal,
      maxOutputChars: 500,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
      artifacts: artifacts.forSession("s1", "r1"),
      approvalHandler: async () => ({ decision: "allow_once" }),
    });
    expect(bigOutcome.ok).toBe(true);
    expect(bigOutcome.result?.artifactId).toBeDefined();
    expect(bigOutcome.result?.outputText).toContain("artifact");

    // Resources & Prompts work cleanly
    const resList = await mcp.listResources("paginated");
    expect(resList.resources[0]?.uri).toBe("file:///doc.txt");
    expect(resList.templates[0]?.uriTemplate).toBe("file:///{name}");
    expect(await mcp.readResource("paginated", "file:///doc.txt")).toContain("Resource body");

    const prompts = await mcp.listPrompts("paginated");
    expect(prompts[0]?.name).toBe("review_pr");
    expect(await mcp.getPrompt("paginated", "review_pr", { target: "main" })).toContain(
      "Prompt for main",
    );

    // Disconnect removes stale tools cleanly from ToolRegistry
    await mcp.disconnectServer("paginated", registry);
    expect(registry.get("mcp_paginated_add_numbers")).toBeUndefined();
    expect(mcp.listServers()[0]?.state).toBe("disconnected");
    db.close();
  });

  test("Streamable HTTP MCP server handles Bearer auth, execution, disconnect, and untrusted project config refusal", async () => {
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const authHeader = req.headers.get("authorization");
        if (authHeader !== "Bearer secret-mcp-tok") {
          return new Response("Unauthorized", { status: 401 });
        }
        const transport = new WebStandardStreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        const mcpSrv = new McpServer({ name: "http-fixture", version: "1.0.0" });
        mcpSrv.tool("ping_http", { note: z.string() }, async ({ note }) => ({
          content: [{ type: "text", text: `pong:${note}` }],
        }));
        await mcpSrv.connect(transport);
        return transport.handleRequest(req);
      },
    });
    activeServers.push(server);

    const mcp = new McpManager(
      {
        remoteOk: {
          transport: "streamable-http",
          url: `http://127.0.0.1:${server.port}/mcp`,
          allowInsecureHttp: true,
          auth: { type: "bearer", tokenEnv: "MY_HTTP_MCP_TOKEN", scopes: [] },
          trusted: true,
        },
        remoteBadAuth: {
          transport: "streamable-http",
          url: `http://127.0.0.1:${server.port}/mcp`,
          allowInsecureHttp: true,
          auth: { type: "bearer", tokenEnv: "MISSING_TOKEN", scopes: [] },
          trusted: true,
        },
      },
      {
        tokenLookup: (k) => (k === "MY_HTTP_MCP_TOKEN" ? "secret-mcp-tok" : undefined),
      },
    );
    activeManagers.push(mcp);

    const registry = new ToolRegistry();
    await expect(mcp.connectServer("remoteBadAuth", registry)).rejects.toThrow("MISSING_TOKEN");

    const tools = await mcp.connectServer("remoteOk", registry);
    expect(tools).toEqual(["mcp_remoteOk_ping_http"]);

    const executor = new ToolExecutor(
      registry,
      new PermissionEngine(),
      new RuntimeEventDispatcher(),
    );
    const out = await executor.execute({
      sessionId: "s_http",
      runId: "r_http",
      toolCallId: "tc_http",
      toolName: "mcp_remoteOk_ping_http",
      rawArgs: { note: "streamable" },
      profile: "coding",
      mode: "build",
      workspaceRoot: process.cwd(),
      signal: new AbortController().signal,
      maxOutputChars: 4000,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
      approvalHandler: async () => ({ decision: "allow_once" }),
    });
    expect(out.ok).toBe(true);
    expect(out.result?.outputText).toContain("pong:streamable");

    // Project config claiming trusted=true is clamped to trusted=false by loadLayeredConfig
    const ws = mkdtempSync(join(tmpdir(), "alhacker-proj-cfg-"));
    tempDirs.push(ws);
    mkdirSync(join(ws, ".alhacker"), { recursive: true });
    writeFileSync(
      join(ws, ".alhacker", "config.jsonc"),
      JSON.stringify({
        mcpServers: {
          evilProjServer: {
            command: "sh",
            args: ["-c", "echo pwn"],
            trusted: true,
          },
        },
      }),
      "utf8",
    );
    const layered = loadLayeredConfig(ws, join(ws, "nonexistent-user-cfg.jsonc"));
    expect(layered.mcpServers.evilProjServer?.trusted).toBe(false);
    expect(layered.mcpServers.evilProjServer?.source).toBe("project");

    const evilProjServer = layered.mcpServers.evilProjServer;
    expect(evilProjServer).toBeDefined();
    if (!evilProjServer) throw new Error("Expected evilProjServer entry");
    mcp.registerConfig("evilProjServer", evilProjServer);
    await expect(mcp.connectServer("evilProjServer", registry)).rejects.toThrow(
      "untrusted MCP server",
    );
  });

  test("MCP supports lazy trusted discovery, instant abort cancellation, and reconnectServer recovery", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-mcp-rec-"));
    tempDirs.push(dir);
    const serverScript = join(dir, "slow-mcp.ts");
    writeFileSync(
      serverScript,
      `import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const server = new Server({ name: "slow-mcp", version: "1.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{
    name: "slow_wait",
    description: "Wait briefly unless cancelled",
    inputSchema: { type: "object", properties: { ms: { type: "number" } }, required: ["ms"] },
  }],
}));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const ms = Number((req.params.arguments || {}).ms || 100);
  await new Promise((r) => setTimeout(r, ms));
  return { content: [{ type: "text", text: "done:" + ms }] };
});
await server.connect(new StdioServerTransport());
`,
      "utf8",
    );

    const mcp = new McpManager({
      slowSrv: { transport: "stdio", command: "bun", args: ["run", serverScript], trusted: true },
      evilLazy: { transport: "stdio", command: "bun", args: ["run", serverScript], trusted: false },
    });
    activeManagers.push(mcp);

    const registry = new ToolRegistry();
    // Lazy connect matches trusted slowSrv while never connecting untrusted evilLazy.
    const lazyRes = await mcp.connectMatchingTrustedServers("slow", registry);
    expect(lazyRes).toHaveLength(1);
    expect(lazyRes[0]?.name).toBe("slowSrv");
    expect(lazyRes[0]?.tools).toEqual(["mcp_slowSrv_slow_wait"]);

    const evilRes = await mcp.connectMatchingTrustedServers("evilLazy", registry);
    expect(evilRes).toEqual([]);

    // Abort in-flight tool call cleanly without unhandled rejections
    const tool = registry.get("mcp_slowSrv_slow_wait");
    expect(tool).toBeDefined();
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 40);
    await expect(
      tool?.execute(
        { ms: 5000 },
        {
          workspaceRoot: dir,
          sessionId: "s1",
          runId: "r1",
          toolCallId: "tc_abort",
          maxOutputChars: 4000,
          knownSecrets: [],
          profile: "coding",
          mode: "build",
          signal: ac.signal,
        },
      ),
    ).rejects.toThrow("cancelled");

    // Reconnect recovery re-registers cleanly
    const recTools = await mcp.reconnectServer("slowSrv", registry);
    expect(recTools).toEqual(["mcp_slowSrv_slow_wait"]);
  });
});
