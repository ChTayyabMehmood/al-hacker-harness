import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessDatabase } from "../../src/infrastructure/database/sqlite.ts";

describe("SQLite persistence and recovery (DB01–DB02)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const dir = dirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  test("DB01 & DB02: migrations, FTS5 session search, and interrupted-run reconciliation", () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-db-"));
    dirs.push(dir);
    const dbPath = join(dir, "test.sqlite");

    const db1 = new HarnessDatabase(dbPath);
    expect(db1.getSchemaVersion()).toBeGreaterThanOrEqual(2);

    db1.createSession({
      id: "sess_1",
      title: "Fix authentication token bug",
      workspaceRoot: dir,
      profile: "coding",
      mode: "build",
      providerId: "deepseek",
      modelId: "deepseek-chat",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    db1.createRun({
      id: "run_crash",
      sessionId: "sess_1",
      profile: "coding",
      mode: "build",
      providerId: "deepseek",
      modelId: "deepseek-chat",
      prompt: "Run migration",
      status: "EXECUTING",
      startedAt: new Date().toISOString(),
    });
    db1.recordToolCallIntent({
      id: "tc_inflight",
      runId: "run_crash",
      sessionId: "sess_1",
      toolName: "shell",
      argsJson: '{"command":"echo hi"}',
    });
    db1.close();

    // Simulate restart: reconcileInterruptedRuns must mark incomplete runs interrupted without replaying.
    const db2 = new HarnessDatabase(dbPath);
    const reconciled = db2.reconcileInterruptedRuns();
    expect(reconciled).toBe(1);

    const run = db2.getRun("run_crash");
    expect(run?.outcome).toBe("interrupted");
    expect(run?.errorCode).toBe("INTERRUPTED");

    const found = db2.searchSessions("authentication");
    expect(found.map((s) => s.id)).toEqual(["sess_1"]);
    db2.close();
  });
});
