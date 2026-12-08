import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { lstatSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { Cron } from "croner";
import type { z } from "zod";
import type { HarnessDatabase } from "../../infrastructure/database/sqlite.ts";
import { HarnessError } from "../../shared/errors.ts";
import { isSensitiveTarget, resolveCanonicalTarget } from "../permissions/engine.ts";
import type { ExternalTaskStatus } from "../tasks/store.ts";
import {
  type automationDefinition,
  type AutomationTrigger,
  stepsInput,
  triggerInput,
  type updateDefinition,
} from "./automation-spec.ts";
import {
  computeNextRunIso,
  isOneShotSchedule,
  parseIntervalMs,
  validateTimezone,
} from "./scheduler.ts";

type Definition = z.output<typeof automationDefinition>;
type Update = z.output<typeof updateDefinition>;
type Automation = {
  id: string;
  owner: string;
  project: string;
  name: string;
  trigger_json: string;
  steps: string;
  state: "active" | "paused" | "cancelled" | "completed";
  next_check: number | null;
  observation: string | null;
  credential_hash: string | null;
  max_runs: number;
  notify: number;
  remember_result: number;
  revision: number;
};
type Run = {
  id: string;
  automation_id: string;
  occurrence: string;
  started_at: string;
  finished_at: string | null;
  state: string;
  steps: string;
  step: number;
  session_id: string | null;
  cancel_requested: number;
};
type Observation = { exists: boolean; size: number; fingerprint: string };
export interface AutomationHooks {
  workspace(owner: string, project: string): string | undefined;
  enqueue(input: {
    owner: string;
    project: string;
    objective: string;
    requestKey: string;
    sessionId?: string;
  }): { taskId: string; sessionId: string };
  cancel(owner: string, taskId: string): unknown;
  clean(text: string): string;
  remember?(owner: string, project: string, title: string, text: string): void;
}
const checkInterval = 2_000;
const live = new Set<ExternalTaskStatus>(["queued", "running", "waiting_approval"]);

function decodeTrigger(raw: string): AutomationTrigger {
  return triggerInput.parse(JSON.parse(raw));
}

function date(ms: number): string {
  return new Date(ms).toISOString();
}

function nextSchedule(
  trigger: Extract<AutomationTrigger, { kind: "schedule" }>,
  now: number,
): number {
  const { expression, timezone } = trigger;
  if (!validateTimezone(timezone))
    throw new HarnessError("VALIDATION_ERROR", "Use a valid IANA timezone");
  const interval = parseIntervalMs(expression);
  if (interval !== null && (interval < 60_000 || interval > 366 * 86_400_000)) {
    throw new HarnessError(
      "VALIDATION_ERROR",
      "Recurring intervals must be between one minute and 366 days",
    );
  }
  if (interval !== null || isOneShotSchedule(expression)) {
    if (
      isOneShotSchedule(expression) &&
      !/^once:(?:[1-9][0-9]{0,6}[smhd]|.*T.*(?:Z|[+-][0-9]{2}:[0-9]{2}))$/i.test(expression)
    ) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        "Use a positive duration or an ISO timestamp with offset",
      );
    }
    const when = Date.parse(computeNextRunIso(expression, now, timezone));
    if (!Number.isFinite(when)) throw new HarnessError("VALIDATION_ERROR", "Invalid schedule");
    return when;
  }
  try {
    const next = new Cron(expression, { mode: "5-part", timezone }).nextRun(new Date(now));
    if (next && next.getTime() > now) return next.getTime();
  } catch {
    // Croner errors can include invalid internal expressions. Report a stable input error.
  }
  throw new HarnessError(
    "VALIDATION_ERROR",
    "Invalid five-field cron expression or no future occurrence",
  );
}

function statPath(root: string, path: string): Observation {
  if (isAbsolute(path) || path.startsWith("~"))
    throw new HarnessError("VALIDATION_ERROR", "Use a path relative to the project");
  const target = resolveCanonicalTarget(path, root);
  if (!target.insideWorkspace || isSensitiveTarget(target.canonicalPath))
    throw new HarnessError("PERMISSION_DENIED", "Watch target is outside the project or sensitive");
  try {
    const raw = lstatSync(target.canonicalPath);
    if (!raw.isFile())
      throw new HarnessError("VALIDATION_ERROR", "Watch target must be a regular file");
    const stat = statSync(target.canonicalPath, { bigint: true });
    return {
      exists: true,
      size: Number(stat.size),
      fingerprint: `${stat.dev}:${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}`,
    };
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT")
      return { exists: false, size: 0, fingerprint: "" };
    throw error;
  }
}

function matches(
  trigger: Extract<AutomationTrigger, { kind: "file" | "condition" }>,
  before: Observation,
  after: Observation,
): boolean {
  if (trigger.kind === "condition") {
    const test = (value: Observation) =>
      trigger.state === "exists"
        ? value.exists
        : trigger.state === "missing"
          ? !value.exists
          : value.exists && value.size > 0;
    return !test(before) && test(after);
  }
  if (trigger.event === "created") return !before.exists && after.exists;
  if (trigger.event === "deleted") return before.exists && !after.exists;
  return before.exists && after.exists && before.fingerprint !== after.fingerprint;
}

function hash(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export class AutomationScheduler {
  private readonly db: HarnessDatabase["db"];

  constructor(
    database: HarnessDatabase,
    private readonly hooks: AutomationHooks,
    private readonly now = Date.now,
  ) {
    this.db = database.db;
  }

  private project(owner: string, project: string): string {
    const root = this.hooks.workspace(owner, project);
    if (!root) throw new HarnessError("NOT_FOUND", "Project is unavailable");
    return root;
  }

  private get(id: string): Automation | undefined {
    return (
      this.db.query<Automation, [string]>("SELECT * FROM automations WHERE id = ?").get(id) ??
      undefined
    );
  }

  private owned(owner: string, id: string): Automation {
    const auto = this.get(id);
    if (!auto || auto.owner !== owner || !this.hooks.workspace(owner, auto.project))
      throw new HarnessError("NOT_FOUND", "Automation not found");
    return auto;
  }

  private view(auto: Automation) {
    return {
      automationId: auto.id,
      project: auto.project,
      name: auto.name,
      state: auto.state,
      trigger: decodeTrigger(auto.trigger_json),
      steps: stepsInput.parse(JSON.parse(auto.steps)),
      nextCheckAt: auto.next_check === null ? null : date(auto.next_check),
      maxRuns: auto.max_runs,
      notify: Boolean(auto.notify),
      rememberResult: Boolean(auto.remember_result),
    };
  }

  private initial(trigger: AutomationTrigger, root: string): [number | null, string | null] {
    const now = this.now();
    if (trigger.kind === "schedule") return [nextSchedule(trigger, now), null];
    if (trigger.kind === "file" || trigger.kind === "condition") {
      return [now + checkInterval, JSON.stringify(statPath(root, trigger.path))];
    }
    return [null, null];
  }

  saveWorkflow(owner: string, project: string, id: string, steps: string[]) {
    this.project(owner, project);
    const cleaned = steps.map((step) => this.hooks.clean(step));
    this.db.run(
      "INSERT INTO automation_workflows VALUES (?, ?, ?, ?) ON CONFLICT(owner, project, id) DO UPDATE SET steps = excluded.steps",
      [owner, project, id, JSON.stringify(cleaned)],
    );
    return { id, project, steps: cleaned };
  }

  workflows(owner: string, project: string) {
    this.project(owner, project);
    return {
      workflows: this.db
        .query<{ id: string; steps: string }, [string, string]>(
          "SELECT id, steps FROM automation_workflows WHERE owner = ? AND project = ? ORDER BY id LIMIT 100",
        )
        .all(owner, project)
        .map((entry) => ({ id: entry.id, steps: stepsInput.parse(JSON.parse(entry.steps)) })),
    };
  }

  create(owner: string, project: string, spec: Definition) {
    const root = this.project(owner, project);
    if (Boolean(spec.steps) === Boolean(spec.workflow))
      throw new HarnessError("VALIDATION_ERROR", "Supply either steps or a named workflow");
    const source = spec.workflow
      ? this.db
          .query<{ steps: string }, [string, string, string]>(
            "SELECT steps FROM automation_workflows WHERE owner = ? AND project = ? AND id = ?",
          )
          .get(owner, project, spec.workflow)
      : undefined;
    const steps = spec.steps ?? (source ? stepsInput.parse(JSON.parse(source.steps)) : undefined);
    if (!steps) throw new HarnessError("NOT_FOUND", "Workflow not found");
    const count =
      this.db
        .query<{ count: number }, [string]>(
          "SELECT count(*) AS count FROM automations WHERE owner = ? AND state IN ('active', 'paused')",
        )
        .get(owner)?.count ?? 0;
    if (count >= 32) throw new HarnessError("CONFLICT", "Automation limit reached");
    const [next, observation] = this.initial(spec.trigger, root);
    if (spec.trigger.kind === "schedule" && next !== null && next <= this.now())
      throw new HarnessError("VALIDATION_ERROR", "Choose a future schedule");
    const id = `auto_${randomUUID()}`;
    const token = spec.trigger.kind === "webhook" ? randomBytes(32).toString("hex") : undefined;
    this.db.run(
      `INSERT INTO automations
      (id, owner, project, name, trigger_json, steps, state, next_check, observation, credential_hash, max_runs, notify, remember_result)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      [
        id,
        owner,
        project,
        this.hooks.clean(spec.name),
        JSON.stringify(spec.trigger),
        JSON.stringify(steps.map((step) => this.hooks.clean(step))),
        next,
        observation,
        token ? hash(token).toString("hex") : null,
        spec.maxRuns,
        Number(spec.notify),
        Number(spec.rememberResult),
      ],
    );
    return { ...this.view(this.owned(owner, id)), ...(token ? { webhookToken: token } : {}) };
  }

  show(owner: string, id: string) {
    return this.view(this.owned(owner, id));
  }
  list(owner: string) {
    return {
      automations: this.db
        .query<Automation, [string]>(
          "SELECT * FROM automations WHERE owner = ? ORDER BY rowid DESC LIMIT 100",
        )
        .all(owner)
        .filter((row) => this.hooks.workspace(owner, row.project))
        .map((row) => this.view(row)),
    };
  }

  update(owner: string, patch: Update) {
    const row = this.owned(owner, patch.automationId);
    if (row.state === "cancelled")
      throw new HarnessError("CONFLICT", "Cancelled automations cannot be edited");
    const trigger = patch.trigger ?? decodeTrigger(row.trigger_json);
    const [next, observation] = patch.trigger
      ? this.initial(trigger, this.project(owner, row.project))
      : [row.next_check, row.observation];
    if (patch.trigger && trigger.kind === "schedule" && next !== null && next <= this.now())
      throw new HarnessError("VALIDATION_ERROR", "Choose a future schedule");
    const token = patch.trigger?.kind === "webhook" ? randomBytes(32).toString("hex") : undefined;
    const credential = token
      ? hash(token).toString("hex")
      : trigger.kind === "webhook"
        ? row.credential_hash
        : null;
    this.db.run(
      `UPDATE automations SET name = ?, trigger_json = ?, steps = ?, next_check = ?, observation = ?, credential_hash = ?, max_runs = ?, notify = ?, remember_result = ?, revision = revision + ? WHERE id = ?`,
      [
        patch.name ? this.hooks.clean(patch.name) : row.name,
        JSON.stringify(trigger),
        patch.steps ? JSON.stringify(patch.steps.map((step) => this.hooks.clean(step))) : row.steps,
        next,
        observation,
        credential,
        patch.maxRuns ?? row.max_runs,
        Number(patch.notify ?? row.notify),
        Number(patch.rememberResult ?? row.remember_result),
        Number(Boolean(patch.trigger)),
        row.id,
      ],
    );
    return { ...this.show(owner, row.id), ...(token ? { webhookToken: token } : {}) };
  }

  setState(owner: string, id: string, action: "pause" | "resume" | "cancel") {
    const row = this.owned(owner, id);
    if (row.state === "cancelled") throw new HarnessError("CONFLICT", "Automation is cancelled");
    if (action === "resume") {
      if (row.state === "active") return this.view(row);
      const [next, observation] = this.initial(
        decodeTrigger(row.trigger_json),
        this.project(owner, row.project),
      );
      if (this.totalRuns(id) >= row.max_runs || (next !== null && next <= this.now()))
        throw new HarnessError(
          "CONFLICT",
          "Edit the schedule or increase the run limit before resuming",
        );
      this.db.run(
        "UPDATE automations SET state = 'active', next_check = ?, observation = ?, revision = revision + 1 WHERE id = ?",
        [next, observation, id],
      );
    } else if (action === "pause") {
      this.db.run("UPDATE automations SET state = 'paused' WHERE id = ?", [id]);
    } else {
      this.db
        .transaction(() => {
          this.db.run(
            "UPDATE automations SET state = 'cancelled', next_check = NULL, credential_hash = NULL WHERE id = ?",
            [id],
          );
          this.db.run(
            "UPDATE automation_runs SET cancel_requested = 1 WHERE automation_id = ? AND state = 'running'",
            [id],
          );
        })
        .immediate();
      this.tickRuns();
    }
    return this.show(owner, id);
  }

  history(owner: string, id: string) {
    this.owned(owner, id);
    return {
      runs: this.db
        .query<Run, [string]>(
          "SELECT * FROM automation_runs WHERE automation_id = ? ORDER BY rowid DESC LIMIT 50",
        )
        .all(id)
        .map(({ steps: _, ...run }) => ({
          ...run,
          tasks: this.db
            .query(
              "SELECT s.step, s.task_id AS taskId, t.status FROM automation_run_steps s JOIN external_tasks t ON t.id = s.task_id WHERE s.run_id = ? ORDER BY s.step",
            )
            .all(run.id),
        })),
    };
  }

  notifications(owner: string, markRead: boolean) {
    const entries = this.db
      .query<
        { runId: string; project: string },
        [string]
      >(`SELECT n.run_id AS runId, a.id AS automationId, a.project, a.name, n.outcome, n.created_at AS createdAt
      FROM automation_notifications n JOIN automation_runs r ON r.id = n.run_id JOIN automations a ON a.id = r.automation_id
      WHERE a.owner = ? AND n.read_at IS NULL ORDER BY n.created_at LIMIT 50`)
      .all(owner)
      .filter((entry) => this.hooks.workspace(owner, entry.project));
    if (markRead)
      this.db
        .transaction(() => {
          for (const entry of entries)
            this.db.run("UPDATE automation_notifications SET read_at = ? WHERE run_id = ?", [
              date(this.now()),
              entry.runId,
            ]);
        })
        .immediate();
    return { notifications: entries };
  }

  private totalRuns(id: string): number {
    return (
      this.db
        .query<{ count: number }, [string]>(
          "SELECT count(*) AS count FROM automation_runs WHERE automation_id = ?",
        )
        .get(id)?.count ?? 0
    );
  }

  private reserve(row: Automation, key: string) {
    const old = this.db
      .query<{ id: string }, [string, string]>(
        "SELECT id FROM automation_runs WHERE automation_id = ? AND occurrence = ?",
      )
      .get(row.id, key);
    if (old) return { runId: old.id, duplicate: true };
    if (row.state !== "active" || this.totalRuns(row.id) >= row.max_runs)
      throw new HarnessError("CONFLICT", "Automation is inactive or at its run limit");
    const pending = this.db
      .query("SELECT 1 FROM automation_runs WHERE automation_id = ? AND state = 'running'")
      .get(row.id);
    if (pending) throw new HarnessError("CONFLICT", "An automation run is still active");
    const id = `auto_run_${randomUUID()}`;
    this.db.run(
      "INSERT INTO automation_runs (id, automation_id, occurrence, started_at, state, steps) VALUES (?, ?, ?, ?, 'running', ?)",
      [id, row.id, key, date(this.now()), row.steps],
    );
    return { runId: id, duplicate: false };
  }

  private manualReserve(row: Automation, key: string) {
    return this.db.transaction(() => this.reserve(row, key)).immediate();
  }

  fireWebhook(id: string, token: string, eventKey: string) {
    const row = this.get(id);
    if (
      !row?.credential_hash ||
      !/^[a-f0-9]{64}$/.test(token) ||
      !timingSafeEqual(hash(token), Buffer.from(row.credential_hash, "hex")) ||
      !this.hooks.workspace(row.owner, row.project)
    ) {
      throw new HarnessError("PERMISSION_DENIED", "Webhook credential or grant is invalid");
    }
    return this.manualReserve(row, `webhook:${hash(eventKey).toString("hex")}`);
  }

  emit(owner: string, project: string, event: string, eventKey: string) {
    this.project(owner, project);
    const rows = this.db
      .query<Automation, [string, string]>(
        "SELECT * FROM automations WHERE owner = ? AND project = ? AND state = 'active' ORDER BY id",
      )
      .all(owner, project);
    const key = `application:${hash(`${event}:${eventKey}`).toString("hex")}`;
    const deliveries = [];
    for (const row of rows) {
      const trigger = decodeTrigger(row.trigger_json);
      if (trigger.kind !== "application" || trigger.event !== event) continue;
      try {
        deliveries.push({ automationId: row.id, ...this.manualReserve(row, key) });
      } catch (error) {
        if (!(error instanceof HarnessError) || error.code !== "CONFLICT") throw error;
        deliveries.push({ automationId: row.id, deferred: true });
      }
    }
    return { deliveries };
  }

  tick(): void {
    this.tickRuns();
    const now = this.now();
    const candidates = this.db
      .query<Automation, [number]>(
        "SELECT * FROM automations WHERE state = 'active' AND next_check <= ? ORDER BY next_check, id LIMIT 100",
      )
      .all(now);
    for (const row of candidates) {
      try {
        const root = this.project(row.owner, row.project);
        const trigger = decodeTrigger(row.trigger_json);
        const due = row.next_check;
        if (trigger.kind === "schedule" && due !== null) {
          const oneShot = isOneShotSchedule(trigger.expression);
          this.db
            .transaction(() => {
              try {
                this.reserve(row, `schedule:${row.revision}:${due}`);
              } catch (error) {
                if (!(error instanceof HarnessError) || error.code !== "CONFLICT" || oneShot)
                  throw error;
                // Coalesce overdue recurring occurrences and skip overlaps.
              }
              const interval = parseIntervalMs(trigger.expression);
              const next = oneShot
                ? null
                : interval === null
                  ? nextSchedule(trigger, now)
                  : due + (Math.floor((now - due) / interval) + 1) * interval;
              this.db.run("UPDATE automations SET next_check = ? WHERE id = ?", [next, row.id]);
            })
            .immediate();
        } else if (trigger.kind === "file" || trigger.kind === "condition") {
          const after = statPath(root, trigger.path);
          const before = JSON.parse(row.observation ?? JSON.stringify(after)) as Observation;
          this.db
            .transaction(() => {
              if (matches(trigger, before, after)) {
                try {
                  this.reserve(row, `watch:${row.revision}:${row.next_check}`);
                } catch (error) {
                  if (!(error instanceof HarnessError) || error.code !== "CONFLICT") throw error;
                }
              }
              this.db.run("UPDATE automations SET next_check = ?, observation = ? WHERE id = ?", [
                now + checkInterval,
                JSON.stringify(after),
                row.id,
              ]);
            })
            .immediate();
        }
      } catch {
        this.db.run("UPDATE automations SET state = 'paused' WHERE id = ?", [row.id]);
      }
    }
    this.tickRuns();
  }

  private finish(row: Automation, run: Run, outcome: string, summary?: string): void {
    this.db
      .transaction(() => {
        const now = date(this.now());
        this.db.run("UPDATE automation_runs SET state = ?, finished_at = ? WHERE id = ?", [
          outcome,
          now,
          run.id,
        ]);
        if (row.notify)
          this.db.run(
            "INSERT OR IGNORE INTO automation_notifications (run_id, created_at, outcome) VALUES (?, ?, ?)",
            [run.id, now, outcome],
          );
        const trigger = decodeTrigger(row.trigger_json);
        const oneShot = trigger.kind === "schedule" && isOneShotSchedule(trigger.expression);
        const state =
          outcome === "interrupted" || outcome === "authorization_revoked"
            ? "paused"
            : oneShot || this.totalRuns(row.id) >= row.max_runs
              ? "completed"
              : null;
        if (state)
          this.db.run("UPDATE automations SET state = ? WHERE id = ? AND state = 'active'", [
            state,
            row.id,
          ]);
        if (outcome === "completed" && row.remember_result && summary && this.hooks.remember) {
          try {
            this.hooks.remember(row.owner, row.project, row.name, summary);
          } catch {
            // Refused memory content does not change the already observed task outcome.
          }
        }
      })
      .immediate();
  }

  private tickRuns(): void {
    const runs = this.db
      .query<Run, []>(
        "SELECT * FROM automation_runs WHERE state = 'running' ORDER BY rowid LIMIT 100",
      )
      .all();
    for (const run of runs) {
      const row = this.get(run.automation_id);
      if (!row) continue;
      const task = this.db
        .query<
          { id: string; status: ExternalTaskStatus; result_json: string | null },
          [string, number]
        >(`SELECT t.id, t.status, t.result_json FROM automation_run_steps s
        JOIN external_tasks t ON t.id = s.task_id WHERE s.run_id = ? AND s.step = ?`)
        .get(run.id, run.step);
      const authorized = this.hooks.workspace(row.owner, row.project) !== undefined;
      if (run.cancel_requested || !authorized) {
        if (task && live.has(task.status)) {
          this.hooks.cancel(row.owner, task.id);
          continue;
        }
        this.finish(row, run, run.cancel_requested ? "cancelled" : "authorization_revoked");
        continue;
      }
      if (task && live.has(task.status)) continue;
      const steps = stepsInput.parse(JSON.parse(run.steps));
      if (task && task.status !== "completed") {
        this.finish(row, run, task.status);
        continue;
      }
      const index = task ? run.step + 1 : run.step;
      const objective = steps[index];
      if (!objective) {
        const result = task?.result_json
          ? (JSON.parse(task.result_json) as { summary?: string })
          : undefined;
        this.finish(row, run, "completed", result?.summary);
        continue;
      }
      try {
        this.db
          .transaction(() => {
            const next = this.hooks.enqueue({
              owner: row.owner,
              project: row.project,
              objective,
              requestKey: `automation:${run.id}:${index}`,
              sessionId: run.session_id ?? undefined,
            });
            this.db.run("INSERT INTO automation_run_steps VALUES (?, ?, ?)", [
              run.id,
              index,
              next.taskId,
            ]);
            this.db.run("UPDATE automation_runs SET step = ?, session_id = ? WHERE id = ?", [
              index,
              next.sessionId,
              run.id,
            ]);
          })
          .immediate();
      } catch (error) {
        if (error instanceof HarnessError && error.code === "CONFLICT") continue;
        this.finish(row, run, "failed");
      }
    }
  }
}
