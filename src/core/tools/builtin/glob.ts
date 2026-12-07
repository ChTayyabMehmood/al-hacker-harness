import { relative, resolve } from "node:path";
import { z } from "zod";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const IGNORED_SEGMENTS = ["node_modules/", ".git/", "dist/", "build/", "coverage/", ".next/"];

const GlobInputSchema = z.object({
  pattern: z.string().min(1).max(300).describe("Glob pattern (e.g. 'src/**/*.ts')"),
  cwd: z.string().default(".").describe("Base directory to search from"),
  maxResults: z.number().int().min(1).max(1000).default(200).describe("Maximum paths to return"),
});

export const globTool: ToolDefinition<z.infer<typeof GlobInputSchema>> = {
  name: "glob",
  verb: "Search",
  description: "Find workspace files matching a glob pattern (e.g. 'src/**/*.ts').",
  category: "search",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  inputSchema: GlobInputSchema,
  describeTarget(input) {
    return input.pattern;
  },
  resolvePath(input) {
    return input.cwd || ".";
  },
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.cwd || ".", ctx.workspaceRoot);
    const glob = new Bun.Glob(input.pattern);
    const matches: string[] = [];
    let truncated = false;

    for await (const rel of glob.scan({
      cwd: resolved.canonicalPath,
      dot: false,
      onlyFiles: true,
    })) {
      const normalized = rel.replace(/\\/g, "/");
      if (
        IGNORED_SEGMENTS.some((seg) => normalized.startsWith(seg) || normalized.includes(`/${seg}`))
      ) {
        continue;
      }
      const abs = resolve(resolved.canonicalPath, rel);
      const fromRoot = relative(ctx.workspaceRoot, abs).replace(/\\/g, "/");
      matches.push(fromRoot);
      if (matches.length >= input.maxResults) {
        truncated = true;
        break;
      }
    }

    matches.sort();
    return {
      summary: `${matches.length} file(s) matched "${input.pattern}"${truncated ? " (capped)" : ""}`,
      outputText: matches.length > 0 ? matches.join("\n") : "No files matched.",
    };
  },
};
