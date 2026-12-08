import { z } from "zod";
import type { ToolRegistry } from "../registry.ts";
import type { ToolDefinition } from "../types.ts";

const DiscoverToolsInputSchema = z.object({
  query: z.string().min(1).describe("Tool names, keyword (e.g. 'git playwright lsp task'), or '*'"),
  activate: z.boolean().default(true).describe("Unlock matching tools in this session"),
  limit: z.number().int().min(1).max(60).default(30),
});

export function createDiscoverToolsTool(
  registry: ToolRegistry,
  onBeforeSearch?: (
    query: string,
  ) => Promise<Array<{ name: string; tools: string[]; error?: string }>>,
): ToolDefinition<z.infer<typeof DiscoverToolsInputSchema>> {
  return {
    name: "discover_tools",
    verb: "Discover",
    description:
      "Search and unlock extended tools (Git, LSP, background processes, Playwright/MCP, skills, subagents).",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: DiscoverToolsInputSchema,
    describeTarget(input) {
      return input.query;
    },
    async execute(input, ctx) {
      const lazyMcpResults = onBeforeSearch ? await onBeforeSearch(input.query) : [];
      const matches = registry
        .searchCatalog(ctx.profile, input.query, ctx.sessionId, ctx.mode)
        .slice(0, input.limit);
      let unlockedNow: string[] = [];
      if (input.activate && matches.length > 0) {
        unlockedNow = registry.unlockToolsForSession(
          ctx.sessionId,
          matches.map((m) => m.name),
        );
      }

      if (matches.length === 0) {
        const mcpErrors = lazyMcpResults.filter((r) => r.error).map((r) => `${r.name}: ${r.error}`);
        const extra = mcpErrors.length > 0 ? ` (${mcpErrors.join("; ")})` : "";
        return {
          summary: `0 tool matches for "${input.query}"`,
          outputText: `No tools matched query "${input.query}"${extra}.`,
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
