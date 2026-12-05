import { z } from "zod";
import { runSubprocess } from "../../../infrastructure/process/runner.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const GitStatusInputSchema = z.object({
  path: z.string().default("."),
});

export const gitStatusTool: ToolDefinition<z.infer<typeof GitStatusInputSchema>> = {
  name: "git_status",
  verb: "Git",
  description: "Inspect repository working tree status safely (read-only).",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  profiles: ["coding"],
  inputSchema: GitStatusInputSchema,
  describeTarget() {
    return "git status";
  },
  resolvePath(input) {
    return input.path || ".";
  },
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path || ".", ctx.workspaceRoot);
    const res = await runSubprocess({
      argv: ["git", "status", "--short", "--branch"],
      cwd: resolved.canonicalPath,
      timeoutMs: 15_000,
      signal: ctx.signal,
    });
    if (res.exitCode !== 0) {
      return {
        summary: `git status failed (exit ${res.exitCode})`,
        outputText: res.combinedOutput || "Not a git repository or git unavailable.",
        exitCode: res.exitCode,
      };
    }
    const lines = res.stdout.trim().split(/\r?\n/).filter(Boolean);
    return {
      summary: `${Math.max(0, lines.length - 1)} changed path(s)`,
      outputText: res.stdout.trim() || "clean",
      exitCode: 0,
    };
  },
};

const GitDiffInputSchema = z.object({
  path: z.string().optional(),
  staged: z.boolean().default(false),
});

export const gitDiffTool: ToolDefinition<z.infer<typeof GitDiffInputSchema>> = {
  name: "git_diff",
  verb: "Diff",
  description: "Inspect repository diff safely (read-only).",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  profiles: ["coding"],
  inputSchema: GitDiffInputSchema,
  describeTarget(input) {
    return input.path ? `git diff ${input.path}` : input.staged ? "git diff --staged" : "git diff";
  },
  resolvePath(input) {
    return input.path || ".";
  },
  async execute(input, ctx) {
    const argv = ["git", "diff"];
    if (input.staged) argv.push("--staged");
    if (input.path) {
      const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
      argv.push("--", resolved.canonicalPath);
    }

    const res = await runSubprocess({
      argv,
      cwd: ctx.workspaceRoot,
      timeoutMs: 15_000,
      signal: ctx.signal,
    });
    if (res.exitCode !== 0) {
      return {
        summary: `git diff failed (exit ${res.exitCode})`,
        outputText: res.combinedOutput || "git diff failed.",
        exitCode: res.exitCode,
      };
    }
    const text = res.stdout.trim();
    return {
      summary: text ? `${text.split("\n").length} diff line(s)` : "no diff",
      outputText: text || "No uncommitted differences.",
      diffPreview: text || undefined,
      exitCode: 0,
    };
  },
};
