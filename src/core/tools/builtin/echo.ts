import { z } from "zod";
import type { ToolDefinition } from "../types.ts";

const EchoInputSchema = z.object({
  message: z.string().min(1).max(2000),
});

export const echoTool: ToolDefinition<z.infer<typeof EchoInputSchema>> = {
  name: "echo",
  verb: "Echo",
  description: "Deterministic echo fixture tool for runtime verification.",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  inputSchema: EchoInputSchema,
  describeTarget(input) {
    return input.message.slice(0, 60);
  },
  async execute(input) {
    return {
      summary: `echoed ${input.message.length} chars`,
      outputText: input.message,
    };
  },
};
