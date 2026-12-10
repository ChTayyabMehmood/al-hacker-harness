import { existsSync, readFileSync } from "node:fs";
import { parse as parseJsonc } from "jsonc-parser";
import { McpServerConfigSchema, type McpServerEntryConfig } from "../../config/schema.ts";
import { HarnessError } from "../../shared/errors.ts";

export interface McpImportEntry {
  name: string;
  config: McpServerEntryConfig;
  format: "alhacker" | "mcp-servers";
}

function normalizeSingleEntry(
  rawEntry: unknown,
  defaultTrusted: boolean,
): { config: McpServerEntryConfig; format: McpImportEntry["format"] } {
  if (!rawEntry || typeof rawEntry !== "object") {
    throw new HarnessError("VALIDATION_ERROR", "Invalid MCP entry: expected object");
  }
  const obj = rawEntry as Record<string, unknown>;

  // Standard ALHACKER / Claude / Cursor mcpServers shape
  const transport =
    typeof obj.transport === "string"
      ? obj.transport
      : typeof obj.url === "string"
        ? "streamable-http"
        : "stdio";
  const parsed = McpServerConfigSchema.parse({
    ...obj,
    transport,
    // Imported configs NEVER auto-trust unless caller passes explicit opt-in flag.
    trusted: defaultTrusted,
    source: "user",
  });
  return {
    config: parsed,
    format: typeof obj.transport === "string" ? "alhacker" : "mcp-servers",
  };
}

/**
 * Parse an ALHACKER or standard `mcpServers` configuration safely.
 * Always forces `trusted=false` unless `defaultTrusted=true` is explicitly requested by the user.
 */
export function parseImportedMcpConfigs(
  rawJsonc: string,
  options?: { trusted?: boolean },
): McpImportEntry[] {
  const errors: Array<{ error: number; offset: number; length: number }> = [];
  const parsed: unknown = parseJsonc(rawJsonc, errors, { allowTrailingComma: true });
  if (errors.length > 0 || !parsed || typeof parsed !== "object") {
    throw new HarnessError("VALIDATION_ERROR", "Invalid JSON/JSONC MCP config file");
  }

  const root = parsed as Record<string, unknown>;
  const mapSource =
    (root.mcpServers && typeof root.mcpServers === "object" ? root.mcpServers : undefined) ?? root;

  const entries: McpImportEntry[] = [];
  const defaultTrusted = Boolean(options?.trusted);

  for (const [name, val] of Object.entries(mapSource as Record<string, unknown>)) {
    if (!name.trim() || !val || typeof val !== "object") continue;
    const obj = val as Record<string, unknown>;
    const looksLikeMcp = "command" in obj || "url" in obj;
    if (!looksLikeMcp) continue;
    const normalized = normalizeSingleEntry(val, defaultTrusted);
    entries.push({ name: name.trim(), ...normalized });
  }

  if (entries.length === 0) {
    throw new HarnessError(
      "VALIDATION_ERROR",
      "No valid MCP server definitions found under `mcpServers`.",
    );
  }
  return entries;
}

export function loadImportedMcpConfigsFromFile(
  filePath: string,
  options?: { trusted?: boolean },
): McpImportEntry[] {
  if (!existsSync(filePath)) {
    throw new HarnessError("NOT_FOUND", `MCP config file not found: ${filePath}`);
  }
  return parseImportedMcpConfigs(readFileSync(filePath, "utf8"), options);
}
