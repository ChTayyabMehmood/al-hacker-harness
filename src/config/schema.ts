import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse as parseJsonc } from "jsonc-parser";
import { z } from "zod";
import { getDefaultDataDir } from "../infrastructure/credentials/store.ts";
import { HarnessError } from "../shared/errors.ts";

export const AgentProfileIdSchema = z.enum(["coding", "personal"]);
export type AgentProfileId = z.infer<typeof AgentProfileIdSchema>;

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

export const HarnessConfigSchema = z.object({
  provider: z
    .object({
      defaultProvider: z.string().min(1).default("deepseek"),
      defaultModel: z.string().min(1).default("deepseek-chat"),
      baseUrl: z.string().url().optional(),
      thinkingEnabled: z.boolean().default(false),
      recentModels: z.array(RecentModelEntrySchema).default([]),
    })
    .default({
      defaultProvider: "deepseek",
      defaultModel: "deepseek-chat",
      thinkingEnabled: false,
      recentModels: [],
    }),
  providers: z.record(z.string(), ProviderEntryConfigSchema).default({}),
  defaults: z
    .object({
      profile: AgentProfileIdSchema.default("coding"),
      mode: CodingModeSchema.default("plan"),
    })
    .default({
      profile: "coding",
      mode: "plan",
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
  mcpServers: z
    .record(
      z.string(),
      z.object({
        command: z.string().min(1),
        args: z.array(z.string()).default([]),
        env: z.record(z.string(), z.string()).default({}),
        trusted: z.boolean().default(false),
      }),
    )
    .default({}),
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

export function saveConfig(config: HarnessConfig, configPath = getDefaultConfigPath()): void {
  const validated = HarnessConfigSchema.parse(config);
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
}
