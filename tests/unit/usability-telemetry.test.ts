import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import React, { act } from "react";
import { z } from "zod";
import { HarnessConfigSchema, HarnessRuntime, ScriptedMockProvider } from "../../src/index.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";
import { AppShell } from "../../src/tui/app.tsx";

describe("Usability, Token Optimization, Per-Request Telemetry & Personal Tools", () => {
  const dirs: string[] = [];
  const runtimes: HarnessRuntime[] = [];

  afterEach(() => {
    while (runtimes.length > 0) runtimes.pop()?.close();
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  test("progressive discovery is enabled by default and Plan mode excludes mutating tools", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-tok-"));
    dirs.push(ws);

    const provider = new ScriptedMockProvider([
      { textChunks: ["Build ready."], finishReason: "stop" },
      { textChunks: ["Plan ready."], finishReason: "stop" },
    ]);
    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(ws, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(ws, "creds.json"), env: {} }),
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    expect(rt.config.progressiveTools.enabled).toBe(true);

    const buildSession = rt.createSession({ workspaceRoot: ws, profile: "coding", mode: "build" });
    const buildRes = await rt.submitTask({ sessionId: buildSession.id, prompt: "Say hi" });
    const buildReq = buildRes.requestUsages?.[0];
    expect(buildReq).toBeDefined();
    expect(buildReq?.breakdown?.toolCount).toBe(10);
    expect(buildReq?.breakdown?.toolDefinitionsTokens ?? 9999).toBeLessThan(2000);
    expect(provider.recordedRequests[0]?.tools.map((t) => t.name)).toContain("mkdir");
    expect(provider.recordedRequests[0]?.tools.map((t) => t.name)).not.toContain("git_worktree");
    expect(provider.recordedRequests[0]?.systemPrompt).toContain("Extended tools");

    const planSession = rt.createSession({ workspaceRoot: ws, profile: "coding", mode: "plan" });
    const planRes = await rt.submitTask({ sessionId: planSession.id, prompt: "Inspect only" });
    const planTools = provider.recordedRequests[1]?.tools.map((t) => t.name) ?? [];
    expect(planTools).toEqual(["ls", "glob", "read", "grep", "ask_user", "discover_tools"]);
    expect(planTools).not.toContain("write");
    expect(planTools).not.toContain("shell");
    expect(planRes.requestUsages?.[0]?.breakdown?.toolCount).toBe(6);
  });

  test("records per-request token breakdown in RunResult and SQLite model_requests table", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-req-usg-"));
    dirs.push(ws);
    writeFileSync(join(ws, "hello.txt"), "world\n", "utf8");

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [{ toolCallId: "r1", toolName: "read", input: { path: "hello.txt" } }],
      },
      { textChunks: ["Read hello.txt."], finishReason: "stop" },
    ]);
    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(ws, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(ws, "creds.json"), env: {} }),
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: ws });
    const res = await rt.submitTask({ sessionId: session.id, prompt: "Read hello.txt" });

    expect(res.requestUsages).toHaveLength(2);
    expect(res.requestUsages?.[0]?.breakdown?.toolResultsTokens).toBe(0);
    expect(res.requestUsages?.[1]?.breakdown?.toolResultsTokens).toBeGreaterThan(0);

    const persisted = rt.listModelRequests(session.id);
    expect(persisted).toHaveLength(2);
    expect(persisted.some((r) => (r.breakdown?.toolDefinitionsTokens ?? 0) > 0)).toBe(true);
  });

  test("TUI switches between Plan and Build in the same coding session", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-switch-"));
    dirs.push(ws);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(ws, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(ws, "creds.json"), env: {} }),
      providers: [new ScriptedMockProvider([])],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: ws });
    expect(session.mode).toBe("build");

    const setup = await testRender(
      React.createElement(AppShell, {
        runtime: rt,
        initialSessionId: session.id,
        workspaceRoot: ws,
        reducedMotion: true,
      }),
      { width: 90, height: 24 },
    );
    await act(async () => {
      await setup.renderOnce();
    });

    const runSlash = async (cmd: string) => {
      await act(async () => {
        for (const ch of cmd) setup.mockInput.pressKey(ch);
        await new Promise((r) => setTimeout(r, 15));
      });
      await act(async () => {
        setup.mockInput.pressEnter();
        await new Promise((r) => setTimeout(r, 20));
      });
      await act(async () => {
        await setup.renderOnce();
      });
    };

    await runSlash("/plan");
    expect(rt.resumeSession(session.id).profile).toBe("coding");
    expect(rt.resumeSession(session.id).mode).toBe("plan");
    expect(setup.captureCharFrame()).toContain("Coding · plan");

    await runSlash("/build");
    expect(rt.resumeSession(session.id).mode).toBe("build");
    expect(setup.captureCharFrame()).toContain("Coding · build");

    await runSlash("/coding");
    expect(rt.resumeSession(session.id).profile).toBe("coding");

    setup.renderer.destroy();
  });

  test("discover_tools normalizes mcp:<server> queries and unlocks matching tools", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-mcp-hint-"));
    dirs.push(ws);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(ws, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(ws, "creds.json"), env: {} }),
      providers: [new ScriptedMockProvider([])],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    rt.tools.register({
      name: "mcp_echo_calc_add_numbers",
      verb: "MCP:echo_calc",
      description: "[MCP echo_calc] Add two numbers",
      category: "network",
      risk: "high",
      readOnly: false,
      concurrencySafe: false,
      inputSchema: z.object({ a: z.number(), b: z.number() }),
      describeTarget: () => "add",
      async execute() {
        return { summary: "ok", outputText: "42" };
      },
    });

    const session = rt.createSession({ workspaceRoot: ws });
    const discover = rt.tools.get("discover_tools");
    expect(discover).toBeDefined();
    if (!discover) return;

    const out = await discover.execute(
      { query: "mcp:echo_calc", activate: true, limit: 30 },
      {
        sessionId: session.id,
        runId: "r_mcp_hint",
        toolCallId: "t_mcp_hint",
        workspaceRoot: ws,
        profile: "coding",
        mode: "build",
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        knownSecrets: [],
      },
    );
    expect(out.outputText).toContain("mcp_echo_calc_add_numbers");
    expect(rt.tools.toProviderSpecs("coding", session.id, "build").map((s) => s.name)).toContain(
      "mcp_echo_calc_add_numbers",
    );
  });
});
