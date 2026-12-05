import { existsSync, readFileSync, unlinkSync } from "node:fs";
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

const PatchOperationSchema = z.object({
  path: z.string().min(1),
  action: z.enum(["create", "modify", "replace"]),
  hunks: z
    .array(
      z.object({
        oldText: z.string().min(1),
        newText: z.string(),
      }),
    )
    .optional(),
  content: z.string().optional(),
});

const ApplyPatchInputSchema = z.object({
  operations: z.array(PatchOperationSchema).min(1).max(30),
});

export const applyPatchTool: ToolDefinition<z.infer<typeof ApplyPatchInputSchema>> = {
  name: "apply_patch",
  verb: "Patch",
  description:
    "Apply structured multi-file changes atomically after pre-validating all paths and bases.",
  category: "write",
  risk: "medium",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["coding"],
  inputSchema: ApplyPatchInputSchema,
  describeTarget(input) {
    if (input.operations.length === 1) {
      return input.operations[0]?.path ?? "patch";
    }
    return `${input.operations.length} files`;
  },
  resolvePaths(input) {
    return input.operations.map((op) => op.path);
  },
  describeReason(input) {
    return `Apply patch to ${input.operations.map((o) => o.path).join(", ")}`;
  },
  async execute(input, ctx) {
    // Stage 1: Validate every file and compute resulting text before mutating anything.
    const staged: Array<{
      canonicalPath: string;
      relPath: string;
      existed: boolean;
      beforeRaw: string;
      afterFinal: string;
    }> = [];

    for (const op of input.operations) {
      const resolved = resolveCanonicalTarget(op.path, ctx.workspaceRoot);
      const existed = existsSync(resolved.canonicalPath);
      const relPath = relative(ctx.workspaceRoot, resolved.canonicalPath).replace(/\\/g, "/");

      if (op.action === "create") {
        if (existed) {
          throw new HarnessError("CONFLICT", `Cannot create existing file: ${op.path}`);
        }
        if (op.content === undefined) {
          throw new HarnessError(
            "VALIDATION_ERROR",
            `create operation requires content: ${op.path}`,
          );
        }
        staged.push({
          canonicalPath: resolved.canonicalPath,
          relPath,
          existed: false,
          beforeRaw: "",
          afterFinal: normalizeLineEndings(op.content, "\n"),
        });
      } else if (op.action === "replace") {
        if (op.content === undefined) {
          throw new HarnessError(
            "VALIDATION_ERROR",
            `replace operation requires content: ${op.path}`,
          );
        }
        const beforeRaw = existed ? readFileSync(resolved.canonicalPath, "utf8") : "";
        const eol = existed ? detectLineEnding(beforeRaw) : "\n";
        staged.push({
          canonicalPath: resolved.canonicalPath,
          relPath,
          existed,
          beforeRaw,
          afterFinal: normalizeLineEndings(op.content, eol),
        });
      } else {
        if (!existed) {
          throw new HarnessError("NOT_FOUND", `Cannot modify missing file: ${op.path}`);
        }
        if (!op.hunks || op.hunks.length === 0) {
          throw new HarnessError("VALIDATION_ERROR", `modify operation requires hunks: ${op.path}`);
        }
        const beforeRaw = readFileSync(resolved.canonicalPath, "utf8");
        const eol = detectLineEnding(beforeRaw);
        let working = beforeRaw.replace(/\r\n/g, "\n");

        for (const hunk of op.hunks) {
          const oldLf = hunk.oldText.replace(/\r\n/g, "\n");
          const newLf = hunk.newText.replace(/\r\n/g, "\n");
          const occurrences = working.split(oldLf).length - 1;
          if (occurrences === 0) {
            throw new HarnessError("CONFLICT", `Stale hunk in ${op.path}: oldText not found`);
          }
          if (occurrences > 1) {
            throw new HarnessError(
              "CONFLICT",
              `Ambiguous hunk in ${op.path}: matched ${occurrences} times`,
            );
          }
          working = working.replace(oldLf, () => newLf);
        }

        staged.push({
          canonicalPath: resolved.canonicalPath,
          relPath,
          existed: true,
          beforeRaw,
          afterFinal: normalizeLineEndings(working, eol),
        });
      }
    }

    // Stage 2: Apply writes with rollback on unexpected I/O failure.
    const written: typeof staged = [];
    try {
      for (const item of staged) {
        atomicWriteFile(item.canonicalPath, item.afterFinal);
        written.push(item);
      }
    } catch (err) {
      for (const item of written.reverse()) {
        try {
          if (item.existed) {
            atomicWriteFile(item.canonicalPath, item.beforeRaw);
          } else {
            unlinkSync(item.canonicalPath);
          }
        } catch {
          // Best-effort rollback.
        }
      }
      throw err;
    }

    let totalAdded = 0;
    let totalRemoved = 0;
    const diffs: string[] = [];
    for (const item of staged) {
      const diff = computeSimpleDiff(item.relPath, item.beforeRaw, item.afterFinal);
      totalAdded += diff.added;
      totalRemoved += diff.removed;
      diffs.push(diff.unified);
    }

    return {
      summary: `${staged.length} file(s) patched (+${totalAdded} −${totalRemoved})`,
      outputText: `Patched ${staged.map((s) => s.relPath).join(", ")} (+${totalAdded} −${totalRemoved})`,
      changedFiles: staged.map((s) => s.relPath),
      diffPreview: diffs.join("\n\n"),
    };
  },
};
