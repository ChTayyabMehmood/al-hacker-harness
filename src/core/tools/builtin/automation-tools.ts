import { z } from "zod";
import { HarnessError } from "../../../shared/errors.ts";
import {
  automationDefinition,
  naturalInput,
  updateDefinition,
} from "../../scheduler/automation-spec.ts";
import type { ToolDefinition } from "../types.ts";

import type { AgentProfileId, CodingMode } from "../../../config/schema.ts";

export type AutomationToolName = "automation_create" | "automation_manage";

export type DaemonToolName =
  | AutomationToolName
  | "submit_task"
  | "get_task_status"
  | "get_task_result"
  | "cancel_task"
  | "continue_task"
  | "list_tasks";

export interface AutomationGateway {
  invoke(name: DaemonToolName, input: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Register the active workspace as a daemon project so schedules/automations can run. */
  ensureWorkspaceProject?(profile: AgentProfileId, mode: CodingMode): Promise<string>;
}

const AutomationCreateSchema = z.object({
  definition: automationDefinition.optional(),
  natural: naturalInput.optional(),
});

const AutomationManageSchema = z.object({
  action: z.enum(["list", "show", "edit", "pause", "resume", "cancel", "history", "notifications"]),
  automationId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{1,96}$/)
    .optional(),
  patch: updateDefinition.omit({ automationId: true }).optional(),
  markRead: z.boolean().default(false),
});

function outputOf(result: Record<string, unknown>): string {
  return JSON.stringify(result, null, 2).slice(0, 12_000);
}

export function createAutomationTools(gateway: AutomationGateway): ToolDefinition<unknown>[] {
  const create: ToolDefinition<z.infer<typeof AutomationCreateSchema>> = {
    name: "automation_create",
    verb: "Automate",
    description:
      "Create a persistent daemon automation from structured settings or a natural-language schedule/trigger (run this task every 15 minutes, when a file changes, or on an application event). Steps run headless without an approval channel: use read-only inspection/report steps for autonomous monitoring; mutating steps pause for operator approval. Requires the ALHACKER daemon.",
    category: "write",
    risk: "medium",
    readOnly: false,
    concurrencySafe: false,
    inputSchema: AutomationCreateSchema,
    describeTarget: (input) =>
      input.definition?.name ?? input.natural?.request.slice(0, 100) ?? "automation",
    describeReason: () => "Register a persistent automation with the local daemon",
    resolvePermission: () => ({ category: "write", risk: "medium", readOnly: false }),
    async execute(input) {
      if (Boolean(input.definition) === Boolean(input.natural)) {
        throw new HarnessError(
          "VALIDATION_ERROR",
          "Supply exactly one of definition or natural input",
        );
      }
      const result = await gateway.invoke("automation_create", input);
      return {
        summary: "automation registered",
        outputText: outputOf(result),
        metadata: result,
      };
    },
  };

  const manage: ToolDefinition<z.infer<typeof AutomationManageSchema>> = {
    name: "automation_manage",
    verb: "Automations",
    description:
      "List, inspect, edit, pause, resume, cancel, or read history/notifications for persistent daemon automations.",
    category: "write",
    risk: "medium",
    readOnly: false,
    concurrencySafe: false,
    inputSchema: AutomationManageSchema,
    describeTarget: (input) =>
      input.automationId ? `${input.action} ${input.automationId}` : input.action,
    resolvePermission(input) {
      const readOnly =
        input.action === "list" ||
        input.action === "show" ||
        input.action === "history" ||
        input.action === "notifications";
      return {
        category: readOnly ? "read" : "write",
        risk: readOnly ? "low" : "medium",
        readOnly,
      };
    },
    canApproveSession: () => false,
    async execute(input) {
      const result = await gateway.invoke("automation_manage", input);
      return {
        summary: `automation ${input.action}`,
        outputText: outputOf(result),
        metadata: result,
      };
    },
  };

  return [
    create as unknown as ToolDefinition<unknown>,
    manage as unknown as ToolDefinition<unknown>,
  ];
}
