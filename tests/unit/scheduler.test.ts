import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HarnessConfigSchema,
  HarnessRuntime,
  ScriptedMockProvider,
  TaskScheduler,
} from "../../src/index.ts";

describe("Phase 8: Persistent Scheduler (SCH01)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  test("SCH01: persists tasks across restart, prevents duplicate firing, and pauses unapproved headless mutations", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-sch-"));
    dirs.push(dir);
    const dbPath = join(dir, "sched.sqlite");
    let fakeNow = Date.parse("2026-12-06T00:00:00.000Z");

    const rt1 = new HarnessRuntime({
      dbPath,
      providers: [
        new ScriptedMockProvider([
          { textChunks: ["Report complete."], finishReason: "stop" },
          {
            toolCalls: [
              { toolCallId: "w1", toolName: "write", input: { path: "x.txt", content: "hi" } },
            ],
          },
        ]),
      ],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });

    const sched1 = new TaskScheduler(rt1.db, { nowFn: () => fakeNow });
    const tSafe = sched1.createTask({
      name: "Hourly summary",
      prompt: "Summarize status",
      schedule: "every:1h",
      timezone: "UTC",
      workspaceRoot: dir,
      profile: "personal",
      mode: "plan",
    });
    const tMutating = sched1.createTask({
      name: "Write task",
      prompt: "Write file",
      schedule: "every:1h",
      timezone: "UTC",
      workspaceRoot: dir,
      profile: "coding",
      mode: "build",
    });

    // Before due time: nothing fires
    expect(await sched1.tick(rt1)).toHaveLength(0);
    rt1.close();

    // Reopen DB after restart and advance clock past due time
    fakeNow += 3_600_000 + 1000;
    const rt2 = new HarnessRuntime({
      dbPath,
      providers: [
        new ScriptedMockProvider([
          { textChunks: ["Report complete."], finishReason: "stop" },
          {
            toolCalls: [
              { toolCallId: "w1", toolName: "write", input: { path: "x.txt", content: "hi" } },
            ],
          },
        ]),
      ],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    const sched2 = new TaskScheduler(rt2.db, { nowFn: () => fakeNow });
    const fired = await sched2.tick(rt2);
    expect(fired).toHaveLength(2);
    expect(fired.find((f) => f.taskId === tSafe.id)?.outcome).toBe("completed");
    expect(fired.find((f) => f.taskId === tMutating.id)?.outcome).toBe("paused_approval_required");

    // Second tick at same timestamp must NOT duplicate-fire.
    expect(await sched2.tick(rt2)).toHaveLength(0);

    // Mutating task was automatically paused until user authorizes.
    const tasksAfter = sched2.listTasks();
    expect(tasksAfter.find((t) => t.id === tMutating.id)?.enabled).toBe(false);
    rt2.close();
  });
});
