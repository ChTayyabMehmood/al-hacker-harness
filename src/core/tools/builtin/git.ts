import { z } from "zod";
import { runSubprocess } from "../../../infrastructure/process/runner.ts";
import { HarnessError } from "../../../shared/errors.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

function assertSafeGitRef(ref: string, fieldName = "ref"): string {
  const trimmed = ref.trim();
  if (
    !trimmed ||
    trimmed.startsWith("-") ||
    trimmed.includes("..") ||
    trimmed.includes("@{") ||
    !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(trimmed)
  ) {
    throw new HarnessError("VALIDATION_ERROR", `Unsafe or invalid git ${fieldName}: "${ref}"`);
  }
  return trimmed;
}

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

const GitLogInputSchema = z.object({
  path: z.string().optional(),
  branch: z.string().optional(),
  limit: z.number().int().min(1).max(50).default(15),
});

export const gitLogTool: ToolDefinition<z.infer<typeof GitLogInputSchema>> = {
  name: "git_log",
  verb: "GitLog",
  description: "Inspect recent git commit history safely (read-only).",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  profiles: ["coding"],
  inputSchema: GitLogInputSchema,
  describeTarget(input) {
    return input.branch ? `git log ${input.branch} -n ${input.limit}` : `git log -n ${input.limit}`;
  },
  resolvePath(input) {
    return input.path || ".";
  },
  async execute(input, ctx) {
    const argv = ["git", "log", `-n`, String(input.limit), "--oneline", "--decorate"];
    if (input.branch) {
      argv.push(assertSafeGitRef(input.branch, "branch"));
    }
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
        summary: `git log failed (exit ${res.exitCode})`,
        outputText: res.combinedOutput || "git log failed.",
        exitCode: res.exitCode,
      };
    }
    const lines = res.stdout.trim().split(/\r?\n/).filter(Boolean);
    return {
      summary: `${lines.length} commit(s)`,
      outputText: res.stdout.trim() || "No commits found.",
      exitCode: 0,
    };
  },
};

const GitBranchInputSchema = z.object({
  action: z.enum(["list", "create", "switch"]).default("list"),
  name: z.string().optional(),
  startPoint: z.string().optional(),
  path: z.string().default("."),
});

export const gitBranchTool: ToolDefinition<z.infer<typeof GitBranchInputSchema>> = {
  name: "git_branch",
  verb: "GitBranch",
  description:
    "List git branches (read-only) or create/switch local branches safely under permission controls.",
  category: "execute",
  risk: "high",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["coding"],
  inputSchema: GitBranchInputSchema,
  resolvePermission(input) {
    if (input.action === "list") {
      return { category: "read", risk: "low", readOnly: true };
    }
    return { category: "execute", risk: "high", readOnly: false };
  },
  canApproveSession(input) {
    return input.action === "list";
  },
  describeTarget(input) {
    return input.action === "list"
      ? "git branch --list"
      : `git branch ${input.action} ${input.name ?? ""}`.trim();
  },
  resolvePath(input) {
    return input.path || ".";
  },
  describeReason(input) {
    return input.action === "list"
      ? "List local git branches"
      : `Mutate git branch (${input.action} ${input.name ?? ""})`;
  },
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path || ".", ctx.workspaceRoot);
    if (input.action === "list") {
      const res = await runSubprocess({
        argv: ["git", "branch", "--list", "--verbose"],
        cwd: resolved.canonicalPath,
        timeoutMs: 15_000,
        signal: ctx.signal,
      });
      return {
        summary:
          res.exitCode === 0 ? "Listed git branches" : `git branch failed (exit ${res.exitCode})`,
        outputText: res.combinedOutput || "No branches found.",
        exitCode: res.exitCode,
      };
    }

    if (!input.name) {
      throw new HarnessError("VALIDATION_ERROR", `git_branch ${input.action} requires name`);
    }
    const branchName = assertSafeGitRef(input.name, "branch name");
    const argv =
      input.action === "create"
        ? input.startPoint
          ? ["git", "checkout", "-b", branchName, assertSafeGitRef(input.startPoint, "startPoint")]
          : ["git", "checkout", "-b", branchName]
        : ["git", "checkout", branchName];

    const res = await runSubprocess({
      argv,
      cwd: resolved.canonicalPath,
      timeoutMs: 15_000,
      signal: ctx.signal,
    });
    return {
      summary:
        res.exitCode === 0
          ? `${input.action === "create" ? "Created & switched to" : "Switched to"} ${branchName}`
          : `git branch ${input.action} failed (exit ${res.exitCode})`,
      outputText: res.combinedOutput || `Switched to ${branchName}`,
      exitCode: res.exitCode,
    };
  },
};

const GitCommitInputSchema = z.object({
  message: z.string().min(1).max(500),
  files: z.array(z.string().min(1)).optional(),
  stageAll: z.boolean().default(false),
  allowEmpty: z.boolean().default(false),
});

export const gitCommitTool: ToolDefinition<z.infer<typeof GitCommitInputSchema>> = {
  name: "git_commit",
  verb: "GitCommit",
  description:
    "Create a git commit safely with explicit files or staged changes (requires per-action approval; never uses --force, --amend, or --no-verify).",
  category: "execute",
  risk: "high",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["coding"],
  inputSchema: GitCommitInputSchema,
  canApproveSession() {
    return false;
  },
  describeTarget(input) {
    return `git commit "${input.message.split("\n")[0]?.slice(0, 48) ?? ""}"`;
  },
  resolvePath() {
    return ".";
  },
  resolvePaths(input) {
    return input.files ?? [];
  },
  describeReason(input) {
    const scope = input.files?.length
      ? `${input.files.length} file(s)`
      : input.stageAll
        ? "all tracked/untracked workspace files"
        : "currently staged files";
    return `Create git commit for ${scope}`;
  },
  async execute(input, ctx) {
    const message = input.message.trim();
    if (!message) {
      throw new HarnessError("VALIDATION_ERROR", "Commit message must not be empty");
    }

    if (input.files && input.files.length > 0) {
      const canonicalFiles = input.files.map(
        (f) => resolveCanonicalTarget(f, ctx.workspaceRoot).canonicalPath,
      );
      const addRes = await runSubprocess({
        argv: ["git", "add", "--", ...canonicalFiles],
        cwd: ctx.workspaceRoot,
        timeoutMs: 15_000,
        signal: ctx.signal,
      });
      if (addRes.exitCode !== 0) {
        return {
          summary: `git add failed (exit ${addRes.exitCode})`,
          outputText: addRes.combinedOutput || "Failed to stage files.",
          exitCode: addRes.exitCode,
        };
      }
    } else if (input.stageAll) {
      const addRes = await runSubprocess({
        argv: ["git", "add", "-A"],
        cwd: ctx.workspaceRoot,
        timeoutMs: 15_000,
        signal: ctx.signal,
      });
      if (addRes.exitCode !== 0) {
        return {
          summary: `git add -A failed (exit ${addRes.exitCode})`,
          outputText: addRes.combinedOutput || "Failed to stage changes.",
          exitCode: addRes.exitCode,
        };
      }
    }

    const commitArgv = ["git", "commit", "-m", message];
    if (input.allowEmpty) {
      commitArgv.push("--allow-empty");
    }
    const res = await runSubprocess({
      argv: commitArgv,
      cwd: ctx.workspaceRoot,
      timeoutMs: 20_000,
      signal: ctx.signal,
    });
    return {
      summary:
        res.exitCode === 0
          ? `Committed: ${message.split("\n")[0]?.slice(0, 60)}`
          : `git commit failed (exit ${res.exitCode})`,
      outputText: res.combinedOutput || "Commit completed.",
      exitCode: res.exitCode,
    };
  },
};

const GitWorktreeInputSchema = z.object({
  action: z.enum(["list", "add", "remove"]).default("list"),
  worktreePath: z.string().optional(),
  branch: z.string().optional(),
  createBranch: z.boolean().default(true),
});

export const gitWorktreeTool: ToolDefinition<z.infer<typeof GitWorktreeInputSchema>> = {
  name: "git_worktree",
  verb: "GitWorktree",
  description:
    "List git worktrees (read-only) or safely add/remove a clean worktree inside the workspace (never uses --force).",
  category: "execute",
  risk: "high",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["coding"],
  inputSchema: GitWorktreeInputSchema,
  resolvePermission(input) {
    if (input.action === "list") {
      return { category: "read", risk: "low", readOnly: true };
    }
    return { category: "execute", risk: "high", readOnly: false };
  },
  canApproveSession(input) {
    return input.action === "list";
  },
  describeTarget(input) {
    return input.action === "list"
      ? "git worktree list"
      : `git worktree ${input.action} ${input.worktreePath ?? ""}`.trim();
  },
  resolvePath(input) {
    return input.worktreePath || ".";
  },
  describeReason(input) {
    return input.action === "list"
      ? "List active git worktrees"
      : `${input.action === "add" ? "Create" : "Remove"} git worktree ${input.worktreePath ?? ""}`;
  },
  async execute(input, ctx) {
    if (input.action === "list") {
      const res = await runSubprocess({
        argv: ["git", "worktree", "list", "--porcelain"],
        cwd: ctx.workspaceRoot,
        timeoutMs: 15_000,
        signal: ctx.signal,
      });
      return {
        summary: res.exitCode === 0 ? "Listed git worktrees" : `git worktree list failed`,
        outputText: res.combinedOutput || "No worktrees.",
        exitCode: res.exitCode,
      };
    }

    if (!input.worktreePath) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        `git_worktree ${input.action} requires worktreePath`,
      );
    }
    const target = resolveCanonicalTarget(input.worktreePath, ctx.workspaceRoot);

    if (input.action === "add") {
      const argv = ["git", "worktree", "add"];
      if (input.branch) {
        const safeBranch = assertSafeGitRef(input.branch, "branch");
        if (input.createBranch) {
          argv.push("-b", safeBranch, target.canonicalPath);
        } else {
          argv.push(target.canonicalPath, safeBranch);
        }
      } else {
        argv.push(target.canonicalPath);
      }
      const res = await runSubprocess({
        argv,
        cwd: ctx.workspaceRoot,
        timeoutMs: 20_000,
        signal: ctx.signal,
      });
      return {
        summary:
          res.exitCode === 0
            ? `Added worktree at ${input.worktreePath}`
            : `git worktree add failed (exit ${res.exitCode})`,
        outputText: res.combinedOutput || `Worktree created at ${target.canonicalPath}`,
        exitCode: res.exitCode,
      };
    }

    // Never pass --force to worktree remove so dirty edits are not silently discarded.
    const res = await runSubprocess({
      argv: ["git", "worktree", "remove", target.canonicalPath],
      cwd: ctx.workspaceRoot,
      timeoutMs: 20_000,
      signal: ctx.signal,
    });
    return {
      summary:
        res.exitCode === 0
          ? `Removed worktree ${input.worktreePath}`
          : `git worktree remove failed (exit ${res.exitCode})`,
      outputText: res.combinedOutput || `Removed worktree ${input.worktreePath}`,
      exitCode: res.exitCode,
    };
  },
};
