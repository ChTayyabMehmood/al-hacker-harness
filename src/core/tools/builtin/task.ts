import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { CodingMode, ExecutionBudgets } from "../../../config/schema.ts";
import type { HarnessDatabase, TaskRow } from "../../../infrastructure/database/sqlite.ts";
import { runSubprocess } from "../../../infrastructure/process/runner.ts";
import { HarnessError } from "../../../shared/errors.ts";
import { SharedBudgetLedger } from "../../agent/budgets.ts";
import type { ResolvedCustomAgent } from "../../agent/custom-agents.ts";
import { executeAgentRun } from "../../agent/loop.ts";
import type { RuntimeEventDispatcher } from "../../events/dispatcher.ts";
import { PermissionEngine } from "../../permissions/engine.ts";
import type { ProviderRegistry } from "../../providers/registry.ts";
import { ToolExecutor, ToolRegistry } from "../registry.ts";
import type { ToolContext, ToolDefinition } from "../types.ts";

export type SubagentRole =
  | "general"
  | "explore"
  | "research"
  | "implement"
  | "test"
  | "debug"
  | "review";

interface SubagentRoleSpec {
  readOnly: boolean;
  allowedTools: ReadonlySet<string>;
  defaultPromptPrefix: string;
}

const READ_ONLY_BASE = [
  "echo",
  "ls",
  "glob",
  "read",
  "grep",
  "git_status",
  "git_diff",
  "lsp_diagnostics",
  "lsp_definition",
  "lsp_references",
  "lsp_symbols",
  "lsp_hover",
];

const ROLE_SPECS: Record<SubagentRole, SubagentRoleSpec> = {
  explore: {
    readOnly: true,
    allowedTools: new Set(READ_ONLY_BASE),
    defaultPromptPrefix:
      "Explore the repository read-only and return concise verified file paths and findings.",
  },
  research: {
    readOnly: true,
    allowedTools: new Set([
      ...READ_ONLY_BASE,
      "memory_search",
      "mcp_list_resources",
      "mcp_read_resource",
    ]),
    defaultPromptPrefix:
      "Research codebase structure, specs, and references read-only; return concise citations.",
  },
  review: {
    readOnly: true,
    allowedTools: new Set(READ_ONLY_BASE),
    defaultPromptPrefix:
      "Review the repository read-only for bugs, security risks, and missing tests; cite exact file paths.",
  },
  general: {
    readOnly: false,
    allowedTools: new Set([...READ_ONLY_BASE, "edit", "write", "apply_patch", "shell", "todo"]),
    defaultPromptPrefix: "Execute the delegated subtask carefully within authorized bounds.",
  },
  implement: {
    readOnly: false,
    allowedTools: new Set([...READ_ONLY_BASE, "edit", "write", "apply_patch", "shell"]),
    defaultPromptPrefix:
      "Implement the requested software change cleanly and verify with relevant checks.",
  },
  test: {
    readOnly: false,
    allowedTools: new Set([...READ_ONLY_BASE, "shell", "edit", "write"]),
    defaultPromptPrefix:
      "Run and verify tests for the objective, reporting exact pass/fail evidence.",
  },
  debug: {
    readOnly: false,
    allowedTools: new Set([...READ_ONLY_BASE, "shell", "edit"]),
    defaultPromptPrefix:
      "Diagnose the root cause cleanly using read/search/shell inspection and apply an authorized fix if in build mode.",
  },
};

const SubtaskItemSchema = z.object({
  subagent: z.string().min(1),
  objective: z.string().min(1).max(2000),
  acceptanceCriteria: z.string().max(500).optional(),
  isolateWorktree: z.boolean().default(false),
  maxSteps: z.number().int().min(1).max(30).default(12),
});

const TaskInputSchema = z
  .object({
    subagent: z.string().min(1).optional(),
    objective: z.string().min(1).max(2000).optional(),
    acceptanceCriteria: z.string().max(500).optional(),
    isolateWorktree: z.boolean().default(false),
    maxSteps: z.number().int().min(1).max(30).default(12),
    parallelTasks: z.array(SubtaskItemSchema).min(1).max(5).optional(),
  })
  .refine((v) => Boolean(v.parallelTasks) || (Boolean(v.subagent) && Boolean(v.objective)), {
    message: "Provide either (subagent + objective) or parallelTasks[]",
  });

const MAX_PARALLEL_SUBAGENTS = 3;

function resolveSubagentSpec(
  subagentName: string,
  workspaceRoot: string,
  getCustomAgents?: (workspaceRoot: string) => Map<string, ResolvedCustomAgent>,
): SubagentRoleSpec {
  const key = subagentName.trim().toLowerCase();
  if (key in ROLE_SPECS) {
    return ROLE_SPECS[key as SubagentRole];
  }
  const custom = getCustomAgents?.(workspaceRoot).get(key);
  if (custom) {
    return {
      readOnly: custom.readOnly,
      allowedTools: new Set(custom.allowedTools ?? READ_ONLY_BASE),
      defaultPromptPrefix: custom.instructions,
    };
  }
  throw new HarnessError(
    "VALIDATION_ERROR",
    `Unknown subagent "${subagentName}". Valid built-in roles: ${Object.keys(ROLE_SPECS).join(", ")}`,
  );
}

async function runSingleSubagent(
  item: z.infer<typeof SubtaskItemSchema>,
  ctx: ToolContext,
  deps: {
    db: HarnessDatabase;
    events: RuntimeEventDispatcher;
    providers: ProviderRegistry;
    parentTools: ToolRegistry;
    budgets: ExecutionBudgets;
    getCustomAgents?: (workspaceRoot: string) => Map<string, ResolvedCustomAgent>;
  },
): Promise<{
  taskId: string;
  ok: boolean;
  subagent: string;
  summary: string;
  changedFiles: string[];
  artifactId?: string;
}> {
  const roleSpec = resolveSubagentSpec(item.subagent, ctx.workspaceRoot, deps.getCustomAgents);
  const ledger = ctx.budgetLedger ?? new SharedBudgetLedger(deps.budgets);
  const currentDepth = ctx.depth ?? 0;

  if (currentDepth >= ledger.maxDepth) {
    throw new HarnessError(
      "PERMISSION_DENIED",
      `Subagent delegation depth limit (${ledger.maxDepth}) exceeded`,
    );
  }
  if (ledger.activeChildren >= ledger.maxChildren) {
    throw new HarnessError(
      "BUDGET_EXCEEDED",
      `Subagent spawn cap (${ledger.maxChildren}) reached for this run`,
    );
  }

  // Enforce strict permission intersection with parent mode:
  if (ctx.mode === "plan" && !roleSpec.readOnly) {
    throw new HarnessError(
      "PERMISSION_DENIED",
      `Cannot delegate write-capable subagent "${item.subagent}" from read-only Plan mode`,
    );
  }
  const childMode: CodingMode = ctx.mode === "plan" || roleSpec.readOnly ? "plan" : "build";

  const exhausted = ledger.exhaustedReason();
  if (exhausted) {
    throw new HarnessError("BUDGET_EXCEEDED", exhausted);
  }

  const parentSession = deps.db.getSession(ctx.sessionId);
  if (!parentSession) {
    throw new HarnessError("NOT_FOUND", `Parent session not found: ${ctx.sessionId}`);
  }
  const provider = deps.providers.get(parentSession.providerId);

  const taskId = `task_${randomUUID().slice(0, 12)}`;
  const childSessionId = `sub_${randomUUID().slice(0, 12)}`;
  const childRunId = `subrun_${randomUUID().slice(0, 12)}`;
  const startedIso = new Date().toISOString();

  const taskRow: TaskRow = {
    id: taskId,
    sessionId: ctx.sessionId,
    runId: childRunId,
    parentTaskId: ctx.parentTaskId ?? ctx.runId,
    subagent: item.subagent,
    objective: item.objective,
    status: "queued",
    dependencies: [],
    progress: "Queued",
    tokensUsed: 0,
    toolsUsed: 0,
    artifactIds: [],
    startedAt: startedIso,
  };
  deps.db.upsertTask(taskRow);

  // Build isolated child registry with intersection of parent tools & role allowed tools.
  const subRegistry = new ToolRegistry();
  for (const tool of deps.parentTools.list("coding")) {
    if (!roleSpec.allowedTools.has(tool.name)) continue;
    if (childMode === "plan" && !tool.readOnly) continue;
    subRegistry.register(tool);
  }

  // Optional isolated Git worktree for safe parallel write tasks
  let childWorkspace = ctx.workspaceRoot;
  let tempWorktreeDir: string | undefined;
  if (item.isolateWorktree) {
    const wtRoot = mkdtempSync(join(tmpdir(), "alhacker-wt-"));
    const addRes = await runSubprocess({
      argv: ["git", "worktree", "add", "--detach", wtRoot],
      cwd: ctx.workspaceRoot,
      timeoutMs: 15_000,
      signal: ctx.signal,
    });
    if (addRes.exitCode === 0) {
      childWorkspace = wtRoot;
      tempWorktreeDir = wtRoot;
    } else {
      rmSync(wtRoot, { recursive: true, force: true });
      throw new HarnessError(
        "INTERNAL_ERROR",
        `Failed to create isolated git worktree: ${addRes.combinedOutput}`,
      );
    }
  }

  ledger.activeChildren += 1;
  taskRow.status = "running";
  taskRow.progress = "Running";
  deps.db.upsertTask(taskRow);

  try {
    const subPermissions = new PermissionEngine();
    const subExecutor = new ToolExecutor(subRegistry, subPermissions, deps.events);
    deps.db.createSession({
      id: childSessionId,
      title: `[${item.subagent}] ${item.objective.slice(0, 48)}`,
      workspaceRoot: childWorkspace,
      profile: "coding",
      mode: childMode,
      providerId: parentSession.providerId,
      modelId: parentSession.modelId,
      createdAt: startedIso,
      updatedAt: startedIso,
    });

    const childBudgets = ledger.createChildExecutionBudgets(item.maxSteps);
    const fullPrompt = [
      roleSpec.defaultPromptPrefix,
      `Objective: ${item.objective}`,
      item.acceptanceCriteria ? `Acceptance criteria: ${item.acceptanceCriteria}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const result = await executeAgentRun({
      sessionId: childSessionId,
      runId: childRunId,
      prompt: fullPrompt,
      workspaceRoot: childWorkspace,
      profile: "coding",
      mode: childMode,
      provider,
      modelId: parentSession.modelId,
      budgets: childBudgets,
      knownSecrets: ctx.knownSecrets,
      db: deps.db,
      events: deps.events,
      registry: subRegistry,
      executor: subExecutor,
      artifacts: ctx.artifacts,
      approvalHandler: childMode === "plan" ? undefined : ctx.approvalHandler,
      signal: ctx.signal,
      depth: currentDepth + 1,
      budgetLedger: ledger,
      parentTaskId: taskId,
    });

    let worktreeNote = "";
    let artifactId: string | undefined;
    if (tempWorktreeDir) {
      const diffRes = await runSubprocess({
        argv: ["git", "diff", "HEAD"],
        cwd: tempWorktreeDir,
        timeoutMs: 10_000,
        signal: ctx.signal,
      });
      if (diffRes.stdout.trim() && ctx.artifacts) {
        const saved = ctx.artifacts.saveText(`worktree_patch_${taskId}`, diffRes.stdout);
        artifactId = saved.artifactId;
        worktreeNote = `\n[Isolated worktree diff saved to artifact ${artifactId}]`;
      }
    }

    const conciseSummary = `${result.summary}${worktreeNote}`.slice(0, 4000);
    taskRow.status =
      result.outcome === "completed"
        ? "completed"
        : result.outcome === "cancelled"
          ? "cancelled"
          : result.outcome === "approval_required"
            ? "waiting_approval"
            : "failed";
    taskRow.progress = `${result.steps} step(s)`;
    taskRow.tokensUsed = result.usage.totalTokens;
    taskRow.artifactIds = artifactId ? [artifactId] : [];
    taskRow.summary = conciseSummary;
    taskRow.errorMessage = result.errorMessage;
    taskRow.endedAt = new Date().toISOString();
    deps.db.upsertTask(taskRow);

    return {
      taskId,
      ok: result.outcome === "completed",
      subagent: item.subagent,
      summary:
        result.outcome === "completed" ? conciseSummary : (result.errorMessage ?? conciseSummary),
      changedFiles: result.changedFiles,
      artifactId,
    };
  } catch (err) {
    taskRow.status = "failed";
    taskRow.errorMessage = err instanceof Error ? err.message : String(err);
    taskRow.endedAt = new Date().toISOString();
    deps.db.upsertTask(taskRow);
    throw err;
  } finally {
    ledger.activeChildren = Math.max(0, ledger.activeChildren - 1);
    if (tempWorktreeDir) {
      await runSubprocess({
        argv: ["git", "worktree", "remove", "--force", tempWorktreeDir],
        cwd: ctx.workspaceRoot,
        timeoutMs: 10_000,
        signal: new AbortController().signal,
      }).catch(() => undefined);
      rmSync(tempWorktreeDir, { recursive: true, force: true });
    }
  }
}

export function createTaskTool(deps: {
  db: HarnessDatabase;
  events: RuntimeEventDispatcher;
  providers: ProviderRegistry;
  parentTools: ToolRegistry;
  budgets: ExecutionBudgets;
  getCustomAgents?: (workspaceRoot: string) => Map<string, ResolvedCustomAgent>;
}): ToolDefinition<z.infer<typeof TaskInputSchema>> {
  return {
    name: "task",
    verb: "Subagent",
    description:
      "Delegate specialized subtasks (general, explore, research, implement, test, debug, review, or custom agents) with permission intersection and shared budgets.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: false,
    profiles: ["coding"],
    inputSchema: TaskInputSchema,
    describeTarget: (i) =>
      i.parallelTasks
        ? `${i.parallelTasks.length} subtasks`
        : `${i.subagent}: ${(i.objective ?? "").slice(0, 60)}`,
    async execute(input, ctx) {
      if (input.parallelTasks) {
        const items = input.parallelTasks;
        // Serialize overlapping non-isolated write subtasks cleanly; parallelize read-only or isolated-worktree subtasks up to MAX_PARALLEL_SUBAGENTS.
        const results: Array<Awaited<ReturnType<typeof runSingleSubagent>>> = [];
        const parallelQueue: Array<z.infer<typeof SubtaskItemSchema>> = [];
        const serialQueue: Array<z.infer<typeof SubtaskItemSchema>> = [];

        for (const it of items) {
          const roleSpec = resolveSubagentSpec(
            it.subagent,
            ctx.workspaceRoot,
            deps.getCustomAgents,
          );
          if (roleSpec.readOnly || it.isolateWorktree) {
            parallelQueue.push(it);
          } else {
            serialQueue.push(it);
          }
        }

        for (let i = 0; i < parallelQueue.length; i += MAX_PARALLEL_SUBAGENTS) {
          const batch = parallelQueue.slice(i, i + MAX_PARALLEL_SUBAGENTS);
          const batchResults = await Promise.all(batch.map((b) => runSingleSubagent(b, ctx, deps)));
          results.push(...batchResults);
        }

        for (const sItem of serialQueue) {
          results.push(await runSingleSubagent(sItem, ctx, deps));
        }

        const allOk = results.every((r) => r.ok);
        const changedFiles = Array.from(new Set(results.flatMap((r) => r.changedFiles)));
        const lines = results.map(
          (r) => `[${r.taskId}] ${r.subagent} (${r.ok ? "ok" : "failed"}): ${r.summary}`,
        );
        return {
          summary: `${results.filter((r) => r.ok).length}/${results.length} subtasks succeeded`,
          outputText: lines.join("\n\n"),
          changedFiles: changedFiles.length > 0 ? changedFiles : undefined,
          exitCode: allOk ? 0 : 1,
        };
      }

      const single = await runSingleSubagent(
        {
          subagent: input.subagent ?? "explore",
          objective: input.objective ?? "",
          acceptanceCriteria: input.acceptanceCriteria,
          isolateWorktree: input.isolateWorktree,
          maxSteps: input.maxSteps,
        },
        ctx,
        deps,
      );
      return {
        summary: `${single.subagent} ${single.ok ? "done" : "failed"} (${single.taskId})`,
        outputText: single.summary,
        changedFiles: single.changedFiles.length > 0 ? single.changedFiles : undefined,
        artifactId: single.artifactId,
        exitCode: single.ok ? 0 : 1,
      };
    },
  };
}
