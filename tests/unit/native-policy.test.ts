import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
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

describe("Native coding permissions and visibility", () => {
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
    const session = rt.createSession({ workspaceRoot: ws, profile: "coding", mode: "plan" });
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
      profile: "coding" as const,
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
  test("trusted workspace writes work without exposing retired delete tool", async () => {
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
      profile: "coding",
      mode: "build",
      workspaceRoot: ws,
      signal: new AbortController().signal,
      maxOutputChars: 4000,
      defaultTimeoutMs: 5000,
      knownSecrets: [],
    });
    expect(deleteOutcome.status).toBe("invalid");
    expect(existsSync(join(ws, "keep", "file.txt"))).toBe(true);
  });
});
