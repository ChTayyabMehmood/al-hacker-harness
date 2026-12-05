import { existsSync, readFileSync, statSync } from "node:fs";
import { relative } from "node:path";
import { z } from "zod";
import { isProbablyBinary } from "../../../infrastructure/filesystem/safe-io.ts";
import { HarnessError } from "../../../shared/errors.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const MAX_READ_BYTES = 2 * 1024 * 1024;

const ReadInputSchema = z.object({
  path: z.string().min(1),
  startLine: z.number().int().min(1).optional(),
  endLine: z.number().int().min(1).optional(),
});

export const readTool: ToolDefinition<z.infer<typeof ReadInputSchema>> = {
  name: "read",
  verb: "Read",
  description: "Read UTF-8 text file contents with optional 1-based line range.",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  inputSchema: ReadInputSchema,
  describeTarget(input) {
    if (input.startLine !== undefined || input.endLine !== undefined) {
      return `${input.path}:${input.startLine ?? 1}-${input.endLine ?? "end"}`;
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
    const st = statSync(resolved.canonicalPath);
    if (st.isDirectory()) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        `Path is a directory, use ls instead: ${input.path}`,
      );
    }
    if (st.size > MAX_READ_BYTES && input.startLine === undefined && input.endLine === undefined) {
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
    const start = Math.max(1, input.startLine ?? 1);
    const end = Math.min(lines.length, input.endLine ?? Math.min(lines.length, start + 399));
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

    const rel = relative(ctx.workspaceRoot, resolved.canonicalPath) || input.path;
    const more = end < lines.length ? `\n... (${lines.length - end} more lines)` : "";
    return {
      summary: `${rel} (${start}-${end} of ${lines.length} lines)`,
      outputText: `${numbered.join("\n")}${more}`,
    };
  },
};
