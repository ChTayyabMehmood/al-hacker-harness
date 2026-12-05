import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { computeNextRunIso, TaskScheduler } from "../../src/core/scheduler/scheduler.ts";
import { HarnessRuntime } from "../../src/core/runtime.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";
import { detectSandboxCapability } from "../../src/infrastructure/platform/sandbox.ts";
import { ScriptedMockProvider } from "../../src/core/providers/mock.ts";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Workstream 6 & 7: scheduler hardening, personal docs & OS sandbox detection", () => {
  test("computeNextRunIso supports every:, once:, and standard 5-field cron expressions", () => {
    const baseMs = Date.parse("2026-01-05T08:30:00.000Z"); // Monday

    expect(computeNextRunIso("every:15m", baseMs)).toBe("2026-01-05T08:45:00.000Z");
    expect(computeNextRunIso("once:10m", baseMs)).toBe("2026-01-05T08:40:00.000Z");
    expect(computeNextRunIso("once:2026-02-01T12:00:00Z", baseMs)).toBe("2026-02-01T12:00:00.000Z");

    // 5-field cron: 09:00 UTC Monday-Friday
    expect(computeNextRunIso("0 9 * * 1-5", baseMs, "UTC")).toBe("2026-01-05T09:00:00.000Z");
    // Every 15 minutes
    expect(computeNextRunIso("*/15 * * * *", baseMs, "UTC")).toBe("2026-01-05T08:45:00.000Z");
  });

  test("scheduler enforces leases, records history, auto-disables one-shot, and does not resurrect deleted tasks", async () => {
    const workspace = createTempDir("alhacker-ws6-sch-");
    const dataDir = createTempDir("alhacker-ws6-sch-data-");
    let nowMs = Date.parse("2026-01-05T09:00:00.000Z");

    const slowProvider = new ScriptedMockProvider([
      { textChunks: ["One-shot reminder completed."], finishReason: "stop" },
      { textChunks: ["Deleted task finished."], finishReason: "stop" },
    ]);

    const rt = new HarnessRuntime({
      workspaceRoot: workspace,
      userDataDir: dataDir,
      dbPath: ":memory:",
      configPath: join(dataDir, "config.json"),
      artifactDir: join(dataDir, "artifacts"),
      credentials: new LocalCredentialStore({ filePath: join(dataDir, "cred.json") }),
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
      providers: [slowProvider],
    });

    try {
      const sched = new TaskScheduler(rt.db, { nowFn: () => nowMs, ownerId: "worker_a" });
      const oneShot = sched.createTask({
        name: "Standup reminder",
        prompt: "Remind me about standup",
        schedule: "once:1m",
        workspaceRoot: workspace,
        profile: "personal",
        mode: "plan",
      });

      nowMs += 90_000;
      const fired = await sched.tick(rt);
      expect(fired).toHaveLength(1);
      expect(fired[0]?.taskId).toBe(oneShot.id);
      expect(fired[0]?.outcome).toBe("completed");

      const afterOneShot = rt.db.getScheduledTask(oneShot.id);
      expect(afterOneShot?.enabled).toBe(false);
      expect(afterOneShot?.lastOutcome).toBe("completed");

      const history = sched.listHistory(oneShot.id);
      expect(history).toHaveLength(1);
      expect(history[0]?.status).toBe("completed");

      // Test lease exclusion across concurrent scheduler instances
      const lockedTask = sched.createTask({
        name: "Locked job",
        prompt: "Run check",
        schedule: "every:1m",
        workspaceRoot: workspace,
        profile: "personal",
        mode: "plan",
      });
      expect(rt.db.claimScheduleLease(lockedTask.id, "worker_other", 30_000, nowMs)).toBe(true);
      const outcomeWhileLocked = await sched.runNow(rt, lockedTask.id);
      expect(outcomeWhileLocked.outcome).toBe("lease_held_elsewhere");
      rt.db.releaseScheduleLease(lockedTask.id, "worker_other");

      // Test resurrection bug fix: delete task cleanly BEFORE post-run update commits
      const delTask = sched.createTask({
        name: "Ephemeral",
        prompt: "Say bye",
        schedule: "every:1m",
        workspaceRoot: workspace,
        profile: "personal",
        mode: "plan",
      });
      const origSubmit = rt.submitTask.bind(rt);
      rt.submitTask = async (opts) => {
        rt.db.deleteScheduledTask(delTask.id);
        return origSubmit(opts);
      };
      await sched.runNow(rt, delTask.id);
      expect(rt.db.getScheduledTask(delTask.id)).toBeUndefined();
    } finally {
      rt.close();
    }
  });

  test("personal doc_create and doc_inspect create and analyze Markdown/CSV safely", async () => {
    const workspace = createTempDir("alhacker-ws6-doc-");
    const dataDir = createTempDir("alhacker-ws6-doc-data-");
    const rt = new HarnessRuntime({
      workspaceRoot: workspace,
      userDataDir: dataDir,
      dbPath: ":memory:",
      configPath: join(dataDir, "config.json"),
      artifactDir: join(dataDir, "artifacts"),
      credentials: new LocalCredentialStore({ filePath: join(dataDir, "cred.json") }),
      config: HarnessConfigSchema.parse({}),
    });

    try {
      const session = rt.createSession({
        workspaceRoot: workspace,
        profile: "personal",
        mode: "plan",
      });
      const created = await rt.executor.execute({
        sessionId: session.id,
        runId: "run_doc_1",
        toolCallId: "tc_doc_c",
        toolName: "doc_create",
        rawArgs: {
          path: "reports/summary.csv",
          title: "Weekly Metrics",
          format: "csv",
          rows: [
            { item: "Tasks, Done", count: 14 },
            { item: "Pending", count: 2 },
          ],
        },
        profile: "personal",
        mode: "plan",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 5000,
        knownSecrets: [],
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(created.ok).toBe(true);
      expect(readFileSync(join(workspace, "reports/summary.csv"), "utf8")).toContain(
        '"Tasks, Done"',
      );

      const inspected = await rt.executor.execute({
        sessionId: session.id,
        runId: "run_doc_2",
        toolCallId: "tc_doc_i",
        toolName: "doc_inspect",
        rawArgs: { path: "reports/summary.csv", maxRows: 10 },
        profile: "personal",
        mode: "plan",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 5000,
        knownSecrets: [],
      });
      expect(inspected.ok).toBe(true);
      expect(inspected.result?.outputText).toContain("Columns: item, count");

      // Live sandbox detection returns honest boolean status without crashing
      const sb = detectSandboxCapability(true);
      expect(["bwrap", "none"]).toContain(sb.mode);
    } finally {
      rt.close();
    }
  });
});
