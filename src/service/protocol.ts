import { z } from "zod";

export const id = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{1,96}$/);
const objective = z.string().trim().min(1).max(12_000);
const requestKey = z.string().trim().min(1).max(120).optional();
export const taskTools = {
  submit_task: {
    description: "Queue an objective in an authorized project and return its durable task ID.",
    input: z.object({ objective, project: id.optional(), requestKey }),
  },
  get_task_status: {
    description: "Read the current state and measured progress of a task you own.",
    input: z.object({ taskId: id }),
  },
  get_task_result: {
    description: "Retrieve a stored task result or its current status if still running.",
    input: z.object({ taskId: id }),
  },
  cancel_task: {
    description: "Cancel queued work or request cancellation of an active task you own.",
    input: z.object({ taskId: id }),
  },
  continue_task: {
    description: "Queue new instructions in a finished task's existing conversation.",
    input: z.object({ taskId: id, objective, requestKey }),
  },
  list_tasks: { description: "List your most recent tasks.", input: z.object({}) },
  list_projects: { description: "List projects granted to this client.", input: z.object({}) },
  select_project: {
    description: "Set the default project for this MCP session.",
    input: z.object({ project: id }),
  },
  get_system_info: {
    description: "Read the platform, architecture, and harness runtime version.",
    input: z.object({}),
  },
  remember: {
    description: "Store information in your private memory for the selected project.",
    input: z.object({ title: z.string().trim().min(1).max(160), content: objective }),
  },
  recall: {
    description: "Search your private memory for the selected project.",
    input: z.object({ query: z.string().max(300).optional() }),
  },
  list_pending_approvals: {
    description: "Inspect your tasks waiting for permission from the local operator.",
    input: z.object({}),
  },
};

export const projectInput = z.object({
  id,
  name: z.string().trim().min(1).max(160),
  path: z.string().min(1).max(4096),
  profile: z.enum(["coding", "personal"]).default("coding"),
  mode: z.enum(["plan", "build"]).default("plan"),
  aliases: z.array(id).max(16).default([]),
  provider: id.optional(),
  model: z.string().trim().min(1).max(150).optional(),
});
export const localRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("status") }),
  z.object({ action: z.literal("stop") }),
  z.object({ action: z.literal("add_project"), project: projectInput }),
  z.object({ action: z.literal("create_client"), client: id }),
  z.object({ action: z.literal("rotate_client"), client: id }),
  z.object({ action: z.literal("grant"), client: id, project: id }),
  z.object({ action: z.literal("revoke"), client: id, project: id }),
  z.object({ action: z.literal("approvals") }),
  z.object({ action: z.literal("decide"), approvalId: id, allow: z.boolean() }),
  z.object({
    action: z.literal("tool"),
    name: z.enum(Object.keys(taskTools) as [keyof typeof taskTools, ...(keyof typeof taskTools)[]]),
    input: z.unknown(),
    selected: id.optional(),
    asClient: id.optional(),
  }),
]);
export type LocalRequest = z.input<typeof localRequest>;
