import type { ApprovalHandler } from "../permissions/types.ts";
import { realpathSync } from "node:fs";
import { HarnessError } from "../../shared/errors.ts";
import type { HarnessRuntime } from "../runtime.ts";
import type { RunOutcomeKind, RuntimeEvent } from "../events/types.ts";
import type { ExternalTaskStore, ExternalTask, ExternalTaskStatus } from "./store.ts";

/** In-process worker. The hosting service must establish exclusive ownership before recovery. */
export class ExternalTaskWorker {
  private readonly active = new Map<string, { task: ExternalTask; cancelRequested: boolean }>();
  private readonly executions = new Set<Promise<void>>();
  private readonly retryAt = new Map<string, number>();
  private readonly retryCounts = new Map<string, number>();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(
    private readonly runtime: HarnessRuntime,
    private readonly store: ExternalTaskStore,
    private readonly authorize: (task: ExternalTask) => Promise<boolean>,
    private readonly concurrency = 1,
    private readonly approval?: (task: ExternalTask) => ApprovalHandler,
  ) {
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8)
      throw new Error("Invalid worker concurrency");
  }

  /** Schedule work after the submission response has had a chance to return. */
  wake(): void {
    if (this.stopped) return;
    setTimeout(() => this.pump(), 0);
  }

  cancel(owner: string, taskId: string): "requested" | "cancelled" | "not_found_or_inactive" {
    if (this.store.cancelQueued(owner, taskId)) return "cancelled";
    const entry = this.active.get(taskId);
    if (!entry || entry.task.owner !== owner) return "not_found_or_inactive";
    entry.cancelRequested = true;
    this.runtime.cancelTask(entry.task.session_id);
    return "requested";
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    for (const entry of this.active.values()) {
      entry.cancelRequested = true;
      this.runtime.cancelTask(entry.task.session_id);
    }
  }

  /** Wait for actual runtime termination before closing its database or releasing service ownership. */
  async stopAndWait(): Promise<void> {
    this.stop();
    await Promise.allSettled([...this.executions]);
  }

  private pump(): void {
    if (this.stopped) return;
    const now = Date.now();
    for (const [id, at] of this.retryAt.entries()) {
      if (at <= now) this.retryAt.delete(id);
    }
    const deferred = new Set(
      [...this.retryAt.entries()].filter(([, at]) => at > now).map(([id]) => id),
    );
    while (this.active.size < this.concurrency) {
      const task = this.store.claimNext(deferred);
      if (!task) break;
      const entry = { task, cancelRequested: false };
      this.active.set(task.id, entry);
      const execution = this.execute(entry).finally(() => {
        this.active.delete(task.id);
        this.wake();
      });
      this.executions.add(execution);
      void execution.then(
        () => this.executions.delete(execution),
        () => this.executions.delete(execution),
      );
    }

    if (deferred.size > 0) {
      if (this.retryTimer) clearTimeout(this.retryTimer);
      const nextAt = Math.min(...[...this.retryAt.values()]);
      this.retryTimer = setTimeout(() => this.wake(), Math.max(250, nextAt - Date.now()));
    }
  }

  private async execute(entry: { task: ExternalTask; cancelRequested: boolean }): Promise<void> {
    const { task } = entry;
    let unsubscribe = () => {};
    try {
      const allowed = await this.authorize(task);
      if (entry.cancelRequested) {
        this.store.finish(task.id, "cancelled", "Cancelled before execution", undefined);
        return;
      }
      if (!allowed) {
        this.store.finish(
          task.id,
          "failed",
          "Authorization denied",
          undefined,
          "Authorization denied",
        );
        return;
      }
      const session = this.runtime.resumeSession(task.session_id);
      if (
        realpathSync(session.workspaceRoot) !== task.workspace_root ||
        session.profile !== task.profile ||
        session.mode !== task.mode ||
        session.providerId !== task.provider_id ||
        session.modelId !== task.model_id
      ) {
        this.store.finish(
          task.id,
          "failed",
          "Session settings changed",
          undefined,
          "Session settings changed after submission",
        );
        return;
      }
      unsubscribe = this.runtime.subscribeToEvents(
        (event: RuntimeEvent) => {
          if (event.kind === "run.started")
            this.store.updateActive(task.id, "running", "Agent started", event.runId);
          else if (event.kind === "tool.started" && "toolName" in event.payload)
            this.store.updateActive(
              task.id,
              "running",
              `Executing ${event.payload.toolName}`,
              event.runId,
            );
          else if (event.kind === "tool.completed" && "toolName" in event.payload)
            this.store.updateActive(
              task.id,
              "running",
              `Finished ${event.payload.toolName}`,
              event.runId,
            );
          else if (event.kind === "approval.requested")
            this.store.updateActive(
              task.id,
              "waiting_approval",
              "Waiting for approval",
              event.runId,
            );
          else if (event.kind === "model.started")
            this.store.updateActive(task.id, "running", "Generating response", event.runId);
        },
        { sessionId: task.session_id },
      );
      const result = await this.runtime.submitTask({
        sessionId: task.session_id,
        prompt: task.objective,
        approvalHandler: this.approval?.(task),
      });
      const status: Record<RunOutcomeKind, ExternalTaskStatus> = {
        completed: "completed",
        partial_limit: "partially_completed",
        cancelled: "cancelled",
        approval_required: "waiting_approval",
        input_required: "paused",
        failed: "failed",
        interrupted: "interrupted",
      };
      // A headless approval-required outcome has already stopped; it is not an active approval.
      const outcome = result.outcome === "approval_required" ? "paused" : status[result.outcome];
      this.store.finish(task.id, outcome, result.summary, result, result.errorMessage);
      this.retryAt.delete(task.id);
      this.retryCounts.delete(task.id);
    } catch (error) {
      const workspaceBusy =
        error instanceof HarnessError &&
        error.code === "CONFLICT" &&
        /workspace|conflicting task/i.test(error.message);
      if (workspaceBusy) {
        const attempts = (this.retryCounts.get(task.id) ?? 0) + 1;
        if (attempts <= 60) {
          this.retryCounts.set(task.id, attempts);
          this.retryAt.set(task.id, Date.now() + 5000);
          this.store.defer(
            task.id,
            "Waiting for the workspace lock held by another local run",
            error.message,
          );
          return;
        }
        this.retryAt.delete(task.id);
        this.retryCounts.delete(task.id);
        this.store.finish(
          task.id,
          "failed",
          "Workspace remained busy with another local run",
          undefined,
          "Workspace remained busy with another local run",
        );
        return;
      }
      this.retryAt.delete(task.id);
      this.retryCounts.delete(task.id);
      this.store.finish(
        task.id,
        "failed",
        "Execution failed",
        undefined,
        "Execution failed; consult local runtime diagnostics",
      );
    } finally {
      unsubscribe();
    }
  }
}
