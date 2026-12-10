import { mkdirSync } from "node:fs";
import { z } from "zod";
import { formatTargetPath, resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const MkdirSchema = z.object({ path: z.string().min(1) });
export const mkdirTool: ToolDefinition<z.infer<typeof MkdirSchema>> = {
  name: "mkdir",
  verb: "Mkdir",
  description:
    "Create a directory inside the workspace, or at an approved external path (supports ~/ paths).",
  category: "write",
  risk: "low",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["coding"],
  inputSchema: MkdirSchema,
  describeTarget: (i) => i.path,
  resolvePath: (i) => i.path,
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
    mkdirSync(resolved.canonicalPath, { recursive: true });
    const display = formatTargetPath(resolved, ctx.workspaceRoot, input.path);
    return { summary: `created ${display}`, outputText: `Created directory ${display}` };
  },
};
