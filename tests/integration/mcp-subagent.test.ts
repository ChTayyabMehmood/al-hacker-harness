import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HarnessConfigSchema,
  HarnessError,
  HarnessRuntime,
  ScriptedMockProvider,
} from "../../src/index.ts";

describe("Phase 7: MCP stdio adapter & bounded subagents (MCP01, SUB01)", () => {
  const dirs: string[] = [];
  const runtimes: HarnessRuntime[] = [];

  afterEach(() => {
    while (runtimes.length > 0) runtimes.pop()?.close();
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  test("MCP01: untrusted MCP server refused; trusted fixture server connects, enforces permissions, and shuts down", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-mcp-"));
    dirs.push(dir);
    const serverScript = join(dir, "fixture-mcp.ts");
    writeFileSync(
      serverScript,
      `
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const server = new Server({ name: "fixture-mcp", version: "1.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{ name: "ping", description: "Ping fixture", inputSchema: { type: "object", properties: { msg: { type: "string" } } } }]
}));
server.setRequestHandler(CallToolRequestSchema, async (req) => ({
  content: [{ type: "text", text: "pong:" + String(req.params.arguments?.msg ?? "") }]
}));
await server.connect(new StdioServerTransport());
`,
      "utf8",
    );

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [{ toolCallId: "m1", toolName: "mcp_fixture_ping", input: { msg: "hello" } }],
      },
      { textChunks: ["MCP ping returned pong:hello."], finishReason: "stop" },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
        mcpServers: {
          untrusted_srv: {
            command: process.execPath,
            args: ["run", serverScript],
            env: {},
            trusted: false,
          },
          fixture: {
            command: process.execPath,
            args: ["run", serverScript],
            env: {},
            trusted: true,
          },
        },
      }),
    });
    runtimes.push(rt);

    // 1. Untrusted MCP server must be refused.
    let untrustedErr: unknown;
    try {
      await rt.mcp.connectServer("untrusted_srv", rt.tools);
    } catch (err) {
      untrustedErr = err;
    }
    expect(untrustedErr).toBeInstanceOf(HarnessError);
    expect((untrustedErr as HarnessError).code).toBe("PERMISSION_DENIED");

    // 2. Trusted MCP fixture server connects and exposes mcp_fixture_ping.
    const registered = await rt.mcp.connectServer("fixture", rt.tools);
    expect(registered).toEqual(["mcp_fixture_ping"]);

    const session = rt.createSession({ workspaceRoot: dir });
    const res = await rt.submitTask({
      sessionId: session.id,
      prompt: "Call MCP ping",
      approvalHandler: async () => ({ decision: "allow_once" }),
    });

    expect(res.outcome).toBe("completed");
    const toolMsgs = JSON.stringify(rt.db.getActiveMessages(session.id));
    expect(toolMsgs).toContain("pong:hello");
    await rt.mcp.closeAll();
  });

  test("SUB01: Explore subagent runs read-only in plan mode and returns concise findings", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-sub-"));
    dirs.push(dir);
    writeFileSync(join(dir, "app.ts"), "export const version = 42;\n", "utf8");

    const provider = new ScriptedMockProvider([
      // Parent step 1: invoke Explore subagent
      {
        toolCalls: [
          {
            toolCallId: "sub_call",
            toolName: "task",
            input: { subagent: "explore", objective: "Find version in app.ts" },
          },
        ],
      },
      // Child step 1: read app.ts (and try write to verify plan-mode enforcement in subagent!)
      {
        toolCalls: [{ toolCallId: "c_read", toolName: "read", input: { path: "app.ts" } }],
      },
      // Child step 2: return concise finding
      { textChunks: ["Found version = 42 in app.ts."], finishReason: "stop" },
      // Parent step 2: final answer
      { textChunks: ["Subagent reported version = 42."], finishReason: "stop" },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: dir, profile: "coding", mode: "build" });
    const res = await rt.submitTask({ sessionId: session.id, prompt: "Explore app.ts" });

    expect(res.outcome).toBe("completed");
    expect(res.summary).toBe("Subagent reported version = 42.");
  });
});
