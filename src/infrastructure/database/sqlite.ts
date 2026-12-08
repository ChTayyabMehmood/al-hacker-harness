import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AgentProfileId, CodingMode } from "../../config/schema.ts";
import { getDefaultDataDir } from "../credentials/store.ts";
import type { NormalizedMessage } from "../../core/providers/types.ts";
import type { ApprovalRecord } from "../../core/permissions/types.ts";
import type {
  ModelRequestUsageRecord,
  RequestComponentTokens,
  UsageSnapshot,
} from "../../core/events/types.ts";

export interface SessionRecord {
  id: string;
  title: string;
  workspaceRoot: string;
  profile: AgentProfileId;
  mode: CodingMode;
  providerId: string;
  modelId: string;
  createdAt: string;
  updatedAt: string;
}

export interface RunRecord {
  id: string;
  sessionId: string;
  profile: AgentProfileId;
  mode: CodingMode;
  providerId: string;
  modelId: string;
  prompt: string;
  status: string;
  outcome?: string;
  summary?: string;
  errorCode?: string;
  errorMessage?: string;
  startedAt: string;
  endedAt?: string;
}

export interface PersistedMessage {
  id: string;
  sessionId: string;
  runId?: string;
  seq: number;
  role: NormalizedMessage["role"];
  contentJson: string;
  providerMetadataJson?: string;
  compactedIntoSummaryId?: string;
  createdAt: string;
}

export interface ContextSummaryRecord {
  id: string;
  sessionId: string;
  fromSeq: number;
  toSeq: number;
  summaryText: string;
  createdAt: string;
}

export interface ArtifactRow {
  id: string;
  sessionId: string;
  runId?: string;
  kind: string;
  path: string;
  bytes: number;
  createdAt: string;
}

export interface MemoryRow {
  id: string;
  scope: "project" | "user" | "task";
  workspaceRoot: string | null;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledTaskRow {
  id: string;
  name: string;
  prompt: string;
  cronOrInterval: string;
  timezone: string;
  workspaceRoot: string;
  profile: AgentProfileId;
  mode: CodingMode;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt?: string;
  lastOutcome?: string;
  createdAt: string;
}

export type TaskLifecycleStatus =
  | "queued"
  | "running"
  | "waiting_dependency"
  | "waiting_approval"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export interface TaskRow {
  id: string;
  sessionId: string;
  runId?: string;
  parentTaskId?: string;
  subagent: string;
  objective: string;
  status: TaskLifecycleStatus;
  dependencies: string[];
  progress: string;
  tokensUsed: number;
  toolsUsed: number;
  artifactIds: string[];
  summary?: string;
  errorMessage?: string;
  startedAt: string;
  endedAt?: string;
}

export interface CheckpointFileEntry {
  relPath: string;
  existedBefore: boolean;
  beforeSha256?: string;
  beforeContent?: string;
  afterSha256?: string;
}

export interface CheckpointRow {
  id: string;
  sessionId: string;
  runId: string;
  workspaceRoot: string;
  label: string;
  files: CheckpointFileEntry[];
  createdAt: string;
}

export interface BackgroundProcessRow {
  id: string;
  sessionId: string;
  command: string;
  cwd: string;
  pid: number;
  status: "running" | "exited" | "killed";
  exitCode?: number;
  logPath: string;
  startedAt: string;
  endedAt?: string;
}

export interface ScheduleRunRow {
  id: string;
  taskId: string;
  sessionId?: string;
  status: string;
  outcome?: string;
  errorMessage?: string;
  startedAt: string;
  endedAt?: string;
}

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "initial_core_tables",
    sql: `
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        workspace_root TEXT NOT NULL,
        profile TEXT NOT NULL,
        mode TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        profile TEXT NOT NULL,
        mode TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL,
        outcome TEXT,
        summary TEXT,
        error_code TEXT,
        error_message TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_runs_session ON runs(session_id, started_at);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        content_json TEXT NOT NULL,
        provider_metadata_json TEXT,
        compacted_into_summary_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_session_seq ON messages(session_id, seq);

      CREATE TABLE IF NOT EXISTS tool_calls (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        tool_name TEXT NOT NULL,
        args_json TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS tool_results (
        tool_call_id TEXT PRIMARY KEY REFERENCES tool_calls(id) ON DELETE CASCADE,
        ok INTEGER NOT NULL,
        summary TEXT NOT NULL,
        output_text TEXT NOT NULL,
        exit_code INTEGER,
        changed_files_json TEXT,
        artifact_id TEXT,
        duration_ms INTEGER NOT NULL,
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS permission_decisions (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        tool_call_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        operation TEXT NOT NULL,
        target TEXT NOT NULL,
        scope TEXT NOT NULL,
        risk TEXT NOT NULL,
        decision TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS usage_records (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        cached_input_tokens INTEGER NOT NULL,
        reasoning_tokens INTEGER NOT NULL,
        total_tokens INTEGER NOT NULL,
        estimated_cost_usd REAL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: "summaries_artifacts_memories_scheduler",
    sql: `
      CREATE TABLE IF NOT EXISTS context_summaries (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        from_seq INTEGER NOT NULL,
        to_seq INTEGER NOT NULL,
        summary_text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
        kind TEXT NOT NULL,
        path TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        workspace_root TEXT,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
        memory_id UNINDEXED,
        scope UNINDEXED,
        workspace_root UNINDEXED,
        title,
        content
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS session_fts USING fts5(
        session_id UNINDEXED,
        title,
        body
      );

      CREATE TABLE IF NOT EXISTS scheduled_tasks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        prompt TEXT NOT NULL,
        cron_or_interval TEXT NOT NULL,
        timezone TEXT NOT NULL,
        workspace_root TEXT NOT NULL,
        profile TEXT NOT NULL,
        mode TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        next_run_at TEXT NOT NULL,
        last_run_at TEXT,
        last_outcome TEXT,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: "tasks_checkpoints_bg_schedules",
    sql: `
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        run_id TEXT,
        parent_task_id TEXT,
        subagent TEXT NOT NULL,
        objective TEXT NOT NULL,
        status TEXT NOT NULL,
        dependencies_json TEXT NOT NULL,
        progress TEXT NOT NULL,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        tools_used INTEGER NOT NULL DEFAULT 0,
        artifact_ids_json TEXT NOT NULL,
        summary TEXT,
        error_message TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_session ON tasks(session_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS checkpoints (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        workspace_root TEXT NOT NULL,
        label TEXT NOT NULL,
        files_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_checkpoints_session ON checkpoints(session_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS background_processes (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        command TEXT NOT NULL,
        cwd TEXT NOT NULL,
        pid INTEGER NOT NULL,
        status TEXT NOT NULL,
        exit_code INTEGER,
        log_path TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS schedule_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        session_id TEXT,
        status TEXT NOT NULL,
        outcome TEXT,
        error_message TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_schedule_runs_task ON schedule_runs(task_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS schedule_leases (
        task_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        leased_until TEXT NOT NULL
      );
    `,
  },
  {
    version: 4,
    name: "model_requests_telemetry",
    sql: `
      CREATE TABLE IF NOT EXISTS model_requests (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        step INTEGER NOT NULL,
        attempt INTEGER NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        input_tokens INTEGER NOT NULL,
        cached_input_tokens INTEGER NOT NULL,
        uncached_input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        reasoning_tokens INTEGER NOT NULL,
        total_tokens INTEGER NOT NULL,
        source TEXT NOT NULL,
        breakdown_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_model_requests_session ON model_requests(session_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_model_requests_run ON model_requests(run_id, step, attempt);
    `,
  },
  {
    version: 5,
    name: "external_task_queue",
    sql: `
      CREATE TABLE external_tasks (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        request_key TEXT,
        objective TEXT NOT NULL,
        session_id TEXT NOT NULL REFERENCES sessions(id),
        workspace_root TEXT NOT NULL,
        profile TEXT NOT NULL,
        mode TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        status TEXT NOT NULL,
        activity TEXT NOT NULL,
        run_id TEXT,
        result_json TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(owner, request_key)
      );
      CREATE INDEX idx_external_tasks_queue ON external_tasks(status, created_at);
      CREATE TABLE external_task_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL REFERENCES external_tasks(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_external_task_events_task ON external_task_events(task_id, seq);
    `,
  },
  {
    version: 6,
    name: "execution_service",
    sql: `
      ALTER TABLE external_tasks ADD COLUMN continued_from TEXT;
      CREATE INDEX idx_external_tasks_session ON external_tasks(session_id);
      CREATE TABLE service_projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        root TEXT NOT NULL UNIQUE,
        profile TEXT NOT NULL,
        mode TEXT NOT NULL,
        provider TEXT,
        model TEXT
      );
      CREATE TABLE service_project_aliases (
        alias TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES service_projects(id) ON DELETE CASCADE
      );
      CREATE TABLE service_clients (
        id TEXT PRIMARY KEY,
        credential_hash TEXT NOT NULL UNIQUE
      );
      CREATE TABLE service_grants (
        client_id TEXT NOT NULL REFERENCES service_clients(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES service_projects(id) ON DELETE CASCADE,
        PRIMARY KEY (client_id, project_id)
      );
      CREATE TABLE service_sessions (
        session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
        owner TEXT NOT NULL,
        project_id TEXT NOT NULL REFERENCES service_projects(id)
      );
      CREATE TABLE service_approvals (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES external_tasks(id),
        request_json TEXT NOT NULL,
        decision TEXT,
        resolved_at TEXT
      );
      CREATE TABLE service_audit (
        seq INTEGER PRIMARY KEY,
        principal TEXT NOT NULL,
        action TEXT NOT NULL,
        success INTEGER NOT NULL,
        timestamp TEXT NOT NULL
      );
    `,
  },
  {
    version: 7,
    name: "automation_runs",
    sql: `
      CREATE TABLE automation_workflows (
        owner TEXT NOT NULL, project TEXT NOT NULL REFERENCES service_projects(id),
        id TEXT NOT NULL, steps TEXT NOT NULL, PRIMARY KEY(owner, project, id)
      );
      CREATE TABLE automations (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, project TEXT NOT NULL REFERENCES service_projects(id),
        name TEXT NOT NULL, trigger_json TEXT NOT NULL, steps TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('active', 'paused', 'cancelled', 'completed')),
        next_check INTEGER, observation TEXT, credential_hash TEXT,
        max_runs INTEGER NOT NULL, notify INTEGER NOT NULL, remember_result INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX idx_automation_due ON automations(state, next_check);
      CREATE TABLE automation_runs (
        id TEXT PRIMARY KEY, automation_id TEXT NOT NULL REFERENCES automations(id),
        occurrence TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT,
        state TEXT NOT NULL, steps TEXT NOT NULL, step INTEGER NOT NULL DEFAULT 0,
        session_id TEXT, cancel_requested INTEGER NOT NULL DEFAULT 0,
        UNIQUE(automation_id, occurrence)
      );
      CREATE UNIQUE INDEX idx_automation_active_run ON automation_runs(automation_id) WHERE state = 'running';
      CREATE TABLE automation_run_steps (
        run_id TEXT NOT NULL REFERENCES automation_runs(id), step INTEGER NOT NULL,
        task_id TEXT NOT NULL REFERENCES external_tasks(id), PRIMARY KEY(run_id, step)
      );
      CREATE TABLE automation_notifications (
        run_id TEXT PRIMARY KEY REFERENCES automation_runs(id), created_at TEXT NOT NULL,
        outcome TEXT NOT NULL, read_at TEXT
      );
    `,
  },
];

export function getDefaultDbPath(): string {
  return join(getDefaultDataDir(), "alhacker.sqlite");
}

function toSafeFtsQuery(raw: string): string {
  const tokens = raw.match(/[A-Za-z0-9_]{2,}/g) ?? [];
  const unique = [...new Set(tokens.map((t) => t.toLowerCase()))].slice(0, 8);
  return unique.map((t) => `"${t}"`).join(" OR ");
}

export class HarnessDatabase {
  public readonly db: Database;
  public readonly path: string;

  constructor(dbPath = getDefaultDbPath()) {
    this.path = dbPath;
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
    }
    this.db = new Database(dbPath, { create: true });
    // Configure busy_timeout first so WAL verification/setup waits under contention.
    this.db.run("PRAGMA busy_timeout = 5000;");
    const journal = this.db.query<{ journal_mode: string }, []>("PRAGMA journal_mode;").get();
    if (journal?.journal_mode?.toLowerCase() !== "wal") {
      this.db.run("PRAGMA journal_mode = WAL;");
    }
    this.db.run("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  private migrate(): void {
    const hasMigrationsTable = Boolean(
      this.db
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
        )
        .get(),
    );

    const applied = hasMigrationsTable
      ? new Set(
          this.db
            .query<{ version: number }, []>("SELECT version FROM schema_migrations")
            .all()
            .map((r) => r.version),
        )
      : new Set<number>();

    const pending = MIGRATIONS.filter((m) => !applied.has(m.version));
    if (hasMigrationsTable && pending.length === 0) {
      return;
    }

    if (pending.length > 0 && this.path !== ":memory:" && existsSync(this.path)) {
      try {
        copyFileSync(this.path, `${this.path}.bak`);
      } catch {
        // Best-effort pre-migration backup.
      }
    }

    const tx = this.db.transaction(() => {
      this.db.run(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
      `);
      const currentApplied = new Set(
        this.db
          .query<{ version: number }, []>("SELECT version FROM schema_migrations")
          .all()
          .map((r) => r.version),
      );
      for (const migration of MIGRATIONS) {
        if (currentApplied.has(migration.version)) continue;
        this.db.run(migration.sql);
        this.db.run("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)", [
          migration.version,
          migration.name,
          new Date().toISOString(),
        ]);
      }
    });
    tx.immediate();
  }

  close(): void {
    this.db.close();
  }

  getSchemaVersion(): number {
    const row = this.db
      .query<{ v: number | null }, []>("SELECT MAX(version) AS v FROM schema_migrations")
      .get();
    return row?.v ?? 0;
  }

  createSession(session: SessionRecord): void {
    const tx = this.db.transaction(() => {
      this.db.run(
        `INSERT INTO sessions (id, title, workspace_root, profile, mode, provider_id, model_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          session.id,
          session.title,
          session.workspaceRoot,
          session.profile,
          session.mode,
          session.providerId,
          session.modelId,
          session.createdAt,
          session.updatedAt,
        ],
      );
      this.db.run("INSERT INTO session_fts (session_id, title, body) VALUES (?, ?, ?)", [
        session.id,
        session.title,
        "",
      ]);
    });
    tx.immediate();
  }

  getSession(sessionId: string): SessionRecord | undefined {
    const row = this.db
      .query<
        {
          id: string;
          title: string;
          workspace_root: string;
          profile: AgentProfileId;
          mode: CodingMode;
          provider_id: string;
          model_id: string;
          created_at: string;
          updated_at: string;
        },
        [string]
      >("SELECT * FROM sessions WHERE id = ?")
      .get(sessionId);
    if (!row) return undefined;
    return {
      id: row.id,
      title: row.title,
      workspaceRoot: row.workspace_root,
      profile: row.profile,
      mode: row.mode,
      providerId: row.provider_id,
      modelId: row.model_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listSessions(limit = 50): SessionRecord[] {
    const rows = this.db
      .query<
        {
          id: string;
          title: string;
          workspace_root: string;
          profile: AgentProfileId;
          mode: CodingMode;
          provider_id: string;
          model_id: string;
          created_at: string;
          updated_at: string;
        },
        [number]
      >("SELECT * FROM sessions ORDER BY updated_at DESC LIMIT ?")
      .all(limit);
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      workspaceRoot: row.workspace_root,
      profile: row.profile,
      mode: row.mode,
      providerId: row.provider_id,
      modelId: row.model_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  searchSessions(queryText: string, limit = 25): SessionRecord[] {
    const trimmed = queryText.trim();
    if (!trimmed) return this.listSessions(limit);
    const safeQuery = toSafeFtsQuery(trimmed);
    const rows = safeQuery
      ? this.db
          .query<
            {
              id: string;
              title: string;
              workspace_root: string;
              profile: AgentProfileId;
              mode: CodingMode;
              provider_id: string;
              model_id: string;
              created_at: string;
              updated_at: string;
            },
            [string, string, number]
          >(
            `SELECT s.* FROM sessions s
             LEFT JOIN session_fts f ON s.id = f.session_id
             WHERE s.title LIKE ? OR session_fts MATCH ?
             GROUP BY s.id
             ORDER BY s.updated_at DESC
             LIMIT ?`,
          )
          .all(`%${trimmed}%`, safeQuery, limit)
      : this.db
          .query<
            {
              id: string;
              title: string;
              workspace_root: string;
              profile: AgentProfileId;
              mode: CodingMode;
              provider_id: string;
              model_id: string;
              created_at: string;
              updated_at: string;
            },
            [string, number]
          >("SELECT * FROM sessions WHERE title LIKE ? ORDER BY updated_at DESC LIMIT ?")
          .all(`%${trimmed}%`, limit);
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      workspaceRoot: row.workspace_root,
      profile: row.profile,
      mode: row.mode,
      providerId: row.provider_id,
      modelId: row.model_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  renameSession(sessionId: string, newTitle: string): boolean {
    const now = new Date().toISOString();
    const res = this.db.run("UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?", [
      newTitle,
      now,
      sessionId,
    ]);
    if (res.changes > 0) {
      this.db.run("UPDATE session_fts SET title = ? WHERE session_id = ?", [newTitle, sessionId]);
      return true;
    }
    return false;
  }

  updateSessionSettings(
    sessionId: string,
    patch: Partial<Pick<SessionRecord, "profile" | "mode" | "providerId" | "modelId">>,
  ): void {
    const current = this.getSession(sessionId);
    if (!current) return;
    this.db.run(
      `UPDATE sessions SET profile = ?, mode = ?, provider_id = ?, model_id = ?, updated_at = ? WHERE id = ?`,
      [
        patch.profile ?? current.profile,
        patch.mode ?? current.mode,
        patch.providerId ?? current.providerId,
        patch.modelId ?? current.modelId,
        new Date().toISOString(),
        sessionId,
      ],
    );
  }

  deleteSession(sessionId: string): boolean {
    const tx = this.db.transaction(() => {
      this.db.run("DELETE FROM session_fts WHERE session_id = ?", [sessionId]);
      const res = this.db.run("DELETE FROM sessions WHERE id = ?", [sessionId]);
      return res.changes > 0;
    });
    return tx.immediate();
  }

  createRun(run: RunRecord): void {
    this.db.run(
      `INSERT INTO runs (id, session_id, profile, mode, provider_id, model_id, prompt, status, started_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        run.id,
        run.sessionId,
        run.profile,
        run.mode,
        run.providerId,
        run.modelId,
        run.prompt,
        run.status,
        run.startedAt,
      ],
    );
  }

  updateRun(
    runId: string,
    patch: Partial<
      Pick<RunRecord, "status" | "outcome" | "summary" | "errorCode" | "errorMessage" | "endedAt">
    >,
  ): void {
    this.db.run(
      `UPDATE runs
       SET status = COALESCE(?, status),
           outcome = COALESCE(?, outcome),
           summary = COALESCE(?, summary),
           error_code = COALESCE(?, error_code),
           error_message = COALESCE(?, error_message),
           ended_at = COALESCE(?, ended_at)
       WHERE id = ?`,
      [
        patch.status ?? null,
        patch.outcome ?? null,
        patch.summary ?? null,
        patch.errorCode ?? null,
        patch.errorMessage ?? null,
        patch.endedAt ?? null,
        runId,
      ],
    );
  }

  getRun(runId: string): RunRecord | undefined {
    const row = this.db
      .query<
        {
          id: string;
          session_id: string;
          profile: AgentProfileId;
          mode: CodingMode;
          provider_id: string;
          model_id: string;
          prompt: string;
          status: string;
          outcome: string | null;
          summary: string | null;
          error_code: string | null;
          error_message: string | null;
          started_at: string;
          ended_at: string | null;
        },
        [string]
      >("SELECT * FROM runs WHERE id = ?")
      .get(runId);
    if (!row) return undefined;
    return {
      id: row.id,
      sessionId: row.session_id,
      profile: row.profile,
      mode: row.mode,
      providerId: row.provider_id,
      modelId: row.model_id,
      prompt: row.prompt,
      status: row.status,
      outcome: row.outcome ?? undefined,
      summary: row.summary ?? undefined,
      errorCode: row.error_code ?? undefined,
      errorMessage: row.error_message ?? undefined,
      startedAt: row.started_at,
      endedAt: row.ended_at ?? undefined,
    };
  }

  listRunsForSession(sessionId: string): RunRecord[] {
    const rows = this.db
      .query<
        {
          id: string;
          session_id: string;
          profile: AgentProfileId;
          mode: CodingMode;
          provider_id: string;
          model_id: string;
          prompt: string;
          status: string;
          outcome: string | null;
          summary: string | null;
          error_code: string | null;
          error_message: string | null;
          started_at: string;
          ended_at: string | null;
        },
        [string]
      >("SELECT * FROM runs WHERE session_id = ? ORDER BY started_at ASC")
      .all(sessionId);
    return rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      profile: row.profile,
      mode: row.mode,
      providerId: row.provider_id,
      modelId: row.model_id,
      prompt: row.prompt,
      status: row.status,
      outcome: row.outcome ?? undefined,
      summary: row.summary ?? undefined,
      errorCode: row.error_code ?? undefined,
      errorMessage: row.error_message ?? undefined,
      startedAt: row.started_at,
      endedAt: row.ended_at ?? undefined,
    }));
  }

  acquireLocalRunLease(runId: string): () => void {
    if (this.path === ":memory:") return () => {};
    const lockDir = join(dirname(this.path), "local-run-locks");
    mkdirSync(lockDir, { recursive: true, mode: 0o700 });
    const lockPath = join(lockDir, `${runId}.sqlite`);
    const lease = new Database(lockPath, { create: true });
    try {
      lease.run("PRAGMA busy_timeout = 0");
      lease.run("BEGIN IMMEDIATE");
    } catch {
      lease.close();
      return () => {};
    }
    return () => {
      try {
        lease.close();
      } finally {
        try {
          unlinkSync(lockPath);
        } catch {
          // Ignore already-removed lock file.
        }
      }
    };
  }

  private isRunOwnedByLiveProcess(runId: string, activeLocalRunIds?: ReadonlySet<string>): boolean {
    if (activeLocalRunIds?.has(runId)) return true;
    if (this.path === ":memory:") return false;
    const lockPath = join(dirname(this.path), "local-run-locks", `${runId}.sqlite`);
    if (!existsSync(lockPath)) return false;
    let probe: Database | null = null;
    try {
      probe = new Database(lockPath);
      probe.run("PRAGMA busy_timeout = 0");
      probe.run("BEGIN IMMEDIATE");
      probe.run("ROLLBACK");
      return false;
    } catch {
      return true;
    } finally {
      try {
        probe?.close();
      } catch {
        // Ignore close error.
      }
    }
  }

  reconcileInterruptedRuns(
    scope: "local" | "managed" = "local",
    activeLocalRunIds?: ReadonlySet<string>,
  ): number {
    const sessionFilter = `session_id ${scope === "local" ? "NOT IN" : "IN"} (SELECT session_id FROM service_sessions)`;
    const candidates = this.db
      .query<{ id: string; session_id: string }, []>(
        `SELECT id, session_id FROM runs
         WHERE outcome IS NULL AND status NOT IN ('COMPLETED', 'CANCELLED', 'FAILED') AND ${sessionFilter}`,
      )
      .all();

    const orphanRuns =
      scope === "local"
        ? candidates.filter((c) => !this.isRunOwnedByLiveProcess(c.id, activeLocalRunIds))
        : candidates;

    if (scope === "local" && candidates.length === 0) {
      // Check if orphaned non-service tasks/background_processes exist before writing.
      const extraOrphans = this.db
        .query<{ c: number }, []>(
          `SELECT (
            (SELECT count(*) FROM tool_calls WHERE status = 'running' AND ${sessionFilter}) +
            (SELECT count(*) FROM tasks WHERE status IN ('queued', 'running', 'waiting_dependency', 'waiting_approval') AND ${sessionFilter}) +
            (SELECT count(*) FROM background_processes WHERE status = 'running' AND ${sessionFilter})
          ) AS c`,
        )
        .get();
      if ((extraOrphans?.c ?? 0) === 0) return 0;
    } else if (scope === "local" && candidates.length > 0 && orphanRuns.length === 0) {
      return 0;
    }

    const liveSessionIds = new Set(
      candidates
        .filter((c) => scope === "local" && this.isRunOwnedByLiveProcess(c.id, activeLocalRunIds))
        .map((c) => c.session_id),
    );
    const now = new Date().toISOString();
    const orphanIds = orphanRuns.map((r) => r.id);

    const tx = this.db.transaction(() => {
      let changes = 0;
      if (orphanIds.length > 0) {
        const placeholders = orphanIds.map(() => "?").join(", ");
        const res = this.db.run(
          `UPDATE runs
           SET status = 'FAILED',
               outcome = 'interrupted',
               error_code = 'INTERRUPTED',
               error_message = 'Process exited or crashed before run completion; side effects not replayed automatically',
               ended_at = ?
           WHERE outcome IS NULL AND status NOT IN ('COMPLETED', 'CANCELLED', 'FAILED') AND id IN (${placeholders})`,
          [now, ...orphanIds],
        );
        changes = res.changes;
        this.db.run(
          `UPDATE tool_calls
           SET status = 'unknown', ended_at = ?
           WHERE status = 'running' AND run_id IN (${placeholders})`,
          [now, ...orphanIds],
        );
      }

      if (scope === "managed" || liveSessionIds.size === 0) {
        this.db.run(
          `UPDATE tool_calls
           SET status = 'unknown', ended_at = ?
           WHERE status = 'running' AND ${sessionFilter}`,
          [now],
        );
        this.db.run(
          `UPDATE tasks
           SET status = 'interrupted', error_message = 'Harness exited before task completion', ended_at = ?
           WHERE status IN ('queued', 'running', 'waiting_dependency', 'waiting_approval') AND ${sessionFilter}`,
          [now],
        );
        this.db.run(
          `UPDATE background_processes
           SET status = 'exited', ended_at = ?
           WHERE status = 'running' AND ${sessionFilter}`,
          [now],
        );
      } else {
        const livePlaceholders = [...liveSessionIds].map(() => "?").join(", ");
        this.db.run(
          `UPDATE tasks
           SET status = 'interrupted', error_message = 'Harness exited before task completion', ended_at = ?
           WHERE status IN ('queued', 'running', 'waiting_dependency', 'waiting_approval') AND ${sessionFilter} AND session_id NOT IN (${livePlaceholders})`,
          [now, ...liveSessionIds],
        );
        this.db.run(
          `UPDATE background_processes
           SET status = 'exited', ended_at = ?
           WHERE status = 'running' AND ${sessionFilter} AND session_id NOT IN (${livePlaceholders})`,
          [now, ...liveSessionIds],
        );
      }
      return changes;
    });
    const reconciled = tx.immediate();
    if (scope === "local" && this.path !== ":memory:") {
      for (const runId of orphanIds) {
        try {
          unlinkSync(join(dirname(this.path), "local-run-locks", `${runId}.sqlite`));
        } catch {
          // Ignore absent lock file.
        }
      }
    }
    return reconciled;
  }

  appendMessage(sessionId: string, message: NormalizedMessage, runId?: string): PersistedMessage {
    const now = new Date().toISOString();
    const id = `msg_${crypto.randomUUID().slice(0, 12)}`;
    const contentJson = JSON.stringify(message.content);
    const providerMetadataJson = message.providerMetadata
      ? JSON.stringify(message.providerMetadata)
      : null;

    const tx = this.db.transaction(() => {
      const maxRow = this.db
        .query<{ maxSeq: number | null }, [string]>(
          "SELECT MAX(seq) AS maxSeq FROM messages WHERE session_id = ?",
        )
        .get(sessionId);
      const seq = (maxRow?.maxSeq ?? 0) + 1;
      this.db.run(
        `INSERT INTO messages (id, session_id, run_id, seq, role, content_json, provider_metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, sessionId, runId ?? null, seq, message.role, contentJson, providerMetadataJson, now],
      );
      this.db.run("UPDATE sessions SET updated_at = ? WHERE id = ?", [now, sessionId]);

      const plainText =
        typeof message.content === "string"
          ? message.content
          : message.content
              .map((p) =>
                p.type === "text" ? p.text : p.type === "tool-result" ? p.outputText : "",
              )
              .join(" ");
      if (plainText.trim().length > 0) {
        this.db.run(
          "UPDATE session_fts SET body = COALESCE(body, '') || ' ' || ? WHERE session_id = ?",
          [plainText.slice(0, 2000), sessionId],
        );
      }

      return {
        id,
        sessionId,
        runId,
        seq,
        role: message.role,
        contentJson,
        providerMetadataJson: providerMetadataJson ?? undefined,
        createdAt: now,
      };
    });
    return tx.immediate();
  }

  getActiveMessages(sessionId: string): Array<{ seq: number; message: NormalizedMessage }> {
    const rows = this.db
      .query<
        {
          seq: number;
          role: NormalizedMessage["role"];
          content_json: string;
          provider_metadata_json: string | null;
        },
        [string]
      >(
        `SELECT seq, role, content_json, provider_metadata_json
         FROM messages
         WHERE session_id = ? AND compacted_into_summary_id IS NULL
         ORDER BY seq ASC`,
      )
      .all(sessionId);

    return rows.map((r) => ({
      seq: r.seq,
      message: {
        role: r.role,
        content: JSON.parse(r.content_json) as NormalizedMessage["content"],
        providerMetadata: r.provider_metadata_json
          ? (JSON.parse(r.provider_metadata_json) as Record<string, unknown>)
          : undefined,
      },
    }));
  }

  getAllMessages(sessionId: string): PersistedMessage[] {
    const rows = this.db
      .query<
        {
          id: string;
          session_id: string;
          run_id: string | null;
          seq: number;
          role: NormalizedMessage["role"];
          content_json: string;
          provider_metadata_json: string | null;
          compacted_into_summary_id: string | null;
          created_at: string;
        },
        [string]
      >("SELECT * FROM messages WHERE session_id = ? ORDER BY seq ASC")
      .all(sessionId);
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      runId: r.run_id ?? undefined,
      seq: r.seq,
      role: r.role,
      contentJson: r.content_json,
      providerMetadataJson: r.provider_metadata_json ?? undefined,
      compactedIntoSummaryId: r.compacted_into_summary_id ?? undefined,
      createdAt: r.created_at,
    }));
  }

  saveContextSummary(
    sessionId: string,
    fromSeq: number,
    toSeq: number,
    summaryText: string,
  ): ContextSummaryRecord {
    const id = `sum_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      this.db.run(
        `INSERT INTO context_summaries (id, session_id, from_seq, to_seq, summary_text, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, sessionId, fromSeq, toSeq, summaryText, now],
      );
      this.db.run(
        `UPDATE messages SET compacted_into_summary_id = ?
         WHERE session_id = ? AND seq >= ? AND seq <= ? AND compacted_into_summary_id IS NULL`,
        [id, sessionId, fromSeq, toSeq],
      );
    });
    tx.immediate();
    return { id, sessionId, fromSeq, toSeq, summaryText, createdAt: now };
  }

  listContextSummaries(sessionId: string): ContextSummaryRecord[] {
    const rows = this.db
      .query<
        {
          id: string;
          session_id: string;
          from_seq: number;
          to_seq: number;
          summary_text: string;
          created_at: string;
        },
        [string]
      >("SELECT * FROM context_summaries WHERE session_id = ? ORDER BY from_seq ASC")
      .all(sessionId);
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      fromSeq: r.from_seq,
      toSeq: r.to_seq,
      summaryText: r.summary_text,
      createdAt: r.created_at,
    }));
  }

  recordToolCallIntent(params: {
    id: string;
    runId: string;
    sessionId: string;
    toolName: string;
    argsJson: string;
  }): void {
    this.db.run(
      `INSERT OR REPLACE INTO tool_calls (id, run_id, session_id, tool_name, args_json, status, started_at)
       VALUES (?, ?, ?, ?, ?, 'running', ?)`,
      [
        params.id,
        params.runId,
        params.sessionId,
        params.toolName,
        params.argsJson,
        new Date().toISOString(),
      ],
    );
  }

  recordToolCallOutcome(params: {
    toolCallId: string;
    status: string;
    ok: boolean;
    summary: string;
    outputText: string;
    exitCode?: number;
    changedFiles?: string[];
    artifactId?: string;
    durationMs: number;
    errorCode?: string;
    errorMessage?: string;
  }): void {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      this.db.run("UPDATE tool_calls SET status = ?, ended_at = ? WHERE id = ?", [
        params.status,
        now,
        params.toolCallId,
      ]);
      this.db.run(
        `INSERT OR REPLACE INTO tool_results (
          tool_call_id, ok, summary, output_text, exit_code, changed_files_json, artifact_id, duration_ms, error_code, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          params.toolCallId,
          params.ok ? 1 : 0,
          params.summary,
          params.outputText,
          params.exitCode ?? null,
          params.changedFiles ? JSON.stringify(params.changedFiles) : null,
          params.artifactId ?? null,
          params.durationMs,
          params.errorCode ?? null,
          params.errorMessage ?? null,
          now,
        ],
      );
    });
    tx.immediate();
  }

  recordPermissionDecision(record: ApprovalRecord): void {
    this.db.run(
      `INSERT INTO permission_decisions (
        id, session_id, run_id, tool_call_id, tool_name, operation, target, scope, risk, decision, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.approvalId,
        record.sessionId,
        record.runId,
        record.toolCallId,
        record.toolName,
        record.operation,
        record.target,
        record.scope,
        record.risk,
        record.decision ?? "pending",
        record.decisionReason ?? record.reason,
        record.createdAt,
      ],
    );
  }

  recordUsage(sessionId: string, runId: string, usage: UsageSnapshot): void {
    this.db.run(
      `INSERT INTO usage_records (
        id, session_id, run_id, input_tokens, output_tokens, cached_input_tokens, reasoning_tokens, total_tokens, estimated_cost_usd, source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `usg_${crypto.randomUUID().slice(0, 12)}`,
        sessionId,
        runId,
        usage.inputTokens,
        usage.outputTokens,
        usage.cachedInputTokens,
        usage.reasoningTokens,
        usage.totalTokens,
        usage.estimatedCostUsd,
        usage.source,
        new Date().toISOString(),
      ],
    );
  }

  recordModelRequest(sessionId: string, runId: string, rec: ModelRequestUsageRecord): void {
    this.db.run(
      `INSERT INTO model_requests (
        id, session_id, run_id, step, attempt, provider_id, model_id,
        input_tokens, cached_input_tokens, uncached_input_tokens,
        output_tokens, reasoning_tokens, total_tokens, source, breakdown_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `mreq_${crypto.randomUUID().slice(0, 12)}`,
        sessionId,
        runId,
        rec.step,
        rec.attempt,
        rec.providerId,
        rec.modelId,
        rec.inputTokens,
        rec.cachedInputTokens,
        rec.uncachedInputTokens,
        rec.outputTokens,
        rec.reasoningTokens,
        rec.totalTokens,
        rec.source,
        rec.breakdown ? JSON.stringify(rec.breakdown) : null,
        rec.timestamp,
      ],
    );
  }

  listModelRequests(sessionId?: string, limit = 100): ModelRequestUsageRecord[] {
    const sql = sessionId
      ? `SELECT step, attempt, provider_id, model_id, input_tokens, cached_input_tokens,
                uncached_input_tokens, output_tokens, reasoning_tokens, total_tokens,
                source, breakdown_json, created_at
         FROM model_requests WHERE session_id = ? ORDER BY created_at DESC LIMIT ?`
      : `SELECT step, attempt, provider_id, model_id, input_tokens, cached_input_tokens,
                uncached_input_tokens, output_tokens, reasoning_tokens, total_tokens,
                source, breakdown_json, created_at
         FROM model_requests ORDER BY created_at DESC LIMIT ?`;

    const rows = (
      sessionId
        ? this.db.query<Record<string, unknown>, [string, number]>(sql).all(sessionId, limit)
        : this.db.query<Record<string, unknown>, [number]>(sql).all(limit)
    ) as Array<{
      step: number;
      attempt: number;
      provider_id: string;
      model_id: string;
      input_tokens: number;
      cached_input_tokens: number;
      uncached_input_tokens: number;
      output_tokens: number;
      reasoning_tokens: number;
      total_tokens: number;
      source: "provider" | "estimated";
      breakdown_json: string | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      step: r.step,
      attempt: r.attempt,
      providerId: r.provider_id,
      modelId: r.model_id,
      timestamp: r.created_at,
      inputTokens: r.input_tokens,
      cachedInputTokens: r.cached_input_tokens,
      uncachedInputTokens: r.uncached_input_tokens,
      outputTokens: r.output_tokens,
      reasoningTokens: r.reasoning_tokens,
      totalTokens: r.total_tokens,
      source: r.source,
      breakdown: r.breakdown_json
        ? (JSON.parse(r.breakdown_json) as RequestComponentTokens)
        : undefined,
    }));
  }

  getSessionUsageTotals(sessionId: string): {
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens: number;
    reasoningTokens: number;
    totalTokens: number;
    toolCallsTotal: number;
    toolCallsOk: number;
    toolCallsFailed: number;
    compactions: number;
  } {
    const u = this.db
      .query<
        {
          inp: number | null;
          out: number | null;
          cached: number | null;
          reason: number | null;
          tot: number | null;
        },
        [string]
      >(
        `SELECT SUM(input_tokens) AS inp, SUM(output_tokens) AS out,
                SUM(cached_input_tokens) AS cached, SUM(reasoning_tokens) AS reason,
                SUM(total_tokens) AS tot
         FROM usage_records WHERE session_id = ?`,
      )
      .get(sessionId);

    const tc = this.db
      .query<{ total: number; ok: number; failed: number }, [string]>(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS ok,
                SUM(CASE WHEN status IN ('failed', 'denied') THEN 1 ELSE 0 END) AS failed
         FROM tool_calls WHERE session_id = ?`,
      )
      .get(sessionId);

    const cmp = this.db
      .query<{ cnt: number }, [string]>(
        "SELECT COUNT(*) AS cnt FROM context_summaries WHERE session_id = ?",
      )
      .get(sessionId);

    return {
      inputTokens: u?.inp ?? 0,
      outputTokens: u?.out ?? 0,
      cachedInputTokens: u?.cached ?? 0,
      reasoningTokens: u?.reason ?? 0,
      totalTokens: u?.tot ?? 0,
      toolCallsTotal: tc?.total ?? 0,
      toolCallsOk: tc?.ok ?? 0,
      toolCallsFailed: tc?.failed ?? 0,
      compactions: cmp?.cnt ?? 0,
    };
  }

  saveArtifactRecord(row: ArtifactRow): void {
    this.db.run(
      `INSERT INTO artifacts (id, session_id, run_id, kind, path, bytes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.sessionId, row.runId ?? null, row.kind, row.path, row.bytes, row.createdAt],
    );
  }

  getArtifactRecord(artifactId: string): ArtifactRow | undefined {
    const r = this.db
      .query<
        {
          id: string;
          session_id: string;
          run_id: string | null;
          kind: string;
          path: string;
          bytes: number;
          created_at: string;
        },
        [string]
      >("SELECT * FROM artifacts WHERE id = ?")
      .get(artifactId);
    if (!r) return undefined;
    return {
      id: r.id,
      sessionId: r.session_id,
      runId: r.run_id ?? undefined,
      kind: r.kind,
      path: r.path,
      bytes: r.bytes,
      createdAt: r.created_at,
    };
  }

  upsertMemory(mem: Omit<MemoryRow, "createdAt" | "updatedAt">): MemoryRow {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      const existing = this.db
        .query<{ created_at: string }, [string]>("SELECT created_at FROM memories WHERE id = ?")
        .get(mem.id);
      const createdAt = existing?.created_at ?? now;
      this.db.run(
        `INSERT OR REPLACE INTO memories (id, scope, workspace_root, title, content, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [mem.id, mem.scope, mem.workspaceRoot, mem.title, mem.content, createdAt, now],
      );
      this.db.run("DELETE FROM memory_fts WHERE memory_id = ?", [mem.id]);
      this.db.run(
        "INSERT INTO memory_fts (memory_id, scope, workspace_root, title, content) VALUES (?, ?, ?, ?, ?)",
        [mem.id, mem.scope, mem.workspaceRoot ?? "", mem.title, mem.content],
      );
      return createdAt;
    });
    const createdAt = tx.immediate();
    return { ...mem, createdAt, updatedAt: now };
  }

  searchMemories(options: {
    query?: string;
    scope?: "project" | "user" | "task";
    workspaceRoot?: string;
    limit?: number;
  }): MemoryRow[] {
    const limit = options.limit ?? 20;
    const cleanQuery = options.query ? toSafeFtsQuery(options.query) : "";
    if (options.query && !cleanQuery) {
      return [];
    }

    const rows = cleanQuery
      ? this.db
          .query<
            {
              id: string;
              scope: "project" | "user" | "task";
              workspace_root: string | null;
              title: string;
              content: string;
              created_at: string;
              updated_at: string;
            },
            [string, number]
          >(
            `SELECT m.* FROM memories m
             JOIN memory_fts f ON m.id = f.memory_id
             WHERE memory_fts MATCH ?
             ORDER BY m.updated_at DESC
             LIMIT ?`,
          )
          .all(cleanQuery, limit * 3)
      : this.db
          .query<
            {
              id: string;
              scope: "project" | "user" | "task";
              workspace_root: string | null;
              title: string;
              content: string;
              created_at: string;
              updated_at: string;
            },
            [number]
          >("SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?")
          .all(limit * 3);

    return rows
      .filter((r) => {
        if (options.scope && r.scope !== options.scope) return false;
        if (
          options.workspaceRoot &&
          r.scope === "project" &&
          r.workspace_root !== options.workspaceRoot
        ) {
          return false;
        }
        return true;
      })
      .slice(0, limit)
      .map((r) => ({
        id: r.id,
        scope: r.scope,
        workspaceRoot: r.workspace_root,
        title: r.title,
        content: r.content,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  deleteMemory(memoryId: string): boolean {
    const tx = this.db.transaction(() => {
      this.db.run("DELETE FROM memory_fts WHERE memory_id = ?", [memoryId]);
      const res = this.db.run("DELETE FROM memories WHERE id = ?", [memoryId]);
      return res.changes > 0;
    });
    return tx.immediate();
  }

  upsertScheduledTask(task: ScheduledTaskRow): void {
    this.db.run(
      `INSERT OR REPLACE INTO scheduled_tasks (
        id, name, prompt, cron_or_interval, timezone, workspace_root, profile, mode, enabled, next_run_at, last_run_at, last_outcome, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        task.id,
        task.name,
        task.prompt,
        task.cronOrInterval,
        task.timezone,
        task.workspaceRoot,
        task.profile,
        task.mode,
        task.enabled ? 1 : 0,
        task.nextRunAt,
        task.lastRunAt ?? null,
        task.lastOutcome ?? null,
        task.createdAt,
      ],
    );
  }

  listScheduledTasks(): ScheduledTaskRow[] {
    const rows = this.db
      .query<
        {
          id: string;
          name: string;
          prompt: string;
          cron_or_interval: string;
          timezone: string;
          workspace_root: string;
          profile: AgentProfileId;
          mode: CodingMode;
          enabled: number;
          next_run_at: string;
          last_run_at: string | null;
          last_outcome: string | null;
          created_at: string;
        },
        []
      >("SELECT * FROM scheduled_tasks ORDER BY next_run_at ASC")
      .all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      prompt: r.prompt,
      cronOrInterval: r.cron_or_interval,
      timezone: r.timezone,
      workspaceRoot: r.workspace_root,
      profile: r.profile,
      mode: r.mode,
      enabled: r.enabled === 1,
      nextRunAt: r.next_run_at,
      lastRunAt: r.last_run_at ?? undefined,
      lastOutcome: r.last_outcome ?? undefined,
      createdAt: r.created_at,
    }));
  }

  deleteScheduledTask(taskId: string): boolean {
    const tx = this.db.transaction(() => {
      this.db.run("DELETE FROM schedule_leases WHERE task_id = ?", [taskId]);
      const res = this.db.run("DELETE FROM scheduled_tasks WHERE id = ?", [taskId]);
      return res.changes > 0;
    });
    return tx.immediate();
  }

  getScheduledTask(taskId: string): ScheduledTaskRow | undefined {
    const r = this.db
      .query<
        {
          id: string;
          name: string;
          prompt: string;
          cron_or_interval: string;
          timezone: string;
          workspace_root: string;
          profile: AgentProfileId;
          mode: CodingMode;
          enabled: number;
          next_run_at: string;
          last_run_at: string | null;
          last_outcome: string | null;
          created_at: string;
        },
        [string]
      >("SELECT * FROM scheduled_tasks WHERE id = ?")
      .get(taskId);
    if (!r) return undefined;
    return {
      id: r.id,
      name: r.name,
      prompt: r.prompt,
      cronOrInterval: r.cron_or_interval,
      timezone: r.timezone,
      workspaceRoot: r.workspace_root,
      profile: r.profile,
      mode: r.mode,
      enabled: r.enabled === 1,
      nextRunAt: r.next_run_at,
      lastRunAt: r.last_run_at ?? undefined,
      lastOutcome: r.last_outcome ?? undefined,
      createdAt: r.created_at,
    };
  }

  claimScheduleLease(taskId: string, ownerId: string, leaseTtlMs: number, nowMs: number): boolean {
    const nowIso = new Date(nowMs).toISOString();
    const untilIso = new Date(nowMs + leaseTtlMs).toISOString();
    const tx = this.db.transaction(() => {
      this.db.run("DELETE FROM schedule_leases WHERE leased_until <= ?", [nowIso]);
      const existing = this.db
        .query<{ owner_id: string }, [string]>(
          "SELECT owner_id FROM schedule_leases WHERE task_id = ?",
        )
        .get(taskId);
      if (existing && existing.owner_id !== ownerId) {
        return false;
      }
      this.db.run(
        "INSERT OR REPLACE INTO schedule_leases (task_id, owner_id, leased_until) VALUES (?, ?, ?)",
        [taskId, ownerId, untilIso],
      );
      return true;
    });
    return tx.immediate();
  }

  releaseScheduleLease(taskId: string, ownerId: string): void {
    this.db.run("DELETE FROM schedule_leases WHERE task_id = ? AND owner_id = ?", [
      taskId,
      ownerId,
    ]);
  }

  recordScheduleRun(run: ScheduleRunRow): void {
    this.db.run(
      `INSERT OR REPLACE INTO schedule_runs (id, task_id, session_id, status, outcome, error_message, started_at, ended_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        run.id,
        run.taskId,
        run.sessionId ?? null,
        run.status,
        run.outcome ?? null,
        run.errorMessage ?? null,
        run.startedAt,
        run.endedAt ?? null,
      ],
    );
  }

  listScheduleRuns(taskId?: string, limit = 30): ScheduleRunRow[] {
    const rows = taskId
      ? this.db
          .query<
            {
              id: string;
              task_id: string;
              session_id: string | null;
              status: string;
              outcome: string | null;
              error_message: string | null;
              started_at: string;
              ended_at: string | null;
            },
            [string, number]
          >("SELECT * FROM schedule_runs WHERE task_id = ? ORDER BY started_at DESC LIMIT ?")
          .all(taskId, limit)
      : this.db
          .query<
            {
              id: string;
              task_id: string;
              session_id: string | null;
              status: string;
              outcome: string | null;
              error_message: string | null;
              started_at: string;
              ended_at: string | null;
            },
            [number]
          >("SELECT * FROM schedule_runs ORDER BY started_at DESC LIMIT ?")
          .all(limit);
    return rows.map((r) => ({
      id: r.id,
      taskId: r.task_id,
      sessionId: r.session_id ?? undefined,
      status: r.status,
      outcome: r.outcome ?? undefined,
      errorMessage: r.error_message ?? undefined,
      startedAt: r.started_at,
      endedAt: r.ended_at ?? undefined,
    }));
  }

  upsertTask(task: TaskRow): void {
    this.db.run(
      `INSERT OR REPLACE INTO tasks (
        id, session_id, run_id, parent_task_id, subagent, objective, status,
        dependencies_json, progress, tokens_used, tools_used, artifact_ids_json,
        summary, error_message, started_at, ended_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        task.id,
        task.sessionId,
        task.runId ?? null,
        task.parentTaskId ?? null,
        task.subagent,
        task.objective,
        task.status,
        JSON.stringify(task.dependencies),
        task.progress,
        task.tokensUsed,
        task.toolsUsed,
        JSON.stringify(task.artifactIds),
        task.summary ?? null,
        task.errorMessage ?? null,
        task.startedAt,
        task.endedAt ?? null,
      ],
    );
  }

  listTasks(sessionId?: string): TaskRow[] {
    const rows = sessionId
      ? this.db
          .query<Record<string, unknown>, [string]>(
            "SELECT * FROM tasks WHERE session_id = ? ORDER BY started_at DESC",
          )
          .all(sessionId)
      : this.db
          .query<Record<string, unknown>, []>("SELECT * FROM tasks ORDER BY started_at DESC")
          .all();
    return rows.map((r) => ({
      id: String(r.id),
      sessionId: String(r.session_id),
      runId: typeof r.run_id === "string" ? r.run_id : undefined,
      parentTaskId: typeof r.parent_task_id === "string" ? r.parent_task_id : undefined,
      subagent: String(r.subagent),
      objective: String(r.objective),
      status: String(r.status) as TaskLifecycleStatus,
      dependencies: JSON.parse(String(r.dependencies_json || "[]")) as string[],
      progress: String(r.progress),
      tokensUsed: Number(r.tokens_used ?? 0),
      toolsUsed: Number(r.tools_used ?? 0),
      artifactIds: JSON.parse(String(r.artifact_ids_json || "[]")) as string[],
      summary: typeof r.summary === "string" ? r.summary : undefined,
      errorMessage: typeof r.error_message === "string" ? r.error_message : undefined,
      startedAt: String(r.started_at),
      endedAt: typeof r.ended_at === "string" ? r.ended_at : undefined,
    }));
  }

  saveCheckpoint(cp: CheckpointRow): void {
    this.db.run(
      `INSERT OR REPLACE INTO checkpoints (id, session_id, run_id, workspace_root, label, files_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        cp.id,
        cp.sessionId,
        cp.runId,
        cp.workspaceRoot,
        cp.label,
        JSON.stringify(cp.files),
        cp.createdAt,
      ],
    );
  }

  listCheckpoints(sessionId: string): CheckpointRow[] {
    const rows = this.db
      .query<Record<string, unknown>, [string]>(
        "SELECT * FROM checkpoints WHERE session_id = ? ORDER BY created_at DESC",
      )
      .all(sessionId);
    return rows.map((r) => ({
      id: String(r.id),
      sessionId: String(r.session_id),
      runId: String(r.run_id),
      workspaceRoot: String(r.workspace_root),
      label: String(r.label),
      files: JSON.parse(String(r.files_json || "[]")) as CheckpointFileEntry[],
      createdAt: String(r.created_at),
    }));
  }

  deleteCheckpoint(id: string): void {
    this.db.run("DELETE FROM checkpoints WHERE id = ?", [id]);
  }

  upsertBackgroundProcess(proc: BackgroundProcessRow): void {
    this.db.run(
      `INSERT OR REPLACE INTO background_processes (id, session_id, command, cwd, pid, status, exit_code, log_path, started_at, ended_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        proc.id,
        proc.sessionId,
        proc.command,
        proc.cwd,
        proc.pid,
        proc.status,
        proc.exitCode ?? null,
        proc.logPath,
        proc.startedAt,
        proc.endedAt ?? null,
      ],
    );
  }

  listBackgroundProcesses(sessionId?: string): BackgroundProcessRow[] {
    const rows = sessionId
      ? this.db
          .query<Record<string, unknown>, [string]>(
            "SELECT * FROM background_processes WHERE session_id = ? ORDER BY started_at DESC",
          )
          .all(sessionId)
      : this.db
          .query<Record<string, unknown>, []>(
            "SELECT * FROM background_processes ORDER BY started_at DESC",
          )
          .all();
    return rows.map((r) => ({
      id: String(r.id),
      sessionId: String(r.session_id),
      command: String(r.command),
      cwd: String(r.cwd),
      pid: Number(r.pid),
      status: String(r.status) as BackgroundProcessRow["status"],
      exitCode: typeof r.exit_code === "number" ? r.exit_code : undefined,
      logPath: String(r.log_path),
      startedAt: String(r.started_at),
      endedAt: typeof r.ended_at === "string" ? r.ended_at : undefined,
    }));
  }
}
