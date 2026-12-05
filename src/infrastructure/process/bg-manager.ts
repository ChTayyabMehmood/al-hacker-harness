import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BackgroundProcessRow, HarnessDatabase } from "../database/sqlite.ts";
import { HarnessError } from "../../shared/errors.ts";
import { redactSecrets } from "../../shared/sanitize.ts";
import { buildRestrictedEnv, classifyCommand } from "./runner.ts";

interface ActiveBgHandle {
  row: BackgroundProcessRow;
  child: ChildProcess;
  knownSecrets: readonly string[];
  exited: boolean;
}

const MAX_LOG_BYTES_PER_READ = 128 * 1024;

export class BackgroundProcessManager {
  private readonly logDir: string;
  private readonly active = new Map<string, ActiveBgHandle>();

  constructor(
    private readonly db: HarnessDatabase,
    options?: { logDir?: string },
  ) {
    this.logDir = options?.logDir ?? join(tmpdir(), "alhacker-bg-logs");
  }

  start(params: {
    sessionId: string;
    command: string;
    cwd: string;
    knownSecrets?: readonly string[];
    extraEnv?: Record<string, string>;
  }): BackgroundProcessRow {
    const trimmed = params.command.trim();
    if (!trimmed) {
      throw new HarnessError("VALIDATION_ERROR", "Background command must not be empty");
    }
    const classification = classifyCommand(trimmed);
    if (classification.privilegeEscalation || classification.destructive) {
      throw new HarnessError(
        "PERMISSION_DENIED",
        `Refusing dangerous background command (${classification.scope}): ${trimmed}`,
      );
    }

    mkdirSync(this.logDir, { recursive: true });
    const id = `bg_${randomUUID().slice(0, 10)}`;
    const logPath = join(this.logDir, `${id}.log`);
    writeFileSync(logPath, "", "utf8");

    const shell = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
    const shellArgs = process.platform === "win32" ? ["/c", trimmed] : ["-c", trimmed];

    const child = spawn(shell, shellArgs, {
      cwd: params.cwd,
      env: buildRestrictedEnv(params.extraEnv),
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });

    const pid = child.pid ?? 0;
    const row: BackgroundProcessRow = {
      id,
      sessionId: params.sessionId,
      command: trimmed,
      cwd: params.cwd,
      pid,
      status: "running",
      logPath,
      startedAt: new Date().toISOString(),
    };
    this.db.upsertBackgroundProcess(row);

    const knownSecrets = params.knownSecrets ?? [];
    const handle: ActiveBgHandle = {
      row,
      child,
      knownSecrets,
      exited: false,
    };
    this.active.set(id, handle);

    const writeChunk = (prefix: string, chunk: Buffer | string) => {
      const text = redactSecrets(
        typeof chunk === "string" ? chunk : chunk.toString("utf8"),
        knownSecrets,
      );
      try {
        appendFileSync(logPath, prefix ? `${prefix}${text}` : text, "utf8");
      } catch {
        // Ignore log append error after directory cleanup.
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => writeChunk("", chunk));
    child.stderr?.on("data", (chunk: Buffer) => writeChunk("[stderr] ", chunk));

    child.on("exit", (code) => {
      handle.exited = true;
      if (handle.row.status === "running") {
        handle.row = {
          ...handle.row,
          status: "exited",
          exitCode: code ?? undefined,
          endedAt: new Date().toISOString(),
        };
        try {
          this.db.upsertBackgroundProcess(handle.row);
        } catch {
          // DB may already be closed during shutdown.
        }
      }
      this.active.delete(id);
    });

    child.on("error", (err) => {
      handle.exited = true;
      writeChunk("[spawn error] ", `${err.message}\n`);
      handle.row = {
        ...handle.row,
        status: "exited",
        exitCode: 1,
        endedAt: new Date().toISOString(),
      };
      try {
        this.db.upsertBackgroundProcess(handle.row);
      } catch {
        // Ignore DB write error after shutdown.
      }
      this.active.delete(id);
    });

    return row;
  }

  list(sessionId?: string): BackgroundProcessRow[] {
    return this.db.listBackgroundProcesses(sessionId);
  }

  readLogs(
    id: string,
    tailLines = 80,
    knownSecrets: readonly string[] = [],
  ): {
    process: BackgroundProcessRow;
    content: string;
    totalLines: number;
  } {
    const proc = this.db.listBackgroundProcesses().find((p) => p.id === id);
    if (!proc) {
      throw new HarnessError("NOT_FOUND", `Background process "${id}" not found`);
    }
    if (!existsSync(proc.logPath)) {
      return { process: proc, content: "", totalLines: 0 };
    }
    const rawBuf = readFileSync(proc.logPath);
    const sliced =
      rawBuf.byteLength > MAX_LOG_BYTES_PER_READ
        ? rawBuf.subarray(rawBuf.byteLength - MAX_LOG_BYTES_PER_READ)
        : rawBuf;
    const text = redactSecrets(sliced.toString("utf8"), knownSecrets);
    const lines = text.split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    const clampedTail = Math.max(1, Math.min(500, tailLines));
    const tail = lines.slice(-clampedTail);
    return {
      process: proc,
      content: tail.join("\n"),
      totalLines: lines.length,
    };
  }

  async stop(id: string): Promise<BackgroundProcessRow> {
    const existing = this.db.listBackgroundProcesses().find((p) => p.id === id);
    if (!existing) {
      throw new HarnessError("NOT_FOUND", `Background process "${id}" not found`);
    }

    const handle = this.active.get(id);
    if (handle && !handle.exited && handle.row.pid > 0) {
      this.signalGroup(handle.row.pid, "SIGTERM");
      const exitedGracefully = await this.waitForExit(handle, 800);
      if (!exitedGracefully) {
        this.signalGroup(handle.row.pid, "SIGKILL");
        await this.waitForExit(handle, 400);
      }
    } else if (existing.status === "running" && existing.pid > 0) {
      this.signalGroup(existing.pid, "SIGTERM");
    }

    const updated: BackgroundProcessRow = {
      ...existing,
      status: "killed",
      endedAt: new Date().toISOString(),
    };
    if (handle) {
      handle.row = updated;
    }
    this.active.delete(id);
    try {
      this.db.upsertBackgroundProcess(updated);
    } catch {
      // Ignore if DB closed.
    }
    return updated;
  }

  async closeAll(): Promise<void> {
    const ids = [...this.active.keys()];
    for (const id of ids) {
      try {
        await this.stop(id);
      } catch {
        // Best-effort process cleanup on exit.
      }
    }
  }

  private signalGroup(pid: number, sig: NodeJS.Signals): void {
    try {
      if (process.platform !== "win32") {
        process.kill(-pid, sig);
      } else {
        process.kill(pid, sig);
      }
    } catch {
      try {
        process.kill(pid, sig);
      } catch {
        // Process already exited.
      }
    }
  }

  private waitForExit(handle: ActiveBgHandle, timeoutMs: number): Promise<boolean> {
    if (handle.exited) return Promise.resolve(true);
    return new Promise((resolveExit) => {
      const timer = setTimeout(() => {
        resolveExit(handle.exited);
      }, timeoutMs);
      handle.child.once("exit", () => {
        clearTimeout(timer);
        resolveExit(true);
      });
    });
  }
}
