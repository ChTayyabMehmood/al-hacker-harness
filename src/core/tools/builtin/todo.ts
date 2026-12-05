import { z } from "zod";
import type { ToolDefinition } from "../types.ts";

const TodoInputSchema = z.object({
  steps: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string().min(1).max(200),
      status: z.enum(["pending", "in_progress", "completed", "failed", "skipped"]),
    }),
  ),
});

export const todoTool: ToolDefinition<z.infer<typeof TodoInputSchema>> = {
  name: "todo",
  verb: "Plan",
  description: "Update the visible task plan with actual step states.",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: false,
  inputSchema: TodoInputSchema,
  describeTarget(input) {
    const done = input.steps.filter((s) => s.status === "completed").length;
    return `${done}/${input.steps.length} steps`;
  },
  async execute(input, ctx) {
    ctx.onPlanUpdate?.(input.steps);
    const done = input.steps.filter((s) => s.status === "completed").length;
    return {
      summary: `plan updated (${done}/${input.steps.length} completed)`,
      outputText: input.steps.map((s) => `[${s.status}] ${s.title}`).join("\n"),
    };
  },
};
