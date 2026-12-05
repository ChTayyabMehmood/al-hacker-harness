import type { RiskLevel } from "../../core/permissions/types.ts";
import { buildSandboxedArgv } from "../platform/sandbox.ts";

const STRIPPED_ENV_KEYS = new Set([
  "DEEPSEEK_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENROUTER_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "NPM_TOKEN",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "ANTIGRAVITY_CSRF_TOKEN",
]);

const STRIPPED_ENV_PREFIXES = ["SECRET_", "TOKEN_", "API_KEY_"];

export function buildRestrictedEnv(extra?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    const upper = k.toUpperCase();
    if (STRIPPED_ENV_KEYS.has(upper)) continue;
    if (STRIPPED_ENV_PREFIXES.some((p) => upper.startsWith(p))) continue;
    if (upper.endsWith("_API_KEY") || upper.endsWith("_SECRET") || upper.endsWith("_TOKEN")) {
      continue;
    }
    out[k] = v;
  }
  out.NO_COLOR = "1";
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      out[k] = v;
    }
  }
  return out;
}

export interface CommandClassification {
  risk: RiskLevel;
  scope: string;
  privilegeEscalation: boolean;
  networkLikely: boolean;
  packageInstall: boolean;
  gitPush: boolean;
  destructive: boolean;
  canApproveSession: boolean;
}

export function classifyCommand(commandText: string): CommandClassification {
  const normalized = commandText.trim();
  const lower = normalized.toLowerCase();

  const privilegeEscalation = /(?:^|\s|;|&&|\|\|)(sudo|su|doas|pkexec|runas)\b/.test(lower);
  const destructive =
    /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(\/|~|\.\.|\/etc|\/usr|\/bin)\b/.test(lower) ||
    /\bmkfs\b|\bdd\s+if=|\bshutdown\b|\breboot\b/.test(lower) ||
    />\s*\/etc\//.test(lower);
  const packageInstall =
    /\b(bun\s+(add|install|i)|npm\s+(install|i|ci)|pnpm\s+(add|install)|yarn\s+add|pip\s+install|apt-get\s+install)\b/.test(
      lower,
    );
  const gitPush = /\bgit\s+push\b/.test(lower);
  const networkLikely =
    packageInstall ||
    gitPush ||
    /\b(curl|wget|fetch|ssh|scp|rsync|git\s+(clone|fetch|pull))\b/.test(lower);

  if (privilegeEscalation || destructive) {
    return {
      risk: "critical",
      scope: "privilege-or-system",
      privilegeEscalation,
      networkLikely,
      packageInstall,
      gitPush,
      destructive,
      canApproveSession: false,
    };
  }
  if (gitPush) {
    return {
      risk: "high",
      scope: "git-remote-write · network access",
      privilegeEscalation: false,
      networkLikely: true,
      packageInstall: false,
      gitPush: true,
      destructive: false,
      canApproveSession: false,
    };
  }
  if (packageInstall) {
    return {
      risk: "high",
      scope: "project dependencies · network access",
      privilegeEscalation: false,
      networkLikely: true,
      packageInstall: true,
      gitPush: false,
      destructive: false,
      canApproveSession: false,
    };
  }
  return {
    risk: "medium",
    scope: networkLikely ? "workspace execution · network possible" : "workspace execution",
    privilegeEscalation: false,
    networkLikely,
    packageInstall: false,
    gitPush: false,
    destructive: false,
    canApproveSession: true,
  };
}

export interface SubprocessOptions {
  argv: string[];
  cwd: string;
  timeoutMs: number;
  maxCaptureBytes?: number;
  signal: AbortSignal;
  env?: Record<string, string>;
  sandbox?: {
    mode: "auto" | "bwrap" | "none";
    allowNetwork?: boolean;
  };
}

export interface SubprocessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  combinedOutput: string;
  timedOut: boolean;
  cancelled: boolean;
  terminationVerified: boolean;
  sandboxed?: boolean;
  durationMs: number;
}

async function readStreamCapped(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean }> {
  if (!stream) return { text: "", truncated: false };
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  const decoder = new TextDecoder();

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total < maxBytes) {
        const remaining = maxBytes - total;
        if (value.byteLength <= remaining) {
          chunks.push(value);
          total += value.byteLength;
        } else {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
          truncated = true;
        }
      } else {
        truncated = true;
      }
    }
  } catch {
    // Stream closed on kill.
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }
  return { text: decoder.decode(combined), truncated };
}

function killProcessTree(pid: number | undefined, sig: NodeJS.Signals): void {
  if (!pid || pid <= 0) return;
  if (process.platform !== "win32") {
    try {
      // Negative PID targets the detached process group on POSIX.
      process.kill(-pid, sig);
      return;
    } catch {
      // Fallback to direct PID if process group does not exist.
    }
  }
  try {
    process.kill(pid, sig);
  } catch {
    // Process already exited.
  }
}

export async function runSubprocess(options: SubprocessOptions): Promise<SubprocessResult> {
  const startMs = Date.now();
  const maxCaptureBytes = options.maxCaptureBytes ?? 512_000;
  const env = buildRestrictedEnv(options.env);

  const sandboxApplied = options.sandbox
    ? buildSandboxedArgv(options.argv, {
        workspaceRoot: options.cwd,
        mode: options.sandbox.mode,
        allowNetwork: options.sandbox.allowNetwork,
      })
    : { argv: options.argv, sandboxed: false };

  // On POSIX wrap non-direct or shell commands in a new session/process group via setsid/detached where supported.
  const spawnCmd =
    process.platform === "linux" && Bun.which("setsid")
      ? ["setsid", "--wait", ...sandboxApplied.argv]
      : sandboxApplied.argv;

  const proc = Bun.spawn(spawnCmd, {
    cwd: options.cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });

  let timedOut = false;
  let cancelled = false;
  let terminationVerified = true;

  const terminate = async () => {
    killProcessTree(proc.pid, "SIGTERM");
    const exitedQuickly = await Promise.race([
      proc.exited.then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), 300)),
    ]);
    if (!exitedQuickly) {
      killProcessTree(proc.pid, "SIGKILL");
      const exitedKill = await Promise.race([
        proc.exited.then(() => true),
        new Promise<boolean>((r) => setTimeout(() => r(false), 500)),
      ]);
      terminationVerified = exitedKill;
    }
  };

  const timer = setTimeout(() => {
    timedOut = true;
    void terminate();
  }, options.timeoutMs);

  const onAbort = () => {
    cancelled = true;
    void terminate();
  };

  if (options.signal.aborted) {
    onAbort();
  } else {
    options.signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const [stdoutRes, stderrRes, exitCode] = await Promise.all([
      readStreamCapped(proc.stdout, maxCaptureBytes),
      readStreamCapped(proc.stderr, maxCaptureBytes),
      proc.exited,
    ]);

    const outPart = stdoutRes.truncated
      ? `${stdoutRes.text}\n[stdout truncated at ${maxCaptureBytes} bytes]`
      : stdoutRes.text;
    const errPart = stderrRes.truncated
      ? `${stderrRes.text}\n[stderr truncated at ${maxCaptureBytes} bytes]`
      : stderrRes.text;
    const combinedOutput = [outPart.trimEnd(), errPart.trimEnd()]
      .filter((s) => s.length > 0)
      .join("\n");

    return {
      exitCode: exitCode ?? (cancelled || timedOut ? 1 : 0),
      stdout: outPart,
      stderr: errPart,
      combinedOutput,
      timedOut,
      cancelled,
      terminationVerified,
      sandboxed: sandboxApplied.sandboxed,
      durationMs: Date.now() - startMs,
    };
  } finally {
    clearTimeout(timer);
    options.signal.removeEventListener("abort", onAbort);
  }
}
