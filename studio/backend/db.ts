import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  EngineChoice,
  ExecutionChannel,
  ResolvedEngine,
  StudioConversation,
  StudioMessage,
  StudioNotificationItem,
  StudioSettings,
  StudioTaskRecord,
} from "../shared/types.ts";

const STUDIO_TABLES = [
  "conversations",
  "conversation_items",
  "delegated_jobs",
  "delegated_events",
  "studio_notifications",
  "studio_settings",
  "authorized_workspaces",
] as const;

export class StudioDatabase {
  public readonly db: Database;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath, { create: true });
    this.db.run("PRAGMA busy_timeout = 8000");
    const journalRow = this.db.query<{ journal_mode: string }, []>("PRAGMA journal_mode;").get();
    if (journalRow?.journal_mode?.toLowerCase() !== "wal") {
      this.db.run("PRAGMA journal_mode = WAL");
    }
    this.db.run("PRAGMA foreign_keys = ON");
    this.migrate();
  }

  private migrate(): void {
    const existing = this.db
      .query<{ count: number }, []>(
        `SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN (${STUDIO_TABLES.map((t) => `'${t}'`).join(", ")})`,
      )
      .get();
    if ((existing?.count ?? 0) >= STUDIO_TABLES.length) {
      return;
    }
    this.db.run(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        project_id TEXT,
        workspace_path TEXT,
        preferred_engine TEXT NOT NULL DEFAULT 'auto',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS conversation_items (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        engine TEXT,
        channel TEXT,
        task_id TEXT,
        status TEXT,
        text TEXT NOT NULL,
        metadata_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS delegated_jobs (
        id TEXT PRIMARY KEY,
        conversation_id TEXT,
        workspace_path TEXT NOT NULL,
        objective TEXT NOT NULL,
        status TEXT NOT NULL,
        opencode_session_id TEXT,
        pid INTEGER,
        tokens_json TEXT,
        tools_json TEXT,
        changed_files_json TEXT,
        result_text TEXT,
        error_message TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS delegated_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT NOT NULL REFERENCES delegated_jobs(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        kind TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS studio_notifications (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        outcome TEXT NOT NULL,
        message TEXT NOT NULL,
        project TEXT,
        read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS studio_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS authorized_workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );
    `);
  }

  reconcileInterruptedJobs(): number {
    const now = new Date().toISOString();
    const res = this.db.run(
      `UPDATE delegated_jobs
       SET status = 'interrupted',
           error_message = 'Studio restarted while execution was active; side effects were not replayed automatically.',
           ended_at = ?,
           updated_at = ?
       WHERE status IN ('queued', 'running')`,
      [now, now],
    );
    return res.changes;
  }

  close(): void {
    this.db.close();
  }

  createConversation(input: {
    title?: string;
    projectId?: string;
    workspacePath?: string;
    preferredEngine?: EngineChoice;
  }): StudioConversation {
    const now = new Date().toISOString();
    const conv: StudioConversation = {
      id: `conv_${randomUUID().slice(0, 12)}`,
      title: input.title?.trim() || "New conversation",
      projectId: input.projectId,
      workspacePath: input.workspacePath,
      preferredEngine: input.preferredEngine ?? "auto",
      createdAt: now,
      updatedAt: now,
    };
    this.db.run(
      `INSERT INTO conversations (id, title, project_id, workspace_path, preferred_engine, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        conv.id,
        conv.title,
        conv.projectId ?? null,
        conv.workspacePath ?? null,
        conv.preferredEngine,
        conv.createdAt,
        conv.updatedAt,
      ],
    );
    return conv;
  }

  listConversations(): StudioConversation[] {
    const rows = this.db
      .query<
        {
          id: string;
          title: string;
          project_id: string | null;
          workspace_path: string | null;
          preferred_engine: EngineChoice;
          created_at: string;
          updated_at: string;
        },
        []
      >("SELECT * FROM conversations ORDER BY updated_at DESC LIMIT 50")
      .all();
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      projectId: r.project_id ?? undefined,
      workspacePath: r.workspace_path ?? undefined,
      preferredEngine: r.preferred_engine,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  getConversation(id: string): StudioConversation | undefined {
    const r = this.db
      .query<
        {
          id: string;
          title: string;
          project_id: string | null;
          workspace_path: string | null;
          preferred_engine: EngineChoice;
          created_at: string;
          updated_at: string;
        },
        [string]
      >("SELECT * FROM conversations WHERE id = ?")
      .get(id);
    if (!r) return undefined;
    return {
      id: r.id,
      title: r.title,
      projectId: r.project_id ?? undefined,
      workspacePath: r.workspace_path ?? undefined,
      preferredEngine: r.preferred_engine,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  addMessage(input: {
    conversationId: string;
    role: "user" | "assistant" | "system";
    engine?: ResolvedEngine;
    channel?: ExecutionChannel;
    taskId?: string;
    status?: string;
    text: string;
    metadata?: StudioMessage["metadata"];
  }): StudioMessage {
    const now = new Date().toISOString();
    const msg: StudioMessage = {
      id: `msg_${randomUUID().slice(0, 12)}`,
      conversationId: input.conversationId,
      role: input.role,
      engine: input.engine,
      channel: input.channel,
      taskId: input.taskId,
      status: input.status,
      text: input.text,
      metadata: input.metadata,
      createdAt: now,
    };
    this.db
      .transaction(() => {
        this.db.run(
          `INSERT INTO conversation_items (id, conversation_id, role, engine, channel, task_id, status, text, metadata_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            msg.id,
            msg.conversationId,
            msg.role,
            msg.engine ?? null,
            msg.channel ?? null,
            msg.taskId ?? null,
            msg.status ?? null,
            msg.text,
            msg.metadata ? JSON.stringify(msg.metadata) : null,
            msg.createdAt,
          ],
        );
        this.db.run("UPDATE conversations SET updated_at = ? WHERE id = ?", [
          now,
          msg.conversationId,
        ]);
      })
      .immediate();
    return msg;
  }

  updateMessageByTaskId(
    taskId: string,
    patch: { status?: string; text?: string; metadata?: StudioMessage["metadata"] },
  ): void {
    this.db
      .transaction(() => {
        const row = this.db
          .query<{ id: string; conversation_id: string }, [string]>(
            "SELECT id, conversation_id FROM conversation_items WHERE task_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1",
          )
          .get(taskId);
        if (!row) return;
        this.db.run(
          `UPDATE conversation_items
           SET status = COALESCE(?, status),
               text = COALESCE(?, text),
               metadata_json = COALESCE(?, metadata_json)
           WHERE id = ?`,
          [
            patch.status ?? null,
            patch.text ?? null,
            patch.metadata ? JSON.stringify(patch.metadata) : null,
            row.id,
          ],
        );
        this.db.run("UPDATE conversations SET updated_at = ? WHERE id = ?", [
          new Date().toISOString(),
          row.conversation_id,
        ]);
      })
      .immediate();
  }

  getMessages(conversationId: string): StudioMessage[] {
    const rows = this.db
      .query<
        {
          id: string;
          conversation_id: string;
          role: "user" | "assistant" | "system";
          engine: ResolvedEngine | null;
          channel: ExecutionChannel | null;
          task_id: string | null;
          status: string | null;
          text: string;
          metadata_json: string | null;
          created_at: string;
        },
        [string]
      >("SELECT * FROM conversation_items WHERE conversation_id = ? ORDER BY created_at ASC")
      .all(conversationId);
    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      role: r.role,
      engine: r.engine ?? undefined,
      channel: r.channel ?? undefined,
      taskId: r.task_id ?? undefined,
      status: r.status ?? undefined,
      text: r.text,
      metadata: r.metadata_json ? (JSON.parse(r.metadata_json) as StudioMessage["metadata"]) : undefined,
      createdAt: r.created_at,
    }));
  }

  createDelegatedJob(input: {
    id?: string;
    conversationId?: string;
    workspacePath: string;
    objective: string;
  }): StudioTaskRecord {
    const now = new Date().toISOString();
    const id = input.id ?? `oc_${randomUUID().slice(0, 12)}`;
    this.db.run(
      `INSERT INTO delegated_jobs (id, conversation_id, workspace_path, objective, status, started_at, updated_at)
       VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
      [id, input.conversationId ?? null, input.workspacePath, input.objective, now, now],
    );
    return this.getDelegatedJob(id)!;
  }

  updateDelegatedJob(
    id: string,
    patch: {
      status?: string;
      opencodeSessionId?: string;
      pid?: number | null;
      tokens?: StudioTaskRecord["tokenBreakdown"];
      tools?: string[];
      changedFiles?: string[];
      resultText?: string;
      errorMessage?: string | null;
      endedAt?: string;
    },
  ): void {
    const now = new Date().toISOString();
    this.db.run(
      `UPDATE delegated_jobs
       SET status = COALESCE(?, status),
           opencode_session_id = COALESCE(?, opencode_session_id),
           pid = COALESCE(?, pid),
           tokens_json = COALESCE(?, tokens_json),
           tools_json = COALESCE(?, tools_json),
           changed_files_json = COALESCE(?, changed_files_json),
           result_text = COALESCE(?, result_text),
           error_message = COALESCE(?, error_message),
           ended_at = COALESCE(?, ended_at),
           updated_at = ?
       WHERE id = ?`,
      [
        patch.status ?? null,
        patch.opencodeSessionId ?? null,
        patch.pid ?? null,
        patch.tokens ? JSON.stringify(patch.tokens) : null,
        patch.tools ? JSON.stringify(patch.tools) : null,
        patch.changedFiles ? JSON.stringify(patch.changedFiles) : null,
        patch.resultText ?? null,
        patch.errorMessage ?? null,
        patch.endedAt ?? null,
        now,
        id,
      ],
    );
  }

  appendDelegatedEvent(jobId: string, kind: string, detail: string): void {
    this.db
      .transaction(() => {
        const countRow = this.db
          .query<{ nextSeq: number }, [string]>(
            "SELECT COALESCE(MAX(seq), 0) + 1 AS nextSeq FROM delegated_events WHERE job_id = ?",
          )
          .get(jobId);
        this.db.run(
          "INSERT INTO delegated_events (job_id, seq, kind, detail, created_at) VALUES (?, ?, ?, ?, ?)",
          [jobId, countRow?.nextSeq ?? 1, kind, detail, new Date().toISOString()],
        );
      })
      .immediate();
  }

  getDelegatedJob(id: string): StudioTaskRecord | undefined {
    const r = this.db
      .query<
        {
          id: string;
          conversation_id: string | null;
          workspace_path: string;
          objective: string;
          status: string;
          opencode_session_id: string | null;
          tokens_json: string | null;
          tools_json: string | null;
          changed_files_json: string | null;
          result_text: string | null;
          error_message: string | null;
          started_at: string;
          ended_at: string | null;
          updated_at: string;
        },
        [string]
      >("SELECT * FROM delegated_jobs WHERE id = ?")
      .get(id);
    if (!r) return undefined;
    const events = this.db
      .query<{ seq: number; kind: string; detail: string; created_at: string }, [string]>(
        "SELECT seq, kind, detail, created_at FROM delegated_events WHERE job_id = ? ORDER BY seq ASC LIMIT 100",
      )
      .all(id);
    const tokens = r.tokens_json
      ? (JSON.parse(r.tokens_json) as StudioTaskRecord["tokenBreakdown"])
      : null;
    const tools = r.tools_json ? (JSON.parse(r.tools_json) as string[]) : [];
    const changedFiles = r.changed_files_json ? (JSON.parse(r.changed_files_json) as string[]) : [];
    const totalTokens = tokens
      ? (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.cacheRead ?? 0)
      : undefined;
    const startedMs = Date.parse(r.started_at);
    const endedMs = r.ended_at ? Date.parse(r.ended_at) : Date.now();
    return {
      id: r.id,
      source: "opencode",
      engine: "opencode",
      objective: r.objective,
      workspacePath: r.workspace_path,
      sessionId: r.opencode_session_id ?? undefined,
      status: r.status,
      currentActivity: events.at(-1)?.detail,
      completedTools: tools.length,
      tokensUsed: totalTokens,
      tokenBreakdown: tokens,
      createdAt: r.started_at,
      updatedAt: r.updated_at,
      elapsedMs: Number.isFinite(startedMs) ? Math.max(0, endedMs - startedMs) : undefined,
      result:
        r.result_text !== null || changedFiles.length > 0
          ? {
              outcome: r.status,
              summary: r.result_text ?? "",
              changedFiles,
            }
          : null,
      error: r.error_message ?? undefined,
      events: events.map((e) => ({
        seq: e.seq,
        kind: e.kind,
        detail: e.detail,
        createdAt: e.created_at,
      })),
    };
  }

  listDelegatedJobs(limit = 50): StudioTaskRecord[] {
    const rows = this.db
      .query<{ id: string }, [number]>("SELECT id FROM delegated_jobs ORDER BY started_at DESC LIMIT ?")
      .all(limit);
    return rows.map((r) => this.getDelegatedJob(r.id)).filter((x): x is StudioTaskRecord => Boolean(x));
  }

  addLocalNotification(input: {
    outcome: string;
    message: string;
    project?: string;
  }): StudioNotificationItem {
    const item: StudioNotificationItem = {
      id: `loc_${randomUUID().slice(0, 12)}`,
      source: "studio-local",
      outcome: input.outcome,
      message: input.message,
      project: input.project,
      createdAt: new Date().toISOString(),
      read: false,
    };
    this.db.run(
      "INSERT INTO studio_notifications (id, source, outcome, message, project, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
      [item.id, item.source, item.outcome, input.message, item.project ?? null, item.createdAt],
    );
    return item;
  }

  listLocalNotifications(markRead = false): StudioNotificationItem[] {
    const rows = this.db
      .query<
        {
          id: string;
          source: "studio-local";
          outcome: string;
          message: string;
          project: string | null;
          read: number;
          created_at: string;
        },
        []
      >("SELECT * FROM studio_notifications ORDER BY created_at DESC LIMIT 50")
      .all();
    if (markRead) {
      this.db.run("UPDATE studio_notifications SET read = 1 WHERE read = 0");
    }
    return rows.map((r) => ({
      id: r.id,
      source: "studio-local",
      outcome: r.outcome,
      message: r.message,
      project: r.project ?? undefined,
      read: markRead ? true : Boolean(r.read),
      createdAt: r.created_at,
    }));
  }

  registerAuthorizedWorkspace(name: string, path: string): { id: string; name: string; path: string } {
    const existing = this.db
      .query<{ id: string; name: string; path: string }, [string]>(
        "SELECT id, name, path FROM authorized_workspaces WHERE path = ?",
      )
      .get(path);
    if (existing) return existing;
    const entry = {
      id: `ws_${randomUUID().slice(0, 10)}`,
      name,
      path,
      createdAt: new Date().toISOString(),
    };
    this.db.run("INSERT INTO authorized_workspaces (id, name, path, created_at) VALUES (?, ?, ?, ?)", [
      entry.id,
      entry.name,
      entry.path,
      entry.createdAt,
    ]);
    return { id: entry.id, name: entry.name, path: entry.path };
  }

  listAuthorizedWorkspaces(): Array<{ id: string; name: string; path: string; createdAt: string }> {
    return this.db
      .query<{ id: string; name: string; path: string; created_at: string }, []>(
        "SELECT id, name, path, created_at FROM authorized_workspaces ORDER BY created_at DESC",
      )
      .all()
      .map((r) => ({ id: r.id, name: r.name, path: r.path, createdAt: r.created_at }));
  }

  getSettings(defaults: StudioSettings): StudioSettings {
    const row = this.db
      .query<{ value_json: string }, []>("SELECT value_json FROM studio_settings WHERE key = 'main'")
      .get();
    if (!row) return defaults;
    return { ...defaults, ...(JSON.parse(row.value_json) as Partial<StudioSettings>) };
  }

  saveSettings(patch: Partial<StudioSettings>, defaults: StudioSettings): StudioSettings {
    return this.db
      .transaction(() => {
        const next = { ...this.getSettings(defaults), ...patch };
        this.db.run(
          `INSERT INTO studio_settings (key, value_json, updated_at) VALUES ('main', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
          [JSON.stringify(next), new Date().toISOString()],
        );
        return next;
      })
      .immediate();
  }
}
