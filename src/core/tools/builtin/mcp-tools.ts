import { z } from "zod";
import type { McpManager } from "../../mcp/client.ts";
import type { ToolDefinition } from "../types.ts";

const ServerSchema = z.object({ server: z.string().min(1) });
const ReadResourceSchema = z.object({
  server: z.string().min(1),
  uri: z.string().min(1),
});
const GetPromptSchema = z.object({
  server: z.string().min(1),
  promptName: z.string().min(1),
  arguments: z.record(z.string(), z.string()).optional(),
});

export function createMcpResourceTools(mcp: McpManager): ToolDefinition<unknown>[] {
  const listResourcesTool: ToolDefinition<z.infer<typeof ServerSchema>> = {
    name: "mcp_list_resources",
    verb: "MCP:Res",
    description: "List MCP resources and URI templates exposed by a connected MCP server.",
    category: "network",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: ServerSchema,
    describeTarget: (i) => i.server,
    async execute(input) {
      const res = await mcp.listResources(input.server);
      return {
        summary: `${res.resources.length} resource(s), ${res.templates.length} template(s)`,
        outputText: JSON.stringify(res, null, 2),
      };
    },
  };

  const readResourceTool: ToolDefinition<z.infer<typeof ReadResourceSchema>> = {
    name: "mcp_read_resource",
    verb: "MCP:Read",
    description: "Read a specific URI resource from a connected MCP server.",
    category: "network",
    risk: "medium",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: ReadResourceSchema,
    describeTarget: (i) => `${i.server} ${i.uri}`,
    describeReason: (i) => `Read MCP resource ${i.uri} from ${i.server}`,
    async execute(input, ctx) {
      const content = await mcp.readResource(input.server, input.uri);
      if (content.length > ctx.maxOutputChars && ctx.artifacts) {
        const saved = ctx.artifacts.saveText(`mcp_res_${input.server}`, content);
        return {
          summary: `read ${input.uri} (${content.length} chars)`,
          outputText: `${content.slice(0, ctx.maxOutputChars)}\n\n[Truncated; artifact ${saved.artifactId}]`,
          artifactId: saved.artifactId,
        };
      }
      return {
        summary: `read ${input.uri}`,
        outputText: content,
      };
    },
  };

  const listPromptsTool: ToolDefinition<z.infer<typeof ServerSchema>> = {
    name: "mcp_list_prompts",
    verb: "MCP:Prompts",
    description: "List MCP prompt templates advertised by a connected MCP server.",
    category: "network",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: ServerSchema,
    describeTarget: (i) => i.server,
    async execute(input) {
      const prompts = await mcp.listPrompts(input.server);
      return {
        summary: `${prompts.length} prompt(s)`,
        outputText: JSON.stringify(prompts, null, 2),
      };
    },
  };

  const getPromptTool: ToolDefinition<z.infer<typeof GetPromptSchema>> = {
    name: "mcp_get_prompt",
    verb: "MCP:Prompt",
    description: "Render a prompt template from a connected MCP server.",
    category: "network",
    risk: "medium",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: GetPromptSchema,
    describeTarget: (i) => `${i.server}:${i.promptName}`,
    describeReason: (i) => `Fetch MCP prompt ${i.promptName} from ${i.server}`,
    async execute(input) {
      const rendered = await mcp.getPrompt(input.server, input.promptName, input.arguments);
      return {
        summary: `prompt ${input.promptName}`,
        outputText: rendered,
      };
    },
  };

  return [
    listResourcesTool as ToolDefinition<unknown>,
    readResourceTool as ToolDefinition<unknown>,
    listPromptsTool as ToolDefinition<unknown>,
    getPromptTool as ToolDefinition<unknown>,
  ];
}
