import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import React, { act } from "react";
import {
  HarnessConfigSchema,
  HarnessRuntime,
  type RuntimeEvent,
  ScriptedMockProvider,
} from "../../src/index.ts";
import { AppShell } from "../../src/tui/app.tsx";
import { completeSlashCommands, matchSlashCommand } from "../../src/tui/input/commands.ts";
import { applyRuntimeEvent, createInitialTuiState } from "../../src/tui/state/projection.ts";

describe("Phase 4: Ink & Ember TUI (UI01–UI18)", () => {
  const dirs: string[] = [];
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  test("event projection builds UI04–18 blocks idempotently and neutralizes escapes", () => {
    let state = createInitialTuiState({
      sessionId: "s1",
      sessionTitle: "Test",
      workspaceRoot: "/tmp/ws",
      profile: "coding",
      mode: "build",
      providerId: "deepseek",
      modelId: "deepseek-chat",
      providerConfigured: true,
      contextWindowTokens: 128_000,
    });

    const events: RuntimeEvent[] = [
      {
        version: 1,
        sequence: 1,
        sessionId: "s1",
        runId: "r1",
        timestamp: "2026-12-06T00:00:00Z",
        kind: "run.started",
        payload: {
          profile: "coding",
          mode: "build",
          providerId: "deepseek",
          modelId: "deepseek-chat",
          prompt: "Fix bug \x1b[31mred\x1b[0m",
        },
      },
      {
        version: 1,
        sequence: 2,
        sessionId: "s1",
        runId: "r1",
        timestamp: "2026-12-06T00:00:01Z",
        kind: "message.delta",
        payload: { step: 1, channel: "reasoning", delta: "Checking files." },
      },
      {
        version: 1,
        sequence: 3,
        sessionId: "s1",
        runId: "r1",
        timestamp: "2026-12-06T00:00:01Z",
        kind: "plan.updated",
        payload: {
          steps: [
            { id: "1", title: "Inspect", status: "completed" },
            { id: "2", title: "Patch", status: "in_progress" },
          ],
        },
      },
      {
        version: 1,
        sequence: 4,
        sessionId: "s1",
        runId: "r1",
        timestamp: "2026-12-06T00:00:02Z",
        kind: "tool.requested",
        payload: {
          toolCallId: "t1",
          toolName: "read",
          verb: "Read",
          target: "src/a.ts",
          argsSummary: "{}",
        },
      },
      {
        version: 1,
        sequence: 5,
        sessionId: "s1",
        runId: "r1",
        timestamp: "2026-12-06T00:00:02Z",
        kind: "tool.started",
        payload: { toolCallId: "t1", toolName: "read", verb: "Read", target: "src/a.ts" },
      },
      {
        version: 1,
        sequence: 6,
        sessionId: "s1",
        runId: "r1",
        timestamp: "2026-12-06T00:00:03Z",
        kind: "tool.completed",
        payload: {
          toolCallId: "t1",
          toolName: "read",
          verb: "Read",
          target: "src/a.ts",
          durationMs: 42,
          summary: "10 lines",
          diffPreview: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b",
          changedFiles: ["src/a.ts"],
        },
      },
      {
        version: 1,
        sequence: 7,
        sessionId: "s1",
        runId: "r1",
        timestamp: "2026-12-06T00:00:04Z",
        kind: "run.completed",
        payload: {
          outcome: "completed",
          summary: "Fixed.",
          changedFiles: ["src/a.ts"],
          elapsedMs: 4000,
          usage: {
            inputTokens: 100,
            outputTokens: 20,
            cachedInputTokens: 50,
            reasoningTokens: 10,
            totalTokens: 120,
            estimatedCostUsd: null,
            currency: "USD",
            source: "provider",
            contextUsedTokens: 100,
            contextWindowTokens: 128_000,
            outputReserveTokens: 4096,
          },
        },
      },
    ];

    for (const ev of events) {
      state = applyRuntimeEvent(state, ev);
    }
    // Duplicate delivery with older sequence must be ignored idempotently.
    const dupEvent = events[3];
    if (dupEvent) {
      const dup = applyRuntimeEvent(state, dupEvent);
      expect(dup.lastAppliedSequence).toBe(7);
    }

    expect(state.entries).toHaveLength(2);
    expect(state.entries[0]?.kind).toBe("user");
    if (state.entries[0]?.kind === "user") {
      expect(state.entries[0].text).toBe("Fix bug red");
    }
    expect(state.lastDiff?.target).toBe("src/a.ts");
    expect(state.toolStats).toEqual({ total: 1, ok: 1, failed: 0 });
  });

  test("slash command matching and completion cover canonical commands", () => {
    expect(matchSlashCommand("/plan").command).toBe("/plan");
    expect(matchSlashCommand("/resume").command).toBe("/sessions");
    expect(matchSlashCommand("/usage").command).toBe("/stats");
    expect(completeSlashCommands("/co").map((c) => c.command)).toEqual([
      "/connect",
      "/coding",
      "/commands",
      "/context",
      "/compact",
    ]);
  });

  test("UI01 & narrow/ASCII/NO_COLOR render via OpenTUI without crashing", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-tui-"));
    dirs.push(ws);
    writeFileSync(join(ws, "index.ts"), "console.log(1);\n", "utf8");

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [new ScriptedMockProvider([])],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    cleanups.push(() => rt.close());

    // 80x24 standard Unicode layout
    const stdSetup = await testRender(
      React.createElement(AppShell, {
        runtime: rt,
        workspaceRoot: ws,
        gitBranch: "main",
        unicode: true,
      }),
      { width: 80, height: 24 },
    );
    cleanups.push(() => stdSetup.renderer.destroy());
    await act(async () => {
      await stdSetup.renderOnce();
    });
    const stdFrame = stdSetup.captureCharFrame();
    expect(stdFrame).toContain("ALHACKER");
    expect(stdFrame).toContain("main");
    expect(stdFrame).toContain("unified");

    // 36x16 narrow + ASCII + NO_COLOR fallback
    const narrowSetup = await testRender(
      React.createElement(AppShell, {
        runtime: rt,
        workspaceRoot: ws,
        unicode: false,
        reducedMotion: true,
        colorMode: "none",
      }),
      { width: 36, height: 16 },
    );
    cleanups.push(() => narrowSetup.renderer.destroy());
    await act(async () => {
      await narrowSetup.renderOnce();
    });
    const narrowFrame = narrowSetup.captureCharFrame();
    expect(narrowFrame).toContain("* ALHACKER");
    expect(narrowFrame).toContain(">");
    expect(narrowFrame).not.toContain("✻");
  });

  test("UI04/UI07/UI11: live streaming, inline approval [a], and /stats overlay interaction", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-tui-int-"));
    dirs.push(ws);

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          {
            toolCallId: "tc_w",
            toolName: "write",
            input: { path: "hello.txt", content: "approved content\n" },
          },
        ],
      },
      { textChunks: ["Created hello.txt."], finishReason: "stop" },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    cleanups.push(() => rt.close());

    const session = rt.createSession({ workspaceRoot: ws, mode: "build" });

    const setup = await testRender(
      React.createElement(AppShell, {
        runtime: rt,
        initialSessionId: session.id,
        workspaceRoot: ws,
        unicode: true,
        reducedMotion: true,
      }),
      { width: 90, height: 28 },
    );
    cleanups.push(() => setup.renderer.destroy());

    await act(async () => {
      await setup.renderOnce();
    });

    // Submit task with deferred approval wired to runtime.respondToApproval
    let runDone = false;
    const runPromise = rt
      .submitTask({
        sessionId: session.id,
        prompt: "Write hello.txt",
        approvalHandler: (record, signal) =>
          rt.createDeferredApprovalHandler(session.id, record.runId)(record, signal),
      })
      .then((res) => {
        runDone = true;
        return res;
      });

    // Wait briefly for approval.requested event to hit TUI projection.
    await new Promise((r) => setTimeout(r, 40));
    await act(async () => {
      await setup.renderOnce();
    });
    const approvalFrame = setup.captureCharFrame();
    expect(approvalFrame).toContain("Permission required");
    expect(approvalFrame).toContain("Write hello.txt");

    // Press 'a' to allow once via keyboard.
    await act(async () => {
      setup.mockInput.pressKey("a");
    });

    const result = await runPromise;
    expect(runDone).toBe(true);
    expect(result.outcome).toBe("completed");
    expect(result.changedFiles).toEqual(["hello.txt"]);

    await act(async () => {
      await setup.renderOnce();
    });
    const finalFrame = setup.captureCharFrame();
    expect(finalFrame).toContain("Created hello.txt.");

    // Open Command Palette via Ctrl+P and verify overlay renders.
    await act(async () => {
      setup.mockInput.pressKey("p", { ctrl: true });
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      await setup.renderOnce();
    });
    const paletteFrame = setup.captureCharFrame();
    expect(paletteFrame).toContain("Command palette");
    // Verify chronological order: You / Write hello.txt appears BEFORE ✻ ALHACKER
    expect(paletteFrame.indexOf("Write hello.txt")).toBeLessThan(paletteFrame.indexOf("ALHACKER"));

    // Esc closes overlay cleanly.
    await act(async () => {
      setup.mockInput.pressEscape();
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      await setup.renderOnce();
    });
    expect(setup.captureCharFrame()).not.toContain("Command palette");
  });

  test("regression: slash menu shows full window with single-arrow scroll, Enter runs prefix /doct, and /connect supports paste", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-tui-ux-"));
    dirs.push(ws);
    const prevHome = process.env.ALHACKER_HOME;
    const prevDataDir = process.env.ALHACKER_DATA_DIR;
    process.env.ALHACKER_HOME = ws;
    process.env.ALHACKER_DATA_DIR = join(ws, ".alhacker");
    cleanups.push(() => {
      if (prevHome === undefined) delete process.env.ALHACKER_HOME;
      else process.env.ALHACKER_HOME = prevHome;
      if (prevDataDir === undefined) delete process.env.ALHACKER_DATA_DIR;
      else process.env.ALHACKER_DATA_DIR = prevDataDir;
    });

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [new ScriptedMockProvider([])],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    cleanups.push(() => rt.close());

    const setup = await testRender(
      React.createElement(AppShell, {
        runtime: rt,
        workspaceRoot: ws,
        unicode: true,
        reducedMotion: true,
      }),
      { width: 80, height: 24 },
    );
    cleanups.push(() => setup.renderer.destroy());

    await act(async () => {
      await setup.renderOnce();
    });

    // 1. Typing '/' shows /connect highlighted on row 0 plus the eight-row window indicator.
    await act(async () => {
      setup.mockInput.pressKey("/");
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      await setup.renderOnce();
    });
    const slashFrame = setup.captureCharFrame();
    expect(slashFrame).toContain("❯ /connect");
    expect(slashFrame).toContain("1–8 of 31");

    // 2. Single Down arrow immediately highlights /providers.
    await act(async () => {
      setup.mockInput.pressArrow("down");
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      await setup.renderOnce();
    });
    expect(setup.captureCharFrame()).toContain("❯ /providers");

    // 3. Typing 'doct' (forming '/doct') and pressing Enter opens /doctor directly.
    await act(async () => {
      for (const ch of ["d", "o", "c", "t"]) {
        setup.mockInput.pressKey(ch);
      }
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      await setup.renderOnce();
    });
    expect(setup.captureCharFrame()).toContain("/doctor");

    // Close /doctor, then open /connect and verify bracketed paste works on credentials input.
    await act(async () => {
      setup.mockInput.pressEscape();
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      for (const ch of "/connect") {
        setup.mockInput.pressKey(ch);
      }
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      await setup.renderOnce();
    });
    expect(setup.captureCharFrame()).toContain("/connect › mock › credentials");

    await act(async () => {
      setup.renderer.keyInput.processPaste(new TextEncoder().encode("sk-pasted-api-key-999"));
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      await setup.renderOnce();
    });
    expect(setup.captureCharFrame()).toContain("sk-pasted-api-key-999");

    // 4. Close /connect and verify /mcp and /tasks overlays open cleanly.
    await act(async () => {
      setup.mockInput.pressEscape();
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      for (const ch of "/mcp") {
        setup.mockInput.pressKey(ch);
      }
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      await setup.renderOnce();
    });
    expect(setup.captureCharFrame()).toContain("/mcp");

    await act(async () => {
      setup.mockInput.pressEscape();
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      for (const ch of "/tasks") {
        setup.mockInput.pressKey(ch);
      }
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      await setup.renderOnce();
    });
    expect(setup.captureCharFrame()).toContain("/tasks");
  });
});
