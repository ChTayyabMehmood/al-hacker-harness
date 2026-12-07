import { z } from "zod";
import { classifyCommand, runSubprocess } from "../../../infrastructure/process/runner.ts";
import { HarnessError } from "../../../shared/errors.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const ShellInputSchema = z
  .object({
    command: z.string().min(1).max(4000).optional().describe("Shell command string to execute"),
    argv: z
      .array(z.string().min(1))
      .min(1)
      .max(64)
      .optional()
      .describe("Explicit argv array alternative to command string"),
    cwd: z
      .string()
      .default(".")
      .describe("Working directory for the command (default workspace root)"),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(600_000)
      .default(120_000)
      .describe("Command timeout in milliseconds (default 120000)"),
  })
  .refine((v) => Boolean(v.command) || Boolean(v.argv), {
    message: "Provide either command or argv",
  });

function formatCommandTarget(input: z.infer<typeof ShellInputSchema>): string {
  if (input.argv && input.argv.length > 0) {
    return input.argv.join(" ");
  }
  return input.command ?? "";
}

export function createShellTool(
  getSandbox?: () => { mode: "auto" | "bwrap" | "none"; allowNetwork?: boolean },
): ToolDefinition<z.infer<typeof ShellInputSchema>> {
  return {
    name: "shell",
    verb: "Run",
    description:
      "Execute an authorized command with restricted env and timeout. Prefer dedicated read/grep/glob/edit/write/mkdir tools over shell when possible.",
    category: "execute",
    risk: "high",
    readOnly: false,
    concurrencySafe: false,
    profiles: ["coding"],
    timeoutMs: 120_000,
    inputSchema: ShellInputSchema,
    describeTarget(input) {
      return formatCommandTarget(input);
    },
    resolvePath(input) {
      return input.cwd || ".";
    },
    describeReason(input) {
      const cls = classifyCommand(formatCommandTarget(input));
      return `Execute command (${cls.scope}): ${formatCommandTarget(input)}`;
    },
    canApproveSession(input) {
      return classifyCommand(formatCommandTarget(input)).canApproveSession;
    },
    async execute(input, ctx) {
      const resolvedCwd = resolveCanonicalTarget(input.cwd || ".", ctx.workspaceRoot);
      if (!resolvedCwd.insideWorkspace) {
        throw new HarnessError(
          "PERMISSION_DENIED",
          `Working directory must remain inside workspace root: ${input.cwd}`,
        );
      }

      const argv =
        input.argv && input.argv.length > 0
          ? input.argv
          : process.platform === "win32"
            ? ["cmd", "/c", input.command ?? ""]
            : ["sh", "-c", input.command ?? ""];

      const res = await runSubprocess({
        argv,
        cwd: resolvedCwd.canonicalPath,
        timeoutMs: input.timeoutMs,
        signal: ctx.signal,
        sandbox: getSandbox?.(),
      });

      if (res.cancelled) {
        return {
          summary: res.terminationVerified
            ? "cancelled; process terminated"
            : "cancelled; process termination unconfirmed",
          outputText: res.combinedOutput || "Command cancelled.",
          exitCode: res.exitCode || 130,
        };
      }

      if (res.timedOut) {
        return {
          summary: `timed out after ${input.timeoutMs}ms`,
          outputText: res.combinedOutput || `Timed out after ${input.timeoutMs}ms`,
          exitCode: res.exitCode || 124,
        };
      }

      return {
        summary:
          (res.exitCode === 0 ? `exit 0 (${res.durationMs}ms)` : `exit ${res.exitCode}`) +
          (res.sandboxed ? " (bwrap sandbox)" : ""),
        outputText: res.combinedOutput || `(no output, exit ${res.exitCode})`,
        exitCode: res.exitCode,
      };
    },
  };
}

export const shellTool = createShellTool();
