import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import {
  atomicWriteFile,
  computeSimpleDiff,
  detectLineEnding,
  normalizeLineEndings,
} from "../../../infrastructure/filesystem/safe-io.ts";
import { HarnessError } from "../../../shared/errors.ts";
import { formatTargetPath, resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const WriteInputSchema = z.object({
  path: z.string().min(1).describe("File path to create or overwrite (creates parent dirs)"),
  content: z.string().describe("Full UTF-8 file content to write"),
  overwrite: z.boolean().default(true).describe("Allow overwriting existing files (default true)"),
});

export const writeTool: ToolDefinition<z.infer<typeof WriteInputSchema>> = {
  name: "write",
  verb: "Write",
  description:
    "Create a new file or overwrite an existing UTF-8 file atomically (automatically creating parent directories). Prefer `edit` for partial modifications.",
  category: "write",
  risk: "medium",
  readOnly: false,
  concurrencySafe: false,
  inputSchema: WriteInputSchema,
  describeTarget(input) {
    return input.path;
  },
  resolvePath(input) {
    return input.path;
  },
  describeReason(input) {
    return `Create or update ${input.path}`;
  },
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
    const existed = existsSync(resolved.canonicalPath);
    if (existed && !input.overwrite) {
      throw new HarnessError("CONFLICT", `File already exists and overwrite=false: ${input.path}`);
    }

    const beforeText = existed ? readFileSync(resolved.canonicalPath, "utf8") : "";
    const eol = existed ? detectLineEnding(beforeText) : "\n";
    const nextText = normalizeLineEndings(input.content, eol);

    atomicWriteFile(resolved.canonicalPath, nextText);
    const rel = formatTargetPath(resolved, ctx.workspaceRoot, input.path);
    const diff = computeSimpleDiff(rel, beforeText, nextText);

    return {
      summary: `${existed ? "updated" : "created"} ${rel} (+${diff.added} −${diff.removed})`,
      outputText: `${existed ? "Updated" : "Created"} ${rel} (+${diff.added} −${diff.removed})`,
      changedFiles: [rel],
      diffPreview: diff.unified,
    };
  },
};
