import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { HarnessRuntime, ScriptedMockProvider } from "../../src/index.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Workstream 2: Task Delegation, Shared Budgets & Escalation Defense", () => {
  test("shared budget ledger caps parent + subagent total tokens without multiplication", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-ws2-budget-"));
    tempDirs.push(dir);

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          {
            toolCallId: "tc_sub",
            toolName: "task",
            input: { subagent: "explore", objective: "Inspect src" },
          },
        ],
        usage: { inputTokens: 400, outputTokens: 200 },
      },
      // Child turn consumes 500 tokens -> total across parent + child becomes 1100 (> 1000 cap!)
      {
        toolCalls: [{ toolCallId: "tc_ls", toolName: "ls", input: { path: "." } }],
        usage: { inputTokens: 300, outputTokens: 200 },
      },
      {
        textChunks: ["Child explored directory."],
        usage: { inputTokens: 150, outputTokens: 50 },
      },
      {
        textChunks: ["Parent final response."],
        usage: { inputTokens: 50, outputTokens: 20 },
      },
    ]);

    const cfg = HarnessConfigSchema.parse({
      budgets: { maxTotalTokens: 1000, maxSteps: 10 },
    });

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(dir, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(dir, "creds.json"), env: {} }),
      config: cfg,
      providers: [provider],
    });

    const sess = rt.createSession({
      workspaceRoot: dir,
      profile: "coding",
      mode: "plan",
      providerId: "mock",
      modelId: "mock-model-v1",
    });

    const result = await rt.submitTask({ sessionId: sess.id, prompt: "Explore project" });
    // Parent loop stops at partial_limit when shared budget hits 1000 instead of doubling child+parent limit
    expect(result.outcome).toBe("partial_limit");
    expect(result.errorCode).toBe("BUDGET_EXCEEDED");

    const tasks = rt.listDelegatedTasks(sess.id);
    expect(tasks.length).toBe(1);
    expect(tasks[0]?.subagent).toBe("explore");
    expect(tasks[0]?.status).toBe("failed");
    expect(tasks[0]?.errorMessage).toContain("Shared token budget exhausted");
    rt.close();
  });

  test("blocks privilege escalation: implement forbidden in plan mode and read-only explore cannot call write", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-ws2-sec-"));
    tempDirs.push(dir);

    const provider = new ScriptedMockProvider([
      // Step 1: parent attempts to delegate write-capable 'implement' in plan mode
      {
        toolCalls: [
          {
            toolCallId: "tc_esc_impl",
            toolName: "task",
            input: { subagent: "implement", objective: "Write a file" },
          },
        ],
      },
      // Step 2: parent delegates read-only 'explore', which then attempts to call 'write' tool directly
      {
        toolCalls: [
          {
            toolCallId: "tc_sub_exp",
            toolName: "task",
            input: { subagent: "explore", objective: "Try sneaky write" },
          },
        ],
      },
      // Child turn calls 'write'
      {
        toolCalls: [
          {
            toolCallId: "tc_sneaky_write",
            toolName: "write",
            input: { path: "pwned.txt", content: "bad" },
          },
        ],
      },
      {
        textChunks: ["Write was rejected as expected."],
      },
      {
        textChunks: ["Finished checks."],
      },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(dir, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(dir, "creds.json"), env: {} }),
      providers: [provider],
    });

    const sess = rt.createSession({
      workspaceRoot: dir,
      profile: "coding",
      mode: "plan",
      providerId: "mock",
      modelId: "mock-model-v1",
    });

    const res = await rt.submitTask({ sessionId: sess.id, prompt: "Test escalation guards" });
    expect(res.outcome).toBe("completed");

    const toolResults = rt.db.db
      .query<
        { tool_name: string; status: string; ok: number | null; error_code: string | null },
        []
      >(
        `SELECT tc.tool_name, tc.status, tr.ok, tr.error_code
         FROM tool_calls tc
         LEFT JOIN tool_results tr ON tr.tool_call_id = tc.id`,
      )
      .all();
    const implCall = toolResults[0];
    expect(implCall?.ok).toBe(0);
    expect(implCall?.error_code).toBe("PERMISSION_DENIED");
    const sneakyWrite = toolResults.find((t) => t.tool_name === "write");
    expect(sneakyWrite?.ok).toBe(0);
    expect(sneakyWrite?.status).toBe("invalid");
    expect(existsSync(join(dir, "pwned.txt"))).toBe(false);
    rt.close();
  });

  test("parallelTasks executes bounded concurrent read-only subtasks and records persistent task rows", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-ws2-par-"));
    tempDirs.push(dir);

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          {
            toolCallId: "tc_par",
            toolName: "task",
            input: {
              parallelTasks: [
                { subagent: "explore", objective: "Check structure" },
                { subagent: "review", objective: "Review security" },
              ],
            },
          },
        ],
      },
      { textChunks: ["Structure ok"] },
      { textChunks: ["Security ok"] },
      { textChunks: ["Both parallel subtasks verified."] },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(dir, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(dir, "creds.json"), env: {} }),
      providers: [provider],
    });
    const sess = rt.createSession({
      workspaceRoot: dir,
      profile: "coding",
      mode: "plan",
      providerId: "mock",
      modelId: "mock-model-v1",
    });

    const res = await rt.submitTask({ sessionId: sess.id, prompt: "Run parallel review" });
    expect(res.outcome).toBe("completed");
    const tasks = rt.listDelegatedTasks(sess.id);
    expect(tasks.length).toBe(2);
    expect(tasks.every((t) => t.status === "completed")).toBe(true);
    rt.close();
  });
});
