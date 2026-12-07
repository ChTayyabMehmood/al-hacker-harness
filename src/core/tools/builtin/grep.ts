import { readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { z } from "zod";
import { isProbablyBinary } from "../../../infrastructure/filesystem/safe-io.ts";
import { runSubprocess } from "../../../infrastructure/process/runner.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const IGNORED_DIRS = ["node_modules", ".git", "dist", "build", "coverage", ".next"];

const GrepInputSchema = z.object({
  pattern: z.string().min(1).max(300).describe("Regular expression or literal text to search"),
  path: z.string().default(".").describe("File or directory path to search"),
  include: z
    .string()
    .max(200)
    .optional()
    .describe("Optional glob filter (e.g. '*.ts' or '*.{ts,tsx}')"),
  literal: z.boolean().default(false).describe("Treat pattern as literal text instead of regex"),
  caseSensitive: z.boolean().default(true).describe("Case-sensitive match (default true)"),
  maxMatches: z.number().int().min(1).max(300).default(80).describe("Maximum matches to return"),
});

export const grepTool: ToolDefinition<z.infer<typeof GrepInputSchema>> = {
  name: "grep",
  verb: "Search",
  description:
    "Search source files for a regex or literal pattern using ripgrep (or safe fallback). Supports include glob filter (e.g. '*.ts').",
  category: "search",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  inputSchema: GrepInputSchema,
  describeTarget(input) {
    return `"${input.pattern}"`;
  },
  resolvePath(input) {
    return input.path || ".";
  },
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path || ".", ctx.workspaceRoot);
    const rgBin = Bun.which("rg");

    if (rgBin) {
      const args = [rgBin, "--line-number", "--no-heading", "--color=never", "--max-count=20"];
      for (const dir of IGNORED_DIRS) {
        args.push("--glob", `!${dir}/**`);
      }
      if (input.include) {
        args.push("--glob", input.include);
      }
      if (input.literal) args.push("--fixed-strings");
      if (!input.caseSensitive) args.push("--ignore-case");
      args.push("--", input.pattern, resolved.canonicalPath);

      const res = await runSubprocess({
        argv: args,
        cwd: ctx.workspaceRoot,
        timeoutMs: 15_000,
        signal: ctx.signal,
      });

      if (res.exitCode === 1 && res.stdout.trim() === "") {
        return { summary: `0 matches for "${input.pattern}"`, outputText: "No matches found." };
      }
      if (res.exitCode !== 0 && res.exitCode !== 1) {
        return {
          summary: `search failed (exit ${res.exitCode})`,
          outputText: res.stderr || res.combinedOutput || "ripgrep error",
          exitCode: res.exitCode,
        };
      }

      const lines = res.stdout
        .split(/\r?\n/)
        .filter((l) => l.length > 0)
        .slice(0, input.maxMatches)
        .map((line) => {
          if (line.startsWith(ctx.workspaceRoot)) {
            return line.slice(ctx.workspaceRoot.length).replace(/^[/\\]+/, "");
          }
          return line;
        });

      const fileCount = new Set(lines.map((l) => l.split(":")[0])).size;
      return {
        summary: `${lines.length} match(es) across ${fileCount} file(s)`,
        outputText: lines.join("\n") || "No matches found.",
      };
    }

    // Pure TypeScript fallback when ripgrep is absent.
    const regex = input.literal
      ? new RegExp(
          input.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          input.caseSensitive ? "g" : "gi",
        )
      : new RegExp(input.pattern, input.caseSensitive ? "g" : "gi");

    const glob = new Bun.Glob(input.include ?? "**/*");
    const matches: string[] = [];
    const matchedFiles = new Set<string>();

    for await (const rel of glob.scan({ cwd: resolved.canonicalPath, onlyFiles: true })) {
      const norm = rel.replace(/\\/g, "/");
      if (IGNORED_DIRS.some((d) => norm.startsWith(`${d}/`) || norm.includes(`/${d}/`))) continue;
      const abs = resolve(resolved.canonicalPath, rel);
      try {
        const st = statSync(abs);
        if (st.size > 512_000) continue;
        const buf = readFileSync(abs);
        if (isProbablyBinary(buf)) continue;
        const lines = buf.toString("utf8").split(/\r?\n/);
        const displayPath = relative(ctx.workspaceRoot, abs).replace(/\\/g, "/");
        for (let idx = 0; idx < lines.length; idx += 1) {
          const line = lines[idx] ?? "";
          regex.lastIndex = 0;
          if (regex.test(line)) {
            matchedFiles.add(displayPath);
            matches.push(`${displayPath}:${idx + 1}:${line}`);
            if (matches.length >= input.maxMatches) {
              return {
                summary: `${matches.length} match(es) across ${matchedFiles.size} file(s) (capped)`,
                outputText: matches.join("\n"),
              };
            }
          }
        }
      } catch {
        // Skip unreadable files.
      }
    }

    return {
      summary: `${matches.length} match(es) across ${matchedFiles.size} file(s)`,
      outputText: matches.join("\n") || "No matches found.",
    };
  },
};
