import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { OpenCodeDelegator } from "../../src/core/delegation/opencode.ts";
import { createAutomationTools } from "../../src/core/tools/builtin/automation-tools.ts";
import { createDaemonTaskTools } from "../../src/core/tools/builtin/daemon-task-tools.ts";
import { PermissionEngine } from "../../src/core/permissions/engine.ts";
import { HarnessRuntime } from "../../src/core/runtime.ts";
import { ScriptedMockProvider } from "../../src/core/providers/mock.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";

const dirs: string[] = [];
const runtimes: HarnessRuntime[] = [];

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function config() {
  return HarnessConfigSchema.parse({
    provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
  });
}

function runtime(options: {
  workspace: string;
  steps: ConstructorParameters<typeof ScriptedMockProvider>[0];
  config?: ReturnType<typeof config>;
}) {
  const provider = new ScriptedMockProvider(options.steps);
  const rt = new HarnessRuntime({
    dbPath: ":memory:",
    configPath: join(options.workspace, "config.jsonc"),
    credentials: new LocalCredentialStore({
      filePath: join(options.workspace, "creds.json"),
      env: {},
    }),
    providers: [provider],
    config: options.config ?? config(),
  });
  runtimes.push(rt);
  return { rt, provider };
}

afterEach(() => {
  for (const rt of runtimes.splice(0)) rt.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("Unified ALHACKER agent", () => {
  test("is the default profile and exposes coding + personal categories in one catalog", async () => {
    const ws = temp("alhacker-unified-");
    const { rt, provider } = runtime({
      workspace: ws,
      steps: [{ textChunks: ["ready"], finishReason: "stop" }],
    });
    const session = rt.createSession({ workspaceRoot: ws });
    expect(session.profile).toBe("unified");
    expect(session.mode).toBe("build");

    const result = await rt.submitTask({ sessionId: session.id, prompt: "Inspect capabilities" });
    expect(result.outcome).toBe("completed");

    const names = provider.recordedRequests[0]?.tools.map((tool) => tool.name) ?? [];
    for (const expected of [
      "write",
      "edit",
      "shell",
      "mkdir",
      "launch_app",
      "open_url",
      "media_control",
      "system_info",
      "memory_save",
      "memory_search",
      "ask_user",
      "discover_tools",
    ]) {
      expect(names).toContain(expected);
    }
    // Progressive discovery keeps the extended catalog compact.
    expect(names).not.toContain("git_status");
    expect(names).not.toContain("delegate_opencode");
    expect(names).not.toContain("mcp_playwright_browser_navigate");

    const systemPrompt = provider.recordedRequests[0]?.systemPrompt ?? "";
    expect(systemPrompt).toContain("EXECUTION-FIRST PRINCIPLE");
    expect(systemPrompt).toContain("discover_tools");
    expect(systemPrompt).toContain("Extended tools");
  });

  test("discovers extended tools and executes mixed filesystem operations in the same session", async () => {
    const ws = temp("alhacker-mixed-");
    const cfg = config();
    cfg.permissions.trustedWorkspaceWrites = true;
    const { rt } = runtime({
      workspace: ws,
      config: cfg,
      steps: [
        {
          toolCalls: [
            {
              toolCallId: "d1",
              toolName: "discover_tools",
              input: { query: "git", activate: true },
            },
            {
              toolCallId: "w1",
              toolName: "write",
              input: { path: "app/main.py", content: "print('hello')\n" },
            },
            {
              toolCallId: "s1",
              toolName: "system_info",
              input: {},
            },
          ],
        },
        { textChunks: ["Done."], finishReason: "stop" },
      ],
    });
    const session = rt.createSession({ workspaceRoot: ws });
    const result = await rt.submitTask({
      sessionId: session.id,
      prompt: "Create a file and inspect the computer",
    });
    expect(result.outcome).toBe("completed");
    expect(existsSync(join(ws, "app", "main.py"))).toBe(true);
    expect(readFileSync(join(ws, "app", "main.py"), "utf8")).toContain("hello");
    expect(
      rt.tools.toProviderSpecs("unified", session.id, "build").map((tool) => tool.name),
    ).toContain("git_status");
    const systemInfo = rt.db
      .getActiveMessages(session.id)
      .find(
        (message) =>
          message.message.role === "tool" &&
          JSON.stringify(message.message.content).includes("system_info"),
      );
    expect(systemInfo).toBeDefined();
  });

  test("plan mode remains read-only and denies writes", async () => {
    const ws = temp("alhacker-unified-plan-");
    const cfg = config();
    cfg.permissions.trustedWorkspaceWrites = true;
    const { rt } = runtime({
      workspace: ws,
      config: cfg,
      steps: [
        {
          toolCalls: [
            { toolCallId: "p1", toolName: "write", input: { path: "blocked.txt", content: "x" } },
          ],
        },
        { textChunks: ["Read-only."], finishReason: "stop" },
      ],
    });
    const session = rt.createSession({ workspaceRoot: ws, profile: "unified", mode: "plan" });
    await rt.submitTask({ sessionId: session.id, prompt: "Attempt a write" });
    expect(existsSync(join(ws, "blocked.txt"))).toBe(false);
    const tool = rt.db
      .getActiveMessages(session.id)
      .find((message) => message.message.role === "tool");
    expect(JSON.stringify(tool)).toContain("Plan mode");
  });

  test("trusted local command policy still blocks credential reads, destructive commands and external paths", async () => {
    const ws = temp("alhacker-trust-cmd-");
    const cfg = config();
    cfg.permissions.trustedWorkspaceCommands = true;
    const { rt } = runtime({ workspace: ws, config: cfg, steps: [] });
    const session = rt.createSession({ workspaceRoot: ws });
    const ctx = {
      sessionId: session.id,
      runId: "run_cmd_test",
      profile: "unified" as const,
      mode: "build" as const,
      workspaceRoot: ws,
      signal: new AbortController().signal,
      maxOutputChars: 4000,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
    };
    const credentialRead = await rt.executor.execute({
      ...ctx,
      toolCallId: "c1",
      toolName: "shell",
      rawArgs: { command: "cat ~/.alhacker/credentials.json" },
    });
    expect(credentialRead.status).toBe("denied");
    const external = await rt.executor.execute({
      ...ctx,
      toolCallId: "c2",
      toolName: "shell",
      rawArgs: { command: "cat /etc/hostname" },
    });
    expect(external.status).toBe("approval_required");
    const destructive = await rt.executor.execute({
      ...ctx,
      toolCallId: "c3",
      toolName: "shell",
      rawArgs: { command: "rm victim.txt" },
    });
    expect(destructive.status).toBe("approval_required");
  });

  test("trusted local policy avoids prompts for workspace writes but keeps deletes gated", async () => {
    const ws = temp("alhacker-trust-");
    mkdirSync(join(ws, "keep"), { recursive: true });
    writeFileSync(join(ws, "keep", "file.txt"), "x");
    const cfg = config();
    cfg.permissions.trustedWorkspaceWrites = true;
    const { rt } = runtime({
      workspace: ws,
      config: cfg,
      steps: [
        {
          toolCalls: [
            { toolCallId: "w1", toolName: "write", input: { path: "a.txt", content: "a" } },
          ],
        },
        { textChunks: ["Created."], finishReason: "stop" },
      ],
    });
    const session = rt.createSession({ workspaceRoot: ws });
    let approvals = 0;
    await rt.submitTask({
      sessionId: session.id,
      prompt: "Write a file",
      approvalHandler: async () => {
        approvals += 1;
        return { decision: "allow_once" };
      },
    });
    expect(approvals).toBe(0);
    expect(existsSync(join(ws, "a.txt"))).toBe(true);

    const deleteOutcome = await rt.executor.execute({
      sessionId: session.id,
      runId: "run_delete_test",
      toolCallId: "del1",
      toolName: "delete",
      rawArgs: { path: "keep/file.txt" },
      profile: "unified",
      mode: "build",
      workspaceRoot: ws,
      signal: new AbortController().signal,
      maxOutputChars: 4000,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
    });
    expect(deleteOutcome.status).toBe("approval_required");
    expect(existsSync(join(ws, "keep", "file.txt"))).toBe(true);
  });

  test("unified memory saves project facts and retrieves them", async () => {
    const ws = temp("alhacker-memory-");
    const { rt } = runtime({ workspace: ws, steps: [] });
    const session = rt.createSession({ workspaceRoot: ws });
    const saved = await rt.executor.execute({
      sessionId: session.id,
      runId: "run_mem_test",
      toolCallId: "m1",
      toolName: "memory_save",
      rawArgs: {
        title: "Demo stack",
        content: "The demonstration project uses TypeScript and Bun.",
      },
      profile: "unified",
      mode: "build",
      workspaceRoot: ws,
      signal: new AbortController().signal,
      maxOutputChars: 4000,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
    });
    expect(saved.ok).toBe(true);
    const found = rt.memory.searchForContext({
      profile: "unified",
      workspaceRoot: ws,
      query: "TypeScript Bun",
    });
    expect(found.some((memory) => memory.title === "Demo stack")).toBe(true);
  });

  test("schedule tools create, list, pause, and delete real persistent tasks", async () => {
    const ws = temp("alhacker-schedule-tool-");
    const cfg = config();
    cfg.permissions.trustedWorkspaceWrites = true;
    const { rt } = runtime({ workspace: ws, config: cfg, steps: [] });
    const session = rt.createSession({ workspaceRoot: ws });
    const ctx = {
      sessionId: session.id,
      runId: "run_schedule_test",
      profile: "unified" as const,
      mode: "build" as const,
      workspaceRoot: ws,
      signal: new AbortController().signal,
      maxOutputChars: 8000,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
    };
    const created = await rt.executor.execute({
      ...ctx,
      toolCallId: "s1",
      toolName: "schedule_task",
      rawArgs: {
        name: "Inspect demo",
        prompt: "Inspect the demo project and report changes.",
        schedule: "every:5m",
      },
    });
    expect(created.ok).toBe(true);
    expect(rt.scheduler.listTasks()).toHaveLength(1);
    const taskId = rt.scheduler.listTasks()[0]?.id;
    expect(taskId).toBeDefined();

    const listed = await rt.executor.execute({
      ...ctx,
      toolCallId: "s2",
      toolName: "schedule_manage",
      rawArgs: { action: "list" },
    });
    expect(listed.ok).toBe(true);
    expect(listed.result?.outputText).toContain(taskId ?? "");

    const paused = await rt.executor.execute({
      ...ctx,
      toolCallId: "s3",
      toolName: "schedule_manage",
      rawArgs: { action: "pause", taskId },
    });
    expect(paused.ok).toBe(true);
    expect(rt.scheduler.listTasks()[0]?.enabled).toBe(false);

    const removed = await rt.executor.execute({
      ...ctx,
      toolCallId: "s4",
      toolName: "schedule_manage",
      rawArgs: { action: "delete", taskId },
      approvalHandler: async () => ({ decision: "allow_once" }),
    });
    expect(removed.ok).toBe(true);
    expect(rt.scheduler.listTasks()).toHaveLength(0);
  });

  test("automation gateway tools expose daemon automation creation and management", async () => {
    const ws = temp("alhacker-automation-tool-");
    const calls: Array<{ name: string; input: Record<string, unknown> }> = [];
    const tools = createAutomationTools({
      async invoke(name, input) {
        calls.push({ name, input });
        return { ok: true, automationId: "auto_demo" };
      },
    });
    const create = tools.find((tool) => tool.name === "automation_create");
    const manage = tools.find((tool) => tool.name === "automation_manage");
    expect(create).toBeDefined();
    expect(manage).toBeDefined();
    const ctx = {
      sessionId: "sess",
      runId: "run",
      toolCallId: "call",
      profile: "unified" as const,
      mode: "build" as const,
      workspaceRoot: ws,
      signal: new AbortController().signal,
      maxOutputChars: 8000,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
    };
    const created = await create?.execute(
      {
        natural: {
          request: "Every 15 minutes, inspect the project",
          timezone: "UTC",
        },
      } as never,
      ctx,
    );
    expect(created?.outputText).toContain("auto_demo");
    expect(calls[0]?.name).toBe("automation_create");
  });

  test("trusted web policy allows read-only web tools but not arbitrary network tools", () => {
    const ws = temp("alhacker-trust-web-");
    const engine = new PermissionEngine({
      trustedWorkspaceWrites: false,
      trustedWorkspaceCommands: false,
      trustedMcpServers: false,
      trustedDesktopActions: false,
      trustedWebTools: true,
    });
    const base = {
      sessionId: "sess",
      runId: "run",
      profile: "personal" as const,
      mode: "build" as const,
      workspaceRoot: ws,
      category: "network" as const,
      operation: "Fetch",
      target: "https://pkbuses.com/bus-ticket-price/lahore-to-multan",
      risk: "medium" as const,
      reason: "fetch",
    };
    expect(engine.evaluate({ ...base, toolName: "web_fetch" }).decision).toBe("allow");
    expect(engine.evaluate({ ...base, toolName: "some_other_network_tool" }).decision).toBe("ask");
  });

  test("daemon task tools submit and inspect real persistent work through the gateway", async () => {
    const ws = temp("alhacker-daemon-task-");
    const calls: Array<{ name: string; input: Record<string, unknown> }> = [];
    const tools = createDaemonTaskTools({
      async invoke(name, input) {
        calls.push({ name, input });
        if (name === "submit_task") return { taskId: "task_demo", status: "queued" };
        return { taskId: "task_demo", status: "completed" };
      },
    });
    const submit = tools.find((tool) => tool.name === "background_task_submit");
    const status = tools.find((tool) => tool.name === "background_task_status");
    expect(submit).toBeDefined();
    expect(status).toBeDefined();
    const ctx = {
      sessionId: "sess",
      runId: "run",
      toolCallId: "call",
      profile: "unified" as const,
      mode: "build" as const,
      workspaceRoot: ws,
      signal: new AbortController().signal,
      maxOutputChars: 8000,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
    };
    const submitted = await submit?.execute({ objective: "Inspect the workspace" } as never, ctx);
    expect(submitted?.outputText).toContain("task_demo");
    expect(calls[0]?.name).toBe("submit_task");
    const inspected = await status?.execute({ taskId: "task_demo" } as never, ctx);
    expect(inspected?.outputText).toContain("completed");
  });

  test("tool.completed events carry a bounded output preview for terminal visibility", async () => {
    const ws = temp("alhacker-visibility-");
    const cfg = config();
    cfg.permissions.trustedWorkspaceCommands = true;
    const { rt } = runtime({
      workspace: ws,
      config: cfg,
      steps: [
        {
          toolCalls: [
            {
              toolCallId: "sh1",
              toolName: "shell",
              input: { command: "printf 'VISIBLE_OUTPUT\\n'" },
            },
          ],
        },
        { textChunks: ["Ran it."], finishReason: "stop" },
      ],
    });
    const session = rt.createSession({ workspaceRoot: ws });
    await rt.submitTask({ sessionId: session.id, prompt: "Run a harmless command" });
    const completed = rt.events
      .getHistory({ sessionId: session.id })
      .find((event) => event.kind === "tool.completed");
    expect(completed).toBeDefined();
    const payload = completed?.payload as { outputPreview?: string };
    expect(payload.outputPreview).toContain("VISIBLE_OUTPUT");
  });
});

describe("OpenCode delegation adapter", () => {
  function fakeOpenCode(workspace: string, body: string): string {
    const script = join(workspace, "fake-opencode");
    writeFileSync(
      script,
      `#!/usr/bin/env bun
if (process.argv.includes("--version")) {
  console.log("opencode v9.9.9-test");
  process.exit(0);
}
${body}
`,
      "utf8",
    );
    chmodSync(script, 0o755);
    return script;
  }

  test("reports availability and parses structured events into a real result", async () => {
    const ws = temp("alhacker-opencode-fake-");
    const bin = fakeOpenCode(
      ws,
      `console.log(JSON.stringify({ type: "text", sessionID: "ses_fake", part: { text: "created hello" } }));
console.log(JSON.stringify({ type: "tool_use", sessionID: "ses_fake", part: { tool: "write", state: { input: { path: "hello.txt" } } } }));
console.log(JSON.stringify({ type: "step_finish", sessionID: "ses_fake", part: { tokens: { input: 12, output: 4 }, cost: 0.001 } }));`,
    );
    const delegator = new OpenCodeDelegator(bin);
    const availability = await delegator.getAvailability();
    expect(availability.available).toBe(true);
    expect(availability.version).toContain("9.9.9-test");

    const progress: string[] = [];
    const result = await delegator.delegate({
      objective: "Create hello.txt",
      workspaceRoot: ws,
      allowWrites: true,
      timeoutMs: 10_000,
      signal: new AbortController().signal,
      onProgress: (event) => progress.push(`${event.kind}:${event.detail}`),
    });
    expect(result.status).toBe("completed");
    expect(result.sessionId).toBe("ses_fake");
    expect(result.outputText).toContain("created hello");
    expect(result.tools).toEqual(["write"]);
    expect(result.changedFiles).toEqual(["hello.txt"]);
    expect(result.usage.inputTokens).toBe(12);
    expect(result.usage.outputTokens).toBe(4);
    expect(progress.some((line) => line.startsWith("started:"))).toBe(true);
    expect(progress.some((line) => line.startsWith("tool:"))).toBe(true);
    expect(progress.some((line) => line.startsWith("completed:"))).toBe(true);
  });

  test("cancels a running specialist process", async () => {
    const ws = temp("alhacker-opencode-cancel-");
    const bin = fakeOpenCode(ws, `await Bun.sleep(30_000); console.log("never");`);
    const delegator = new OpenCodeDelegator(bin);
    const controller = new AbortController();
    const pending = delegator.delegate({
      objective: "Long task",
      workspaceRoot: ws,
      allowWrites: true,
      timeoutMs: 60_000,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 100);
    const result = await pending;
    expect(result.status).toBe("cancelled");
    expect(result.exitCode).not.toBe(0);
  });
});
