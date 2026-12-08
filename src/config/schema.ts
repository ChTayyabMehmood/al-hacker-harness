import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse as parseJsonc } from "jsonc-parser";
import { z } from "zod";
import { getDefaultDataDir } from "../infrastructure/credentials/store.ts";
import { HarnessError } from "../shared/errors.ts";

export const AgentProfileIdSchema = z.enum(["unified", "coding", "personal"]);
export type AgentProfileId = z.infer<typeof AgentProfileIdSchema>;

export const McpAuthSchema = z.object({
  type: z.enum(["none", "bearer", "oauth"]).default("none"),
  tokenEnv: z.string().min(1).optional(),
  clientId: z.string().min(1).optional(),
  scopes: z.array(z.string()).default([]),
});

export const McpServerConfigSchema = z.object({
  transport: z.enum(["stdio", "streamable-http", "sse"]).default("stdio"),
  command: z.string().min(1).optional(),
  args: z.array(z.string()).default([]),
  cwd: z.string().min(1).optional(),
  env: z.record(z.string(), z.string()).default({}),
  url: z.string().url().optional(),
  headers: z.record(z.string(), z.string()).default({}),
  allowInsecureHttp: z.boolean().default(false),
  auth: McpAuthSchema.optional(),
  enabled: z.boolean().default(true),
  trusted: z.boolean().default(false),
  timeoutMs: z.number().int().min(1000).max(300_000).default(15_000),
  startupTimeoutMs: z.number().int().min(1000).max(120_000).default(15_000),
  source: z.enum(["user", "project"]).optional(),
});
export type McpServerEntryConfig = z.infer<typeof McpServerConfigSchema>;

export const McpServersMapSchema = z.record(z.string(), McpServerConfigSchema).default({});

export const CustomAgentProfileConfigSchema = z.object({
  displayName: z.string().min(1).optional(),
  description: z.string().min(1),
  instructions: z.string().min(1),
  preferredProvider: z.string().optional(),
  preferredModel: z.string().optional(),
  reasoning: z.boolean().optional(),
  allowedTools: z.array(z.string()).optional(),
  skills: z.array(z.string()).default([]),
  maxSteps: z.number().int().min(1).max(100).optional(),
  readOnly: z.boolean().default(true),
});
export type CustomAgentProfileConfig = z.infer<typeof CustomAgentProfileConfigSchema>;

export const CodingModeSchema = z.enum(["plan", "build"]);
export type CodingMode = z.infer<typeof CodingModeSchema>;

export const ExecutionBudgetsSchema = z.object({
  maxSteps: z.number().int().min(1).max(200).default(50),
  maxTransientRetries: z.number().int().min(0).max(10).default(3),
  maxParallelTools: z.number().int().min(1).max(8).default(4),
  defaultToolTimeoutMs: z.number().int().min(1000).max(600_000).default(60_000),
  commandTimeoutMs: z.number().int().min(1000).max(1_800_000).default(120_000),
  inactivityTimeoutMs: z.number().int().min(5000).max(300_000).default(60_000),
  maxWallTimeMs: z.number().int().min(1000).max(3_600_000).default(600_000),
  maxTotalTokens: z.number().int().min(100).optional(),
  maxCostUsd: z.number().positive().optional(),
  maxToolOutputChars: z.number().int().min(500).max(200_000).default(12_000),
  compactionTriggerRatio: z.number().min(0.4).max(0.95).default(0.8),
  outputReserveTokens: z.number().int().min(512).max(32_768).default(4096),
});

export const ProviderProtocolSchema = z.enum([
  "openai-compatible",
  "openai-responses",
  "anthropic-messages",
  "gemini",
  "deepseek",
]);
export type ProviderProtocolConfig = z.infer<typeof ProviderProtocolSchema>;

export const CustomModelConfigSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1).optional(),
  contextWindowTokens: z.number().int().positive().nullable().optional(),
  maxOutputTokens: z.number().int().positive().nullable().optional(),
  toolCalling: z.boolean().optional(),
  reasoning: z.boolean().optional(),
  vision: z.boolean().optional(),
});
export type CustomModelConfig = z.infer<typeof CustomModelConfigSchema>;

export const ProviderEntryConfigSchema = z.object({
  id: z.string().min(1).optional(),
  displayName: z.string().min(1),
  protocol: ProviderProtocolSchema.default("openai-compatible"),
  baseUrl: z.string().min(1),
  authType: z.enum(["api-key", "keyless", "custom-header"]).default("api-key"),
  apiKeyEnv: z.string().min(1).optional(),
  apiKeyHeader: z.string().min(1).optional(),
  headers: z.record(z.string(), z.string()).default({}),
  allowInsecureHttp: z.boolean().default(false),
  chatPath: z.string().optional(),
  modelsPath: z.string().optional(),
  inactivityTimeoutMs: z.number().int().min(5000).max(300_000).optional(),
  models: z.array(CustomModelConfigSchema).default([]),
  enabled: z.boolean().default(true),
});
export type ProviderEntryConfig = z.infer<typeof ProviderEntryConfigSchema>;

export const RecentModelEntrySchema = z.object({
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  usedAt: z.string().optional(),
});
export type RecentModelEntry = z.infer<typeof RecentModelEntrySchema>;

export const FallbackModelEntrySchema = z.object({
  providerId: z.string().min(1),
  modelId: z.string().min(1),
});
export type FallbackModelEntry = z.infer<typeof FallbackModelEntrySchema>;

export const HarnessConfigSchema = z.object({
  provider: z
    .object({
      defaultProvider: z.string().min(1).default("deepseek"),
      defaultModel: z.string().min(1).default("deepseek-chat"),
      baseUrl: z.string().url().optional(),
      thinkingEnabled: z.boolean().default(false),
      recentModels: z.array(RecentModelEntrySchema).default([]),
      fallbackModels: z.array(FallbackModelEntrySchema).default([]),
    })
    .default({
      defaultProvider: "deepseek",
      defaultModel: "deepseek-chat",
      thinkingEnabled: false,
      recentModels: [],
      fallbackModels: [],
    }),
  providers: z.record(z.string(), ProviderEntryConfigSchema).default({}),
  defaults: z
    .object({
      profile: AgentProfileIdSchema.default("unified"),
      mode: CodingModeSchema.default("build"),
    })
    .default({
      profile: "unified",
      mode: "build",
    }),
  budgets: ExecutionBudgetsSchema.default({
    maxSteps: 50,
    maxTransientRetries: 3,
    maxParallelTools: 4,
    defaultToolTimeoutMs: 60_000,
    commandTimeoutMs: 120_000,
    inactivityTimeoutMs: 60_000,
    maxWallTimeMs: 600_000,
    maxToolOutputChars: 12_000,
    compactionTriggerRatio: 0.8,
    outputReserveTokens: 4096,
  }),
  ui: z
    .object({
      unicode: z.boolean().default(true),
      reducedMotion: z.boolean().default(false),
      colorMode: z.enum(["auto", "truecolor", "256", "16", "none"]).default("auto"),
      useDefaultBackground: z.boolean().default(false),
    })
    .default({
      unicode: true,
      reducedMotion: false,
      colorMode: "auto",
      useDefaultBackground: false,
    }),
  trustedWorkspaces: z.array(z.string()).default([]),
  mcpServers: McpServersMapSchema,
  customAgents: z.record(z.string(), CustomAgentProfileConfigSchema).default({}),
  disabledSkills: z.array(z.string()).default([]),
  progressiveTools: z
    .object({
      enabled: z.boolean().default(true),
      coreTools: z.array(z.string()).default([]),
    })
    .default({ enabled: true, coreTools: [] }),
  lsp: z
    .object({
      enabled: z.boolean().default(true),
      startupTimeoutMs: z.number().int().min(500).max(30_000).default(5000),
    })
    .default({ enabled: true, startupTimeoutMs: 5000 }),
  sandbox: z
    .object({
      mode: z.enum(["auto", "bwrap", "none"]).default("auto"),
      allowNetwork: z.boolean().default(true),
    })
    .default({ mode: "auto", allowNetwork: true }),
  /**
   * Explicit, operator-controlled local execution policy. All switches are
   * off by default; enabling them is a deliberate trust decision for the
   * local interactive runtime only (managed/remote sessions never inherit it).
   */
  permissions: z
    .object({
      trustedWorkspaceWrites: z.boolean().default(false),
      trustedWorkspaceCommands: z.boolean().default(false),
      trustedMcpServers: z.boolean().default(false),
      trustedDesktopActions: z.boolean().default(false),
      trustedWebTools: z.boolean().default(false),
    })
    .default({
      trustedWorkspaceWrites: false,
      trustedWorkspaceCommands: false,
      trustedMcpServers: false,
      trustedDesktopActions: false,
      trustedWebTools: false,
    }),
  delegation: z
    .object({
      enabled: z.boolean().default(true),
      preference: z.enum(["auto", "native", "opencode"]).default("auto"),
      opencodeBin: z.string().min(1).optional(),
      timeoutMs: z.number().int().min(10_000).max(1_800_000).default(600_000),
    })
    .default({ enabled: true, preference: "auto", timeoutMs: 600_000 }),
  tools: z
    .object({
      webSearch: z
        .object({
          enabled: z.boolean().default(false),
          endpoint: z.string().url().optional(),
          apiKeyEnv: z.string().optional(),
        })
        .default({ enabled: false }),
      weather: z
        .object({
          enabled: z.boolean().default(true),
        })
        .default({ enabled: true }),
    })
    .default({
      webSearch: { enabled: false },
      weather: { enabled: true },
    }),
});

export type HarnessConfig = z.infer<typeof HarnessConfigSchema>;
export type ExecutionBudgets = z.infer<typeof ExecutionBudgetsSchema>;

export function getDefaultConfigPath(): string {
  const override = process.env.ALHACKER_CONFIG;
  if (override && override.trim().length > 0) {
    return override.trim();
  }
  return join(getDefaultDataDir(), "config.jsonc");
}

export function loadConfig(configPath = getDefaultConfigPath()): HarnessConfig {
  if (!existsSync(configPath)) {
    return HarnessConfigSchema.parse({});
  }
  const raw = readFileSync(configPath, "utf8");
  const errors: Array<{ error: number; offset: number; length: number }> = [];
  const parsed: unknown = parseJsonc(raw, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    throw new HarnessError("VALIDATION_ERROR", `Invalid JSONC config at ${configPath}`);
  }
  const result = HarnessConfigSchema.safeParse(parsed);
  if (!result.success) {
    throw new HarnessError("VALIDATION_ERROR", `Invalid config schema: ${result.error.message}`);
  }
  return result.data;
}

export function loadLayeredConfig(
  workspaceRoot: string,
  userConfigPath = getDefaultConfigPath(),
): HarnessConfig {
  const userCfg = loadConfig(userConfigPath);
  const projectConfigPath = join(workspaceRoot, ".alhacker", "config.jsonc");
  if (!existsSync(projectConfigPath)) {
    return userCfg;
  }
  const projectCfg = loadConfig(projectConfigPath);

  // Merge non-security preferences while clamping security-critical escalation from untrusted project files.
  const mergedMcp = { ...userCfg.mcpServers };
  for (const [name, srv] of Object.entries(projectCfg.mcpServers)) {
    const existing = mergedMcp[name];
    mergedMcp[name] = {
      ...srv,
      // Project config NEVER grants trust on its own; only preserve existing user trust if command/url match.
      trusted: Boolean(
        existing?.trusted && existing.command === srv.command && existing.url === srv.url,
      ),
      allowInsecureHttp: existing ? existing.allowInsecureHttp : false,
      source: "project",
    };
  }

  return HarnessConfigSchema.parse({
    ...userCfg,
    mcpServers: mergedMcp,
    customAgents: { ...userCfg.customAgents, ...projectCfg.customAgents },
    providers: { ...userCfg.providers, ...projectCfg.providers },
    lsp: projectCfg.lsp ?? userCfg.lsp,
    progressiveTools: projectCfg.progressiveTools ?? userCfg.progressiveTools,
    // Keep security-sensitive user settings (trustedWorkspaces, sandbox, budgets) untouched by project config.
    sandbox: userCfg.sandbox,
    budgets: userCfg.budgets,
    trustedWorkspaces: userCfg.trustedWorkspaces,
    permissions: userCfg.permissions,
    delegation: userCfg.delegation,
    defaults: userCfg.defaults,
  });
}

export function saveConfig(config: HarnessConfig, configPath = getDefaultConfigPath()): void {
  const validated = HarnessConfigSchema.parse(config);
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
}
