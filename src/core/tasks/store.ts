import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import type { HarnessDatabase } from "../../infrastructure/database/sqlite.ts";

export type ExternalTaskStatus =
  | "queued"
  | "running"
  | "waiting_approval"
  | "paused"
  | "completed"
  | "partially_completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export interface ExternalTask {
  id: string;
  owner: string;
  request_key: string | null;
  objective: string;
  continued_from: string | null;
  session_id: string;
  workspace_root: string;
  profile: string;
  mode: string;
  provider_id: string;
  model_id: string;
  status: ExternalTaskStatus;
  activity: string;
  run_id: string | null;
  result_json: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

/** Persistence only. A single service must own recovery and execution. */
export class ExternalTaskStore {
  constructor(private readonly database: HarnessDatabase) {}

  submit(
    owner: string,
    objective: string,
    sessionId: string,
    requestKey?: string,
    continuedFrom?: string,
  ): ExternalTask {
    if (!owner.trim() || !objective.trim() || (requestKey !== undefined && !requestKey.trim())) {
      throw new Error("Owner, objective and any request key must be nonempty");
    }
    const db = this.database.db;
    const tx = db.transaction(() => {
      const session = this.database.getSession(sessionId);
      if (!session) throw new Error("Session not found");
      if (requestKey !== undefined) {
        const existing = db
          .query<ExternalTask, [string, string]>(
            "SELECT * FROM external_tasks WHERE owner = ? AND request_key = ?",
          )
          .get(owner, requestKey);
        if (existing) {
          if (
            existing.objective !== objective ||
            existing.session_id !== session.id ||
            existing.continued_from !== (continuedFrom ?? null)
          ) {
            throw new Error("Request key was already used for a different task");
          }
          return existing;
        }
      }
      const now = new Date().toISOString();
      const id = `task_${randomUUID()}`;
      db.run(
        `INSERT INTO external_tasks (id, owner, request_key, objective, session_id, workspace_root,
         profile, mode, provider_id, model_id, status, activity, created_at, updated_at, continued_from)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'Queued', ?, ?, ?)`,
        [
          id,
          owner,
          requestKey ?? null,
          objective,
          session.id,
          realpathSync(session.workspaceRoot),
          session.profile,
          session.mode,
          session.providerId,
          session.modelId,
          now,
          now,
          continuedFrom ?? null,
        ],
      );
      this.appendEvent(id, "queued", "Queued", now);
      const task = this.get(owner, id);
      if (!task) throw new Error("Persisted task could not be read");
      return task;
    });
    return tx.immediate();
  }

  get(owner: string, id: string): ExternalTask | undefined {
    return (
      this.database.db
        .query<ExternalTask, [string, string]>(
          "SELECT * FROM external_tasks WHERE owner = ? AND id = ?",
        )
        .get(owner, id) ?? undefined
    );
  }

  list(owner: string): ExternalTask[] {
    return this.database.db
      .query<ExternalTask, [string]>(
        "SELECT * FROM external_tasks WHERE owner = ? ORDER BY created_at DESC, id DESC",
      )
      .all(owner);
  }

  updateActive(id: string, status: ExternalTaskStatus, activity: string, runId?: string): void {
    const db = this.database.db;
    db.transaction(() => {
      const now = new Date().toISOString();
      const updated = db.run(
        "UPDATE external_tasks SET status = ?, activity = ?, run_id = COALESCE(?, run_id), updated_at = ? WHERE id = ? AND status IN ('running', 'waiting_approval')",
        [status, activity, runId ?? null, now, id],
      );
      if (updated.changes) this.appendEvent(id, status, activity, now);
    }).immediate();
  }

  finish(
    id: string,
    status: ExternalTaskStatus,
    activity: string,
    result: unknown,
    error?: string,
  ): void {
    const db = this.database.db;
    db.transaction(() => {
      const now = new Date().toISOString();
      const updated = db.run(
        "UPDATE external_tasks SET status = ?, activity = ?, result_json = ?, error = ?, updated_at = ? WHERE id = ? AND status IN ('running', 'waiting_approval')",
        [
          status,
          activity,
          result === undefined ? null : JSON.stringify(result),
          error ?? null,
          now,
          id,
        ],
      );
      if (updated.changes) this.appendEvent(id, status, activity, now);
    }).immediate();
  }

  cancelQueued(owner: string, id: string): boolean {
    const db = this.database.db;
    return db
      .transaction(() => {
        const now = new Date().toISOString();
        const updated = db.run(
          "UPDATE external_tasks SET status = 'cancelled', activity = 'Cancelled before execution', updated_at = ? WHERE owner = ? AND id = ? AND status = 'queued'",
          [now, owner, id],
        );
        if (updated.changes) this.appendEvent(id, "cancelled", "Cancelled before execution", now);
        return updated.changes > 0;
      })
      .immediate();
  }

  /** Return a running task to the queue after a transient workspace-lock conflict. */
  defer(id: string, activity: string, error?: string): void {
    const db = this.database.db;
    db.transaction(() => {
      const now = new Date().toISOString();
      const updated = db.run(
        "UPDATE external_tasks SET status = 'queued', activity = ?, error = ?, updated_at = ? WHERE id = ? AND status = 'running'",
        [activity, error ?? null, now, id],
      );
      if (updated.changes) this.appendEvent(id, "queued", activity, now);
    }).immediate();
  }

  /** Claims one task atomically, excluding workspaces already executing. */
  claimNext(exclude?: ReadonlySet<string>): ExternalTask | undefined {
    const db = this.database.db;
    const tx = db.transaction(() => {
      const active = db
        .query<ExternalTask, []>(
          "SELECT * FROM external_tasks WHERE status IN ('running', 'waiting_approval')",
        )
        .all();
      const queued = db
        .query<ExternalTask, []>(
          "SELECT * FROM external_tasks WHERE status = 'queued' ORDER BY created_at, rowid",
        )
        .all();
      const contains = (root: string, path: string): boolean => {
        const rel = relative(root, path);
        return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
      };
      const task = queued.find(
        (candidate) =>
          !exclude?.has(candidate.id) &&
          !active.some(
            (running) =>
              running.session_id === candidate.session_id ||
              contains(running.workspace_root, candidate.workspace_root) ||
              contains(candidate.workspace_root, running.workspace_root),
          ),
      );
      if (!task) return undefined;
      const now = new Date().toISOString();
      db.run(
        "UPDATE external_tasks SET status = 'running', activity = 'Starting', updated_at = ? WHERE id = ? AND status = 'queued'",
        [now, task.id],
      );
      this.appendEvent(task.id, "running", "Starting", now);
      return this.get(task.owner, task.id);
    });
    return tx.immediate();
  }

  /** Call only after ensuring no previous executor can still be running. Never requeue uncertain work. */
  interruptAbandoned(): number {
    const db = this.database.db;
    const tx = db.transaction(() => {
      const tasks = db
        .query<{ id: string }, []>(
          "SELECT id FROM external_tasks WHERE status IN ('running', 'waiting_approval')",
        )
        .all();
      const now = new Date().toISOString();
      for (const task of tasks) {
        db.run(
          "UPDATE external_tasks SET status = 'interrupted', activity = 'Interrupted; inspect before continuing', updated_at = ? WHERE id = ?",
          [now, task.id],
        );
        this.appendEvent(
          task.id,
          "interrupted",
          "Executor stopped; side effects may be incomplete",
          now,
        );
      }
      return tasks.length;
    });
    return tx.immediate();
  }

  private appendEvent(id: string, kind: string, detail: string, now: string): void {
    this.database.db.run(
      "INSERT INTO external_task_events (task_id, kind, detail, created_at) VALUES (?, ?, ?, ?)",
      [id, kind, detail, now],
    );
  }
}
