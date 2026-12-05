/**
 * Local model server discovery & inference adapters:
 * - Ollama (`http://127.0.0.1:11434/v1` + `/api/tags`, `/api/show`)
 * - LM Studio (`http://127.0.0.1:1234/v1` + `/api/v1/models`)
 * - llama.cpp (`http://127.0.0.1:8080/v1` + `/props`)
 * - vLLM (`http://127.0.0.1:8000/v1` + `/health`)
 *
 * Adapted discovery logic from:
 * - OpenCode (`packages/core/src/plugin/provider/{ollama,lmstudio,vllm}.ts`, commit b1134be8, MIT)
 */

import { classifyHttpError, classifyThrownError } from "./errors.ts";
import { OpenAICompatibleProvider } from "./openai-compatible.ts";
import type { ConnectionValidationResult, ModelInfo } from "./types.ts";

function stripRoot(baseUrl: string, pattern: RegExp): string {
  return baseUrl.replace(/\/+$/, "").replace(pattern, "");
}

export class OllamaProvider extends OpenAICompatibleProvider {
  constructor(options?: {
    id?: string;
    displayName?: string;
    baseUrl?: string;
    apiKey?: string | (() => string | undefined);
    headers?: Record<string, string>;
    fetch?: typeof fetch;
    inactivityTimeoutMs?: number;
    defaultModels?: ModelInfo[];
  }) {
    super({
      id: options?.id ?? "ollama",
      displayName: options?.displayName ?? "Ollama",
      baseUrl: options?.baseUrl ?? "http://127.0.0.1:11434/v1",
      category: "local",
      isLocal: true,
      allowKeyless: true,
      allowInsecureHttp: true,
      authMethod: "keyless",
      apiKey: options?.apiKey,
      headers: options?.headers,
      fetch: options?.fetch,
      inactivityTimeoutMs: options?.inactivityTimeoutMs,
      defaultModels: options?.defaultModels ?? [],
    });
  }

  private getRootUrl(): string {
    return stripRoot(this.baseUrl, /\/(?:v1|api)$/);
  }

  private async probeTags(signal?: AbortSignal): Promise<{
    reachable: boolean;
    httpStatus?: number;
    models: ModelInfo[];
    errorMessage?: string;
  }> {
    const root = this.getRootUrl();
    const { headers, secrets } = this.buildHeaders(false);
    const fetchFn = this.customFetch ?? fetch;

    const controller = new AbortController();
    const timer = signal ? undefined : setTimeout(() => controller.abort(), 1_500);
    const effectiveSignal = signal ?? controller.signal;

    try {
      const tagsRes = await fetchFn(`${root}/api/tags`, {
        method: "GET",
        headers,
        signal: effectiveSignal,
      });
      if (!tagsRes.ok) {
        if (tagsRes.status === 404 || tagsRes.status === 405) {
          return { reachable: false, httpStatus: tagsRes.status, models: [] };
        }
        const body = await tagsRes.text();
        return {
          reachable: false,
          httpStatus: tagsRes.status,
          models: [],
          errorMessage: classifyHttpError({
            status: tagsRes.status,
            bodyText: body,
            headers: tagsRes.headers,
            providerName: this.displayName,
            secrets,
          }).error.message,
        };
      }

      const tagsData = (await tagsRes.json()) as {
        models?: Array<{ name?: string; model?: string }>;
      };
      const items = (tagsData.models ?? []).filter((m) => (m.model ?? m.name ?? "").length > 0);
      const discovered: ModelInfo[] = [];

      for (const item of items) {
        const modelId = item.model ?? item.name ?? "";
        let capabilities: string[] = [];
        let contextLength: number | null = null;
        try {
          const showRes = await fetchFn(`${root}/api/show`, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ model: modelId }),
            signal: effectiveSignal,
          });
          if (showRes.ok) {
            const showJson = (await showRes.json()) as {
              capabilities?: string[];
              model_info?: Record<string, unknown>;
            };
            capabilities = Array.isArray(showJson.capabilities) ? showJson.capabilities : [];
            if (showJson.model_info) {
              for (const [key, val] of Object.entries(showJson.model_info)) {
                if (key.endsWith(".context_length") && typeof val === "number" && val > 0) {
                  contextLength = val;
                  break;
                }
              }
            }
          }
        } catch {
          // Best-effort /api/show metadata lookup
        }

        discovered.push({
          id: modelId,
          providerId: this.id,
          displayName: item.name || modelId,
          contextWindowTokens: contextLength,
          maxOutputTokens: null,
          capabilities: {
            streaming: true,
            toolCalling:
              capabilities.length > 0
                ? capabilities.includes("tools")
                : !modelId.toLowerCase().includes("embed"),
            reasoning:
              capabilities.includes("thinking") ||
              modelId.toLowerCase().includes("r1") ||
              modelId.toLowerCase().includes("qwq"),
            promptCaching: false,
            vision: capabilities.includes("vision"),
          },
          pricingStatus: "unknown",
        });
      }

      return { reachable: true, httpStatus: tagsRes.status, models: discovered };
    } catch (err) {
      const classified = classifyThrownError(err, this.displayName, { secrets });
      return { reachable: false, models: [], errorMessage: classified.message };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  override async listModels(): Promise<ModelInfo[]> {
    const probed = await this.probeTags();
    if (probed.reachable) {
      return probed.models.length > 0 ? probed.models : this.defaultModels;
    }
    return super.listModels();
  }

  override async validateConnection(signal?: AbortSignal): Promise<ConnectionValidationResult> {
    const startedAt = Date.now();
    const probed = await this.probeTags(signal);
    if (probed.reachable) {
      return {
        ok: true,
        status: "discovery_verified",
        message: `Ollama running (${probed.models.length} local model(s))`,
        models: probed.models,
        latencyMs: Date.now() - startedAt,
        httpStatus: probed.httpStatus,
        endpointTested: `${this.getRootUrl()}/api/tags`,
      };
    }
    if (probed.httpStatus === 404 || probed.httpStatus === 405) {
      return super.validateConnection(signal);
    }
    const fallback = await super.validateConnection(signal);
    if (fallback.ok) {
      return fallback;
    }
    return {
      ok: false,
      status: "unreachable",
      message: probed.errorMessage ?? fallback.message,
      latencyMs: Date.now() - startedAt,
      httpStatus: probed.httpStatus ?? fallback.httpStatus,
      endpointTested: `${this.getRootUrl()}/api/tags`,
    };
  }
}

export class LmStudioProvider extends OpenAICompatibleProvider {
  constructor(options?: {
    id?: string;
    displayName?: string;
    baseUrl?: string;
    apiKey?: string | (() => string | undefined);
    headers?: Record<string, string>;
    fetch?: typeof fetch;
    inactivityTimeoutMs?: number;
    defaultModels?: ModelInfo[];
  }) {
    super({
      id: options?.id ?? "lmstudio",
      displayName: options?.displayName ?? "LM Studio",
      baseUrl: options?.baseUrl ?? "http://127.0.0.1:1234/v1",
      category: "local",
      isLocal: true,
      allowKeyless: true,
      allowInsecureHttp: true,
      authMethod: "keyless",
      apiKey: options?.apiKey,
      headers: options?.headers,
      fetch: options?.fetch,
      inactivityTimeoutMs: options?.inactivityTimeoutMs,
      defaultModels: options?.defaultModels ?? [],
    });
  }

  override async listModels(): Promise<ModelInfo[]> {
    const root = stripRoot(this.baseUrl, /\/(?:api\/)?v1$/);
    const { headers } = this.buildHeaders(false);
    const fetchFn = this.customFetch ?? fetch;
    try {
      const res = await fetchFn(`${root}/api/v1/models`, { method: "GET", headers });
      if (res.ok) {
        const data = (await res.json()) as {
          models?: Array<{
            key?: string;
            display_name?: string;
            type?: string;
            max_context_length?: number | null;
            capabilities?: { vision?: boolean; trained_for_tool_use?: boolean };
          }>;
        };
        const items = (data.models ?? []).filter(
          (m): m is NonNullable<typeof m> & { key: string } =>
            typeof m.key === "string" && m.key.length > 0,
        );
        if (items.length > 0) {
          return items.map((m) => ({
            id: m.key,
            providerId: this.id,
            displayName: m.display_name || m.key,
            contextWindowTokens:
              typeof m.max_context_length === "number" ? m.max_context_length : null,
            maxOutputTokens: null,
            capabilities: {
              streaming: true,
              toolCalling: m.capabilities?.trained_for_tool_use ?? true,
              reasoning:
                m.key.toLowerCase().includes("reason") || m.key.toLowerCase().includes("r1"),
              promptCaching: false,
              vision: m.capabilities?.vision ?? false,
            },
            pricingStatus: "unknown",
          }));
        }
      }
    } catch {
      // Fallback to /v1/models
    }
    return super.listModels();
  }
}

export class LlamaCppProvider extends OpenAICompatibleProvider {
  constructor(options?: {
    id?: string;
    displayName?: string;
    baseUrl?: string;
    apiKey?: string | (() => string | undefined);
    headers?: Record<string, string>;
    fetch?: typeof fetch;
    inactivityTimeoutMs?: number;
    defaultModels?: ModelInfo[];
  }) {
    super({
      id: options?.id ?? "llamacpp",
      displayName: options?.displayName ?? "llama.cpp",
      baseUrl: options?.baseUrl ?? "http://127.0.0.1:8080/v1",
      category: "local",
      isLocal: true,
      allowKeyless: true,
      allowInsecureHttp: true,
      authMethod: "keyless",
      apiKey: options?.apiKey,
      headers: options?.headers,
      fetch: options?.fetch,
      inactivityTimeoutMs: options?.inactivityTimeoutMs,
      defaultModels: options?.defaultModels ?? [],
    });
  }
}

export class VllmProvider extends OpenAICompatibleProvider {
  constructor(options?: {
    id?: string;
    displayName?: string;
    baseUrl?: string;
    apiKey?: string | (() => string | undefined);
    headers?: Record<string, string>;
    fetch?: typeof fetch;
    inactivityTimeoutMs?: number;
    defaultModels?: ModelInfo[];
  }) {
    super({
      id: options?.id ?? "vllm",
      displayName: options?.displayName ?? "vLLM",
      baseUrl: options?.baseUrl ?? "http://127.0.0.1:8000/v1",
      category: "local",
      isLocal: true,
      allowKeyless: true,
      allowInsecureHttp: true,
      authMethod: "keyless",
      apiKey: options?.apiKey,
      headers: options?.headers,
      fetch: options?.fetch,
      inactivityTimeoutMs: options?.inactivityTimeoutMs,
      defaultModels: options?.defaultModels ?? [],
    });
  }

  override async validateConnection(signal?: AbortSignal): Promise<ConnectionValidationResult> {
    const root = stripRoot(this.baseUrl, /\/v1$/);
    const { headers } = this.buildHeaders(false);
    const fetchFn = this.customFetch ?? fetch;
    try {
      const health = await fetchFn(`${root}/health`, { method: "GET", headers, signal });
      if (!health.ok && health.status !== 404) {
        return {
          ok: false,
          status: "unreachable",
          message: `vLLM /health returned HTTP ${health.status}`,
          httpStatus: health.status,
          endpointTested: `${root}/health`,
        };
      }
    } catch {
      // Fall through to /v1/models error handling
    }
    return super.validateConnection(signal);
  }
}
