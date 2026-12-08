import { z } from "zod";
import type { AutomationGateway } from "./automation-tools.ts";
import type { ToolDefinition } from "../types.ts";

const SubmitSchema = z.object({
  objective: z
    .string()
    .min(1)
    .max(12_000)
    .describe("Complete objective for the persistent daemon task"),
  requestKey: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .describe("Optional idempotency key; repeating the same key is deduplicated"),
});

const TaskRefSchema = z.object({
  taskId: z.string().min(1).max(120),
});

const ContinueSchema = z.object({
  taskId: z.string().min(1).max(120),
  objective: z.string().min(1).max(12_000),
  requestKey: z.string().min(1).max(120).optional(),
});

const ListSchema = z.object({});

function output(result: Record<string, unknown>): string {
  return JSON.stringify(result, null, 2).slice(0, 12_000);
}

/**
 * Native bridge to the existing persistent daemon task queue. It submits work
 * to the same ExecutionService/MCP store and never starts a second queue.
 */
export function createDaemonTaskTools(gateway: AutomationGateway): ToolDefinition<unknown>[] {
  const submit: ToolDefinition<z.infer<typeof SubmitSchema>> = {
    name: "background_task_submit",
    verb: "Background",
    description:
      "Submit a durable background task to the ALHACKER daemon queue for the active workspace and return its task ID. Requires the daemon; managed tasks are workspace-scoped.",
    category: "execute",
    risk: "medium",
    readOnly: false,
    concurrencySafe: false,
    inputSchema: SubmitSchema,
    describeTarget: (input) => input.objective.slice(0, 100).replace(/\s+/g, " "),
    describeReason: () => "Submit durable work to the local daemon task queue",
    canApproveSession: () => true,
    async execute(input) {
      const result = await gateway.invoke("submit_task", input);
      return {
        summary: `queued ${String(result.taskId ?? "task")}`,
        outputText: output(result),
        metadata: result,
      };
    },
  };

  const status: ToolDefinition<z.infer<typeof TaskRefSchema>> = {
    name: "background_task_status",
    verb: "TaskStatus",
    description: "Read the status and measured progress of a daemon background task.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: TaskRefSchema,
    describeTarget: (input) => input.taskId,
    async execute(input) {
      const result = await gateway.invoke("get_task_status", input);
      return { summary: `task ${input.taskId}`, outputText: output(result), metadata: result };
    },
  };

  const resultTool: ToolDefinition<z.infer<typeof TaskRefSchema>> = {
    name: "background_task_result",
    verb: "TaskResult",
    description: "Read the persisted result of a daemon background task still in history.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: TaskRefSchema,
    describeTarget: (input) => input.taskId,
    async execute(input) {
      const result = await gateway.invoke("get_task_result", input);
      return { summary: `result ${input.taskId}`, outputText: output(result), metadata: result };
    },
  };

  const cancel: ToolDefinition<z.infer<typeof TaskRefSchema>> = {
    name: "background_task_cancel",
    verb: "TaskCancel",
    description: "Cancel a queued or running daemon background task owned by this operator.",
    category: "execute",
    risk: "medium",
    readOnly: false,
    concurrencySafe: false,
    inputSchema: TaskRefSchema,
    describeTarget: (input) => input.taskId,
    describeReason: (input) => `Cancel daemon task ${input.taskId}`,
    canApproveSession: () => false,
    async execute(input) {
      const value = await gateway.invoke("cancel_task", input);
      return { summary: `cancelled ${input.taskId}`, outputText: output(value), metadata: value };
    },
  };

  const list: ToolDefinition<z.infer<typeof ListSchema>> = {
    name: "background_task_list",
    verb: "TaskList",
    description: "List recent daemon background tasks and their states.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: ListSchema,
    describeTarget: () => "daemon tasks",
    async execute() {
      const value = await gateway.invoke("list_tasks", {});
      return { summary: "daemon task list", outputText: output(value), metadata: value };
    },
  };

  const continueTask: ToolDefinition<z.infer<typeof ContinueSchema>> = {
    name: "background_task_continue",
    verb: "TaskContinue",
    description: "Queue additional instructions into a finished daemon task's existing session.",
    category: "execute",
    risk: "medium",
    readOnly: false,
    concurrencySafe: false,
    inputSchema: ContinueSchema,
    describeTarget: (input) => input.taskId,
    describeReason: (input) => `Continue daemon task ${input.taskId}`,
    canApproveSession: () => true,
    async execute(input) {
      const value = await gateway.invoke("continue_task", input);
      return { summary: `continued ${input.taskId}`, outputText: output(value), metadata: value };
    },
  };

  return [
    submit,
    status,
    resultTool,
    cancel,
    list,
    continueTask,
  ] as unknown as ToolDefinition<unknown>[];
}
