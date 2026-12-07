import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { z } from "zod";
import { isProbablyBinary } from "../../../infrastructure/filesystem/safe-io.ts";
import { HarnessError } from "../../../shared/errors.ts";
import { formatTargetPath, resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const MAX_READ_BYTES = 2 * 1024 * 1024;

const ReadInputSchema = z.object({
  path: z.string().min(1).describe("File or directory path to read (relative, absolute, or ~/...)"),
  startLine: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("1-based line or entry number to start reading from"),
  endLine: z.number().int().min(1).optional().describe("1-based line or entry number to stop at"),
  offset: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Alias for startLine (1-based line or directory entry offset)"),
  limit: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Maximum number of lines or directory entries to return (default 400)"),
});

export const readTool: ToolDefinition<z.infer<typeof ReadInputSchema>> = {
  name: "read",
  verb: "Read",
  description:
    "Read UTF-8 text file contents or list directory entries. Text lines are prefixed '<line>: <content>' for reference only; use startLine/endLine or offset/limit for sections.",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  inputSchema: ReadInputSchema,
  describeTarget(input) {
    const start = input.startLine ?? input.offset;
    const end =
      input.endLine ?? (input.limit !== undefined ? (start ?? 1) + input.limit - 1 : undefined);
    if (start !== undefined || end !== undefined) {
      return `${input.path}:${start ?? 1}-${end ?? "end"}`;
    }
    return input.path;
  },
  resolvePath(input) {
    return input.path;
  },
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
    if (!existsSync(resolved.canonicalPath)) {
      throw new HarnessError("NOT_FOUND", `File not found: ${input.path}`);
    }
    const rel = formatTargetPath(resolved, ctx.workspaceRoot, input.path);
    const start = Math.max(1, input.startLine ?? input.offset ?? 1);
    const maxWindow = input.limit ?? 400;
    const st = statSync(resolved.canonicalPath);

    if (st.isDirectory()) {
      const entries = readdirSync(resolved.canonicalPath, { withFileTypes: true })
        .filter((e) => e.name !== ".git" && e.name !== "node_modules")
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .sort((a, b) => a.localeCompare(b));
      const end = Math.min(entries.length, input.endLine ?? start + maxWindow - 1);
      if (start > end && entries.length > 0) {
        throw new HarnessError(
          "VALIDATION_ERROR",
          `Invalid entry range ${start}-${end} for ${entries.length}-entry directory`,
        );
      }
      const slice = entries.slice(start - 1, end);
      const more = end < entries.length ? `\n... (${entries.length - end} more entries)` : "";
      return {
        summary: `${rel} (${slice.length} entries)`,
        outputText: entries.length === 0 ? "(empty directory)" : `${slice.join("\n")}${more}`,
      };
    }

    if (
      st.size > MAX_READ_BYTES &&
      start === 1 &&
      input.endLine === undefined &&
      input.limit === undefined
    ) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        `File exceeds ${MAX_READ_BYTES} bytes (${st.size} bytes); specify startLine/endLine`,
      );
    }

    const buf = readFileSync(resolved.canonicalPath);
    if (isProbablyBinary(buf)) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        `Binary file cannot be read as UTF-8 text: ${input.path}`,
      );
    }

    const text = buf.toString("utf8");
    const lines = text.split(/\r?\n/);
    const end = Math.min(lines.length, input.endLine ?? start + maxWindow - 1);
    if (start > end && lines.length > 0) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        `Invalid line range ${start}-${end} for ${lines.length}-line file`,
      );
    }

    const numbered: string[] = [];
    for (let lineNo = start; lineNo <= end; lineNo += 1) {
      numbered.push(`${lineNo}: ${lines[lineNo - 1] ?? ""}`);
    }

    const more = end < lines.length ? `\n... (${lines.length - end} more lines)` : "";
    return {
      summary: `${rel} (${start}-${end} of ${lines.length} lines)`,
      outputText: `${numbered.join("\n")}${more}`,
    };
  },
};
