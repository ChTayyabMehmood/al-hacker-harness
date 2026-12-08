import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { ScriptedMockProvider } from "../../src/core/providers/mock.ts";
import { HarnessRuntime } from "../../src/core/runtime.ts";
import { HarnessDatabase } from "../../src/infrastructure/database/sqlite.ts";

describe("SQLite Concurrency & Cross-Process Run Lease Protection", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  function makeTmpWorkspace(): {
    tmp: string;
    dbPath: string;
    workspaceRoot: string;
    dataDir: string;
  } {
    const tmp = mkdtempSync(join(tmpdir(), "alh-sqlite-conc-"));
    const workspaceRoot = join(tmp, "workspace");
    const dataDir = join(tmp, "data");
    mkdirSync(workspaceRoot, { recursive: true });
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const dbPath = join(dataDir, "alhacker.sqlite");
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
    return { tmp, dbPath, workspaceRoot, dataDir };
  }

  test("configures busy_timeout before WAL, preserves default FULL durability, and avoids unnecessary migration writes", () => {
    const { dbPath } = makeTmpWorkspace();
    const db1 = new HarnessDatabase(dbPath);
    cleanups.push(() => db1.close());

    expect((db1.db.query("PRAGMA busy_timeout;").get() as { timeout: number }).timeout).toBe(5000);
    expect(
      (db1.db.query("PRAGMA journal_mode;").get() as { journal_mode: string }).journal_mode,
    ).toBe("wal");
    expect((db1.db.query("PRAGMA synchronous;").get() as { synchronous: number }).synchronous).toBe(
      2,
    );

    // Hold a write lock on db1 while db2 opens against the already-migrated schema.
    // Because db2 checks WAL & schema_migrations read-only first, opening db2 must not block on a write lock.
    db1.db.run("BEGIN IMMEDIATE");
    try {
      const started = Date.now();
      const db2 = new HarnessDatabase(dbPath);
      const elapsed = Date.now() - started;
      db2.close();
      expect(elapsed).toBeLessThan(1000);
    } finally {
      db1.db.run("ROLLBACK");
    }
  });

  test("prevents SQLITE_BUSY_SNAPSHOT during concurrent multi-process appendMessage and audit writes", async () => {
    const { dbPath, workspaceRoot, dataDir } = makeTmpWorkspace();
    const repoRoot = resolve(import.meta.dir, "..", "..");

    const seedDb = new HarnessDatabase(dbPath);
    const now = new Date().toISOString();
    const sessionId = "sess_conc_shared";
    seedDb.createSession({
      id: sessionId,
      title: "Shared concurrency session",
      workspaceRoot,
      profile: "coding",
      mode: "plan",
      providerId: "mock",
      modelId: "mock-model-v1",
      createdAt: now,
      updatedAt: now,
    });
    seedDb.close();

    // Child OS process hammering service_audit writes + immediate appendMessage on the same session.
    const workerScript = `
      import { HarnessDatabase } from ${JSON.stringify(join(repoRoot, "src/infrastructure/database/sqlite.ts"))};
      const db = new HarnessDatabase(process.env.TEST_DB_PATH);
      const sid = process.env.TEST_SESSION_ID;
      let okCount = 0;
      const errors = [];
      for (let i = 0; i < 60; i++) {
        try {
          const tx = db.db.transaction(() => {
            db.db.run(
              "INSERT INTO service_audit (principal, action, success, timestamp) VALUES (?, ?, ?, ?)",
              ["worker", "audit_tick", 1, new Date().toISOString()],
            );
          });
          tx.immediate();
          db.appendMessage(sid, { role: "user", content: [{ type: "text", text: "child-" + i }] });
          okCount += 1;
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
        await Bun.sleep(5);
      }
      db.close();
      console.log(JSON.stringify({ okCount, errors }));
    `;

    const child = Bun.spawn([process.execPath, "-e", workerScript], {
      cwd: repoRoot,
      env: { ...process.env, TEST_DB_PATH: dbPath, TEST_SESSION_ID: sessionId },
      stdout: "pipe",
      stderr: "pipe",
    });

    const rt = new HarnessRuntime({
      dbPath,
      userDataDir: dataDir,
      workspaceRoot,
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
      providers: [
        new ScriptedMockProvider([
          { textChunks: ["run-1 ok"] },
          { textChunks: ["run-2 ok"] },
          { textChunks: ["run-3 ok"] },
          { textChunks: ["run-4 ok"] },
        ]),
      ],
    });
    cleanups.push(() => rt.close());

    const parentErrors: string[] = [];
    const runSessions = Array.from({ length: 4 }, (_, idx) =>
      rt.createSession({
        workspaceRoot,
        profile: "coding",
        mode: "plan",
        title: `Concurrent run session ${idx + 1}`,
      }),
    );
    const runPromises = runSessions.map((sess, idx) =>
      rt
        .submitTask({
          sessionId: sess.id,
          prompt: `Concurrent run ${idx + 1}`,
          profile: "coding",
          mode: "plan",
        })
        .catch((err) => {
          parentErrors.push(err instanceof Error ? err.message : String(err));
          return undefined;
        }),
    );

    const directWrites = (async () => {
      for (let i = 0; i < 40; i++) {
        try {
          rt.db.appendMessage(sessionId, {
            role: "user",
            content: [{ type: "text", text: `parent-${i}` }],
          });
        } catch (err) {
          parentErrors.push(err instanceof Error ? err.message : String(err));
        }
        await Bun.sleep(5);
      }
    })();

    const [runResults, , childStdout, childStderr, childCode] = await Promise.all([
      Promise.all(runPromises),
      directWrites,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);

    expect(childCode).toBe(0);
    expect(childStderr.trim()).toBe("");
    const childParsed = JSON.parse(childStdout.trim()) as { okCount: number; errors: string[] };
    expect(childParsed.errors).toEqual([]);
    expect(childParsed.okCount).toBe(60);
    expect(parentErrors).toEqual([]);
    for (const r of runResults) {
      expect(r?.outcome).toBe("completed");
    }

    const msgs = rt.db.getAllMessages(sessionId);
    const seqs = msgs.map((m) => m.seq);
    expect(new Set(seqs).size).toBe(msgs.length);
    expect(seqs.length).toBe(100);
    for (const sess of runSessions) {
      expect(rt.db.getAllMessages(sess.id).length).toBeGreaterThanOrEqual(2);
    }
  }, 20_000);

  test("skipReconcile skips writes and reconcileInterruptedRuns protects runs leased by another live OS process", async () => {
    const { dbPath, workspaceRoot, dataDir } = makeTmpWorkspace();
    const repoRoot = resolve(import.meta.dir, "..", "..");

    const initDb = new HarnessDatabase(dbPath);
    const now = new Date().toISOString();
    const sessionId = "sess_lease_check";
    const liveRunId = "run_live_other_pid";
    const orphanRunId = "run_orphan_no_lease";
    initDb.createSession({
      id: sessionId,
      title: "Lease check",
      workspaceRoot,
      profile: "coding",
      mode: "plan",
      providerId: "mock",
      modelId: "mock-model-v1",
      createdAt: now,
      updatedAt: now,
    });
    initDb.createRun({
      id: orphanRunId,
      sessionId,
      profile: "coding",
      mode: "plan",
      providerId: "mock",
      modelId: "mock-model-v1",
      prompt: "Orphaned run",
      status: "EXECUTING",
      startedAt: now,
    });
    initDb.close();

    // Child OS process creates liveRunId and holds its SQLite lease until parent kills it (simulating crash).
    const holderScript = `
      import { HarnessDatabase } from ${JSON.stringify(join(repoRoot, "src/infrastructure/database/sqlite.ts"))};
      const db = new HarnessDatabase(process.env.TEST_DB_PATH);
      const now = new Date().toISOString();
      db.createRun({
        id: process.env.LIVE_RUN_ID,
        sessionId: process.env.TEST_SESSION_ID,
        profile: "coding",
        mode: "plan",
        providerId: "mock",
        modelId: "mock-model-v1",
        prompt: "Active run in other process",
        status: "EXECUTING",
        startedAt: now,
      });
      const releaseLease = db.acquireLocalRunLease(process.env.LIVE_RUN_ID);
      (globalThis as Record<string, unknown>).__leaseRelease = releaseLease;
      console.log("LEASE_HELD");
      setInterval(() => {}, 1000);
    `;

    const holder = Bun.spawn([process.execPath, "-e", holderScript], {
      cwd: repoRoot,
      env: {
        ...process.env,
        TEST_DB_PATH: dbPath,
        TEST_SESSION_ID: sessionId,
        LIVE_RUN_ID: liveRunId,
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    try {
      // Wait for READY marker
      const reader = holder.stdout.getReader();
      let buf = "";
      while (!buf.includes("LEASE_HELD")) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buf += new TextDecoder().decode(chunk.value);
      }
      reader.releaseLock();
      expect(buf).toContain("LEASE_HELD");

      // 1. Read-only CLI style init (skipReconcile: true) must touch NEITHER run
      const roRt = new HarnessRuntime({
        dbPath,
        userDataDir: dataDir,
        workspaceRoot,
        skipReconcile: true,
        config: HarnessConfigSchema.parse({
          provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
        }),
      });
      expect(roRt.db.getRun(orphanRunId)?.status).toBe("EXECUTING");
      expect(roRt.db.getRun(liveRunId)?.status).toBe("EXECUTING");
      roRt.close();

      // 2. Startup reconciliation (skipReconcile: false) must interrupt orphanRunId ONLY, preserving liveRunId
      const rwRt = new HarnessRuntime({
        dbPath,
        userDataDir: dataDir,
        workspaceRoot,
        config: HarnessConfigSchema.parse({
          provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
        }),
      });
      expect(rwRt.db.getRun(orphanRunId)?.outcome).toBe("interrupted");
      expect(rwRt.db.getRun(orphanRunId)?.status).toBe("FAILED");
      expect(rwRt.db.getRun(liveRunId)?.status).toBe("EXECUTING");
      expect(rwRt.db.getRun(liveRunId)?.outcome).toBeUndefined();
      rwRt.close();
    } finally {
      holder.kill("SIGKILL");
      await holder.exited;
    }

    // 3. After the owning OS process dies (even without calling release), recovery detects stale lease & reconciles liveRunId
    const afterCrashRt = new HarnessRuntime({
      dbPath,
      userDataDir: dataDir,
      workspaceRoot,
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    expect(afterCrashRt.db.getRun(liveRunId)?.outcome).toBe("interrupted");
    expect(afterCrashRt.db.getRun(liveRunId)?.status).toBe("FAILED");
    expect(existsSync(join(dataDir, "local-run-locks", `${liveRunId}.sqlite`))).toBe(false);
    afterCrashRt.close();
  }, 15_000);
});
