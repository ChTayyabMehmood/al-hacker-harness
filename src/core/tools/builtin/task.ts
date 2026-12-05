import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ExecutionBudgets } from "../../../config/schema.ts";
import type { HarnessDatabase } from "../../../infrastructure/database/sqlite.ts";
import { HarnessError } from "../../../shared/errors.ts";
import { executeAgentRun } from "../../agent/loop.ts";
import type { RuntimeEventDispatcher } from "../../events/dispatcher.ts";
import { PermissionEngine } from "../../permissions/engine.ts";
import type { ProviderRegistry } from "../../providers/registry.ts";
import { ToolExecutor, ToolRegistry } from "../registry.ts";
import type { ToolDefinition } from "../types.ts";

const TaskInputSchema = z.object({
  subagent: z.enum(["explore", "review"]),
  objective: z.string().min(1).max(2000),
});

const READ_ONLY_SUBAGENT_TOOLS = new Set([
  "echo",
  "ls",
  "glob",
  "read",
  "grep",
  "git_status",
  "git_diff",
]);

export function createTaskTool(deps: {
  db: HarnessDatabase;
  events: RuntimeEventDispatcher;
  providers: ProviderRegistry;
  parentTools: ToolRegistry;
  budgets: ExecutionBudgets;
}): ToolDefinition<z.infer<typeof TaskInputSchema>> {
  return {
    name: "task",
    verb: "Subagent",
    description:
      "Delegate a read-only Explore or Review investigation to a bounded subagent (max depth 1).",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: false,
    profiles: ["coding"],
    inputSchema: TaskInputSchema,
    describeTarget: (i) => `${i.subagent}: ${i.objective.slice(0, 60)}`,
    async execute(input, ctx) {
      const parentSession = deps.db.getSession(ctx.sessionId);
      if (!parentSession) {
        throw new HarnessError("NOT_FOUND", `Parent session not found: ${ctx.sessionId}`);
      }

      const provider = deps.providers.get(parentSession.providerId);

      // Build isolated read-only tool registry (no write/shell/task nesting).
      const subRegistry = new ToolRegistry();
      for (const tool of deps.parentTools.list("coding")) {
        if (READ_ONLY_SUBAGENT_TOOLS.has(tool.name)) {
          subRegistry.register(tool);
        }
      }

      const subPermissions = new PermissionEngine();
      const subEvents = deps.events;
      const subExecutor = new ToolExecutor(subRegistry, subPermissions, subEvents);

      const childSessionId = `sub_${randomUUID().slice(0, 12)}`;
      const childRunId = `subrun_${randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();

      deps.db.createSession({
        id: childSessionId,
        title: `[${input.subagent}] ${input.objective.slice(0, 48)}`,
        workspaceRoot: ctx.workspaceRoot,
        profile: "coding",
        mode: "plan",
        providerId: parentSession.providerId,
        modelId: parentSession.modelId,
        createdAt: now,
        updatedAt: now,
      });

      const subBudgets: ExecutionBudgets = {
        ...deps.budgets,
        maxSteps: Math.min(12, deps.budgets.maxSteps),
      };

      const promptPrefix =
        input.subagent === "explore"
          ? "Explore the repository read-only and return concise verified file paths and findings."
          : "Review the repository read-only for bugs, security risks, and missing tests; cite exact file paths.";

      const result = await executeAgentRun({
        sessionId: childSessionId,
        runId: childRunId,
        prompt: `${promptPrefix}\n\nObjective: ${input.objective}`,
        workspaceRoot: ctx.workspaceRoot,
        profile: "coding",
        mode: "plan",
        provider,
        modelId: parentSession.modelId,
        budgets: subBudgets,
        knownSecrets: ctx.knownSecrets,
        db: deps.db,
        events: subEvents,
        registry: subRegistry,
        executor: subExecutor,
        artifacts: ctx.artifacts,
        // Read-only subagent cannot silently elevate approvals.
        approvalHandler: undefined,
        signal: ctx.signal,
      });

      if (result.outcome !== "completed") {
        return {
          summary: `${input.subagent} ${result.outcome}`,
          outputText: result.errorMessage ?? result.summary,
          exitCode: 1,
        };
      }

      return {
        summary: `${input.subagent} done (${result.steps} steps)`,
        outputText: result.summary,
      };
    },
  };
}
