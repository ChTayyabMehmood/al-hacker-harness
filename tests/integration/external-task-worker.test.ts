import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessConfigSchema, HarnessRuntime, ScriptedMockProvider } from "../../src/index.ts";
import { ExternalTaskStore } from "../../src/core/tasks/store.ts";
import { ExternalTaskWorker } from "../../src/core/tasks/worker.ts";

async function until(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await Bun.sleep(10);
  }
  throw new Error("Timed out waiting for task state");
}

test("worker executes persisted work through runtime, records events, and cancels active work", async () => {
  const dir = mkdtempSync(join(tmpdir(), "external-worker-"));
  const provider = new ScriptedMockProvider([
    { delayMs: 80, textChunks: ["Actual result"], finishReason: "stop" },
    { delayMs: 1000, textChunks: ["Should not complete"], finishReason: "stop" },
  ]);
  const runtime = new HarnessRuntime({
    dbPath: ":memory:",
    artifactDir: join(dir, "artifacts"),
    providers: [provider],
    config: HarnessConfigSchema.parse({
      provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
    }),
  });
  const store = new ExternalTaskStore(runtime.db);
  const worker = new ExternalTaskWorker(runtime, store, async () => true);
  try {
    const session = runtime.createSession({ workspaceRoot: dir, profile: "coding", mode: "plan" });
    const task = store.submit("alice", "Answer", session.id, "key");
    worker.wake();
    expect(store.get("alice", task.id)?.status).toBe("queued");
    await until(() => store.get("alice", task.id)?.activity === "Generating response");
    await until(() => store.get("alice", task.id)?.status === "completed");
    expect(JSON.parse(store.get("alice", task.id)?.result_json ?? "{}").summary).toContain(
      "Actual result",
    );
    expect(provider.recordedRequests).toHaveLength(1);
    const next = store.submit("alice", "Cancel", session.id);
    worker.wake();
    await until(() => store.get("alice", next.id)?.activity === "Generating response");
    expect(worker.cancel("bob", next.id)).toBe("not_found_or_inactive");
    expect(worker.cancel("alice", next.id)).toBe("requested");
    await until(() => store.get("alice", next.id)?.status === "cancelled");
  } finally {
    worker.stop();
    runtime.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("worker defers and retries when a local foreground run holds the workspace lock", async () => {
  const dir = mkdtempSync(join(tmpdir(), "external-busy-"));
  const provider = new ScriptedMockProvider([
    { delayMs: 300, textChunks: ["Foreground done"], finishReason: "stop" },
    { textChunks: ["Background done"], finishReason: "stop" },
  ]);
  const runtime = new HarnessRuntime({
    dbPath: join(dir, "state.sqlite"),
    artifactDir: join(dir, "artifacts"),
    providers: [provider],
    config: HarnessConfigSchema.parse({
      provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
    }),
  });
  const store = new ExternalTaskStore(runtime.db);
  const worker = new ExternalTaskWorker(runtime, store, async () => true);
  try {
    runtime.db.db.run(
      "INSERT INTO service_projects VALUES ('busy','Busy',?,'unified','build',NULL,NULL)",
      [dir],
    );
    const session = runtime.createSession({
      workspaceRoot: dir,
      profile: "unified",
      mode: "build",
    });
    const backgroundSession = runtime.createSession({
      workspaceRoot: dir,
      profile: "unified",
      mode: "build",
    });
    const foreground = runtime.submitTask({ sessionId: session.id, prompt: "Foreground" });
    await until(() => provider.recordedRequests.length === 1);
    const task = store.submit("alice", "Background", backgroundSession.id);
    worker.wake();
    await until(() => store.get("alice", task.id)?.activity?.includes("workspace lock") === true);
    expect(store.get("alice", task.id)?.status).toBe("queued");
    await foreground;
    for (let i = 0; i < 900; i++) {
      if (store.get("alice", task.id)?.status === "completed") break;
      await Bun.sleep(10);
    }
    expect(store.get("alice", task.id)?.status).toBe("completed");
    expect(JSON.parse(store.get("alice", task.id)?.result_json ?? "{}").summary).toContain(
      "Background done",
    );
  } finally {
    worker.stop();
    runtime.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);

test("worker rejects revoked authorization before making a provider request", async () => {
  const dir = mkdtempSync(join(tmpdir(), "external-denied-"));
  const provider = new ScriptedMockProvider([{ textChunks: ["unexpected"] }]);
  const runtime = new HarnessRuntime({
    dbPath: ":memory:",
    artifactDir: join(dir, "artifacts"),
    providers: [provider],
    config: HarnessConfigSchema.parse({
      provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
    }),
  });
  const store = new ExternalTaskStore(runtime.db);
  const worker = new ExternalTaskWorker(runtime, store, async () => false);
  try {
    const session = runtime.createSession({ workspaceRoot: dir });
    const task = store.submit("alice", "Denied", session.id);
    worker.wake();
    await until(() => store.get("alice", task.id)?.status === "failed");
    expect(store.get("alice", task.id)?.error).toBe("Authorization denied");
    expect(provider.recordedRequests).toHaveLength(0);
  } finally {
    worker.stop();
    runtime.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("shutdown waits until the active run records its cancellation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "external-shutdown-"));
  const provider = new ScriptedMockProvider([{ delayMs: 1000, textChunks: ["unexpected"] }]);
  const runtime = new HarnessRuntime({
    dbPath: ":memory:",
    artifactDir: join(dir, "artifacts"),
    providers: [provider],
    config: HarnessConfigSchema.parse({
      provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
    }),
  });
  const store = new ExternalTaskStore(runtime.db);
  const worker = new ExternalTaskWorker(runtime, store, async () => true);
  try {
    const session = runtime.createSession({ workspaceRoot: dir });
    const task = store.submit("alice", "Stop", session.id);
    worker.wake();
    await until(() => store.get("alice", task.id)?.activity === "Generating response");
    await worker.stopAndWait();
    expect(store.get("alice", task.id)?.status).toBe("cancelled");
    expect(runtime.getRunStatus(store.get("alice", task.id)?.run_id ?? "").active).toBe(false);
  } finally {
    await worker.stopAndWait();
    runtime.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
