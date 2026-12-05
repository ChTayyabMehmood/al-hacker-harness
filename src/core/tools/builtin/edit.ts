import { existsSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { z } from "zod";
import {
  atomicWriteFile,
  computeSimpleDiff,
  detectLineEnding,
  normalizeLineEndings,
} from "../../../infrastructure/filesystem/safe-io.ts";
import { HarnessError } from "../../../shared/errors.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const EditInputSchema = z.object({
  path: z.string().min(1),
  oldText: z.string().min(1),
  newText: z.string(),
  replaceAll: z.boolean().default(false),
});

export const editTool: ToolDefinition<z.infer<typeof EditInputSchema>> = {
  name: "edit",
  verb: "Edit",
  description: "Replace exact text in an existing file; fails if missing or ambiguous.",
  category: "write",
  risk: "medium",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["coding"],
  inputSchema: EditInputSchema,
  describeTarget(input) {
    return input.path;
  },
  resolvePath(input) {
    return input.path;
  },
  describeReason(input) {
    return `Edit ${input.path}`;
  },
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
    if (!existsSync(resolved.canonicalPath)) {
      throw new HarnessError("NOT_FOUND", `File not found: ${input.path}`);
    }
    const beforeRaw = readFileSync(resolved.canonicalPath, "utf8");
    const eol = detectLineEnding(beforeRaw);
    const beforeLf = beforeRaw.replace(/\r\n/g, "\n");
    const oldLf = input.oldText.replace(/\r\n/g, "\n");
    const newLf = input.newText.replace(/\r\n/g, "\n");

    const parts = beforeLf.split(oldLf);
    const occurrences = parts.length - 1;
    if (occurrences === 0) {
      throw new HarnessError(
        "CONFLICT",
        `oldText not found in ${input.path}; file may be stale or match is inaccurate`,
      );
    }
    if (occurrences > 1 && !input.replaceAll) {
      throw new HarnessError(
        "CONFLICT",
        `Ambiguous edit: oldText matched ${occurrences} times in ${input.path}. Provide more context or set replaceAll=true`,
      );
    }

    const afterLf = input.replaceAll ? parts.join(newLf) : beforeLf.replace(oldLf, () => newLf);
    const afterFinal = normalizeLineEndings(afterLf, eol);

    atomicWriteFile(resolved.canonicalPath, afterFinal);
    const rel = relative(ctx.workspaceRoot, resolved.canonicalPath).replace(/\\/g, "/");
    const diff = computeSimpleDiff(rel, beforeRaw, afterFinal);

    return {
      summary: `${rel} (+${diff.added} −${diff.removed})`,
      outputText: `Edited ${rel} (+${diff.added} −${diff.removed})`,
      changedFiles: [rel],
      diffPreview: diff.unified,
    };
  },
};
