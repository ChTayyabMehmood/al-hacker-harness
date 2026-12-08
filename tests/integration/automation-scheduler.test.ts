import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AutomationScheduler } from "../../src/core/scheduler/automations.ts";
import {
  automationDefinition,
  naturalInput,
  parseNaturalAutomation,
} from "../../src/core/scheduler/automation-spec.ts";
import { ExternalTaskStore } from "../../src/core/tasks/store.ts";
import { HarnessDatabase } from "../../src/infrastructure/database/sqlite.ts";

test("automation scheduler uses deterministic clocks, trigger edges, durable runs and shared workflow sessions", () => {
  const base = mkdtempSync(join(tmpdir(), "autoclock-"));
  const workspace = join(base, "workspace");
  mkdirSync(workspace);
  const database = new HarnessDatabase(join(base, "state.db"));
  let now = Date.parse("2026-03-07T11:59:30Z");
  let enabled = true;
  let calls = 0;
  const remembered: string[] = [];
  const store = new ExternalTaskStore(database);
  database.db.run(
    "INSERT INTO service_projects VALUES ('demo','Demo',?,'coding','plan',NULL,NULL)",
    [workspace],
  );
  const hooks = {
    workspace: (owner: string, project: string) =>
      enabled && owner === "alice" && project === "demo" ? workspace : undefined,
    clean: (text: string) => text,
    remember: (_owner: string, _project: string, _title: string, text: string) => {
      remembered.push(text);
    },
    cancel: (owner: string, id: string) => store.cancelQueued(owner, id),
    enqueue: ({
      owner,
      objective,
      requestKey,
      sessionId,
    }: Parameters<ConstructorParameters<typeof AutomationScheduler>[1]["enqueue"]>[0]) => {
      calls++;
      const id = sessionId ?? `session${calls}`;
      if (!sessionId)
        database.createSession({
          id,
          title: objective,
          workspaceRoot: workspace,
          profile: "coding",
          mode: "plan",
          providerId: "mock",
          modelId: "mock",
          createdAt: new Date(now).toISOString(),
          updatedAt: new Date(now).toISOString(),
        });
      return { taskId: store.submit(owner, objective, id, requestKey).id, sessionId: id };
    },
  };
  try {
    const scheduler = new AutomationScheduler(database, hooks, () => now);
    scheduler.saveWorkflow("alice", "demo", "review", [
      "Collect observations",
      "Summarize observations",
    ]);
    const schedule = scheduler.create(
      "alice",
      "demo",
      automationDefinition.parse({
        name: "Daily review",
        trigger: { kind: "schedule", expression: "0 7 * * *", timezone: "America/New_York" },
        workflow: "review",
        rememberResult: true,
      }),
    );
    expect(schedule.nextCheckAt).toBe("2026-03-07T12:00:00.000Z");
    scheduler.tick();
    expect(calls).toBe(0);
    now += 30_000;
    scheduler.tick();
    scheduler.tick();
    expect(calls).toBe(1);
    expect(scheduler.show("alice", schedule.automationId).nextCheckAt).toBe(
      "2026-03-08T11:00:00.000Z",
    );
    const first = store.claimNext();
    if (!first) throw new Error("No queued task");
    store.finish(first.id, "completed", "Collected", { summary: "Collected" });
    // A restarted instance sees work already reserved and advances to the next step only once.
    const recovered = new AutomationScheduler(database, hooks, () => now);
    recovered.tick();
    recovered.tick();
    const second = store.claimNext();
    expect(second?.session_id).toBe(first.session_id);
    if (!second) throw new Error("Missing next workflow step");
    store.finish(second.id, "completed", "Final summary", { summary: "Final summary" });
    recovered.tick();
    expect(recovered.history("alice", schedule.automationId).runs).toHaveLength(1);
    expect(remembered).toEqual(["Final summary"]);
    expect(recovered.notifications("alice", true).notifications).toHaveLength(1);
    expect(recovered.notifications("alice", false).notifications).toEqual([]);

    const natural = parseNaturalAutomation(
      naturalInput.parse({ request: 'When file "ready" exists, check the marker' }),
    );
    const condition = recovered.create("alice", "demo", natural);
    now += 2000;
    recovered.tick();
    expect(calls).toBe(2);
    writeFileSync(join(workspace, "ready"), "ready");
    now += 2000;
    recovered.tick();
    expect(calls).toBe(3);
    recovered.setState("alice", condition.automationId, "cancel");
    recovered.tick();
    expect(recovered.history("alice", condition.automationId).runs[0]?.state).toBe("cancelled");

    writeFileSync(join(base, "secret"), "outside workspace");
    symlinkSync(join(base, "secret"), join(workspace, "escape"));
    expect(() =>
      recovered.create(
        "alice",
        "demo",
        automationDefinition.parse({
          name: "Escape",
          trigger: { kind: "file", path: "escape", event: "changed" },
          steps: ["Inspect"],
        }),
      ),
    ).toThrow("outside the project");
    expect(() => recovered.show("bob", schedule.automationId)).toThrow("not found");
    enabled = false;
    expect(() => recovered.show("alice", schedule.automationId)).toThrow("not found");
  } finally {
    database.close();
    rmSync(base, { recursive: true, force: true });
  }
});
