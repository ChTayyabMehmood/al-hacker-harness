import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { relative } from "node:path";
import { z } from "zod";
import {
  atomicWriteFile,
  computeSimpleDiff,
  detectLineEnding,
  isProbablyBinary,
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
        if (op.content.includes("\0") || isProbablyBinary(Buffer.from(op.content, "utf8"))) {
          throw new HarnessError(
            "VALIDATION_ERROR",
            `Cannot create binary content via apply_patch: ${op.path}`,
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
        if (op.content.includes("\0") || isProbablyBinary(Buffer.from(op.content, "utf8"))) {
          throw new HarnessError(
            "VALIDATION_ERROR",
            `Cannot write binary content via apply_patch: ${op.path}`,
          );
        }
        let beforeRaw = "";
        if (existed) {
          const buf = readFileSync(resolved.canonicalPath);
          if (isProbablyBinary(buf)) {
            throw new HarnessError(
              "VALIDATION_ERROR",
              `Cannot replace binary file via apply_patch: ${op.path}`,
            );
          }
          beforeRaw = buf.toString("utf8");
        }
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
        const beforeBuf = readFileSync(resolved.canonicalPath);
        if (isProbablyBinary(beforeBuf)) {
          throw new HarnessError(
            "VALIDATION_ERROR",
            `Cannot modify binary file via apply_patch: ${op.path}`,
          );
        }
        const beforeRaw = beforeBuf.toString("utf8");
        const eol = detectLineEnding(beforeRaw);
        let working = beforeRaw.replace(/\r\n/g, "\n");

        for (const hunk of op.hunks) {
          if (hunk.newText.includes("\0")) {
            throw new HarnessError(
              "VALIDATION_ERROR",
              `Cannot inject null bytes via apply_patch: ${op.path}`,
            );
          }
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

    // Stage 2: Apply writes with structured rollback on unexpected I/O failure.
    const written: typeof staged = [];
    try {
      for (const item of staged) {
        if (ctx.signal.aborted) {
          throw new HarnessError("CANCELLED", "apply_patch aborted before completing all writes");
        }
        atomicWriteFile(item.canonicalPath, item.afterFinal, {
          createOnly: !item.existed,
          expectedContent: item.existed ? item.beforeRaw : undefined,
        });
        written.push(item);
      }
    } catch (err) {
      const rolledBack: string[] = [];
      const rollbackFailed: Array<{ path: string; error: string }> = [];
      for (const item of written.reverse()) {
        try {
          if (item.existed) {
            atomicWriteFile(item.canonicalPath, item.beforeRaw, {
              expectedContent: item.afterFinal,
            });
          } else if (existsSync(item.canonicalPath)) {
            if (readFileSync(item.canonicalPath, "utf8") !== item.afterFinal) {
              throw new HarnessError(
                "CONFLICT",
                `File changed during patch rollback: ${item.relPath}`,
              );
            }
            unlinkSync(item.canonicalPath);
          }
          rolledBack.push(item.relPath);
        } catch (rbErr) {
          rollbackFailed.push({
            path: item.relPath,
            error: rbErr instanceof Error ? rbErr.message : String(rbErr),
          });
        }
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      throw new HarnessError(
        err instanceof HarnessError ? err.code : "INTERNAL_ERROR",
        `apply_patch failed (${errMsg}). Rollback summary: restored [${rolledBack.join(", ") || "none"}], rollback failures [${rollbackFailed.map((f) => `${f.path}: ${f.error}`).join("; ") || "none"}].`,
        {
          cause: err,
          details: {
            rolledBackFiles: rolledBack,
            rollbackFailures: rollbackFailed,
            attemptedCount: staged.length,
            writtenCount: written.length,
          },
        },
      );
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
