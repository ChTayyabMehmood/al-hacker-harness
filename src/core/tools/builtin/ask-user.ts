import { z } from "zod";
import { HarnessError } from "../../../shared/errors.ts";
import type { ToolDefinition } from "../types.ts";

const AskUserInputSchema = z.object({
  question: z.string().min(1).max(1000),
  options: z.array(z.string().min(1)).max(8).optional(),
});

export const askUserTool: ToolDefinition<z.infer<typeof AskUserInputSchema>> = {
  name: "ask_user",
  verb: "Ask",
  description: "Ask the user for essential missing clarification or decision.",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: false,
  inputSchema: AskUserInputSchema,
  describeTarget(input) {
    return input.question.slice(0, 60);
  },
  async execute(input, ctx) {
    if (!ctx.onAskUser) {
      throw new HarnessError("APPROVAL_REQUIRED", `User input required: ${input.question}`);
    }
    const reply = await ctx.onAskUser(input.question, input.options);
    if (!reply.answered) {
      throw new HarnessError("APPROVAL_REQUIRED", `User did not answer: ${input.question}`);
    }
    return {
      summary: "received user response",
      outputText: reply.answer ?? "",
    };
  },
};
