import { existsSync, readFileSync } from "node:fs";
import { parse as parseJsonc } from "jsonc-parser";
import { McpServerConfigSchema, type McpServerEntryConfig } from "../../config/schema.ts";
import { HarnessError } from "../../shared/errors.ts";

export interface McpImportEntry {
  name: string;
  config: McpServerEntryConfig;
  format: "alhacker" | "opencode" | "mcp-servers";
}

function normalizeSingleEntry(
  rawEntry: unknown,
  defaultTrusted: boolean,
): { config: McpServerEntryConfig; format: McpImportEntry["format"] } {
  if (!rawEntry || typeof rawEntry !== "object") {
    throw new HarnessError("VALIDATION_ERROR", "Invalid MCP entry: expected object");
  }
  const obj = rawEntry as Record<string, unknown>;

  // OpenCode format: { type: "local", command: [cmd, ...args], environment: {...} }
  if (obj.type === "local" && Array.isArray(obj.command) && obj.command.length > 0) {
    const [cmd, ...args] = obj.command.map((v) => String(v));
    const parsed = McpServerConfigSchema.parse({
      transport: "stdio",
      command: cmd,
      args,
      env:
        obj.environment && typeof obj.environment === "object"
          ? (obj.environment as Record<string, string>)
          : {},
      enabled: obj.enabled !== false,
      trusted: defaultTrusted,
      source: "user",
    });
    return { config: parsed, format: "opencode" };
  }

  // OpenCode format: { type: "remote", url: "...", headers: {...}, oauth: ... }
  if (obj.type === "remote" && typeof obj.url === "string") {
    const oauthObj =
      obj.oauth && typeof obj.oauth === "object"
        ? (obj.oauth as Record<string, unknown>)
        : undefined;
    const auth =
      obj.oauth === false
        ? { type: "none" as const, scopes: [] }
        : oauthObj
          ? {
              type: "oauth" as const,
              clientId: typeof oauthObj.clientId === "string" ? oauthObj.clientId : undefined,
              scopes: Array.isArray(oauthObj.scope)
                ? oauthObj.scope.map(String)
                : typeof oauthObj.scope === "string"
                  ? oauthObj.scope.split(/\s+/).filter(Boolean)
                  : [],
            }
          : undefined;
    const parsed = McpServerConfigSchema.parse({
      transport: "streamable-http",
      url: obj.url,
      headers:
        obj.headers && typeof obj.headers === "object"
          ? (obj.headers as Record<string, string>)
          : {},
      auth,
      enabled: obj.enabled !== false,
      trusted: defaultTrusted,
      source: "user",
    });
    return { config: parsed, format: "opencode" };
  }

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
 * Parse OpenCode (`opencode.json` `mcp` map) or ALHACKER/Claude (`mcpServers` map) configs safely.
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
    (root.mcp && typeof root.mcp === "object" ? root.mcp : undefined) ??
    (root.mcpServers && typeof root.mcpServers === "object" ? root.mcpServers : undefined) ??
    root;

  const entries: McpImportEntry[] = [];
  const defaultTrusted = Boolean(options?.trusted);

  for (const [name, val] of Object.entries(mapSource as Record<string, unknown>)) {
    if (!name.trim() || !val || typeof val !== "object") continue;
    const obj = val as Record<string, unknown>;
    const looksLikeMcp =
      "command" in obj || "url" in obj || obj.type === "local" || obj.type === "remote";
    if (!looksLikeMcp) continue;
    const normalized = normalizeSingleEntry(val, defaultTrusted);
    entries.push({ name: name.trim(), ...normalized });
  }

  if (entries.length === 0) {
    throw new HarnessError(
      "VALIDATION_ERROR",
      "No valid MCP server definitions found under `mcp` or `mcpServers`.",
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
