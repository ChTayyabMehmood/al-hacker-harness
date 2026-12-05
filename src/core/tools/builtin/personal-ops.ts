import { spawn } from "node:child_process";
import { z } from "zod";
import { runSubprocess } from "../../../infrastructure/process/runner.ts";
import { HarnessError } from "../../../shared/errors.ts";
import type { ToolDefinition } from "../types.ts";

const ProcessListSchema = z.object({
  filter: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(100).default(25),
});

export const processListTool: ToolDefinition<z.infer<typeof ProcessListSchema>> = {
  name: "process_list",
  verb: "List",
  description: "List running OS processes owned by the current user (read-only).",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  profiles: ["personal"],
  inputSchema: ProcessListSchema,
  describeTarget: (i) => (i.filter ? `processes matching "${i.filter}"` : "processes"),
  async execute(input, ctx) {
    const argv =
      process.platform === "win32"
        ? ["tasklist", "/FO", "CSV"]
        : ["ps", "-eo", "pid,ppid,%cpu,%mem,comm,args"];

    const res = await runSubprocess({
      argv,
      cwd: ctx.workspaceRoot,
      timeoutMs: 10_000,
      signal: ctx.signal,
    });
    if (res.exitCode !== 0 && !res.combinedOutput) {
      throw new HarnessError(
        "INTERNAL_ERROR",
        `Failed to inspect processes (exit ${res.exitCode})`,
      );
    }
    const lines = res.combinedOutput.split(/\r?\n/).filter(Boolean);
    const header = lines[0] ?? "";
    const filterLower = input.filter?.trim().toLowerCase();
    const matched = lines
      .slice(1)
      .filter((line) => !filterLower || line.toLowerCase().includes(filterLower))
      .slice(0, input.limit);
    const out = [header, ...matched].filter(Boolean).join("\n");
    return {
      summary: `${matched.length} process(es)`,
      outputText: out || "No matching processes found.",
    };
  },
};

const ProcessKillSchema = z.object({
  pid: z.number().int().positive(),
  signal: z.enum(["SIGTERM", "SIGINT", "SIGKILL"]).default("SIGTERM"),
});

export const processKillTool: ToolDefinition<z.infer<typeof ProcessKillSchema>> = {
  name: "process_kill",
  verb: "Kill",
  description: "Terminate a local process by PID (requires explicit approval).",
  category: "execute",
  risk: "high",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: ProcessKillSchema,
  describeTarget: (i) => `pid ${i.pid} (${i.signal})`,
  describeReason: (i) => `Send ${i.signal} to process ${i.pid}`,
  canApproveSession: () => false,
  async execute(input) {
    if (input.pid === process.pid) {
      throw new HarnessError(
        "PERMISSION_DENIED",
        "Refusing to terminate the active harness process",
      );
    }
    try {
      process.kill(input.pid, input.signal);
      return {
        summary: `Sent ${input.signal} to PID ${input.pid}`,
        outputText: `Signal ${input.signal} delivered to PID ${input.pid}.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new HarnessError("PERMISSION_DENIED", `Failed to signal PID ${input.pid}: ${msg}`);
    }
  },
};

const LaunchAppSchema = z.object({
  target: z.string().min(1).max(300),
  args: z.array(z.string().max(300)).max(16).default([]),
});

const SAFE_APP_NAME_RE = /^[a-zA-Z0-9._/@:+-]+$/;

export const launchAppTool: ToolDefinition<z.infer<typeof LaunchAppSchema>> = {
  name: "launch_app",
  verb: "Launch",
  description:
    "Launch an approved local application or open a public URL via the OS desktop opener.",
  category: "execute",
  risk: "high",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: LaunchAppSchema,
  describeTarget: (i) => i.target,
  describeReason: (i) => `Launch desktop target "${i.target}"`,
  canApproveSession: () => false,
  async execute(input) {
    const trimmed = input.target.trim();
    const isUrl = /^https?:\/\//i.test(trimmed);
    if (!isUrl && !SAFE_APP_NAME_RE.test(trimmed)) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        `Unsafe application target rejected: "${trimmed}"`,
      );
    }

    let command: string;
    let args: string[];
    if (isUrl) {
      if (process.platform === "darwin") {
        command = "open";
        args = [trimmed];
      } else if (process.platform === "win32") {
        command = "cmd";
        args = ["/c", "start", "", trimmed];
      } else {
        command = "xdg-open";
        args = [trimmed];
      }
    } else {
      const resolvedBin = Bun.which(trimmed);
      if (!resolvedBin) {
        throw new HarnessError(
          "NOT_FOUND",
          `Application "${trimmed}" not found on PATH; cannot launch.`,
        );
      }
      command = resolvedBin;
      args = input.args;
    }

    if (
      process.platform === "linux" &&
      !process.env.DISPLAY &&
      !process.env.WAYLAND_DISPLAY &&
      isUrl
    ) {
      throw new HarnessError(
        "UNSUPPORTED_CAPABILITY",
        "No graphical display server (DISPLAY / WAYLAND_DISPLAY) active for desktop URL launch.",
      );
    }

    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
    });
    child.unref();

    return {
      summary: `launched ${trimmed}`,
      outputText: `Launched "${trimmed}" via ${command}.`,
    };
  },
};
