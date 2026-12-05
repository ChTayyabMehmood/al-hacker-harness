/**
 * Declarative multi-provider preset catalog (Priority 1 Core, Priority 2 OpenAI-compatible Presets,
 * Priority 3 Local Servers, and honest Enterprise assessments).
 *
 * Adapted provider metadata from:
 * - OpenCode (`packages/core/src/models-dev/snapshot.txt` & `packages/ai/src/providers/*.ts`, b1134be8, MIT)
 * - OpenClaw (`packages/ai/src/env-api-keys.ts` & `openai-completions-compat.ts`, 52248514, MIT)
 */

import type { HarnessConfig, ProviderEntryConfig } from "../../config/schema.ts";
import type { CredentialStore } from "../../infrastructure/credentials/store.ts";
import { AnthropicProvider, BASELINE_ANTHROPIC_MODELS } from "./anthropic.ts";
import { DeepSeekProvider } from "./deepseek.ts";
import { BASELINE_GEMINI_MODELS, GeminiProvider } from "./gemini.ts";
import { LlamaCppProvider, LmStudioProvider, OllamaProvider, VllmProvider } from "./local.ts";
import { type OpenAICompatibleCompat, OpenAICompatibleProvider } from "./openai-compatible.ts";
import { OpenAIResponsesProvider } from "./openai-responses.ts";
import type { ModelInfo, ModelProvider, ProviderCategory, ProviderProtocol } from "./types.ts";

export interface ProviderPresetDefinition {
  id: string;
  displayName: string;
  category: ProviderCategory;
  protocol: ProviderProtocol;
  baseUrl: string;
  envVars: readonly string[];
  isLocal: boolean;
  allowKeyless: boolean;
  defaultModel: string;
  headers?: Record<string, string>;
  compat?: OpenAICompatibleCompat;
  defaultModels: ModelInfo[];
  unsupportedReason?: string;
}

function makeModel(
  providerId: string,
  id: string,
  displayName: string,
  opts: {
    context?: number | null;
    maxOutput?: number | null;
    toolCalling?: boolean;
    reasoning?: boolean;
    promptCaching?: boolean;
    vision?: boolean;
  } = {},
): ModelInfo {
  return {
    id,
    providerId,
    displayName,
    contextWindowTokens: opts.context ?? 128_000,
    maxOutputTokens: opts.maxOutput ?? 8_192,
    capabilities: {
      streaming: true,
      toolCalling: opts.toolCalling ?? true,
      reasoning: opts.reasoning ?? false,
      promptCaching: opts.promptCaching ?? false,
      parallelToolCalls: true,
      vision: opts.vision ?? false,
      usageReporting: true,
    },
    pricingStatus: "unknown",
  };
}

export const PROVIDER_PRESETS: ReadonlyArray<ProviderPresetDefinition> = [
  // Priority 1 Core Providers
  {
    id: "deepseek",
    displayName: "DeepSeek",
    category: "core",
    protocol: "deepseek",
    baseUrl: "https://api.deepseek.com",
    envVars: ["DEEPSEEK_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "deepseek-chat",
    defaultModels: [
      makeModel("deepseek", "deepseek-chat", "DeepSeek Chat", {
        context: 128_000,
        maxOutput: 8_192,
        reasoning: false,
        promptCaching: true,
      }),
      makeModel("deepseek", "deepseek-reasoner", "DeepSeek Reasoner", {
        context: 128_000,
        maxOutput: 64_000,
        reasoning: true,
        promptCaching: true,
      }),
    ],
  },
  {
    id: "openai",
    displayName: "OpenAI",
    category: "core",
    protocol: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    envVars: ["OPENAI_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "gpt-4.1",
    compat: { maxTokensField: "max_completion_tokens", supportsDeveloperRole: true },
    defaultModels: [
      makeModel("openai", "gpt-5.4", "GPT-5.4", {
        context: 400_000,
        maxOutput: 32_768,
        reasoning: true,
        promptCaching: true,
        vision: true,
      }),
      makeModel("openai", "gpt-4.1", "GPT-4.1", {
        context: 1_047_576,
        maxOutput: 32_768,
        reasoning: false,
        promptCaching: true,
        vision: true,
      }),
      makeModel("openai", "o3", "o3", {
        context: 200_000,
        maxOutput: 100_000,
        reasoning: true,
        promptCaching: true,
      }),
      makeModel("openai", "o4-mini", "o4-mini", {
        context: 200_000,
        maxOutput: 100_000,
        reasoning: true,
        promptCaching: true,
      }),
    ],
  },
  {
    id: "anthropic",
    displayName: "Anthropic",
    category: "core",
    protocol: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
    envVars: ["ANTHROPIC_API_KEY", "ANTHROPIC_OAUTH_TOKEN"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "claude-sonnet-4-5-20250929",
    defaultModels: BASELINE_ANTHROPIC_MODELS,
  },
  {
    id: "gemini",
    displayName: "Google Gemini",
    category: "core",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    envVars: ["GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "gemini-2.5-flash",
    defaultModels: BASELINE_GEMINI_MODELS,
  },
  {
    id: "openrouter",
    displayName: "OpenRouter",
    category: "core",
    protocol: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    envVars: ["OPENROUTER_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "openai/gpt-4.1",
    defaultModels: [
      makeModel("openrouter", "openai/gpt-4.1", "OpenRouter: GPT-4.1", {
        context: 1_000_000,
        maxOutput: 32_768,
      }),
      makeModel("openrouter", "anthropic/claude-sonnet-4.5", "OpenRouter: Claude Sonnet 4.5", {
        context: 200_000,
        maxOutput: 16_384,
        reasoning: true,
      }),
      makeModel("openrouter", "deepseek/deepseek-chat-v3-0324", "OpenRouter: DeepSeek V3", {
        context: 128_000,
        maxOutput: 8_192,
      }),
      makeModel("openrouter", "qwen/qwen3-coder", "OpenRouter: Qwen3 Coder", {
        context: 262_144,
        maxOutput: 32_768,
      }),
    ],
  },

  // Priority 2 OpenAI-Compatible Presets
  {
    id: "groq",
    displayName: "Groq",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    envVars: ["GROQ_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "llama-3.3-70b-versatile",
    defaultModels: [
      makeModel("groq", "llama-3.3-70b-versatile", "Llama 3.3 70B Versatile", {
        context: 131_072,
        maxOutput: 32_768,
      }),
      makeModel("groq", "openai/gpt-oss-120b", "GPT OSS 120B (Groq)", {
        context: 131_072,
        maxOutput: 65_536,
        reasoning: true,
      }),
      makeModel("groq", "qwen/qwen3-32b", "Qwen 3 32B (Groq)", {
        context: 131_072,
        maxOutput: 40_960,
        reasoning: true,
      }),
    ],
  },
  {
    id: "xai",
    displayName: "xAI",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://api.x.ai/v1",
    envVars: ["XAI_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "grok-3",
    defaultModels: [
      makeModel("xai", "grok-3", "Grok 3", { context: 131_072, maxOutput: 16_384 }),
      makeModel("xai", "grok-3-mini", "Grok 3 Mini", {
        context: 131_072,
        maxOutput: 16_384,
        reasoning: true,
      }),
    ],
  },
  {
    id: "mistral",
    displayName: "Mistral AI",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://api.mistral.ai/v1",
    envVars: ["MISTRAL_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "codestral-latest",
    defaultModels: [
      makeModel("mistral", "codestral-latest", "Codestral", {
        context: 256_000,
        maxOutput: 16_384,
      }),
      makeModel("mistral", "mistral-large-latest", "Mistral Large", {
        context: 128_000,
        maxOutput: 16_384,
      }),
      makeModel("mistral", "devstral-small-latest", "Devstral Small", {
        context: 128_000,
        maxOutput: 16_384,
      }),
    ],
  },
  {
    id: "together",
    displayName: "Together AI",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://api.together.xyz/v1",
    envVars: ["TOGETHER_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "Qwen/Qwen2.5-Coder-32B-Instruct",
    defaultModels: [
      makeModel("together", "Qwen/Qwen2.5-Coder-32B-Instruct", "Qwen 2.5 Coder 32B", {
        context: 32_768,
        maxOutput: 8_192,
      }),
      makeModel("together", "deepseek-ai/DeepSeek-R1", "DeepSeek R1 (Together)", {
        context: 128_000,
        maxOutput: 16_384,
        reasoning: true,
      }),
    ],
  },
  {
    id: "fireworks",
    displayName: "Fireworks AI",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    envVars: ["FIREWORKS_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "accounts/fireworks/models/deepseek-v3",
    defaultModels: [
      makeModel("fireworks", "accounts/fireworks/models/deepseek-v3", "DeepSeek V3 (Fireworks)", {
        context: 128_000,
        maxOutput: 16_384,
      }),
      makeModel(
        "fireworks",
        "accounts/fireworks/models/qwen2p5-coder-32b-instruct",
        "Qwen 2.5 Coder 32B",
        { context: 32_768, maxOutput: 8_192 },
      ),
    ],
  },
  {
    id: "cerebras",
    displayName: "Cerebras",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://api.cerebras.ai/v1",
    envVars: ["CEREBRAS_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "qwen-3-32b",
    compat: { maxTokensField: "max_tokens", reasoningField: "reasoning" },
    defaultModels: [
      makeModel("cerebras", "qwen-3-32b", "Qwen 3 32B (Cerebras)", {
        context: 131_072,
        maxOutput: 16_384,
        reasoning: true,
      }),
      makeModel("cerebras", "llama-3.3-70b", "Llama 3.3 70B (Cerebras)", {
        context: 128_000,
        maxOutput: 8_192,
      }),
    ],
  },
  {
    id: "nvidia",
    displayName: "NVIDIA NIM",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    envVars: ["NVIDIA_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "meta/llama-3.3-70b-instruct",
    defaultModels: [
      makeModel("nvidia", "meta/llama-3.3-70b-instruct", "Llama 3.3 70B (NIM)", {
        context: 128_000,
        maxOutput: 4_096,
      }),
      makeModel("nvidia", "qwen/qwen2.5-coder-32b-instruct", "Qwen 2.5 Coder 32B (NIM)", {
        context: 32_768,
        maxOutput: 4_096,
      }),
    ],
  },
  {
    id: "alibaba",
    displayName: "Alibaba Cloud (Qwen)",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    envVars: ["DASHSCOPE_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "qwen3-coder-plus",
    defaultModels: [
      makeModel("alibaba", "qwen3-coder-plus", "Qwen3 Coder Plus", {
        context: 1_000_000,
        maxOutput: 65_536,
      }),
      makeModel("alibaba", "qwen-max", "Qwen Max", { context: 128_000, maxOutput: 8_192 }),
    ],
  },
  {
    id: "moonshot",
    displayName: "Moonshot AI (Kimi)",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://api.moonshot.ai/v1",
    envVars: ["MOONSHOT_API_KEY", "KIMI_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "kimi-k2-0711-preview",
    compat: { replayReasoningContent: true },
    defaultModels: [
      makeModel("moonshot", "kimi-k2-0711-preview", "Kimi K2", {
        context: 128_000,
        maxOutput: 16_384,
      }),
      makeModel("moonshot", "kimi-k2-thinking", "Kimi K2 Thinking", {
        context: 256_000,
        maxOutput: 32_768,
        reasoning: true,
      }),
    ],
  },
  {
    id: "zhipu",
    displayName: "Zhipu / Z.ai (GLM)",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://api.z.ai/api/paas/v4",
    envVars: ["ZHIPU_API_KEY", "ZAI_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "glm-4.5",
    defaultModels: [
      makeModel("zhipu", "glm-4.5", "GLM-4.5", {
        context: 128_000,
        maxOutput: 16_384,
        reasoning: true,
      }),
      makeModel("zhipu", "glm-4.5-air", "GLM-4.5 Air", { context: 128_000, maxOutput: 16_384 }),
    ],
  },
  {
    id: "huggingface",
    displayName: "Hugging Face Inference",
    category: "preset",
    protocol: "openai-compatible",
    baseUrl: "https://router.huggingface.co/v1",
    envVars: ["HF_TOKEN", "HUGGINGFACE_HUB_TOKEN"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "Qwen/Qwen2.5-Coder-32B-Instruct",
    defaultModels: [
      makeModel("huggingface", "Qwen/Qwen2.5-Coder-32B-Instruct", "Qwen 2.5 Coder 32B (HF)", {
        context: 32_768,
        maxOutput: 8_192,
      }),
      makeModel("huggingface", "deepseek-ai/DeepSeek-R1", "DeepSeek R1 (HF)", {
        context: 128_000,
        maxOutput: 16_384,
        reasoning: true,
      }),
    ],
  },

  // Priority 3 Local Model Servers
  {
    id: "ollama",
    displayName: "Ollama (Local)",
    category: "local",
    protocol: "openai-compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    envVars: ["OLLAMA_API_KEY"],
    isLocal: true,
    allowKeyless: true,
    defaultModel: "qwen2.5-coder:7b",
    defaultModels: [],
  },
  {
    id: "lmstudio",
    displayName: "LM Studio (Local)",
    category: "local",
    protocol: "openai-compatible",
    baseUrl: "http://127.0.0.1:1234/v1",
    envVars: ["LMSTUDIO_API_KEY"],
    isLocal: true,
    allowKeyless: true,
    defaultModel: "local-model",
    defaultModels: [],
  },
  {
    id: "llamacpp",
    displayName: "llama.cpp (Local)",
    category: "local",
    protocol: "openai-compatible",
    baseUrl: "http://127.0.0.1:8080/v1",
    envVars: ["LLAMACPP_API_KEY"],
    isLocal: true,
    allowKeyless: true,
    defaultModel: "local-model",
    defaultModels: [],
  },
  {
    id: "vllm",
    displayName: "vLLM (Local)",
    category: "local",
    protocol: "openai-compatible",
    baseUrl: "http://127.0.0.1:8000/v1",
    envVars: ["VLLM_API_KEY"],
    isLocal: true,
    allowKeyless: true,
    defaultModel: "local-model",
    defaultModels: [],
  },

  // Enterprise Assessment (documented honestly — require cloud IAM / custom gateway)
  {
    id: "azure-openai",
    displayName: "Azure OpenAI",
    category: "enterprise",
    protocol: "openai-compatible",
    baseUrl: "https://YOUR_RESOURCE.openai.azure.com/openai/v1",
    envVars: ["AZURE_OPENAI_API_KEY"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "gpt-4.1",
    defaultModels: [],
    unsupportedReason:
      "Requires resource-specific Azure endpoint + api-key or Entra ID token; configure via Custom Provider with header `api-key` and your resource URL.",
  },
  {
    id: "aws-bedrock",
    displayName: "AWS Bedrock",
    category: "enterprise",
    protocol: "anthropic-messages",
    baseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com",
    envVars: ["AWS_ACCESS_KEY_ID"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "anthropic.claude-sonnet-4-5-v1",
    defaultModels: [],
    unsupportedReason:
      "Not yet supported directly (requires AWS SigV4 signing & binary event-stream decoder); use a Bedrock OpenAI-compatible gateway via Custom Provider.",
  },
  {
    id: "google-vertex",
    displayName: "Google Vertex AI",
    category: "enterprise",
    protocol: "gemini",
    baseUrl: "https://us-central1-aiplatform.googleapis.com",
    envVars: ["GOOGLE_APPLICATION_CREDENTIALS"],
    isLocal: false,
    allowKeyless: false,
    defaultModel: "gemini-2.5-pro",
    defaultModels: [],
    unsupportedReason:
      "Not yet supported directly (requires Google Cloud ADC OAuth2 bearer token exchange); use Google Gemini API key or a Vertex OpenAI-compatible proxy.",
  },
];

export function getProviderPreset(providerId: string): ProviderPresetDefinition | undefined {
  return PROVIDER_PRESETS.find((p) => p.id === providerId);
}

function buildCustomModels(providerId: string, entry: ProviderEntryConfig): ModelInfo[] {
  return entry.models.map((m) => ({
    id: m.id,
    providerId,
    displayName: m.displayName ?? m.id,
    contextWindowTokens: m.contextWindowTokens ?? null,
    maxOutputTokens: m.maxOutputTokens ?? null,
    capabilities: {
      streaming: true,
      toolCalling: m.toolCalling ?? true,
      reasoning: m.reasoning ?? false,
      promptCaching: false,
      vision: m.vision ?? false,
    },
    pricingStatus: "unknown",
  }));
}

export function buildProviderFromCustomConfig(
  providerId: string,
  entry: ProviderEntryConfig,
  credentials: CredentialStore,
  defaultTimeoutMs: number,
  customFetch?: typeof fetch,
): ModelProvider {
  const envList = entry.apiKeyEnv ? [entry.apiKeyEnv] : undefined;
  const getKey = () => credentials.getApiKey(providerId, envList);
  const models = buildCustomModels(providerId, entry);
  const timeout = entry.inactivityTimeoutMs ?? defaultTimeoutMs;

  if (entry.protocol === "anthropic-messages") {
    return new AnthropicProvider({
      id: providerId,
      displayName: entry.displayName,
      baseUrl: entry.baseUrl,
      apiKey: getKey,
      headers: entry.headers,
      defaultModels: models.length > 0 ? models : undefined,
      fetch: customFetch,
      inactivityTimeoutMs: timeout,
    });
  }
  if (entry.protocol === "gemini") {
    return new GeminiProvider({
      id: providerId,
      displayName: entry.displayName,
      baseUrl: entry.baseUrl,
      apiKey: getKey,
      headers: entry.headers,
      defaultModels: models.length > 0 ? models : undefined,
      fetch: customFetch,
      inactivityTimeoutMs: timeout,
    });
  }
  if (entry.protocol === "openai-responses") {
    return new OpenAIResponsesProvider({
      id: providerId,
      displayName: entry.displayName,
      category: "custom",
      baseUrl: entry.baseUrl,
      allowKeyless: entry.authType === "keyless",
      allowInsecureHttp: entry.allowInsecureHttp,
      authMethod: entry.authType,
      apiKey: getKey,
      apiKeyHeader: entry.apiKeyHeader,
      headers: entry.headers,
      chatPath: entry.chatPath,
      modelsPath: entry.modelsPath,
      defaultModels: models,
      fetch: customFetch,
      inactivityTimeoutMs: timeout,
    });
  }
  if (entry.protocol === "deepseek") {
    return new DeepSeekProvider({
      apiKey: getKey,
      baseUrl: entry.baseUrl,
      fetch: customFetch,
      inactivityTimeoutMs: timeout,
    });
  }

  return new OpenAICompatibleProvider({
    id: providerId,
    displayName: entry.displayName,
    category: "custom",
    baseUrl: entry.baseUrl,
    allowKeyless: entry.authType === "keyless",
    allowInsecureHttp: entry.allowInsecureHttp,
    authMethod: entry.authType,
    apiKey: getKey,
    apiKeyHeader: entry.apiKeyHeader,
    headers: entry.headers,
    chatPath: entry.chatPath,
    modelsPath: entry.modelsPath,
    defaultModels: models,
    fetch: customFetch,
    inactivityTimeoutMs: timeout,
  });
}

export function buildDefaultProviders(
  config: HarnessConfig,
  credentials: CredentialStore,
  options?: { fetch?: typeof fetch },
): ModelProvider[] {
  const result: ModelProvider[] = [];
  const timeout = config.budgets.inactivityTimeoutMs;
  const fetchFn = options?.fetch;

  for (const preset of PROVIDER_PRESETS) {
    if (preset.unsupportedReason) continue;
    const override = config.providers[preset.id];
    if (override && !override.enabled) continue;

    if (override) {
      result.push(
        buildProviderFromCustomConfig(preset.id, override, credentials, timeout, fetchFn),
      );
      continue;
    }

    const getKey = () => credentials.getApiKey(preset.id, preset.envVars);
    const defaultUrl =
      preset.id === "deepseek" && config.provider.baseUrl
        ? config.provider.baseUrl
        : preset.baseUrl;

    switch (preset.id) {
      case "deepseek":
        result.push(
          new DeepSeekProvider({
            apiKey: getKey,
            baseUrl: defaultUrl,
            fetch: fetchFn,
            inactivityTimeoutMs: timeout,
          }),
        );
        break;
      case "anthropic":
        result.push(
          new AnthropicProvider({
            apiKey: getKey,
            baseUrl: preset.baseUrl,
            fetch: fetchFn,
            inactivityTimeoutMs: timeout,
          }),
        );
        break;
      case "gemini":
        result.push(
          new GeminiProvider({
            apiKey: getKey,
            baseUrl: preset.baseUrl,
            fetch: fetchFn,
            inactivityTimeoutMs: timeout,
          }),
        );
        break;
      case "ollama":
        result.push(
          new OllamaProvider({
            apiKey: getKey,
            baseUrl: preset.baseUrl,
            fetch: fetchFn,
            inactivityTimeoutMs: timeout,
          }),
        );
        break;
      case "lmstudio":
        result.push(
          new LmStudioProvider({
            apiKey: getKey,
            baseUrl: preset.baseUrl,
            fetch: fetchFn,
            inactivityTimeoutMs: timeout,
          }),
        );
        break;
      case "llamacpp":
        result.push(
          new LlamaCppProvider({
            apiKey: getKey,
            baseUrl: preset.baseUrl,
            fetch: fetchFn,
            inactivityTimeoutMs: timeout,
          }),
        );
        break;
      case "vllm":
        result.push(
          new VllmProvider({
            apiKey: getKey,
            baseUrl: preset.baseUrl,
            fetch: fetchFn,
            inactivityTimeoutMs: timeout,
          }),
        );
        break;
      default:
        result.push(
          new OpenAICompatibleProvider({
            id: preset.id,
            displayName: preset.displayName,
            category: preset.category,
            baseUrl: preset.baseUrl,
            allowKeyless: preset.allowKeyless,
            isLocal: preset.isLocal,
            apiKey: getKey,
            headers: preset.headers,
            compat: preset.compat,
            defaultModels: preset.defaultModels,
            fetch: fetchFn,
            inactivityTimeoutMs: timeout,
          }),
        );
        break;
    }
  }

  for (const [customId, entry] of Object.entries(config.providers)) {
    if (!entry.enabled) continue;
    if (PROVIDER_PRESETS.some((p) => p.id === customId && !p.unsupportedReason)) continue;
    try {
      result.push(buildProviderFromCustomConfig(customId, entry, credentials, timeout, fetchFn));
    } catch {
      // Invalid custom URL entries should not crash harness startup; surface in /providers /doctor.
    }
  }

  return result;
}
