import { z } from "zod";
import { HarnessError } from "../../../shared/errors.ts";
import type { LspManager } from "../../lsp/manager.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const PathOnlySchema = z.object({ path: z.string().min(1) });
const PositionSchema = z.object({
  path: z.string().min(1),
  line: z.number().int().min(1),
  character: z.number().int().min(1),
});
const SymbolsSchema = z.object({
  path: z.string().min(1),
  query: z.string().optional(),
});
const RenameSchema = z.object({
  path: z.string().min(1),
  line: z.number().int().min(1),
  character: z.number().int().min(1),
  newName: z.string().min(1),
});

export function createLspTools(lsp: LspManager): ToolDefinition<unknown>[] {
  const diagnostics: ToolDefinition<z.infer<typeof PathOnlySchema>> = {
    name: "lsp_diagnostics",
    verb: "LSP:Diag",
    description: "Inspect LSP or TypeScript compiler diagnostics for a file.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    profiles: ["coding"],
    inputSchema: PathOnlySchema,
    describeTarget: (i) => i.path,
    resolvePath: (i) => i.path,
    async execute(input, ctx) {
      const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
      const res = await lsp.diagnostics(resolved.canonicalPath, ctx.workspaceRoot, ctx.signal);
      return {
        summary: `${res.items.length} diagnostic(s) (${res.source})`,
        outputText: JSON.stringify(res, null, 2),
      };
    },
  };

  const definition: ToolDefinition<z.infer<typeof PositionSchema>> = {
    name: "lsp_definition",
    verb: "LSP:Def",
    description: "Jump to symbol definition via LSP (or search fallback).",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    profiles: ["coding"],
    inputSchema: PositionSchema,
    describeTarget: (i) => `${i.path}:${i.line}:${i.character}`,
    resolvePath: (i) => i.path,
    async execute(input, ctx) {
      const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
      const res = await lsp.definition(
        resolved.canonicalPath,
        ctx.workspaceRoot,
        input.line,
        input.character,
        ctx.signal,
      );
      return {
        summary: `${res.locations.length} definition(s) (${res.source})`,
        outputText: JSON.stringify(res, null, 2),
      };
    },
  };

  const references: ToolDefinition<z.infer<typeof PositionSchema>> = {
    name: "lsp_references",
    verb: "LSP:Refs",
    description: "Find references for a symbol via LSP (or search fallback).",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    profiles: ["coding"],
    inputSchema: PositionSchema,
    describeTarget: (i) => `${i.path}:${i.line}:${i.character}`,
    resolvePath: (i) => i.path,
    async execute(input, ctx) {
      const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
      const res = await lsp.references(
        resolved.canonicalPath,
        ctx.workspaceRoot,
        input.line,
        input.character,
        ctx.signal,
      );
      return {
        summary: `${res.locations.length} reference(s) (${res.source})`,
        outputText: JSON.stringify(res, null, 2),
      };
    },
  };

  const symbols: ToolDefinition<z.infer<typeof SymbolsSchema>> = {
    name: "lsp_symbols",
    verb: "LSP:Sym",
    description: "List document or workspace symbols via LSP (or declaration fallback).",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    profiles: ["coding"],
    inputSchema: SymbolsSchema,
    describeTarget: (i) => (i.query ? `${i.path} (${i.query})` : i.path),
    resolvePath: (i) => i.path,
    async execute(input, ctx) {
      const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
      const res = await lsp.symbols(resolved.canonicalPath, ctx.workspaceRoot, input.query);
      return {
        summary: `${res.symbols.length} symbol(s) (${res.source})`,
        outputText: JSON.stringify(res, null, 2),
      };
    },
  };

  const hover: ToolDefinition<z.infer<typeof PositionSchema>> = {
    name: "lsp_hover",
    verb: "LSP:Hover",
    description: "Get hover type/documentation info at a cursor position via LSP.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    profiles: ["coding"],
    inputSchema: PositionSchema,
    describeTarget: (i) => `${i.path}:${i.line}:${i.character}`,
    resolvePath: (i) => i.path,
    async execute(input, ctx) {
      const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
      const res = await lsp.hover(
        resolved.canonicalPath,
        ctx.workspaceRoot,
        input.line,
        input.character,
      );
      return {
        summary: `hover (${res.source})`,
        outputText: res.text,
      };
    },
  };

  const rename: ToolDefinition<z.infer<typeof RenameSchema>> = {
    name: "lsp_rename",
    verb: "LSP:Rename",
    description:
      "Prepare/check symbol rename edits via LSP (requires explicit approval in Build mode).",
    category: "write",
    risk: "high",
    readOnly: false,
    concurrencySafe: false,
    profiles: ["coding"],
    inputSchema: RenameSchema,
    describeTarget: (i) => `${i.path}:${i.line}:${i.character} -> ${i.newName}`,
    resolvePath: (i) => i.path,
    describeReason: (i) => `Compute LSP rename edits to "${i.newName}" on ${i.path}`,
    async execute(input, ctx) {
      const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
      const res = await lsp.rename(
        resolved.canonicalPath,
        ctx.workspaceRoot,
        input.line,
        input.character,
        input.newName,
      );
      if (res.source === "unavailable") {
        throw new HarnessError(
          "UNSUPPORTED_CAPABILITY",
          "LSP server unavailable for safe rename; use read + edit/apply_patch instead.",
        );
      }
      return {
        summary: `rename edits across ${res.edits.length} file(s)`,
        outputText: JSON.stringify(res, null, 2),
      };
    },
  };

  return [
    diagnostics as ToolDefinition<unknown>,
    definition as ToolDefinition<unknown>,
    references as ToolDefinition<unknown>,
    symbols as ToolDefinition<unknown>,
    hover as ToolDefinition<unknown>,
    rename as ToolDefinition<unknown>,
  ];
}
