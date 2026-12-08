import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

export interface OpenCodeAvailability {
  available: boolean;
  binPath?: string;
  version?: string;
  error?: string;
}

export type OpenCodeProgressKind =
  | "started"
  | "tool"
  | "step"
  | "completed"
  | "failed"
  | "cancelled";

export interface OpenCodeProgress {
  kind: OpenCodeProgressKind;
  taskId: string;
  detail: string;
  tool?: string;
  status: "running" | "completed" | "failed" | "cancelled";
}

export interface OpenCodeDelegationInput {
  objective: string;
  workspaceRoot: string;
  allowWrites: boolean;
  timeoutMs: number;
  model?: string;
  continueSessionId?: string;
  signal: AbortSignal;
  onProgress?: (event: OpenCodeProgress) => void;
  onStart?: (pid: number) => void;
}

export interface OpenCodeUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
}

export interface OpenCodeDelegationResult {
  taskId: string;
  engine: "opencode";
  sessionId?: string;
  status: "completed" | "failed" | "cancelled" | "timed_out";
  exitCode: number;
  durationMs: number;
  outputText: string;
  errorMessage?: string;
  tools: string[];
  changedFiles: string[];
  usage: OpenCodeUsage;
}

interface OpenCodeStreamEvent {
  type?: string;
  sessionID?: string;
  part?: Record<string, unknown>;
  error?: { message?: string };
}

function emptyUsage(): OpenCodeUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
  };
}

export function resolveOpenCodeBinary(explicit?: string): string | undefined {
  const candidates = [
    explicit?.trim(),
    process.env.ALHACKER_OPENCODE_BIN?.trim(),
    Bun.which("opencode") ?? undefined,
    join(homedir(), ".opencode", "bin", "opencode"),
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Framework-independent OpenCode CLI adapter. It owns one structured
 * subprocess at a time, streams actual JSON events, enforces workspace-scoped
 * OpenCode permissions, and supports cancellation/timeout without a browser or
 * Studio dependency.
 */
export class OpenCodeDelegator {
  private readonly binPath: string | undefined;

  constructor(explicitBin?: string) {
    this.binPath = resolveOpenCodeBinary(explicitBin);
  }

  get binaryPath(): string | undefined {
    return this.binPath;
  }

  async getAvailability(): Promise<OpenCodeAvailability> {
    if (!this.binPath) {
      return {
        available: false,
        error: "OpenCode CLI not found on PATH, ALHACKER_OPENCODE_BIN, or ~/.opencode/bin/opencode",
      };
    }
    try {
      const proc = Bun.spawn([this.binPath, "--version"], {
        stdout: "pipe",
        stderr: "pipe",
        env: this.buildEnv(process.cwd(), false),
      });
      const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      if (code !== 0) {
        return {
          available: false,
          binPath: this.binPath,
          error: `opencode --version exited with code ${code}`,
        };
      }
      return { available: true, binPath: this.binPath, version: out.trim() };
    } catch (error) {
      return {
        available: false,
        binPath: this.binPath,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private buildEnv(workspaceRoot: string, allowWrites: boolean): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value === undefined) continue;
      const upper = key.toUpperCase();
      if (
        upper.startsWith("ALHACKER_") ||
        upper.startsWith("STUDIO_") ||
        upper === "AWS_ACCESS_KEY_ID" ||
        upper === "AWS_SECRET_ACCESS_KEY"
      ) {
        continue;
      }
      env[key] = value;
    }
    env.PWD = workspaceRoot;
    env.ALHACKER_DELEGATED = "1";
    // Enforce the authorized workspace on OpenCode itself, independently of
    // the harness permission engine which does not apply inside OpenCode.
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

  async delegate(input: OpenCodeDelegationInput): Promise<OpenCodeDelegationResult> {
    const startedAt = Date.now();
    const taskId = `oc_${randomUUID().slice(0, 12)}`;
    const usage = emptyUsage();
    if (!this.binPath) {
      return {
        taskId,
        engine: "opencode",
        status: "failed",
        exitCode: 127,
        durationMs: 0,
        outputText: "",
        errorMessage: "OpenCode specialist binary is not installed or unavailable.",
        tools: [],
        changedFiles: [],
        usage,
      };
    }
    if (input.signal.aborted) {
      return {
        taskId,
        engine: "opencode",
        status: "cancelled",
        exitCode: 130,
        durationMs: 0,
        outputText: "",
        errorMessage: "Delegation cancelled before start",
        tools: [],
        changedFiles: [],
        usage,
      };
    }

    const args = [
      this.binPath,
      "run",
      "--standalone",
      "--archived",
      "--format",
      "json",
      ...(input.allowWrites ? ["--auto"] : []),
      ...(input.model ? ["--model", input.model] : []),
      ...(input.continueSessionId ? ["--session", input.continueSessionId] : []),
      input.objective,
    ];

    const proc = Bun.spawn(args, {
      cwd: input.workspaceRoot,
      env: this.buildEnv(input.workspaceRoot, input.allowWrites),
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      input.onStart?.(proc.pid);
    } catch {
      // PID reporting is observational.
    }

    let cancelled = false;
    let timedOut = false;
    let closed = false;
    const terminate = (reason: "cancel" | "timeout") => {
      if (closed) return;
      if (reason === "cancel") cancelled = true;
      else timedOut = true;
      try {
        proc.kill("SIGTERM");
      } catch {
        // Process may already be gone.
      }
      setTimeout(() => {
        if (closed) return;
        try {
          proc.kill("SIGKILL");
        } catch {
          // Already stopped.
        }
      }, 1500);
    };
    const onAbort = () => terminate("cancel");
    input.signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => terminate("timeout"), input.timeoutMs);

    const notify = (event: OpenCodeProgress) => {
      try {
        input.onProgress?.(event);
      } catch {
        // Progress reporting is observational; never break the specialist process.
      }
    };
    notify({
      kind: "started",
      taskId,
      status: "running",
      detail: `OpenCode specialist started (${input.allowWrites ? "workspace write" : "read-only"}) · ${input.workspaceRoot}`,
    });

    const tools: string[] = [];
    const changedFiles = new Set<string>();
    const relativeInWorkspace = (rawPath: string): string | undefined => {
      const absolute = isAbsolute(rawPath) ? rawPath : resolve(input.workspaceRoot, rawPath);
      const rel = relative(input.workspaceRoot, absolute);
      return rel === "" || rel.startsWith("..") || isAbsolute(rel) ? undefined : rel;
    };
    let textBuffer = "";
    let sessionId: string | undefined;
    let errorMessage = "";
    let stderrText = "";

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const event = JSON.parse(trimmed) as OpenCodeStreamEvent;
        if (event.sessionID && !sessionId) sessionId = event.sessionID;
        const part = event.part ?? {};
        if (event.type === "text" && typeof part.text === "string") {
          textBuffer += part.text;
          return;
        }
        if (event.type === "tool_use" && typeof part.tool === "string") {
          const tool = part.tool;
          tools.push(tool);
          const state = (part.state ?? {}) as {
            input?: Record<string, unknown>;
            status?: string;
          };
          const rawPath = state.input?.path ?? state.input?.filePath;
          if ((tool === "write" || tool === "edit") && typeof rawPath === "string") {
            const safePath = relativeInWorkspace(rawPath);
            if (safePath) changedFiles.add(safePath);
          }
          const detail = `${tool}${state.input ? ` ${JSON.stringify(state.input).slice(0, 180)}` : ""}`;
          notify({
            kind: "tool",
            taskId,
            status: "running",
            tool,
            detail,
          });
          return;
        }
        if (event.type === "step_finish") {
          const tokens = (part.tokens ?? {}) as {
            input?: number;
            output?: number;
            reasoning?: number;
            cache?: { read?: number; write?: number };
          };
          usage.inputTokens += Number(tokens.input ?? 0);
          usage.outputTokens += Number(tokens.output ?? 0);
          usage.reasoningTokens += Number(tokens.reasoning ?? 0);
          usage.cacheReadTokens += Number(tokens.cache?.read ?? 0);
          usage.cacheWriteTokens += Number(tokens.cache?.write ?? 0);
          usage.costUsd += Number(part.cost ?? 0);
          notify({
            kind: "step",
            taskId,
            status: "running",
            detail: `step finished · ${Number(tokens.input ?? 0) + Number(tokens.output ?? 0)} tokens`,
          });
          return;
        }
        if (event.type === "error") {
          errorMessage = String(
            event.error?.message ?? JSON.stringify(event.error ?? "OpenCode error"),
          );
        }
      } catch {
        // Ignore non-JSON or malformed lines; the process exit remains authoritative.
      }
    };

    try {
      const stdoutPromise = (async () => {
        if (!proc.stdout || typeof proc.stdout === "number") return;
        const reader = proc.stdout.getReader();
        const decoder = new TextDecoder();
        let remainder = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          remainder += decoder.decode(value, { stream: true });
          const lines = remainder.split("\n");
          remainder = lines.pop() ?? "";
          for (const line of lines) handleLine(line);
        }
        if (remainder.trim()) handleLine(remainder);
      })();

      const stderrPromise =
        proc.stderr && typeof proc.stderr !== "number"
          ? new Response(proc.stderr).text()
          : Promise.resolve("");

      const [, stderr, exitCode] = await Promise.all([stdoutPromise, stderrPromise, proc.exited]);
      stderrText = stderr;
      closed = true;

      const status = cancelled
        ? "cancelled"
        : timedOut
          ? "timed_out"
          : exitCode === 0
            ? "completed"
            : "failed";
      const finalText = textBuffer.trim();
      let finalError: string | undefined;
      if (status === "cancelled") finalError = "Delegation cancelled by user";
      else if (status === "timed_out")
        finalError = `OpenCode delegation timed out after ${input.timeoutMs}ms`;
      else if (status === "failed") {
        finalError =
          errorMessage ||
          stderrText.trim().slice(0, 2000) ||
          `OpenCode exited with code ${exitCode}`;
      }

      notify({
        kind:
          status === "completed" ? "completed" : status === "cancelled" ? "cancelled" : "failed",
        taskId,
        status:
          status === "completed" ? "completed" : status === "cancelled" ? "cancelled" : "failed",
        detail:
          status === "completed"
            ? `completed · ${tools.length} tool call(s)${changedFiles.size > 0 ? ` · ${changedFiles.size} file(s) changed` : ""}`
            : (finalError ?? "OpenCode failed"),
      });

      return {
        taskId,
        engine: "opencode",
        sessionId,
        status,
        exitCode,
        durationMs: Date.now() - startedAt,
        outputText: finalText,
        errorMessage: finalError,
        tools,
        changedFiles: [...changedFiles],
        usage,
      };
    } finally {
      closed = true;
      clearTimeout(timer);
      input.signal.removeEventListener("abort", onAbort);
    }
  }
}
