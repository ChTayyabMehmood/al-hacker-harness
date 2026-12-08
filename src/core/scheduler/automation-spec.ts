import { z } from "zod";
import { HarnessError } from "../../shared/errors.ts";

export const automationId = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{1,96}$/);
const label = z.string().trim().min(1).max(160);
const objective = z.string().trim().min(1).max(8_000);
const workspacePath = z.string().trim().min(1).max(512);
export const stepsInput = z.array(objective).min(1).max(5);

export const triggerInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("schedule"),
    expression: z.string().trim().min(1).max(120),
    timezone: z.string().min(1).max(64).default("UTC"),
  }),
  z.object({
    kind: z.literal("file"),
    path: workspacePath,
    event: z.enum(["created", "changed", "deleted"]),
  }),
  z.object({
    kind: z.literal("condition"),
    path: workspacePath,
    state: z.enum(["exists", "missing", "nonempty"]),
  }),
  z.object({ kind: z.literal("application"), event: automationId }),
  z.object({ kind: z.literal("webhook") }),
]);
export type AutomationTrigger = z.output<typeof triggerInput>;
export const automationDefinition = z.object({
  name: label,
  project: automationId.optional(),
  trigger: triggerInput,
  steps: stepsInput.optional(),
  workflow: automationId.optional(),
  maxRuns: z.number().int().min(1).max(1000).default(100),
  notify: z.boolean().default(true),
  rememberResult: z.boolean().default(false),
});
export const naturalInput = z.object({
  request: objective,
  project: automationId.optional(),
  timezone: z.string().min(1).max(64).default("UTC"),
  name: label.optional(),
});
export const workflowInput = z.object({
  id: automationId,
  project: automationId.optional(),
  steps: stepsInput,
});
export const automationRef = z.object({ automationId });
export const updateDefinition = z.object({
  automationId,
  name: label.optional(),
  trigger: triggerInput.optional(),
  steps: stepsInput.optional(),
  maxRuns: z.number().int().min(1).max(1000).optional(),
  notify: z.boolean().optional(),
  rememberResult: z.boolean().optional(),
});

const units: Record<string, string> = { second: "s", minute: "m", hour: "h", day: "d" };

export function parseNaturalAutomation(
  input: z.output<typeof naturalInput>,
): z.output<typeof automationDefinition> {
  const text = input.request.trim();
  const durationFirst =
    /^(every|in)\s+(\d+)\s+(seconds?|minutes?|hours?|days?)\s*[,;:]\s*(.+)$/is.exec(text);
  const durationLast = /^(.+?)\s+(every|in)\s+(\d+)\s+(seconds?|minutes?|hours?|days?)\.?$/is.exec(
    text,
  );
  const day = /^every day at (\d{1,2}):(\d{2})\s*[,;:]\s*(.+)$/is.exec(text);
  const absolute = /^on\s+(\S+T\S+)\s*[,;]\s*(.+)$/is.exec(text);
  const guard = /^when\s+file\s+"([^"]+)"\s+(exists|is missing|is nonempty)\s*[,;:]\s*(.+)$/is.exec(
    text,
  );
  const file = /^when\s+file\s+"([^"]+)"\s+is\s+(created|changed|deleted)\s*[,;:]\s*(.+)$/is.exec(
    text,
  );
  let action: string | undefined;
  let trigger: z.input<typeof triggerInput> | undefined;
  if (durationFirst || durationLast) {
    const [, when, amount, unit, instructions] = durationFirst ?? [
      undefined,
      durationLast?.[2],
      durationLast?.[3],
      durationLast?.[4],
      durationLast?.[1],
    ];
    action = instructions;
    const suffix = units[unit?.toLowerCase().replace(/s$/, "") ?? ""];
    trigger = {
      kind: "schedule",
      expression: `${when?.toLowerCase() === "in" ? "once" : "every"}:${amount}${suffix}`,
      timezone: input.timezone,
    };
  } else if (day) {
    action = day[3];
    trigger = {
      kind: "schedule",
      expression: `${Number(day[2])} ${Number(day[1])} * * *`,
      timezone: input.timezone,
    };
  } else if (absolute) {
    action = absolute[2];
    trigger = { kind: "schedule", expression: `once:${absolute[1]}`, timezone: input.timezone };
  } else if (guard) {
    action = guard[3];
    trigger = {
      kind: "condition",
      path: guard[1] ?? "",
      state:
        guard[2]?.toLowerCase() === "exists"
          ? "exists"
          : guard[2]?.toLowerCase().endsWith("nonempty")
            ? "nonempty"
            : "missing",
    };
  } else if (file) {
    action = file[3];
    trigger = triggerInput.parse({ kind: "file", path: file[1], event: file[2]?.toLowerCase() });
  }
  if (!action || !trigger) {
    throw new HarnessError(
      "VALIDATION_ERROR",
      "Use a clear schedule such as “Every 15 minutes, review the status” or a structured trigger.",
    );
  }
  return automationDefinition.parse({
    name: input.name ?? action.slice(0, 80),
    project: input.project,
    trigger,
    steps: [action],
  });
}
