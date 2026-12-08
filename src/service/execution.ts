import { AutomationScheduler } from "../core/scheduler/automations.ts";
import { parseNaturalAutomation } from "../core/scheduler/automation-spec.ts";
import { createHash, randomBytes } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import type { z } from "zod";
import type { HarnessRuntime, SubmitTaskOptions } from "../core/runtime.ts";
import { createDiscoverToolsTool } from "../core/tools/builtin/discover-tools.ts";
import { createShellTool } from "../core/tools/builtin/shell.ts";
import type { ApprovalHandler } from "../core/permissions/types.ts";
import { ExternalTaskStore, type ExternalTask } from "../core/tasks/store.ts";
import { ExternalTaskWorker } from "../core/tasks/worker.ts";
import { HarnessError } from "../shared/errors.ts";
import { redactSecrets } from "../shared/sanitize.ts";
import { type projectInput, taskTools } from "./protocol.ts";

export const LOCAL_OWNER = "@operator";

type Project = {
  id: string;
  name: string;
  root: string;
  profile: NonNullable<SubmitTaskOptions["profile"]>;
  mode: NonNullable<SubmitTaskOptions["mode"]>;
  provider: string | null;
  model: string | null;
};
type Approval = { id: string; task_id: string; request_json: string; decision: string | null };
type Tool = keyof typeof taskTools;

function contains(root: string, file: string): boolean {
  const path = relative(root, file);
  return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`));
}

function hash(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

const managedTools = new Set([
  "echo",
  "ls",
  "glob",
  "read",
  "grep",
  "write",
  "edit",
  "apply_patch",
  "todo",
  "read_artifact",
  "mkdir",
  "copy",
  "move",
  "metadata",
  "doc_inspect",
  "doc_create",
  "datetime",
]);

export class ExecutionService {
  private readonly store: ExternalTaskStore;
  private readonly worker: ExternalTaskWorker;
  private readonly automations: AutomationScheduler;
  private readonly approvals = new Map<string, (allow: boolean) => void>();
  private readonly requestRates = new Map<string, { since: number; count: number }>();
  private readonly db;

  constructor(
    private readonly runtime: HarnessRuntime,
    private readonly dataDir: string,
  ) {
    this.db = runtime.db.db;
    this.store = new ExternalTaskStore(runtime.db);
    for (const tool of runtime.tools.list()) {
      if (!managedTools.has(tool.name)) runtime.tools.unregister(tool.name);
    }
    runtime.tools.register(createDiscoverToolsTool(runtime.tools));
    if (runtime.config.sandbox.mode === "bwrap") {
      runtime.tools.register(createShellTool(() => ({ mode: "bwrap", allowNetwork: false })));
    }
    this.worker = new ExternalTaskWorker(
      runtime,
      this.store,
      async (task) => this.authorized(task),
      1,
      (task) => this.approvalHandler(task),
    );
    this.db
      .transaction(() => {
        this.store.interruptAbandoned();
        this.db.run(
          "UPDATE service_approvals SET decision = 'interrupted', resolved_at = ? WHERE decision IS NULL",
          [new Date().toISOString()],
        );
      })
      .immediate();
    this.automations = new AutomationScheduler(runtime.db, {
      workspace: (owner, project) => {
        const entry = this.projects(owner).find((item) => item.id === project);
        try {
          if (
            entry &&
            realpathSync(entry.root) === entry.root &&
            statSync(entry.root).isDirectory()
          )
            return entry.root;
        } catch {
          // A removed or replaced workspace no longer authorizes automation runs.
        }
        return undefined;
      },
      enqueue: (request) =>
        this.submit(
          request.owner,
          this.project(request.owner, request.project),
          request.objective,
          request.requestKey,
          request.sessionId,
        ),
      cancel: (owner, task) => this.worker.cancel(owner, task),
      clean: (text) => redactSecrets(text, runtime.credentials.getKnownSecrets()),
      remember: (owner, project, title, content) =>
        runtime.memory.save({
          scope: "project",
          workspaceRoot: `service-memory:${owner}:${project}`,
          title,
          content,
          knownSecrets: runtime.credentials.getKnownSecrets(),
        }),
    });
    this.worker.wake();
  }

  close(): Promise<void> {
    return this.worker.stopAndWait();
  }

  identify(secret: string | null): string | undefined {
    if (!secret || !/^[a-f0-9]{64}$/.test(secret)) return undefined;
    return this.db
      .query<{ id: string }, [string]>("SELECT id FROM service_clients WHERE credential_hash = ?")
      .get(hash(secret))?.id;
  }

  createClient(id: string): { client: string; token: string } {
    const token = randomBytes(32).toString("hex");
    this.db.run("INSERT INTO service_clients (id, credential_hash) VALUES (?, ?)", [
      id,
      hash(token),
    ]);
    this.audit(LOCAL_OWNER, "create_client", true);
    return { client: id, token };
  }

  rotateClient(id: string): { client: string; token: string } {
    const token = randomBytes(32).toString("hex");
    const updated = this.db.run("UPDATE service_clients SET credential_hash = ? WHERE id = ?", [
      hash(token),
      id,
    ]);
    if (!updated.changes) throw new HarnessError("NOT_FOUND", "Client not found");
    this.audit(LOCAL_OWNER, "rotate_client", true);
    return { client: id, token };
  }

  grant(
    client: string,
    name: string,
    allow: boolean,
  ): { client: string; project: string; granted: boolean } {
    const project = this.project(LOCAL_OWNER, name);
    if (allow)
      this.db.run("INSERT OR IGNORE INTO service_grants (client_id, project_id) VALUES (?, ?)", [
        client,
        project.id,
      ]);
    else {
      this.db.run("DELETE FROM service_grants WHERE client_id = ? AND project_id = ?", [
        client,
        project.id,
      ]);
      const pending = this.db
        .query<{ id: string }, [string, string]>(`SELECT id FROM external_tasks
        WHERE owner = ? AND workspace_root = ? AND status IN ('queued', 'running', 'waiting_approval')`)
        .all(client, project.root);
      for (const task of pending) this.worker.cancel(client, task.id);
    }
    this.audit(LOCAL_OWNER, allow ? "grant" : "revoke", true);
    return { client, project: project.id, granted: allow };
  }

  addProject(input: z.output<typeof projectInput>): Project {
    const root = realpathSync(input.path);
    const stat = statSync(root);
    if (!stat.isDirectory() || contains(root, this.dataDir) || contains(this.dataDir, root)) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        "Project must be a directory outside the harness data directory",
      );
    }
    const names = [input.id, ...input.aliases];
    if (new Set(names).size !== names.length)
      throw new HarnessError("CONFLICT", "Duplicate project identifiers");
    if (input.provider && !this.runtime.providers.has(input.provider))
      throw new HarnessError("NOT_FOUND", "Provider is not configured");
    this.db
      .transaction(() => {
        if (
          names.some((name) =>
            this.db
              .query(
                "SELECT 1 FROM service_projects WHERE id = ? UNION ALL SELECT 1 FROM service_project_aliases WHERE alias = ?",
              )
              .get(name, name),
          )
        ) {
          throw new HarnessError("CONFLICT", "Project identifier already exists");
        }
        this.db.run("INSERT INTO service_projects VALUES (?, ?, ?, ?, ?, ?, ?)", [
          input.id,
          input.name,
          root,
          input.profile,
          input.mode,
          input.provider ?? null,
          input.model ?? null,
        ]);
        for (const alias of input.aliases)
          this.db.run("INSERT INTO service_project_aliases VALUES (?, ?)", [alias, input.id]);
      })
      .immediate();
    this.audit(LOCAL_OWNER, "add_project", true);
    return {
      id: input.id,
      name: input.name,
      root,
      profile: input.profile,
      mode: input.mode,
      provider: input.provider ?? null,
      model: input.model ?? null,
    };
  }

  /**
   * Idempotent project registration for the local unified agent. A workspace
   * root has one project record; requesting a new profile/mode updates it and
   * adds the requested id as an alias so callers can keep using their id.
   */
  ensureProject(input: z.output<typeof projectInput>): Project {
    const root = realpathSync(input.path);
    const stat = statSync(root);
    if (!stat.isDirectory() || contains(root, this.dataDir) || contains(this.dataDir, root)) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        "Project must be a directory outside the harness data directory",
      );
    }
    if (input.provider && !this.runtime.providers.has(input.provider))
      throw new HarnessError("NOT_FOUND", "Provider is not configured");
    const existing = this.db
      .query<Project, [string]>("SELECT * FROM service_projects WHERE root = ?")
      .get(root);
    if (!existing) {
      return this.addProject(input);
    }
    this.db
      .transaction(() => {
        this.db.run(
          "UPDATE service_projects SET name = ?, profile = ?, mode = ?, provider = ?, model = ? WHERE id = ?",
          [
            input.name,
            input.profile,
            input.mode,
            input.provider ?? null,
            input.model ?? null,
            existing.id,
          ],
        );
        if (input.id !== existing.id) {
          const aliasExists = this.db
            .query("SELECT 1 FROM service_project_aliases WHERE alias = ?")
            .get(input.id);
          if (!aliasExists) {
            this.db.run("INSERT INTO service_project_aliases VALUES (?, ?)", [
              input.id,
              existing.id,
            ]);
          }
        }
      })
      .immediate();
    this.audit(LOCAL_OWNER, "ensure_project", true);
    return {
      id: existing.id,
      name: input.name,
      root,
      profile: input.profile,
      mode: input.mode,
      provider: input.provider ?? null,
      model: input.model ?? null,
    };
  }

  private projects(owner: string): Project[] {
    if (owner === LOCAL_OWNER)
      return this.db.query<Project, []>("SELECT * FROM service_projects ORDER BY id").all();
    return this.db
      .query<Project, [string]>(`SELECT p.* FROM service_projects p
      JOIN service_grants g ON p.id = g.project_id WHERE g.client_id = ? ORDER BY p.id`)
      .all(owner);
  }

  private project(owner: string, id: string | undefined): Project {
    const list = this.projects(owner);
    const alias = id
      ? this.db
          .query<{ project_id: string }, [string]>(
            "SELECT project_id FROM service_project_aliases WHERE alias = ?",
          )
          .get(id)?.project_id
      : undefined;
    const project = id
      ? list.find((p) => p.id === (alias ?? id))
      : list.length === 1
        ? list[0]
        : undefined;
    if (!project) throw new HarnessError("NOT_FOUND", "Select an authorized project");
    return project;
  }

  private authorized(task: ExternalTask): boolean {
    const session = this.db
      .query<{ owner: string; project_id: string }, [string]>(
        "SELECT owner, project_id FROM service_sessions WHERE session_id = ?",
      )
      .get(task.session_id);
    if (!session || session.owner !== task.owner) return false;
    const project = this.projects(task.owner).find((p) => p.id === session.project_id);
    return (
      !!project &&
      project.root === task.workspace_root &&
      project.mode === task.mode &&
      project.profile === task.profile &&
      realpathSync(project.root) === project.root
    );
  }

  private owned(owner: string, id: string): ExternalTask {
    const task = this.store.get(owner, id);
    if (!task || !this.projects(owner).some((p) => p.root === task.workspace_root)) {
      throw new HarnessError("NOT_FOUND", "Task not found");
    }
    return task;
  }

  private submit(
    owner: string,
    project: Project,
    objective: string,
    requestKey?: string,
    sessionId?: string,
    continuedFrom?: string,
  ) {
    const clean = redactSecrets(objective, this.runtime.credentials.getKnownSecrets());
    const task = this.db
      .transaction(() => {
        if (requestKey) {
          const prior = this.db
            .query<ExternalTask, [string, string]>(
              "SELECT * FROM external_tasks WHERE owner = ? AND request_key = ?",
            )
            .get(owner, requestKey);
          if (prior) {
            if (
              prior.objective !== clean ||
              prior.workspace_root !== project.root ||
              prior.continued_from !== (continuedFrom ?? null) ||
              (sessionId && sessionId !== prior.session_id)
            ) {
              throw new HarnessError("CONFLICT", "Request key already identifies different work");
            }
            return prior;
          }
        }
        const pending = this.db
          .query<{ count: number }, [string]>(
            "SELECT count(*) AS count FROM external_tasks WHERE owner = ? AND status IN ('queued','running','waiting_approval')",
          )
          .get(owner);
        if ((pending?.count ?? 0) >= 16)
          throw new HarnessError("CONFLICT", "Too many outstanding tasks");
        if (realpathSync(project.root) !== project.root)
          throw new HarnessError("PERMISSION_DENIED", "Registered workspace changed");
        if (!sessionId) {
          sessionId = this.runtime.createSession({
            title: clean.slice(0, 80),
            workspaceRoot: project.root,
            profile: project.profile,
            mode: project.mode,
            providerId: project.provider ?? undefined,
            modelId: project.model ?? undefined,
          }).id;
          this.db.run("INSERT INTO service_sessions VALUES (?, ?, ?)", [
            sessionId,
            owner,
            project.id,
          ]);
        }
        return this.store.submit(owner, clean, sessionId, requestKey, continuedFrom);
      })
      .immediate();
    this.worker.wake();
    return {
      taskId: task.id,
      status: task.status,
      project: project.id,
      sessionId: task.session_id,
    };
  }

  tickAutomations(): void {
    this.automations.tick();
  }

  /** Reflect completed external-task outcomes back into schedule history. */
  refreshScheduleRuns(): void {
    const done = this.db
      .query<
        { id: string; status: string; error: string | null; updated_at: string },
        []
      >(`SELECT t.id, t.status, t.error, t.updated_at FROM external_tasks t
         JOIN schedule_runs r ON r.id = t.id
         WHERE r.status = 'queued'
           AND t.status NOT IN ('queued', 'running', 'waiting_approval')
         LIMIT 200`)
      .all();
    if (done.length === 0) return;
    this.db
      .transaction(() => {
        for (const task of done) {
          this.db.run(
            "UPDATE schedule_runs SET status = ?, outcome = ?, error_message = ?, ended_at = ? WHERE id = ? AND status = 'queued'",
            [task.status, task.status, task.error, task.updated_at, task.id],
          );
          const run = this.db
            .query<{ task_id: string }, [string]>("SELECT task_id FROM schedule_runs WHERE id = ?")
            .get(task.id);
          if (run) {
            this.db.run("UPDATE scheduled_tasks SET last_outcome = ? WHERE id = ?", [
              task.status,
              run.task_id,
            ]);
          }
        }
      })
      .immediate();
  }

  triggerWebhook(id: string, token: string, key: string) {
    const response = this.automations.fireWebhook(id, token, key);
    this.audit("webhook", "automation_trigger", true);
    return response;
  }

  queueSchedules(): void {
    this.runtime.scheduler.queueDue((task) => {
      const project = this.projects(LOCAL_OWNER).find(
        (project) =>
          project.root === task.workspaceRoot &&
          project.mode === task.mode &&
          project.profile === task.profile,
      );
      if (!project) return undefined;
      const key = `schedule:${task.id}:${task.nextRunAt}`;
      return this.submit(LOCAL_OWNER, project, task.prompt, key);
    });
  }

  private view(task: ExternalTask) {
    const requests = task.run_id
      ? this.db
          .query<{ steps: number; tokens: number }, [string]>(
            "SELECT count(DISTINCT step) AS steps, coalesce(sum(total_tokens), 0) AS tokens FROM model_requests WHERE run_id = ?",
          )
          .get(task.run_id)
      : null;
    const completedTools = task.run_id
      ? this.db
          .query<{ count: number }, [string]>(
            "SELECT count(*) AS count FROM tool_calls WHERE run_id = ? AND status = 'completed'",
          )
          .get(task.run_id)?.count
      : undefined;
    return {
      taskId: task.id,
      status: task.status,
      currentActivity: task.activity,
      sessionId: task.session_id,
      completedModelSteps: requests?.steps ?? 0,
      completedTools: completedTools ?? 0,
      tokensUsed: requests?.tokens ?? 0,
      updatedAt: task.updated_at,
      ...(task.error ? { error: task.error } : {}),
    };
  }

  private partialResult(task: ExternalTask) {
    if (!task.run_id) return null;
    const run = this.runtime.db.getRun(task.run_id);
    if (!run) return null;
    const tools = this.db
      .query<{ changed_files_json: string }, [string]>(`SELECT changed_files_json
      FROM tool_results JOIN tool_calls ON tool_results.tool_call_id = tool_calls.id
      WHERE tool_calls.run_id = ? AND changed_files_json IS NOT NULL`)
      .all(task.run_id);
    const changes = new Set(
      tools.flatMap((tool) => JSON.parse(tool.changed_files_json) as string[]),
    );
    return { outcome: run.outcome, summary: run.summary, changedFiles: [...changes] };
  }

  pending(owner?: string) {
    const rows = this.db
      .query<
        Approval & { owner: string; workspace_root: string },
        []
      >(`SELECT a.*, t.owner, t.workspace_root
      FROM service_approvals a JOIN external_tasks t ON a.task_id = t.id
      WHERE a.decision IS NULL ORDER BY a.id`)
      .all();
    const roots =
      owner === undefined ? undefined : new Set(this.projects(owner).map((p) => p.root));
    return rows
      .filter((r) => owner === undefined || (r.owner === owner && roots?.has(r.workspace_root)))
      .map((r) => ({ taskId: r.task_id, ...JSON.parse(r.request_json) }));
  }

  decide(id: string, allow: boolean) {
    const resolve = this.approvals.get(id);
    if (!resolve) throw new HarnessError("NOT_FOUND", "Approval is no longer active");
    resolve(allow);
    this.audit(LOCAL_OWNER, allow ? "allow" : "deny", true);
    const recorded = this.db
      .query<{ decision: string }, [string]>("SELECT decision FROM service_approvals WHERE id = ?")
      .get(id);
    return { approvalId: id, decision: recorded?.decision };
  }

  private approvalHandler(task: ExternalTask): ApprovalHandler {
    return (record, signal) =>
      new Promise((resolve, reject) => {
        const id = record.approvalId;
        this.db.run("INSERT INTO service_approvals VALUES (?, ?, ?, NULL, NULL)", [
          id,
          task.id,
          JSON.stringify(record),
        ]);
        const finish = (decision: "allow_once" | "deny" | "cancelled") => {
          this.db.run("UPDATE service_approvals SET decision = ?, resolved_at = ? WHERE id = ?", [
            decision,
            new Date().toISOString(),
            id,
          ]);
          this.approvals.delete(id);
          signal.removeEventListener("abort", abort);
          if (decision === "cancelled") reject(new HarnessError("CANCELLED", "Approval cancelled"));
          else resolve({ decision });
        };
        const abort = () => finish("cancelled");
        if (signal.aborted) return abort();
        signal.addEventListener("abort", abort, { once: true });
        this.approvals.set(id, (allow) => {
          let permitted = false;
          try {
            permitted = this.authorized(task);
          } catch {
            // Missing or replaced workspaces invalidate approvals.
          }
          finish(allow && permitted ? "allow_once" : "deny");
        });
      });
  }

  audit(principal: string, action: string, success: boolean): void {
    this.db.run(
      "INSERT INTO service_audit (principal, action, success, timestamp) VALUES (?, ?, ?, ?)",
      [principal, action, Number(success), new Date().toISOString()],
    );
  }

  invoke(owner: string, name: Tool, raw: unknown, selected?: string): Record<string, unknown> {
    const now = Date.now();
    const rate = this.requestRates.get(owner);
    if (owner !== LOCAL_OWNER) {
      if (!rate || now - rate.since >= 60_000)
        this.requestRates.set(owner, { since: now, count: 1 });
      else if (++rate.count > 240) throw new HarnessError("CONFLICT", "Client rate limit exceeded");
    }
    try {
      const result = this.dispatch(owner, name, raw, selected);
      this.audit(owner, name, true);
      return result;
    } catch (error) {
      this.audit(owner, name, false);
      throw error;
    }
  }

  private dispatch(
    owner: string,
    name: Tool,
    raw: unknown,
    selected?: string,
  ): Record<string, unknown> {
    switch (name) {
      case "automation_create": {
        const input = taskTools.automation_create.input.parse(raw);
        if (Boolean(input.definition) === Boolean(input.natural))
          throw new HarnessError("VALIDATION_ERROR", "Supply one automation definition");
        const spec =
          input.definition ?? (input.natural ? parseNaturalAutomation(input.natural) : undefined);
        if (!spec) throw new HarnessError("VALIDATION_ERROR", "Automation definition is required");
        return this.automations.create(
          owner,
          this.project(owner, spec.project ?? selected).id,
          spec,
        );
      }
      case "automation_manage": {
        const input = taskTools.automation_manage.input.parse(raw);
        if (input.action === "list") return this.automations.list(owner);
        if (input.action === "notifications")
          return this.automations.notifications(owner, input.markRead);
        if (!input.automationId)
          throw new HarnessError("VALIDATION_ERROR", "Automation ID is required");
        if (input.action === "show") return this.automations.show(owner, input.automationId);
        if (input.action === "history") return this.automations.history(owner, input.automationId);
        if (input.action === "edit")
          return this.automations.update(owner, {
            ...input.patch,
            automationId: input.automationId,
          });
        return this.automations.setState(owner, input.automationId, input.action);
      }
      case "automation_workflow": {
        const input = taskTools.automation_workflow.input.parse(raw);
        const project = this.project(owner, input.project ?? selected).id;
        if (input.action === "list") return this.automations.workflows(owner, project);
        if (!input.id || !input.steps)
          throw new HarnessError("VALIDATION_ERROR", "A workflow ID and steps are required");
        return this.automations.saveWorkflow(owner, project, input.id, input.steps);
      }
      case "automation_emit": {
        const input = taskTools.automation_emit.input.parse(raw);
        return this.automations.emit(
          owner,
          this.project(owner, input.project ?? selected).id,
          input.event,
          input.eventKey,
        );
      }
      case "list_projects":
        return {
          projects: this.projects(owner).map(({ id, name, profile, mode }) => ({
            id,
            name,
            profile,
            mode,
            aliases: this.db
              .query<{ alias: string }, [string]>(
                "SELECT alias FROM service_project_aliases WHERE project_id = ? ORDER BY alias",
              )
              .all(id)
              .map((row) => row.alias),
          })),
        };
      case "select_project":
        return {
          project: this.project(owner, taskTools.select_project.input.parse(raw).project).id,
        };
      case "get_system_info":
        return { platform: process.platform, architecture: process.arch, bun: Bun.version };
      case "submit_task": {
        const input = taskTools.submit_task.input.parse(raw);
        return this.submit(
          owner,
          this.project(owner, input.project ?? selected),
          input.objective,
          input.requestKey,
        );
      }
      case "continue_task": {
        const input = taskTools.continue_task.input.parse(raw);
        const prior = this.owned(owner, input.taskId);
        if (["queued", "running", "waiting_approval"].includes(prior.status))
          throw new HarnessError("CONFLICT", "Task is still active");
        const project = this.projects(owner).find((entry) => entry.root === prior.workspace_root);
        if (!project) throw new HarnessError("NOT_FOUND", "Project not found");
        const objective =
          prior.status === "interrupted"
            ? `The prior run was interrupted and may have made changes. Verify the workspace before acting.\n\n${input.objective}`
            : input.objective;
        return this.submit(owner, project, objective, input.requestKey, prior.session_id, prior.id);
      }
      case "get_task_status":
      case "get_task_result":
      case "cancel_task": {
        const task = this.owned(owner, taskTools[name].input.parse(raw).taskId);
        if (name === "cancel_task")
          return { taskId: task.id, cancellation: this.worker.cancel(owner, task.id) };
        if (name === "get_task_status") return this.view(task);
        const artifacts = task.run_id
          ? this.db
              .query("SELECT id, kind, bytes FROM artifacts WHERE run_id = ? ORDER BY created_at")
              .all(task.run_id)
          : [];
        return {
          ...this.view(task),
          artifacts,
          result: task.result_json ? JSON.parse(task.result_json) : this.partialResult(task),
        };
      }
      case "list_tasks": {
        const roots = new Set(this.projects(owner).map((p) => p.root));
        return {
          tasks: this.store
            .list(owner)
            .filter((task) => roots.has(task.workspace_root))
            .slice(0, 50)
            .map((task) => ({ ...this.view(task), objective: task.objective })),
        };
      }
      case "list_pending_approvals":
        return { approvals: this.pending(owner) };
      case "remember":
      case "recall": {
        const root = `service-memory:${owner}:${this.project(owner, selected).id}`;
        if (name === "recall") {
          const { query } = taskTools.recall.input.parse(raw);
          return {
            memories: this.runtime.memory.listAll({ scope: "project", workspaceRoot: root, query }),
          };
        }
        const input = taskTools.remember.input.parse(raw);
        const memory = this.runtime.memory.save({
          ...input,
          scope: "project",
          workspaceRoot: root,
          knownSecrets: this.runtime.credentials.getKnownSecrets(),
        });
        return { memoryId: memory.id };
      }
    }
  }
}
