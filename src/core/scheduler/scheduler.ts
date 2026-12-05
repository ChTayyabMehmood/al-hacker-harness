import { randomUUID } from "node:crypto";
import type { AgentProfileId, CodingMode } from "../../config/schema.ts";
import type { HarnessDatabase, ScheduledTaskRow } from "../../infrastructure/database/sqlite.ts";
import { HarnessError } from "../../shared/errors.ts";
import type { HarnessRuntime } from "../runtime.ts";

const INTERVAL_RE = /^every:(\d+)(s|m|h|d)$/i;

export function parseIntervalMs(expr: string): number | null {
  const m = INTERVAL_RE.exec(expr.trim());
  if (!m) return null;
  const val = Number(m[1]);
  const unit = (m[2] ?? "m").toLowerCase();
  if (!Number.isFinite(val) || val <= 0) return null;
  switch (unit) {
    case "s":
      return val * 1000;
    case "m":
      return val * 60_000;
    case "h":
      return val * 3_600_000;
    case "d":
      return val * 86_400_000;
    default:
      return null;
  }
}

export function validateTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function computeNextRunIso(expr: string, fromMs: number): string {
  const intervalMs = parseIntervalMs(expr);
  if (intervalMs !== null) {
    return new Date(fromMs + intervalMs).toISOString();
  }
  throw new HarnessError(
    "VALIDATION_ERROR",
    `Unsupported schedule expression "${expr}". Use every:<N>s|m|h|d (e.g. every:15m).`,
  );
}

export class TaskScheduler {
  private readonly runningIds = new Set<string>();
  private readonly nowFn: () => number;

  constructor(
    private readonly db: HarnessDatabase,
    options?: { nowFn?: () => number },
  ) {
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  createTask(params: {
    name: string;
    prompt: string;
    schedule: string;
    timezone?: string;
    workspaceRoot: string;
    profile: AgentProfileId;
    mode: CodingMode;
  }): ScheduledTaskRow {
    const tz = params.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
    if (!validateTimezone(tz)) {
      throw new HarnessError("VALIDATION_ERROR", `Invalid timezone: ${tz}`);
    }
    const nowMs = this.nowFn();
    const nextRunAt = computeNextRunIso(params.schedule, nowMs);
    const row: ScheduledTaskRow = {
      id: `sch_${randomUUID().slice(0, 12)}`,
      name: params.name,
      prompt: params.prompt,
      cronOrInterval: params.schedule,
      timezone: tz,
      workspaceRoot: params.workspaceRoot,
      profile: params.profile,
      mode: params.mode,
      enabled: true,
      nextRunAt,
      createdAt: new Date(nowMs).toISOString(),
    };
    this.db.upsertScheduledTask(row);
    return row;
  }

  listTasks(): ScheduledTaskRow[] {
    return this.db.listScheduledTasks();
  }

  setEnabled(taskId: string, enabled: boolean): ScheduledTaskRow {
    const task = this.db.listScheduledTasks().find((t) => t.id === taskId);
    if (!task) {
      throw new HarnessError("NOT_FOUND", `Scheduled task not found: ${taskId}`);
    }
    const updated: ScheduledTaskRow = {
      ...task,
      enabled,
      nextRunAt: enabled ? computeNextRunIso(task.cronOrInterval, this.nowFn()) : task.nextRunAt,
    };
    this.db.upsertScheduledTask(updated);
    return updated;
  }

  deleteTask(taskId: string): boolean {
    return this.db.deleteScheduledTask(taskId);
  }

  async tick(runtime: HarnessRuntime): Promise<Array<{ taskId: string; outcome: string }>> {
    const nowMs = this.nowFn();
    const tasks = this.db.listScheduledTasks();
    const fired: Array<{ taskId: string; outcome: string }> = [];

    for (const task of tasks) {
      if (!task.enabled) continue;
      if (this.runningIds.has(task.id)) continue;

      const dueMs = Date.parse(task.nextRunAt);
      if (Number.isNaN(dueMs) || dueMs > nowMs) continue;

      // Advance nextRunAt immediately (missed-run skip-ahead policy prevents duplicate backlog storms).
      const intervalMs = parseIntervalMs(task.cronOrInterval) ?? 60_000;
      let nextDue = dueMs + intervalMs;
      while (nextDue <= nowMs) {
        nextDue += intervalMs;
      }

      this.runningIds.add(task.id);
      this.db.upsertScheduledTask({
        ...task,
        lastRunAt: new Date(nowMs).toISOString(),
        nextRunAt: new Date(nextDue).toISOString(),
      });

      try {
        const session = runtime.createSession({
          title: `[schedule] ${task.name}`,
          workspaceRoot: task.workspaceRoot,
          profile: task.profile,
          mode: task.mode,
        });
        // Scheduled runs ALWAYS run headless with no auto-approval of unapproved mutations.
        const res = await runtime.submitTask({
          sessionId: session.id,
          prompt: task.prompt,
          profile: task.profile,
          mode: task.mode,
          approvalHandler: undefined,
        });
        const outcome =
          res.outcome === "approval_required" ? "paused_approval_required" : res.outcome;
        this.db.upsertScheduledTask({
          ...task,
          lastRunAt: new Date(nowMs).toISOString(),
          nextRunAt: new Date(nextDue).toISOString(),
          lastOutcome: outcome,
          // Pause recurring task if it requires interactive approval.
          enabled: res.outcome === "approval_required" ? false : task.enabled,
        });
        fired.push({ taskId: task.id, outcome });
      } finally {
        this.runningIds.delete(task.id);
      }
    }

    return fired;
  }
}
