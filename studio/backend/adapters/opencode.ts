import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { StudioTaskRecord } from "../../shared/types.ts";
import type { StudioDatabase } from "../db.ts";
import type { StudioSecurity } from "../security.ts";

export interface OpenCodeAvailability {
  available: boolean;
  binPath?: string;
  version?: string;
  error?: string;
}

export class OpenCodeAdapter {
  private readonly binPath: string | undefined;
  private readonly activeProcesses = new Map<string, ReturnType<typeof Bun.spawn>>();
  private readonly consumers = new Set<Promise<void>>();
  private closed = false;

  constructor(
    private readonly db: StudioDatabase,
    private readonly security: StudioSecurity,
    private readonly emitEvent: (event: string, data: unknown) => void,
    explicitBin?: string,
  ) {
    this.binPath = this.resolveBinary(explicitBin);
  }

  private resolveBinary(explicit?: string): string | undefined {
    const candidates = [
      explicit?.trim(),
      process.env.ALHACKER_OPENCODE_BIN?.trim(),
      Bun.which("opencode") ?? undefined,
      join(homedir(), ".opencode", "bin", "opencode"),
    ].filter((c): c is string => Boolean(c));

    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
    return undefined;
  }

  async getAvailability(): Promise<OpenCodeAvailability> {
    if (!this.binPath) {
      return {
        available: false,
        error: "OpenCode CLI not found on PATH or ~/.opencode/bin/opencode",
      };
    }
    try {
      const proc = Bun.spawn([this.binPath, "--version"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      if (code !== 0) {
        return {
          available: false,
          binPath: this.binPath,
          error: `opencode --version exited with code ${code}`,
        };
      }
      return {
        available: true,
        binPath: this.binPath,
        version: out.trim(),
      };
    } catch (err) {
      return {
        available: false,
        binPath: this.binPath,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private buildRestrictedEnv(workspaceRoot: string, allowWrites: boolean): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue;
      const upper = k.toUpperCase();
      if (
        upper.startsWith("ALHACKER_") ||
        upper.startsWith("STUDIO_") ||
        upper === "AWS_ACCESS_KEY_ID" ||
        upper === "AWS_SECRET_ACCESS_KEY"
      ) {
        continue;
      }
      env[k] = v;
    }
    env.PWD = workspaceRoot;
    // Enforce strict workspace directory boundaries on OpenCode itself.
    env.OPENCODE_PERMISSION = allowWrites
      ? JSON.stringify({ external_directory: "deny", doom_loop: "deny" })
      : JSON.stringify({
          edit: "deny",
          write: "deny",
          bash: "deny",
          external_directory: "deny",
          doom_loop: "deny",
        });
    return env;
  }

  async startDelegatedJob(input: {
    conversationId?: string;
    workspacePath: string;
    objective: string;
    allowWrites: boolean;
    allowedDemoRoots: readonly string[];
    continueSessionId?: string;
  }): Promise<StudioTaskRecord> {
    if (!this.binPath) {
      throw new Error("OpenCode specialist binary is not installed or unavailable.");
    }
    const canonicalWs = this.security.validateDelegatedWorkspace(
      input.workspacePath,
      input.allowedDemoRoots,
    );
    mkdirSync(canonicalWs, { recursive: true });
    // Ensure git repository exists so OpenCode scopes strictly to this workspace instead of any parent tree.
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

    const args = [
      this.binPath,
      "run",
      "--standalone",
      "--format",
      "json",
      ...(input.allowWrites ? ["--auto"] : []),
      ...(input.continueSessionId ? ["--session", input.continueSessionId] : []),
      input.objective,
    ];

    const proc = Bun.spawn(args, {
      cwd: realpathSync(canonicalWs),
      env: this.buildRestrictedEnv(canonicalWs, input.allowWrites),
      stdout: "pipe",
      stderr: "pipe",
    });

    this.activeProcesses.set(job.id, proc);
    this.db.updateDelegatedJob(job.id, { status: "running", pid: proc.pid });
    this.db.appendDelegatedEvent(job.id, "started", `OpenCode started (pid=${proc.pid})`);
    this.emitEvent("task.updated", { taskId: job.id, engine: "opencode", status: "running" });

    const consumer = this.consumeProcessOutput(job.id, proc, canonicalWs).finally(() => {
      this.consumers.delete(consumer);
    });
    this.consumers.add(consumer);

    return this.db.getDelegatedJob(job.id)!;
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const proc of this.activeProcesses.values()) {
      try {
        proc.kill("SIGTERM");
      } catch {
        // Ignore already-stopped process.
      }
    }
    await Promise.allSettled([...this.consumers]);
    this.activeProcesses.clear();
  }

  private async consumeProcessOutput(
    jobId: string,
    proc: ReturnType<typeof Bun.spawn>,
    workspacePath: string,
  ): Promise<void> {
    let textBuffer = "";
    const toolsCalled: string[] = [];
    const changedFiles = new Set<string>();
    const tokenTotal = {
      input: 0,
      output: 0,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
      costUsd: 0,
    };
    let ocSessionId: string | undefined;
    let errorMsg = "";

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (this.closed || !trimmed.startsWith("{")) return;
      try {
        const ev = JSON.parse(trimmed) as {
          type?: string;
          sessionID?: string;
          part?: Record<string, unknown>;
          error?: { message?: string };
        };
        if (ev.sessionID && !ocSessionId) {
          ocSessionId = ev.sessionID;
          this.db.updateDelegatedJob(jobId, { opencodeSessionId: ocSessionId });
        }
        const part = ev.part ?? {};
        if (ev.type === "text" && typeof part.text === "string") {
          textBuffer += part.text;
        } else if (ev.type === "tool_use" && typeof part.tool === "string") {
          toolsCalled.push(part.tool);
          const state = (part.state ?? {}) as { input?: Record<string, unknown>; status?: string };
          const rawPath = state.input?.path ?? state.input?.filePath;
          if ((part.tool === "write" || part.tool === "edit") && typeof rawPath === "string") {
            changedFiles.add(rawPath);
          }
          const detail = this.security.redact(
            `${part.tool} ${state.input ? JSON.stringify(state.input).slice(0, 140) : ""}`.trim(),
          );
          this.db.appendDelegatedEvent(jobId, "tool", detail);
          this.db.updateDelegatedJob(jobId, {
            tools: toolsCalled,
            changedFiles: [...changedFiles],
          });
          this.emitEvent("task.updated", {
            taskId: jobId,
            engine: "opencode",
            status: "running",
            detail,
          });
        } else if (ev.type === "step_finish") {
          const tok = (part.tokens ?? {}) as {
            input?: number;
            output?: number;
            reasoning?: number;
            cache?: { read?: number; write?: number };
          };
          tokenTotal.input += Number(tok.input ?? 0);
          tokenTotal.output += Number(tok.output ?? 0);
          tokenTotal.reasoning += Number(tok.reasoning ?? 0);
          tokenTotal.cacheRead += Number(tok.cache?.read ?? 0);
          tokenTotal.cacheWrite += Number(tok.cache?.write ?? 0);
          tokenTotal.costUsd += Number(part.cost ?? 0);
          this.db.updateDelegatedJob(jobId, { tokens: tokenTotal });
        } else if (ev.type === "error") {
          errorMsg = this.security.redact(
            String(ev.error?.message ?? JSON.stringify(ev.error ?? "OpenCode error")),
          );
        }
      } catch {
        // Ignore unparseable line.
      }
    };

    try {
      const stdoutPromise = (async () => {
        if (!proc.stdout || typeof proc.stdout === "number") return;
        const reader = proc.stdout.getReader();
        const decoder = new TextDecoder();
        let rem = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          rem += decoder.decode(value, { stream: true });
          const lines = rem.split("\n");
          rem = lines.pop() ?? "";
          for (const line of lines) handleLine(line);
        }
        if (rem.trim()) handleLine(rem);
      })();

      const stderrPromise =
        proc.stderr && typeof proc.stderr !== "number"
          ? new Response(proc.stderr).text()
          : Promise.resolve("");

      const [, stderrText, exitCode] = await Promise.all([
        stdoutPromise,
        stderrPromise,
        proc.exited,
      ]);
      if (this.closed) return;
      const current = this.db.getDelegatedJob(jobId);
      const wasCancelled = current?.status === "cancelled";
      const endedAt = new Date().toISOString();

      if (wasCancelled) {
        this.db.updateDelegatedJob(jobId, { endedAt });
        return;
      }

      const finalText = this.security.redact(textBuffer.trim());
      if (exitCode === 0) {
        this.db.updateDelegatedJob(jobId, {
          status: "completed",
          resultText: finalText || "(OpenCode finished with no text summary)",
          tools: toolsCalled,
          changedFiles: [...changedFiles],
          tokens: tokenTotal,
          endedAt,
        });
        this.db.appendDelegatedEvent(
          jobId,
          "completed",
          `Completed in ${workspacePath} (${toolsCalled.length} tool call(s))`,
        );
        this.db.updateMessageByTaskId(jobId, {
          status: "completed",
          text: finalText || "Completed delegated task.",
          metadata: {
            changedFiles: [...changedFiles],
            toolsCalled,
            tokens: tokenTotal,
          },
        });
        this.db.addLocalNotification({
          outcome: "completed",
          message: `OpenCode job ${jobId} completed.`,
          project: workspacePath,
        });
        this.emitEvent("task.updated", { taskId: jobId, engine: "opencode", status: "completed" });
      } else {
        const finalErr =
          errorMsg || this.security.redact(stderrText.trim()) || `OpenCode exited ${exitCode}`;
        this.db.updateDelegatedJob(jobId, {
          status: "failed",
          resultText: finalText || undefined,
          errorMessage: finalErr,
          tokens: tokenTotal,
          tools: toolsCalled,
          endedAt,
        });
        this.db.appendDelegatedEvent(jobId, "failed", finalErr);
        this.db.updateMessageByTaskId(jobId, {
          status: "failed",
          text: finalErr,
          metadata: { error: finalErr, toolsCalled, tokens: tokenTotal },
        });
        this.db.addLocalNotification({
          outcome: "failed",
          message: `OpenCode job ${jobId} failed: ${finalErr}`,
          project: workspacePath,
        });
        this.emitEvent("task.updated", { taskId: jobId, engine: "opencode", status: "failed" });
      }
    } finally {
      this.activeProcesses.delete(jobId);
    }
  }

  async cancelJob(jobId: string): Promise<boolean> {
    const existing = this.db.getDelegatedJob(jobId);
    if (!existing) return false;
    const proc = this.activeProcesses.get(jobId);
    this.db.updateDelegatedJob(jobId, {
      status: "cancelled",
      errorMessage: "Cancelled by user in ALHACKER Studio.",
      endedAt: new Date().toISOString(),
    });
    this.db.appendDelegatedEvent(jobId, "cancelled", "Cancelled by user");
    this.db.updateMessageByTaskId(jobId, {
      status: "cancelled",
      text: existing.result?.summary || "Delegated OpenCode execution cancelled by user.",
    });
    if (proc) {
      try {
        proc.kill("SIGTERM");
        setTimeout(() => {
          try {
            proc.kill("SIGKILL");
          } catch {
            // Already stopped.
          }
        }, 1500);
      } catch {
        // Ignore if exited.
      }
    }
    this.emitEvent("task.updated", { taskId: jobId, engine: "opencode", status: "cancelled" });
    return true;
  }
}
