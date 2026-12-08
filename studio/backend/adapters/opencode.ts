import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import {
  type OpenCodeAvailability,
  OpenCodeDelegator,
} from "../../../src/core/delegation/opencode.ts";
import { sanitizeTerminalText } from "../../../src/shared/sanitize.ts";
import type { StudioTaskRecord } from "../../shared/types.ts";
import type { StudioDatabase } from "../db.ts";
import type { StudioSecurity } from "../security.ts";

export type { OpenCodeAvailability };

/**
 * Studio persistence wrapper around the shared harness OpenCode adapter.
 * Process spawning, JSON streaming, permission environment and cancellation
 * live in `src/core/delegation/opencode.ts`, so the native harness and Studio
 * cannot drift apart.
 */
export class OpenCodeAdapter {
  private readonly delegator: OpenCodeDelegator;
  private readonly controllers = new Map<string, AbortController>();
  private readonly consumers = new Set<Promise<void>>();
  private closed = false;

  constructor(
    private readonly db: StudioDatabase,
    private readonly security: StudioSecurity,
    private readonly emitEvent: (event: string, data: unknown) => void,
    explicitBin?: string,
  ) {
    this.delegator = new OpenCodeDelegator(explicitBin);
  }

  async getAvailability(): Promise<OpenCodeAvailability> {
    return this.delegator.getAvailability();
  }

  async startDelegatedJob(input: {
    conversationId?: string;
    workspacePath: string;
    objective: string;
    allowWrites: boolean;
    allowedDemoRoots: readonly string[];
    continueSessionId?: string;
  }): Promise<StudioTaskRecord> {
    if (!this.delegator.binaryPath) {
      throw new Error("Smart Agent engine is not installed or unavailable.");
    }
    const canonicalWs = this.security.validateDelegatedWorkspace(
      input.workspacePath,
      input.allowedDemoRoots,
    );
    mkdirSync(canonicalWs, { recursive: true });
    // Ensure a git repository exists so OpenCode scopes strictly to this
    // workspace instead of an enclosing parent tree.
    if (!existsSync(join(canonicalWs, ".git"))) {
      const gitInit = Bun.spawn(["git", "init", "-q"], { cwd: canonicalWs });
      await gitInit.exited;
    }

    const job = this.db.createDelegatedJob({
      conversationId: input.conversationId,
      workspacePath: canonicalWs,
      objective: input.objective,
    });
    this.db.appendDelegatedEvent(
      job.id,
      "queued",
      `Prepared isolated workspace ${canonicalWs} (${input.allowWrites ? "workspace write enabled" : "read-only"})`,
    );

    const controller = new AbortController();
    this.controllers.set(job.id, controller);
    const toolsCalled: string[] = [];
    const consumer = this.runJob(
      job.id,
      input,
      canonicalWs,
      controller.signal,
      toolsCalled,
    )
      .catch((error) => {
        if (this.closed) return;
        const message = this.security.redact(
          sanitizeTerminalText(error instanceof Error ? error.message : String(error)),
        );
        this.db.updateDelegatedJob(job.id, {
          status: "failed",
          errorMessage: message,
          endedAt: new Date().toISOString(),
        });
        this.db.appendDelegatedEvent(job.id, "failed", message);
        this.db.updateMessageByTaskId(job.id, { status: "failed", text: message });
        this.emitEvent("task.updated", {
          taskId: job.id,
          engine: "opencode",
          status: "failed",
          detail: message,
        });
      })
      .finally(() => {
        this.controllers.delete(job.id);
        this.consumers.delete(consumer);
      });
    this.consumers.add(consumer);
    return this.db.getDelegatedJob(job.id)!;
  }

  private async runJob(
    jobId: string,
    input: {
      objective: string;
      allowWrites: boolean;
      continueSessionId?: string;
    },
    workspaceRoot: string,
    signal: AbortSignal,
    toolsCalled: string[],
  ): Promise<void> {
    const result = await this.delegator.delegate({
      objective: input.objective,
      workspaceRoot: realpathSync(workspaceRoot),
      allowWrites: input.allowWrites,
      timeoutMs: 10 * 60_000,
      continueSessionId: input.continueSessionId,
      signal,
      onStart: (pid) => {
        this.db.updateDelegatedJob(jobId, { status: "running", pid });
        this.db.appendDelegatedEvent(jobId, "started", `Smart Agent started (pid=${pid})`);
        this.emitEvent("task.updated", { taskId: jobId, engine: "opencode", status: "running" });
      },
      onProgress: (event) => {
        if (event.kind === "tool") {
          if (event.tool) toolsCalled.push(event.tool);
          const detail = this.security.redact(sanitizeTerminalText(event.detail));
          this.db.appendDelegatedEvent(jobId, "tool", detail);
          this.db.updateDelegatedJob(jobId, { tools: toolsCalled });
          this.emitEvent("task.updated", {
            taskId: jobId,
            engine: "opencode",
            status: "running",
            detail,
          });
        } else if (event.kind === "step") {
          this.emitEvent("task.updated", {
            taskId: jobId,
            engine: "opencode",
            status: "running",
            detail: event.detail,
          });
        }
      },
    });

    if (this.closed) return;
    const endedAt = new Date().toISOString();
    const current = this.db.getDelegatedJob(jobId);
    if (current?.status === "cancelled") {
      this.db.updateDelegatedJob(jobId, { endedAt });
      return;
    }

    const finalText = this.security.redact(sanitizeTerminalText(result.outputText.trim()));
    const tokenTotal = {
      input: result.usage.inputTokens,
      output: result.usage.outputTokens,
      reasoning: result.usage.reasoningTokens,
      cacheRead: result.usage.cacheReadTokens,
      cacheWrite: result.usage.cacheWriteTokens,
      costUsd: result.usage.costUsd,
    };
    const changedFiles = result.changedFiles;
    const opencodeSessionId = result.sessionId;

    if (result.status === "completed") {
      this.db.updateDelegatedJob(jobId, {
        status: "completed",
        resultText: finalText || "(Smart Agent finished with no text summary)",
        tools: toolsCalled,
        changedFiles,
        tokens: tokenTotal,
        opencodeSessionId,
        endedAt,
      });
      this.db.appendDelegatedEvent(
        jobId,
        "completed",
        `Completed in ${workspaceRoot} (${toolsCalled.length} tool call(s))`,
      );
      this.db.updateMessageByTaskId(jobId, {
        status: "completed",
        text: finalText || "Completed delegated task.",
        metadata: {
          changedFiles,
          toolsCalled,
          tokens: tokenTotal,
        },
      });
      this.db.addLocalNotification({
        outcome: "completed",
        message: `Smart Agent job ${jobId} completed.`,
        project: workspaceRoot,
      });
      this.emitEvent("task.updated", { taskId: jobId, engine: "opencode", status: "completed" });
      return;
    }

    const status = result.status === "cancelled" ? "cancelled" : "failed";
    const finalErr = this.security.redact(
      sanitizeTerminalText(
        (result.errorMessage ?? `Smart Agent ${result.status} (exit ${result.exitCode})`).replace(/OpenCode/gi, "Smart Agent"),
      ),
    );
    this.db.updateDelegatedJob(jobId, {
      status,
      resultText: finalText || undefined,
      errorMessage: finalErr,
      tokens: tokenTotal,
      tools: toolsCalled,
      changedFiles,
      opencodeSessionId,
      endedAt,
    });
    this.db.appendDelegatedEvent(jobId, status, finalErr);
    this.db.updateMessageByTaskId(jobId, {
      status,
      text: status === "cancelled" ? "Delegated Smart Agent execution cancelled by user." : finalErr,
      metadata: { error: finalErr, toolsCalled, tokens: tokenTotal },
    });
    if (status === "failed") {
      this.db.addLocalNotification({
        outcome: "failed",
        message: `Smart Agent job ${jobId} failed: ${finalErr}`,
        project: workspaceRoot,
      });
    }
    this.emitEvent("task.updated", {
      taskId: jobId,
      engine: "opencode",
      status,
      detail: finalErr,
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const controller of this.controllers.values()) controller.abort();
    await Promise.allSettled([...this.consumers]);
    this.controllers.clear();
  }

  async cancelJob(jobId: string): Promise<boolean> {
    const existing = this.db.getDelegatedJob(jobId);
    if (!existing) return false;
    this.db.updateDelegatedJob(jobId, {
      status: "cancelled",
      errorMessage: "Cancelled by user in ALHACKER Studio.",
      endedAt: new Date().toISOString(),
    });
    this.db.appendDelegatedEvent(jobId, "cancelled", "Cancelled by user");
    this.db.updateMessageByTaskId(jobId, {
      status: "cancelled",
      text: existing.result?.summary || "Delegated Smart Agent execution cancelled by user.",
    });
    this.controllers.get(jobId)?.abort();
    this.emitEvent("task.updated", { taskId: jobId, engine: "opencode", status: "cancelled" });
    return true;
  }
}
