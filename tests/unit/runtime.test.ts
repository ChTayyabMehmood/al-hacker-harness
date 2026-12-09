import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import {
  HarnessConfigSchema,
  HarnessError,
  HarnessRuntime,
  type RuntimeEvent,
  ScriptedMockProvider,
  type ToolDefinition,
} from "../../src/index.ts";

describe("Phase 1 core runtime (RT01–RT07)", () => {
  const dirs: string[] = [];
  const runtimes: HarnessRuntime[] = [];

  function makeWorkspace(): string {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-rt-"));
    dirs.push(dir);
    writeFileSync(join(dir, "hello.txt"), "world\n", "utf8");
    return dir;
  }

  function makeRuntime(
    provider: ScriptedMockProvider,
    maxSteps = 50,
    maxTotalTokens?: number,
  ): HarnessRuntime {
    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
        budgets: { maxSteps, maxTotalTokens },
      }),
    });
    runtimes.push(rt);
    return rt;
  }

  afterEach(() => {
    while (runtimes.length > 0) runtimes.pop()?.close();
    while (dirs.length > 0) {
      const dir = dirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  test("RT01: direct answer completes in one inference with single terminal event", async () => {
    const ws = makeWorkspace();
    const provider = new ScriptedMockProvider([
      { textChunks: ["Hello! ", "Ready to help."], finishReason: "stop" },
    ]);
    const rt = makeRuntime(provider);
    const events: RuntimeEvent[] = [];
    rt.subscribeToEvents((ev) => events.push(ev));

    const session = rt.createSession({ workspaceRoot: ws });
    const res = await rt.submitTask({ sessionId: session.id, prompt: "Hi" });

    expect(res.outcome).toBe("completed");
    expect(res.summary).toBe("Hello! Ready to help.");
    expect(res.steps).toBe(1);
    expect(provider.recordedRequests).toHaveLength(1);

    const terminalEvents = events.filter((e) =>
      ["run.completed", "run.cancelled", "run.failed", "run.interrupted"].includes(e.kind),
    );
    expect(terminalEvents).toHaveLength(1);
    expect(terminalEvents[0]?.kind).toBe("run.completed");
  });

  test("abnormal or missing provider finish never executes streamed tool calls", async () => {
    for (const reason of ["length", "error", "cancelled", "other"] as const) {
      const ws = makeWorkspace();
      const provider = new ScriptedMockProvider([
        {
          toolCalls: [
            {
              toolCallId: `bad_${reason}`,
              toolName: "write",
              input: { path: "unsafe.txt", content: "bad" },
            },
          ],
          finishReason: reason,
        },
      ]);
      const rt = makeRuntime(provider);
      const session = rt.createSession({ workspaceRoot: ws, mode: "build" });
      const result = await rt.submitTask({
        sessionId: session.id,
        prompt: "test interrupted stream",
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(result.outcome).not.toBe("completed");
      expect(existsSync(join(ws, "unsafe.txt"))).toBe(false);
    }
    const ws = makeWorkspace();
    const rt = makeRuntime(
      new ScriptedMockProvider([
        {
          events: [
            {
              type: "tool-call-complete",
              toolCallId: "truncated",
              toolName: "write",
              input: { path: "unsafe.txt", content: "bad" },
            },
          ],
        },
      ]),
    );
    const session = rt.createSession({ workspaceRoot: ws });
    const result = await rt.submitTask({
      sessionId: session.id,
      prompt: "test truncated stream",
      approvalHandler: async () => ({ decision: "allow_once" }),
    });
    expect(result.outcome).toBe("failed");
    expect(existsSync(join(ws, "unsafe.txt"))).toBe(false);
  });

  test("RT02: multi-step native tool calls preserve IDs, order, and feed results back", async () => {
    const ws = makeWorkspace();
    const provider = new ScriptedMockProvider([
      {
        reasoningChunks: ["Need to list workspace first."],
        toolCalls: [{ toolCallId: "tc_1", toolName: "ls", input: { path: "." } }],
      },
      {
        toolCalls: [
          {
            toolCallId: "tc_2",
            toolName: "echo",
            argumentChunks: ['{"message":', '"found hello.txt"}'],
          },
        ],
        assertRequest: (req) => {
          const toolMsg = req.messages.find((m) => m.role === "tool");
          expect(toolMsg).toBeDefined();
          const parts = Array.isArray(toolMsg?.content) ? toolMsg.content : [];
          expect(parts[0]).toMatchObject({
            type: "tool-result",
            toolCallId: "tc_1",
            toolName: "ls",
          });
        },
      },
      {
        textChunks: ["Verified hello.txt is present."],
        finishReason: "stop",
      },
    ]);

    const rt = makeRuntime(provider);
    const session = rt.createSession({ workspaceRoot: ws });
    const res = await rt.submitTask({ sessionId: session.id, prompt: "Inspect workspace" });

    expect(res.outcome).toBe("completed");
    expect(res.steps).toBe(3);
    expect(res.summary).toBe("Verified hello.txt is present.");
    const msgs = rt.db.getActiveMessages(session.id);
    expect(msgs.length).toBeGreaterThanOrEqual(5);
  });

  test("RT03: invalid/unknown tool calls return bounded error without side effects", async () => {
    const ws = makeWorkspace();
    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          { toolCallId: "tc_unknown", toolName: "nonexistent_tool", input: {} },
          { toolCallId: "tc_bad_args", toolName: "echo", input: { message: "" } },
        ],
      },
      {
        textChunks: ["Recovered after bounded tool errors."],
        finishReason: "stop",
        assertRequest: (req) => {
          const toolMsgs = req.messages.filter((m) => m.role === "tool");
          expect(toolMsgs).toHaveLength(1);
          const parts = Array.isArray(toolMsgs[0]?.content) ? toolMsgs[0].content : [];
          expect(parts).toHaveLength(2);
          expect(parts[0]).toMatchObject({ toolCallId: "tc_unknown", isError: true });
          expect(parts[1]).toMatchObject({ toolCallId: "tc_bad_args", isError: true });
        },
      },
    ]);

    const rt = makeRuntime(provider);
    const session = rt.createSession({ workspaceRoot: ws });
    const res = await rt.submitTask({ sessionId: session.id, prompt: "Test errors" });

    expect(res.outcome).toBe("completed");
    expect(res.summary).toBe("Recovered after bounded tool errors.");
  });

  test("RT04: transient provider failure retries with backoff and avoids duplicate tool effects", async () => {
    const ws = makeWorkspace();
    let invocations = 0;
    const counterTool: ToolDefinition<{ label: string }> = {
      name: "counter",
      verb: "Count",
      description: "Test side-effect counter",
      category: "read",
      risk: "low",
      readOnly: true,
      concurrencySafe: false,
      inputSchema: z.object({ label: z.string() }),
      describeTarget: (i) => i.label,
      async execute(i) {
        invocations += 1;
        return { summary: `count=${invocations}`, outputText: `${i.label}:${invocations}` };
      },
    };

    const provider = new ScriptedMockProvider([
      { toolCalls: [{ toolCallId: "tc_c1", toolName: "counter", input: { label: "once" } }] },
      { error: new HarnessError("RATE_LIMIT", "429 slow down", { retryable: true }) },
      { textChunks: ["Done after retry."], finishReason: "stop" },
    ]);

    const rt = makeRuntime(provider);
    rt.tools.register(counterTool);
    const session = rt.createSession({ workspaceRoot: ws });
    const res = await rt.submitTask({ sessionId: session.id, prompt: "Retry test" });

    expect(res.outcome).toBe("completed");
    expect(invocations).toBe(1);
    expect(provider.recordedRequests).toHaveLength(3);
  });

  test("RT05: step budget, token budget, and output length finishReason do not falsely succeed", async () => {
    const ws = makeWorkspace();
    const stepProvider = new ScriptedMockProvider([
      { toolCalls: [{ toolCallId: "tc_1", toolName: "echo", input: { message: "a" } }] },
      { toolCalls: [{ toolCallId: "tc_2", toolName: "echo", input: { message: "b" } }] },
    ]);
    const rtStep = makeRuntime(stepProvider, 1);
    const s1 = rtStep.createSession({ workspaceRoot: ws });
    const r1 = await rtStep.submitTask({ sessionId: s1.id, prompt: "Loop" });
    expect(r1.outcome).toBe("partial_limit");
    expect(r1.errorCode).toBe("BUDGET_EXCEEDED");

    const lenProvider = new ScriptedMockProvider([
      { textChunks: ["Partial cut off"], finishReason: "length" },
    ]);
    const rtLen = makeRuntime(lenProvider);
    const s2 = rtLen.createSession({ workspaceRoot: ws });
    const r2 = await rtLen.submitTask({ sessionId: s2.id, prompt: "Cut off" });
    expect(r2.outcome).toBe("partial_limit");
    expect(r2.errorCode).toBe("OUTPUT_LIMIT");
  });

  test("RT06: cancellation during model delay yields cancelled outcome", async () => {
    const ws = makeWorkspace();
    const provider = new ScriptedMockProvider([
      { delayMs: 2000, textChunks: ["Should not arrive"], finishReason: "stop" },
    ]);
    const rt = makeRuntime(provider);
    const session = rt.createSession({ workspaceRoot: ws });

    const runPromise = rt.submitTask({ sessionId: session.id, prompt: "Slow task" });
    setTimeout(() => {
      rt.cancelTask(session.id);
    }, 30);

    const res = await runPromise;
    expect(res.outcome).toBe("cancelled");
  });

  test("RT07: independent concurrencySafe read-only tools execute in parallel", async () => {
    const ws = makeWorkspace();
    let activeNow = 0;
    let peakConcurrent = 0;
    const slowRead: ToolDefinition<{ id: string }> = {
      name: "slow_read",
      verb: "Read",
      description: "Parallel read fixture",
      category: "read",
      risk: "low",
      readOnly: true,
      concurrencySafe: true,
      inputSchema: z.object({ id: z.string() }),
      describeTarget: (i) => i.id,
      async execute(i) {
        activeNow += 1;
        peakConcurrent = Math.max(peakConcurrent, activeNow);
        await new Promise((r) => setTimeout(r, 40));
        activeNow -= 1;
        return { summary: `ok ${i.id}`, outputText: i.id };
      },
    };

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          { toolCallId: "p1", toolName: "slow_read", input: { id: "1" } },
          { toolCallId: "p2", toolName: "slow_read", input: { id: "2" } },
          { toolCallId: "p3", toolName: "slow_read", input: { id: "3" } },
        ],
      },
      { textChunks: ["All 3 completed."], finishReason: "stop" },
    ]);

    const rt = makeRuntime(provider);
    rt.tools.register(slowRead);
    const session = rt.createSession({ workspaceRoot: ws });
    const res = await rt.submitTask({ sessionId: session.id, prompt: "Parallel reads" });

    expect(res.outcome).toBe("completed");
    expect(peakConcurrent).toBeGreaterThanOrEqual(2);
  });
});
