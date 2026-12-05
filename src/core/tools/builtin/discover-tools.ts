import { z } from "zod";
import type { ToolRegistry } from "../registry.ts";
import type { ToolDefinition } from "../types.ts";

const DiscoverToolsInputSchema = z.object({
  query: z.string().min(1).describe("Keyword search or '*' to list non-core tools"),
  activate: z.boolean().default(true).describe("Unlock matching tools for the active session"),
  limit: z.number().int().min(1).max(30).default(12),
});

export function createDiscoverToolsTool(
  registry: ToolRegistry,
): ToolDefinition<z.infer<typeof DiscoverToolsInputSchema>> {
  return {
    name: "discover_tools",
    verb: "Discover",
    description:
      "Search extended harness, LSP, Git, background-process, and MCP tools and optionally unlock them for this session.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: DiscoverToolsInputSchema,
    describeTarget(input) {
      return input.query;
    },
    async execute(input, ctx) {
      const matches = registry
        .searchCatalog(ctx.profile, input.query, ctx.sessionId)
        .slice(0, input.limit);
      let unlockedNow: string[] = [];
      if (input.activate && matches.length > 0) {
        unlockedNow = registry.unlockToolsForSession(
          ctx.sessionId,
          matches.map((m) => m.name),
        );
      }

      if (matches.length === 0) {
        return {
          summary: `0 tool matches for "${input.query}"`,
          outputText: `No tools matched query "${input.query}".`,
        };
      }

      const lines = matches.map((m) => {
        const flag = unlockedNow.includes(m.name)
          ? "unlocked-now"
          : m.unlocked
            ? "active"
            : "available";
        return `- ${m.name} [${flag}, ${m.category}/${m.risk}]: ${m.description}`;
      });

      return {
        summary: `${matches.length} tool(s) matched (${unlockedNow.length} unlocked)`,
        outputText: lines.join("\n"),
        metadata: {
          matched: matches.map((m) => m.name),
          unlockedNow,
        },
      };
    },
  };
}
