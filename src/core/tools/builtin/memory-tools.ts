import { z } from "zod";
import type { MemoryManager } from "../../memory/manager.ts";
import type { ToolDefinition } from "../types.ts";

const MemorySearchSchema = z.object({
  query: z.string().min(1).max(300),
  limit: z.number().int().min(1).max(20).default(6),
});

export function createMemorySearchTool(
  memory: MemoryManager,
): ToolDefinition<z.infer<typeof MemorySearchSchema>> {
  return {
    name: "memory_search",
    verb: "Memory",
    description: "Search persistent scoped memories for the active profile and workspace.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: MemorySearchSchema,
    describeTarget: (i) => `"${i.query}"`,
    async execute(input, ctx) {
      const rows = memory.searchForContext({
        profile: ctx.profile,
        workspaceRoot: ctx.workspaceRoot,
        query: input.query,
        limit: input.limit,
      });
      return {
        summary: `${rows.length} memory match(es)`,
        outputText:
          rows.map((r) => `[${r.id} · ${r.scope}] ${r.title}: ${r.content}`).join("\n") ||
          "No matching memories.",
      };
    },
  };
}

const MemorySaveSchema = z.object({
  title: z.string().min(1).max(120),
  content: z.string().min(1).max(2000),
  scope: z
    .enum(["project", "user"])
    .optional()
    .describe("project = this workspace; user = personal preference across workspaces"),
});

export function createMemorySaveTool(
  memory: MemoryManager,
): ToolDefinition<z.infer<typeof MemorySaveSchema>> {
  return {
    name: "memory_save",
    verb: "Remember",
    description:
      "Save a durable memory. Defaults to workspace/project scope for coding and unified work, user scope for personal.",
    category: "write",
    risk: "low",
    readOnly: false,
    concurrencySafe: false,
    inputSchema: MemorySaveSchema,
    describeTarget: (i) => i.title,
    async execute(input, ctx) {
      const scope =
        input.scope ?? (ctx.profile === "coding" || ctx.profile === "unified" ? "project" : "user");
      const row = memory.save({
        scope,
        workspaceRoot: scope === "project" ? ctx.workspaceRoot : undefined,
        title: input.title,
        content: input.content,
        knownSecrets: ctx.knownSecrets,
      });
      return {
        summary: `saved ${row.scope} memory ${row.id}`,
        outputText: `Saved memory ${row.id} (${row.scope}): ${row.title}`,
      };
    },
  };
}
