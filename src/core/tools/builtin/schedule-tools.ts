import { z } from "zod";
import { HarnessError } from "../../../shared/errors.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { TaskScheduler } from "../../scheduler/scheduler.ts";
import type { ToolDefinition } from "../types.ts";

const ScheduleTaskSchema = z.object({
  name: z.string().min(1).max(120).describe("Short human-readable task name"),
  prompt: z.string().min(1).max(8000).describe("Objective to execute on each firing"),
  schedule: z
    .string()
    .min(1)
    .max(120)
    .describe("every:15m, once:10m, once:<ISO-8601>, or a standard 5-field cron expression"),
  timezone: z.string().min(1).max(64).optional().describe("IANA timezone (default local)"),
  workspace: z
    .string()
    .optional()
    .describe("Workspace relative to the active workspace (default: active workspace)"),
});

export interface ScheduleToolOptions {
  ensureDaemonProject?: () => Promise<string>;
}

export function createScheduleTaskTool(
  scheduler: TaskScheduler,
  options: ScheduleToolOptions = {},
): ToolDefinition<z.infer<typeof ScheduleTaskSchema>> {
  return {
    name: "schedule_task",
    verb: "Schedule",
    description:
      "Create a real persistent recurring/one-shot task. It runs through the existing daemon scheduler when `alhacker daemon start --schedules` is active. Scheduled runs are headless: use read-only inspection/report objectives; mutating steps pause for local approval.",
    category: "write",
    risk: "medium",
    readOnly: false,
    concurrencySafe: false,
    inputSchema: ScheduleTaskSchema,
    describeTarget: (i) => `${i.schedule} · ${i.name}`,
    resolvePath: (i) => i.workspace ?? ".",
    describeReason: (i) => `Register persistent schedule "${i.name}" (${i.schedule})`,
    async execute(input, ctx) {
      const workspace = resolveCanonicalTarget(input.workspace ?? ".", ctx.workspaceRoot);
      const activeWorkspace = resolveCanonicalTarget(".", ctx.workspaceRoot);
      if (!workspace.insideWorkspace || workspace.canonicalPath !== activeWorkspace.canonicalPath) {
        throw new HarnessError(
          "PERMISSION_DENIED",
          "Scheduled tasks must target the active workspace root",
        );
      }
      let projectWarning = "";
      if (options.ensureDaemonProject) {
        try {
          await options.ensureDaemonProject();
        } catch {
          projectWarning =
            "\nWarning: daemon project registration was unavailable. The schedule is stored, but the daemon will not queue it until the workspace is registered with the same profile/mode.";
        }
      }
      const task = scheduler.createTask({
        name: input.name,
        prompt: input.prompt,
        schedule: input.schedule,
        timezone: input.timezone,
        workspaceRoot: workspace.canonicalPath,
        profile: "unified",
        mode: "build",
      });
      return {
        summary: `registered ${task.id} (${task.cronOrInterval})`,
        outputText:
          [
            `Scheduled task registered: ${task.id}`,
            `name: ${task.name}`,
            `schedule: ${task.cronOrInterval} (${task.timezone})`,
            `next run: ${task.nextRunAt}`,
            `workspace: ${task.workspaceRoot}`,
            "profile: unified/build (managed background execution)",
            "Execution requires the ALHACKER daemon running with --schedules.",
          ].join("\n") + projectWarning,
      };
    },
  };
}

const ScheduleManageSchema = z.object({
  action: z.enum(["list", "show", "pause", "resume", "delete", "history"]),
  taskId: z.string().optional(),
  limit: z.number().int().min(1).max(100).default(20),
});

export function createScheduleManageTool(
  scheduler: TaskScheduler,
): ToolDefinition<z.infer<typeof ScheduleManageSchema>> {
  const owned = (input: { taskId?: string }, workspaceRoot: string) => {
    if (!input.taskId) throw new HarnessError("VALIDATION_ERROR", "taskId is required");
    const task = scheduler.listTasks().find((t) => t.id === input.taskId);
    if (!task) throw new HarnessError("NOT_FOUND", `Scheduled task not found: ${input.taskId}`);
    const current = resolveCanonicalTarget(task.workspaceRoot, workspaceRoot);
    const expected = resolveCanonicalTarget(workspaceRoot, workspaceRoot);
    if (current.canonicalPath !== expected.canonicalPath) {
      throw new HarnessError("PERMISSION_DENIED", "Scheduled task belongs to another workspace");
    }
    return task;
  };

  const visible = (workspaceRoot: string) => {
    const root = resolveCanonicalTarget(workspaceRoot, workspaceRoot).canonicalPath;
    return scheduler
      .listTasks()
      .filter((t) => resolveCanonicalTarget(t.workspaceRoot, workspaceRoot).canonicalPath === root);
  };

  return {
    name: "schedule_manage",
    verb: "Schedules",
    description:
      "Inspect, pause, resume, delete, or read history for persistent scheduled tasks in the active workspace.",
    category: "write",
    risk: "medium",
    readOnly: false,
    concurrencySafe: false,
    inputSchema: ScheduleManageSchema,
    describeTarget: (i) => (i.taskId ? `${i.action} ${i.taskId}` : i.action),
    resolvePath: () => ".",
    resolvePermission(input) {
      const readOnly =
        input.action === "list" || input.action === "show" || input.action === "history";
      return {
        category: input.action === "delete" ? "delete" : readOnly ? "read" : "write",
        risk: input.action === "delete" ? "high" : readOnly ? "low" : "medium",
        readOnly,
      };
    },
    async execute(input, ctx) {
      if (input.action === "list") {
        const tasks = visible(ctx.workspaceRoot);
        return {
          summary: `${tasks.length} scheduled task(s)`,
          outputText:
            tasks
              .map(
                (t) =>
                  `${t.id}  [${t.enabled ? "enabled" : "paused"}]  ${t.cronOrInterval}  next=${t.nextRunAt}  last=${t.lastOutcome ?? "-"}  ${t.name}`,
              )
              .join("\n") || "No scheduled tasks in this workspace.",
        };
      }
      const task = owned(input, ctx.workspaceRoot);
      if (input.action === "show") {
        return {
          summary: `${task.id}`,
          outputText: JSON.stringify(task, null, 2),
        };
      }
      if (input.action === "history") {
        const runs = scheduler.listHistory(task.id, input.limit);
        return {
          summary: `${runs.length} run(s)`,
          outputText:
            runs
              .map(
                (r) =>
                  `${r.id}  [${r.status}]  outcome=${r.outcome ?? "-"}  ${r.startedAt}${r.errorMessage ? `  error=${r.errorMessage}` : ""}`,
              )
              .join("\n") || "No runs recorded for this task.",
        };
      }
      if (input.action === "pause") {
        const updated = scheduler.setEnabled(task.id, false);
        return { summary: `paused ${task.id}`, outputText: JSON.stringify(updated) };
      }
      if (input.action === "resume") {
        const updated = scheduler.setEnabled(task.id, true);
        return { summary: `resumed ${task.id}`, outputText: JSON.stringify(updated) };
      }
      const removed = scheduler.deleteTask(task.id);
      if (!removed) throw new HarnessError("NOT_FOUND", `Scheduled task not found: ${task.id}`);
      return {
        summary: `deleted ${task.id}`,
        outputText: `Deleted scheduled task ${task.id} (${task.name}).`,
      };
    },
  };
}
