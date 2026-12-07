import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { z } from "zod";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const DEFAULT_IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".cache",
  "coverage",
]);

const LsInputSchema = z.object({
  path: z.string().default(".").describe("Directory path to list"),
  maxEntries: z.number().int().min(1).max(500).default(200).describe("Maximum entries to show"),
  includeHidden: z.boolean().default(false).describe("Include dotfiles and hidden entries"),
});

export const lsTool: ToolDefinition<z.infer<typeof LsInputSchema>> = {
  name: "ls",
  verb: "List",
  description: "List files and directories inside the permitted workspace path.",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  inputSchema: LsInputSchema,
  describeTarget(input) {
    return input.path || ".";
  },
  resolvePath(input) {
    return input.path || ".";
  },
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path || ".", ctx.workspaceRoot);
    const entries = readdirSync(resolved.canonicalPath, { withFileTypes: true });
    const lines: string[] = [];
    let ignoredCount = 0;

    for (const entry of entries) {
      if (!input.includeHidden && entry.name.startsWith(".")) {
        ignoredCount += 1;
        continue;
      }
      if (entry.isDirectory() && DEFAULT_IGNORED_DIRS.has(entry.name)) {
        ignoredCount += 1;
        continue;
      }
      const full = join(resolved.canonicalPath, entry.name);
      let suffix = "";
      if (entry.isDirectory()) {
        suffix = "/";
      } else {
        try {
          const st = statSync(full);
          suffix = ` (${st.size} B)`;
        } catch {
          suffix = "";
        }
      }
      lines.push(`${entry.name}${suffix}`);
      if (lines.length >= input.maxEntries) {
        break;
      }
    }

    const relDir = relative(ctx.workspaceRoot, resolved.canonicalPath) || ".";
    const truncated = entries.length - ignoredCount > lines.length;
    const footer = truncated ? `\n... capped at ${input.maxEntries} entries` : "";
    return {
      summary: `${lines.length} entries in ${relDir}`,
      outputText: `${lines.join("\n")}${footer}` || "(empty directory)",
    };
  },
};
