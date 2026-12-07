import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { z } from "zod";
import { HarnessError } from "../../../shared/errors.ts";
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
  profiles: ["coding", "personal"],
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

const MoveSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  overwrite: z.boolean().default(false),
});
export const moveTool: ToolDefinition<z.infer<typeof MoveSchema>> = {
  name: "move",
  verb: "Move",
  description: "Move or rename a file/folder inside the workspace without silent overwrites.",
  category: "write",
  risk: "medium",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: MoveSchema,
  describeTarget: (i) => `${i.from} -> ${i.to}`,
  resolvePath: (i) => i.from,
  resolvePaths: (i) => [i.from, i.to],
  async execute(input, ctx) {
    const src = resolveCanonicalTarget(input.from, ctx.workspaceRoot);
    const dst = resolveCanonicalTarget(input.to, ctx.workspaceRoot);
    if (!existsSync(src.canonicalPath)) {
      throw new HarnessError("NOT_FOUND", `Source not found: ${input.from}`);
    }
    if (existsSync(dst.canonicalPath) && !input.overwrite) {
      throw new HarnessError("CONFLICT", `Destination already exists: ${input.to}`);
    }
    mkdirSync(dirname(dst.canonicalPath), { recursive: true });
    renameSync(src.canonicalPath, dst.canonicalPath);
    const relFrom = relative(ctx.workspaceRoot, src.canonicalPath);
    const relTo = relative(ctx.workspaceRoot, dst.canonicalPath);
    return {
      summary: `moved ${relFrom} -> ${relTo}`,
      outputText: `Moved ${relFrom} -> ${relTo}`,
      changedFiles: [relFrom, relTo],
    };
  },
};

const CopySchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  overwrite: z.boolean().default(false),
});
export const copyTool: ToolDefinition<z.infer<typeof CopySchema>> = {
  name: "copy",
  verb: "Copy",
  description: "Copy a file safely inside the workspace.",
  category: "write",
  risk: "low",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: CopySchema,
  describeTarget: (i) => `${i.from} -> ${i.to}`,
  resolvePath: (i) => i.from,
  resolvePaths: (i) => [i.from, i.to],
  async execute(input, ctx) {
    const src = resolveCanonicalTarget(input.from, ctx.workspaceRoot);
    const dst = resolveCanonicalTarget(input.to, ctx.workspaceRoot);
    if (!existsSync(src.canonicalPath)) {
      throw new HarnessError("NOT_FOUND", `Source not found: ${input.from}`);
    }
    if (existsSync(dst.canonicalPath) && !input.overwrite) {
      throw new HarnessError("CONFLICT", `Destination already exists: ${input.to}`);
    }
    mkdirSync(dirname(dst.canonicalPath), { recursive: true });
    copyFileSync(src.canonicalPath, dst.canonicalPath);
    const relTo = relative(ctx.workspaceRoot, dst.canonicalPath);
    return {
      summary: `copied to ${relTo}`,
      outputText: `Copied ${input.from} -> ${relTo}`,
      changedFiles: [relTo],
    };
  },
};

const DeleteSchema = z.object({
  path: z.string().min(1),
  recursive: z.boolean().default(false),
});
export const deleteTool: ToolDefinition<z.infer<typeof DeleteSchema>> = {
  name: "delete",
  verb: "Delete",
  description: "Delete a file or directory with explicit confirmation.",
  category: "delete",
  risk: "high",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: DeleteSchema,
  describeTarget: (i) => i.path,
  resolvePath: (i) => i.path,
  canApproveSession: () => false,
  async execute(input, ctx) {
    const target = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
    if (!existsSync(target.canonicalPath)) {
      throw new HarnessError("NOT_FOUND", `Path not found: ${input.path}`);
    }
    if (target.canonicalPath === resolveCanonicalTarget(".", ctx.workspaceRoot).canonicalPath) {
      throw new HarnessError("PERMISSION_DENIED", "Refusing to delete workspace root");
    }
    rmSync(target.canonicalPath, { recursive: input.recursive, force: false });
    const rel = relative(ctx.workspaceRoot, target.canonicalPath);
    return { summary: `deleted ${rel}`, outputText: `Deleted ${rel}`, changedFiles: [rel] };
  },
};

const BatchMoveSchema = z.object({
  items: z
    .array(
      z.object({
        from: z.string().min(1),
        to: z.string().min(1),
      }),
    )
    .min(1)
    .max(500),
  onCollision: z.enum(["skip", "rename"]).default("skip"),
  previewOnly: z.boolean().default(false),
});

export const batchMoveTool: ToolDefinition<z.infer<typeof BatchMoveSchema>> = {
  name: "batch_move",
  verb: "Organize",
  description:
    "Move multiple files with collision handling, preview support, and per-item outcomes.",
  category: "write",
  risk: "medium",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: BatchMoveSchema,
  describeTarget: (i) => `${i.items.length} file(s)${i.previewOnly ? " (preview)" : ""}`,
  resolvePaths: (i) => i.items.flatMap((it) => [it.from, it.to]),
  canApproveSession: () => false,
  async execute(input, ctx) {
    const outcomes: Array<{ from: string; to: string; status: string; detail?: string }> = [];
    const changed: string[] = [];

    for (const item of input.items) {
      const src = resolveCanonicalTarget(item.from, ctx.workspaceRoot);
      const dst = resolveCanonicalTarget(item.to, ctx.workspaceRoot);

      if (!existsSync(src.canonicalPath)) {
        outcomes.push({ from: item.from, to: item.to, status: "error", detail: "source missing" });
        continue;
      }

      let finalDst = dst.canonicalPath;
      if (existsSync(finalDst)) {
        if (input.onCollision === "skip") {
          outcomes.push({ from: item.from, to: item.to, status: "skipped_collision" });
          continue;
        }
        // Safe numeric suffix collision resolution.
        const dir = dirname(finalDst);
        const base = finalDst.slice(dir.length + 1);
        const dotIdx = base.lastIndexOf(".");
        const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
        const ext = dotIdx > 0 ? base.slice(dotIdx) : "";
        let n = 1;
        while (existsSync(join(dir, `${stem} (${n})${ext}`))) n += 1;
        finalDst = join(dir, `${stem} (${n})${ext}`);
      }

      const relTo = relative(ctx.workspaceRoot, finalDst);
      if (input.previewOnly) {
        outcomes.push({ from: item.from, to: relTo, status: "preview" });
        continue;
      }

      try {
        mkdirSync(dirname(finalDst), { recursive: true });
        renameSync(src.canonicalPath, finalDst);
        changed.push(item.from, relTo);
        outcomes.push({ from: item.from, to: relTo, status: "moved" });
      } catch (err) {
        outcomes.push({
          from: item.from,
          to: relTo,
          status: "error",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const movedCount = outcomes.filter((o) => o.status === "moved").length;
    const skippedCount = outcomes.filter((o) => o.status === "skipped_collision").length;
    const errorCount = outcomes.filter((o) => o.status === "error").length;

    return {
      summary: input.previewOnly
        ? `preview: ${outcomes.length} item(s)`
        : `moved ${movedCount}, skipped ${skippedCount}, errors ${errorCount}`,
      outputText: JSON.stringify(outcomes, null, 2),
      changedFiles: changed,
    };
  },
};

const MetadataSchema = z.object({ path: z.string().min(1) });
export const metadataTool: ToolDefinition<z.infer<typeof MetadataSchema>> = {
  name: "metadata",
  verb: "Inspect",
  description: "Inspect file metadata (size, type, timestamps) safely.",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  inputSchema: MetadataSchema,
  describeTarget: (i) => i.path,
  resolvePath: (i) => i.path,
  async execute(input, ctx) {
    const target = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
    if (!existsSync(target.canonicalPath)) {
      throw new HarnessError("NOT_FOUND", `Path not found: ${input.path}`);
    }
    const st = statSync(target.canonicalPath);
    const info = {
      path: relative(ctx.workspaceRoot, target.canonicalPath) || ".",
      type: st.isDirectory() ? "directory" : st.isFile() ? "file" : "other",
      bytes: st.size,
      modifiedAt: st.mtime.toISOString(),
      createdAt: st.birthtime.toISOString(),
    };
    return {
      summary: `${info.type} (${info.bytes} B)`,
      outputText: JSON.stringify(info, null, 2),
    };
  },
};
