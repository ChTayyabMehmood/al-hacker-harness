import { randomUUID } from "node:crypto";
import type { AgentProfileId, CodingMode } from "../../config/schema.ts";
import type {
  HarnessDatabase,
  ScheduledTaskRow,
  ScheduleRunRow,
} from "../../infrastructure/database/sqlite.ts";
import { HarnessError } from "../../shared/errors.ts";
import type { HarnessRuntime } from "../runtime.ts";

const INTERVAL_RE = /^every:(\d+)(s|m|h|d)$/i;
const ONCE_DURATION_RE = /^once:(\d+)(s|m|h|d)$/i;
const ONCE_PREFIX = "once:";

export function parseIntervalMs(expr: string): number | null {
  const m = INTERVAL_RE.exec(expr.trim());
  if (!m) return null;
  const val = Number(m[1]);
  const unit = (m[2] ?? "m").toLowerCase();
  if (!Number.isFinite(val) || val <= 0) return null;
  return durationToMs(val, unit);
}

function durationToMs(val: number, unit: string): number | null {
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

export function isOneShotSchedule(expr: string): boolean {
  return expr.trim().toLowerCase().startsWith(ONCE_PREFIX);
}

export function validateTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parseCronField(field: string, min: number, max: number): Set<number> {
  const out = new Set<number>();
  for (const partRaw of field.split(",")) {
    const part = partRaw.trim();
    if (!part) throw new HarnessError("VALIDATION_ERROR", `Empty cron token in "${field}"`);
    const [rangePart, stepPart] = part.split("/");
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new HarnessError("VALIDATION_ERROR", `Invalid cron step "${part}"`);
    }

    let start = min;
    let end = max;
    if (rangePart !== "*") {
      if (rangePart?.includes("-")) {
        const [a, b] = rangePart.split("-");
        start = Number(a);
        end = Number(b);
      } else {
        start = Number(rangePart);
        end = stepPart !== undefined ? max : start;
      }
    }

    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < min ||
      end > max ||
      start > end
    ) {
      throw new HarnessError("VALIDATION_ERROR", `Cron range out of bounds "${part}"`);
    }
    for (let v = start; v <= end; v += step) {
      out.add(v);
    }
  }
  return out;
}

interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  doms: Set<number>;
  months: Set<number>;
  dows: Set<number>;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function parseCronExpression(expr: string): ParsedCron {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new HarnessError(
      "VALIDATION_ERROR",
      `Unsupported schedule expression "${expr}". Use every:<N>s|m|h|d, once:<duration|ISO>, or 5-field cron.`,
    );
  }
  return {
    minutes: parseCronField(parts[0] ?? "", 0, 59),
    hours: parseCronField(parts[1] ?? "", 0, 23),
    doms: parseCronField(parts[2] ?? "", 1, 31),
    months: parseCronField(parts[3] ?? "", 1, 12),
    dows: parseCronField(parts[4] ?? "", 0, 6),
  };
}

function getTimeZoneDateParts(
  ms: number,
  timeZone: string,
): {
  minute: number;
  hour: number;
  day: number;
  month: number;
  dow: number;
} {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hour12: false,
  });
  const parts = fmt.formatToParts(new Date(ms));
  const lookup = new Map<string, string>();
  for (const p of parts) lookup.set(p.type, p.value);
  const rawHour = Number(lookup.get("hour") ?? "0");
  return {
    minute: Number(lookup.get("minute") ?? "0"),
    hour: rawHour === 24 ? 0 : rawHour,
    day: Number(lookup.get("day") ?? "1"),
    month: Number(lookup.get("month") ?? "1"),
    dow: WEEKDAY_MAP[lookup.get("weekday") ?? "Sun"] ?? 0,
  };
}

export function computeNextRunIso(expr: string, fromMs: number, timezone = "UTC"): string {
  const trimmed = expr.trim();

  const intervalMs = parseIntervalMs(trimmed);
  if (intervalMs !== null) {
    return new Date(fromMs + intervalMs).toISOString();
  }

  const onceDur = ONCE_DURATION_RE.exec(trimmed);
  if (onceDur) {
    const ms = durationToMs(Number(onceDur[1]), (onceDur[2] ?? "m").toLowerCase());
    if (ms !== null) {
      return new Date(fromMs + ms).toISOString();
    }
  }

  if (trimmed.toLowerCase().startsWith(ONCE_PREFIX)) {
    const rawDate = trimmed.slice(ONCE_PREFIX.length).trim();
    const parsedMs = Date.parse(rawDate);
    if (!Number.isNaN(parsedMs)) {
      return new Date(parsedMs).toISOString();
    }
    throw new HarnessError("VALIDATION_ERROR", `Invalid one-shot schedule timestamp: "${expr}"`);
  }

  const cron = parseCronExpression(trimmed);
  // Start searching on the next whole minute boundary up to 366 days ahead.
  const startMinMs = Math.floor(fromMs / 60_000) * 60_000 + 60_000;
  const maxSteps = 366 * 24 * 60;
  for (let i = 0; i < maxSteps; i += 1) {
    const candidateMs = startMinMs + i * 60_000;
    const p = getTimeZoneDateParts(candidateMs, timezone);
    if (
      cron.minutes.has(p.minute) &&
      cron.hours.has(p.hour) &&
      cron.doms.has(p.day) &&
      cron.months.has(p.month) &&
      cron.dows.has(p.dow)
    ) {
      return new Date(candidateMs).toISOString();
    }
  }

  throw new HarnessError(
    "VALIDATION_ERROR",
    `Cron expression "${expr}" has no occurrence within 1 year`,
  );
}

export class TaskScheduler {
  private readonly runningIds = new Set<string>();
  private readonly nowFn: () => number;
  private readonly ownerId: string;

  constructor(
    private readonly db: HarnessDatabase,
    options?: { nowFn?: () => number; ownerId?: string },
  ) {
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.ownerId = options?.ownerId ?? `sched_${randomUUID().slice(0, 8)}`;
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
    const nextRunAt = computeNextRunIso(params.schedule, nowMs, tz);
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

  listHistory(taskId?: string, limit = 30): ScheduleRunRow[] {
    return this.db.listScheduleRuns(taskId, limit);
  }

  setEnabled(taskId: string, enabled: boolean): ScheduledTaskRow {
    const task = this.db.getScheduledTask(taskId);
    if (!task) {
      throw new HarnessError("NOT_FOUND", `Scheduled task not found: ${taskId}`);
    }
    const updated: ScheduledTaskRow = {
      ...task,
      enabled,
      nextRunAt: enabled
        ? computeNextRunIso(task.cronOrInterval, this.nowFn(), task.timezone)
        : task.nextRunAt,
    };
    this.db.upsertScheduledTask(updated);
    return updated;
  }

  deleteTask(taskId: string): boolean {
    return this.db.deleteScheduledTask(taskId);
  }

  async runNow(
    runtime: HarnessRuntime,
    taskId: string,
  ): Promise<{ taskId: string; outcome: string }> {
    const task = this.db.getScheduledTask(taskId);
    if (!task) {
      throw new HarnessError("NOT_FOUND", `Scheduled task not found: ${taskId}`);
    }
    return this.executeSingleTask(runtime, task, this.nowFn(), true);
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

      const res = await this.executeSingleTask(runtime, task, nowMs, false);
      if (res.outcome !== "lease_held_elsewhere") {
        fired.push(res);
      }
    }

    return fired;
  }

  /** Queue due schedules in the same transaction that advances their next firing time. */
  queueDue(
    enqueue: (task: ScheduledTaskRow) => { taskId: string; sessionId: string } | undefined,
  ): void {
    const now = this.nowFn();
    const startedAt = new Date(now).toISOString();
    for (const candidate of this.db.listScheduledTasks()) {
      if (!candidate.enabled || !(Date.parse(candidate.nextRunAt) <= now)) continue;
      this.db.db
        .transaction(() => {
          const task = this.db.getScheduledTask(candidate.id);
          if (!task?.enabled || task.nextRunAt !== candidate.nextRunAt) return;
          if (!this.db.claimScheduleLease(task.id, this.ownerId, 60_000, now)) return;
          try {
            const queued = enqueue(task);
            if (!queued) return;
            this.db.recordScheduleRun({
              id: queued.taskId,
              taskId: task.id,
              sessionId: queued.sessionId,
              status: "queued",
              outcome: "queued",
              startedAt,
              endedAt: startedAt,
            });
            this.db.upsertScheduledTask({
              ...task,
              lastRunAt: startedAt,
              lastOutcome: "queued",
              nextRunAt: this.nextAfter(task, now),
              enabled: !isOneShotSchedule(task.cronOrInterval),
            });
          } finally {
            this.db.releaseScheduleLease(task.id, this.ownerId);
          }
        })
        .immediate();
    }
  }

  private nextAfter(task: ScheduledTaskRow, now: number): string {
    if (isOneShotSchedule(task.cronOrInterval)) return task.nextRunAt;
    const interval = parseIntervalMs(task.cronOrInterval);
    if (interval === null) return computeNextRunIso(task.cronOrInterval, now, task.timezone);
    const due = Date.parse(task.nextRunAt);
    const start = Number.isNaN(due) ? now : due;
    return new Date(
      start + (Math.max(0, Math.floor((now - start) / interval)) + 1) * interval,
    ).toISOString();
  }

  private async executeSingleTask(
    runtime: HarnessRuntime,
    task: ScheduledTaskRow,
    nowMs: number,
    manualTrigger: boolean,
  ): Promise<{ taskId: string; outcome: string }> {
    if (!this.db.claimScheduleLease(task.id, this.ownerId, 60_000, nowMs)) {
      return { taskId: task.id, outcome: "lease_held_elsewhere" };
    }

    const oneShot = isOneShotSchedule(task.cronOrInterval);
    const nextRunIso = this.nextAfter(task, nowMs);

    this.runningIds.add(task.id);
    const runRecordId = `schrun_${randomUUID().slice(0, 12)}`;
    const startedIso = new Date(nowMs).toISOString();

    const preCurrent = this.db.getScheduledTask(task.id);
    if (preCurrent) {
      this.db.upsertScheduledTask({
        ...preCurrent,
        lastRunAt: startedIso,
        nextRunAt: nextRunIso,
      });
    }

    this.db.recordScheduleRun({
      id: runRecordId,
      taskId: task.id,
      status: "running",
      startedAt: startedIso,
    });

    try {
      const session = runtime.createSession({
        title: `[schedule${manualTrigger ? ":manual" : ""}] ${task.name}`,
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

      this.db.recordScheduleRun({
        id: runRecordId,
        taskId: task.id,
        sessionId: session.id,
        status: outcome === "completed" ? "completed" : "failed",
        outcome,
        errorMessage: res.errorMessage,
        startedAt: startedIso,
        endedAt: new Date(this.nowFn()).toISOString(),
      });

      // Re-read authoritative row so deleted or externally paused tasks are NEVER resurrected!
      const latest = this.db.getScheduledTask(task.id);
      if (latest) {
        this.db.upsertScheduledTask({
          ...latest,
          lastRunAt: startedIso,
          nextRunAt: nextRunIso,
          lastOutcome: outcome,
          enabled: res.outcome === "approval_required" || oneShot ? false : latest.enabled,
        });
      }

      return { taskId: task.id, outcome };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.db.recordScheduleRun({
        id: runRecordId,
        taskId: task.id,
        status: "failed",
        outcome: "failed",
        errorMessage: errMsg,
        startedAt: startedIso,
        endedAt: new Date(this.nowFn()).toISOString(),
      });
      throw err;
    } finally {
      this.runningIds.delete(task.id);
      this.db.releaseScheduleLease(task.id, this.ownerId);
    }
  }
}
