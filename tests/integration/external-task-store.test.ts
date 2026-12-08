import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExternalTaskStore } from "../../src/core/tasks/store.ts";
import { HarnessDatabase, type SessionRecord } from "../../src/infrastructure/database/sqlite.ts";

const dir = mkdtempSync(join(tmpdir(), "alhacker-tasks-"));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("persistent queue isolates owners, deduplicates requests, and never replays interrupted work", () => {
  const path = join(dir, "tasks.sqlite");
  const db = new HarnessDatabase(path);
  const now = new Date().toISOString();
  const session: SessionRecord = {
    id: "session",
    title: "Test",
    workspaceRoot: dir,
    profile: "coding",
    mode: "plan",
    providerId: "mock",
    modelId: "mock",
    createdAt: now,
    updatedAt: now,
  };
  db.createSession(session);
  const store = new ExternalTaskStore(db);
  const first = store.submit("alice", "Inspect", session.id, "request-1");
  expect(store.submit("alice", "Inspect", session.id, "request-1").id).toBe(first.id);
  expect(() => store.submit("alice", "Change", session.id, "request-1")).toThrow();
  expect(store.get("bob", first.id)).toBeUndefined();
  const alias = join(dir, "alias");
  symlinkSync(dir, alias);
  const secondSession = { ...session, id: "second", workspaceRoot: alias };
  db.createSession(secondSession);
  const second = store.submit("bob", "Review", secondSession.id);
  expect(store.claimNext()?.id).toBe(first.id);
  expect(store.claimNext()).toBeUndefined();
  db.close();

  const reopened = new HarnessDatabase(path);
  const recovered = new ExternalTaskStore(reopened);
  expect(recovered.get("alice", first.id)?.status).toBe("running");
  expect(recovered.interruptAbandoned()).toBe(1);
  expect(recovered.get("alice", first.id)?.status).toBe("interrupted");
  expect(recovered.claimNext()?.id).toBe(second.id);
  expect(recovered.list("alice")).toHaveLength(1);
  reopened.close();
});
