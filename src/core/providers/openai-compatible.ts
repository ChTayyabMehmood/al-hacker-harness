/**
 * Shared OpenAI Chat Completions-compatible Fetch + SSE adapter.
 *
 * Adapted compatibility rules from:
 * - OpenCode (`packages/ai/src/protocols/openai-chat.ts`, commit b1134be8, MIT)
 * - OpenClaw (`packages/ai/src/transports/openai-completions-compat.ts`, commit 52248514, MIT)
 */

import { HarnessError } from "../../shared/errors.ts";
import { classifyHttpError, classifyThrownError } from "./errors.ts";
import { resolveToolParameters, safeParseToolArguments } from "./schema.ts";
import {
  fetchWithRedirectSafety,
  isLoopbackUrl,
  parseSseStream,
  resolveEndpointUrl,
  validateEndpointUrl,
} from "./sse.ts";
import type {
  ConnectionValidationResult,
  ModelInfo,
  ModelProvider,
  ModelRequest,
  NormalizedMessage,
  ProviderAuthMethod,
  ProviderCategory,
  ProviderFinishReason,
  ProviderProtocol,
  ProviderStreamEvent,
} from "./types.ts";

export interface OpenAICompatibleCompat {
  maxTokensField?: "max_completion_tokens" | "max_tokens";
  reasoningField?: "reasoning_content" | "reasoning";
  replayReasoningContent?: boolean;
  supportsStreamUsage?: boolean;
  supportsDeveloperRole?: boolean;
}

export interface OpenAICompatibleConfig {
  id: string;
  displayName: string;
  baseUrl: string;
  category?: ProviderCategory;
  isLocal?: boolean;
  authMethod?: ProviderAuthMethod;
  allowKeyless?: boolean;
  allowInsecureHttp?: boolean;
  apiKey?: string | (() => string | undefined);
  apiKeyHeader?: string;
  apiKeyPrefix?: string;
  headers?: Record<string, string>;
  chatPath?: string;
  modelsPath?: string;
  defaultModels?: ModelInfo[];
  fetch?: typeof fetch;
  inactivityTimeoutMs?: number;
  compat?: OpenAICompatibleCompat;
}

interface OpenAIStreamToolCallDelta {
  index?: number;
  id?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

interface OpenAIStreamChunk {
  id?: string;
  model?: string;
  error?: { message?: string; code?: string; type?: string };
  choices?: Array<{
    index?: number;
    finish_reason?: string | null;
    delta?: {
      role?: string;
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: OpenAIStreamToolCallDelta[];
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_cache_hit_tokens?: number;
    prompt_tokens_details?: {
      cached_tokens?: number;
    };
    completion_tokens_details?: {
      reasoning_tokens?: number;
    };
  };
}

function mapFinishReason(reason: string | null | undefined): ProviderFinishReason {
  switch (reason) {
    case "stop":
      return "stop";
    case "tool_calls":
    case "function_call":
      return "tool-calls";
    case "length":
      return "length";
    case "content_filter":
      return "content-filter";
    case "error":
      return "error";
    default:
      return "other";
  }
}

export function toOpenAIMessages(
  messages: NormalizedMessage[],
  systemPrompt?: string,
  options?: { replayReasoning?: boolean },
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  if (systemPrompt && systemPrompt.trim().length > 0) {
    out.push({ role: "system", content: systemPrompt });
  }

  for (const msg of messages) {
    if (msg.role === "system") {
      const text = typeof msg.content === "string" ? msg.content : "";
      if (text) out.push({ role: "system", content: text });
      continue;
    }

    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        out.push({ role: "user", content: msg.content });
      } else {
        const hasImages = msg.content.some((p) => p.type === "image");
        if (!hasImages) {
          const text = msg.content
            .filter((p): p is { type: "text"; text: string } => p.type === "text")
            .map((p) => p.text)
            .join("");
          out.push({ role: "user", content: text });
        } else {
          const parts: Array<Record<string, unknown>> = [];
          for (const part of msg.content) {
            if (part.type === "text") {
              parts.push({ type: "text", text: part.text });
            } else if (part.type === "image") {
              parts.push({
                type: "image_url",
                image_url: { url: `data:${part.mimeType};base64,${part.dataBase64}` },
              });
            }
          }
          out.push({ role: "user", content: parts });
        }
      }
      continue;
    }

    if (msg.role === "assistant") {
      if (typeof msg.content === "string") {
        out.push({ role: "assistant", content: msg.content });
        continue;
      }

      const textParts: string[] = [];
      const reasoningParts: string[] = [];
      const toolCalls: Array<Record<string, unknown>> = [];

      for (const part of msg.content) {
        if (part.type === "text") {
          textParts.push(part.text);
        } else if (part.type === "reasoning") {
          reasoningParts.push(part.text);
        } else if (part.type === "tool-call") {
          toolCalls.push({
            id: part.toolCallId,
            type: "function",
            function: {
              name: part.toolName,
              arguments:
                part.rawArguments !== undefined ? part.rawArguments : JSON.stringify(part.input),
            },
          });
        }
      }

      const payload: Record<string, unknown> = {
        role: "assistant",
        content: textParts.length > 0 ? textParts.join("") : null,
      };
      if (toolCalls.length > 0) {
        payload.tool_calls = toolCalls;
      }
      if (options?.replayReasoning && reasoningParts.length > 0) {
        payload.reasoning_content = reasoningParts.join("");
      }
      out.push(payload);
      continue;
    }

    if (msg.role === "tool" && Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === "tool-result") {
          out.push({
            role: "tool",
            tool_call_id: part.toolCallId,
            content: part.outputText,
          });
        }
      }
    }
  }

  return out;
}

export class OpenAICompatibleProvider implements ModelProvider {
  public readonly id: string;
  public readonly displayName: string;
  public readonly protocol: ProviderProtocol = "openai-compatible";
  public readonly category: ProviderCategory;
  public readonly isLocal: boolean;
  public readonly authMethod: ProviderAuthMethod;
  public readonly baseUrl: string;

  protected readonly getApiKey: () => string | undefined;
  protected readonly allowKeyless: boolean;
  protected readonly allowInsecureHttp: boolean;
  protected readonly apiKeyHeader: string;
  protected readonly apiKeyPrefix: string;
  protected readonly extraHeaders: Record<string, string>;
  protected readonly chatPath: string;
  protected readonly modelsPath: string;
  protected readonly defaultModels: ModelInfo[];
  protected readonly customFetch?: typeof fetch;
  protected readonly inactivityTimeoutMs: number;
  protected readonly compat: OpenAICompatibleCompat;

  constructor(config: OpenAICompatibleConfig) {
    this.id = config.id;
    this.displayName = config.displayName;
    this.category = config.category ?? "preset";
    this.allowInsecureHttp = config.allowInsecureHttp ?? isLoopbackUrl(config.baseUrl);
    this.baseUrl = validateEndpointUrl(config.baseUrl, {
      allowInsecureHttp: this.allowInsecureHttp,
    });
    this.isLocal = config.isLocal ?? isLoopbackUrl(this.baseUrl);
    this.allowKeyless = config.allowKeyless ?? this.isLocal;
    this.authMethod = config.authMethod ?? (this.allowKeyless ? "keyless" : "api-key");
    const keyOption = config.apiKey;
    this.getApiKey = typeof keyOption === "function" ? keyOption : () => keyOption;
    this.apiKeyHeader = config.apiKeyHeader ?? "Authorization";
    this.apiKeyPrefix =
      config.apiKeyPrefix ?? (this.apiKeyHeader.toLowerCase() === "authorization" ? "Bearer " : "");
    this.extraHeaders = { ...(config.headers ?? {}) };
    this.chatPath = config.chatPath ?? "chat/completions";
    this.modelsPath = config.modelsPath ?? "models";
    this.defaultModels = config.defaultModels ?? [];
    this.customFetch = config.fetch;
    this.inactivityTimeoutMs = config.inactivityTimeoutMs ?? 60_000;
    this.compat = {
      maxTokensField: config.compat?.maxTokensField ?? "max_tokens",
      reasoningField: config.compat?.reasoningField ?? "reasoning_content",
      replayReasoningContent: config.compat?.replayReasoningContent ?? false,
      supportsStreamUsage: config.compat?.supportsStreamUsage ?? true,
      supportsDeveloperRole: config.compat?.supportsDeveloperRole ?? false,
    };
  }

  protected buildHeaders(includeContentType = true): {
    headers: Record<string, string>;
    hasSensitiveAuth: boolean;
    secrets: string[];
  } {
    const headers: Record<string, string> = { ...this.extraHeaders };
    if (includeContentType) {
      headers["Content-Type"] = "application/json";
    }
    const secrets: string[] = [];
    const apiKey = this.getApiKey()?.trim();
    let hasSensitiveAuth = false;

    if (apiKey) {
      headers[this.apiKeyHeader] = `${this.apiKeyPrefix}${apiKey}`;
      hasSensitiveAuth = true;
      secrets.push(apiKey);
    }

    for (const [k, v] of Object.entries(this.extraHeaders)) {
      if (/auth|key|token|secret/i.test(k) && v.trim().length > 0) {
        hasSensitiveAuth = true;
        secrets.push(v.trim());
      }
    }

    return { headers, hasSensitiveAuth, secrets };
  }

  protected parseDiscoveredModel(raw: Record<string, unknown>): ModelInfo | undefined {
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!id) return undefined;

    const baseline = this.defaultModels.find((m) => m.id === id);
    if (baseline) {
      return baseline;
    }

    const contextWindowTokens =
      typeof raw.context_length === "number"
        ? raw.context_length
        : typeof raw.max_model_len === "number"
          ? raw.max_model_len
          : typeof (raw.top_provider as { context_length?: unknown } | undefined)
                ?.context_length === "number"
            ? (raw.top_provider as { context_length: number }).context_length
            : null;

    const maxOutputTokens =
      typeof (raw.top_provider as { max_completion_tokens?: unknown } | undefined)
        ?.max_completion_tokens === "number"
        ? (raw.top_provider as { max_completion_tokens: number }).max_completion_tokens
        : null;

    const lower = id.toLowerCase();
    const isReasoning =
      lower.includes("reason") ||
      lower.includes("-r1") ||
      lower.includes("thinking") ||
      lower.startsWith("o1") ||
      lower.startsWith("o3") ||
      lower.startsWith("o4");

    return {
      id,
      providerId: this.id,
      displayName: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : id,
      contextWindowTokens,
      maxOutputTokens,
      capabilities: {
        streaming: true,
        toolCalling: !lower.includes("embed") && !lower.includes("guard") && !lower.includes("tts"),
        reasoning: isReasoning,
        promptCaching: false,
      },
      pricingStatus: "unknown",
    };
  }

  async listModels(): Promise<ModelInfo[]> {
    const apiKey = this.getApiKey()?.trim();
    if (!apiKey && !this.allowKeyless) {
      return this.defaultModels;
    }

    const modelsUrl = resolveEndpointUrl(this.baseUrl, this.modelsPath);
    const { headers, hasSensitiveAuth } = this.buildHeaders(false);
    const fetchFn = this.customFetch ?? fetch;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.isLocal ? 1_500 : 5_000);

    try {
      const res = await fetchWithRedirectSafety(
        fetchFn,
        modelsUrl,
        { method: "GET", headers, signal: controller.signal },
        hasSensitiveAuth,
      );
      if (!res.ok) {
        return this.defaultModels;
      }
      const payload = (await res.json()) as {
        data?: Array<Record<string, unknown>>;
        models?: Array<Record<string, unknown>>;
      };
      const items = Array.isArray(payload.data)
        ? payload.data
        : Array.isArray(payload.models)
          ? payload.models
          : [];
      if (items.length === 0) {
        return this.defaultModels;
      }

      const merged = new Map<string, ModelInfo>();
      for (const m of items) {
        const parsed = this.parseDiscoveredModel(m);
        if (parsed) {
          merged.set(parsed.id, parsed);
        }
      }
      for (const m of this.defaultModels) {
        if (!merged.has(m.id)) {
          merged.set(m.id, m);
        }
      }
      return Array.from(merged.values());
    } catch {
      return this.defaultModels;
    } finally {
      clearTimeout(timer);
    }
  }

  async validateConnection(signal?: AbortSignal): Promise<ConnectionValidationResult> {
    const startedAt = Date.now();
    const apiKey = this.getApiKey()?.trim();
    if (!apiKey && !this.allowKeyless) {
      return {
        ok: false,
        status: "not_configured",
        message: `Missing API key for ${this.displayName}`,
      };
    }

    const modelsUrl = resolveEndpointUrl(this.baseUrl, this.modelsPath);
    const { headers, hasSensitiveAuth, secrets } = this.buildHeaders(false);
    const fetchFn = this.customFetch ?? fetch;

    try {
      const res = await fetchWithRedirectSafety(
        fetchFn,
        modelsUrl,
        { method: "GET", headers, signal },
        hasSensitiveAuth,
      );
      const latencyMs = Date.now() - startedAt;

      if (res.status === 404 || res.status === 405) {
        return {
          ok: true,
          status: "configured_unverified",
          message: `Endpoint reachable (HTTP ${res.status} on /models); using ${this.defaultModels.length} configured model(s) — inference not tested`,
          models: this.defaultModels,
          latencyMs,
          httpStatus: res.status,
          endpointTested: modelsUrl,
          limitations: [
            "Endpoint does not expose /models discovery; run a test prompt to verify inference.",
          ],
        };
      }

      if (!res.ok) {
        const bodyText = await res.text();
        const classified = classifyHttpError({
          status: res.status,
          bodyText,
          headers: res.headers,
          providerName: this.displayName,
          secrets,
        });
        return {
          ok: false,
          status: classified.verificationStatus,
          message: classified.error.message,
          latencyMs,
          httpStatus: res.status,
          endpointTested: modelsUrl,
        };
      }

      const payload = (await res.json()) as {
        data?: Array<Record<string, unknown>>;
        models?: Array<Record<string, unknown>>;
      };
      const items = Array.isArray(payload.data)
        ? payload.data
        : Array.isArray(payload.models)
          ? payload.models
          : [];
      const merged = new Map<string, ModelInfo>();
      for (const item of items) {
        const parsed = this.parseDiscoveredModel(item);
        if (parsed) merged.set(parsed.id, parsed);
      }
      for (const fallback of this.defaultModels) {
        if (!merged.has(fallback.id)) merged.set(fallback.id, fallback);
      }
      const models = Array.from(merged.values());

      return {
        ok: true,
        status: "discovery_verified",
        message: `Verified connection & discovered ${models.length} model(s) in ${latencyMs}ms`,
        models,
        latencyMs,
        httpStatus: res.status,
        endpointTested: modelsUrl,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const classified = classifyThrownError(err, this.displayName, { secrets });
      return {
        ok: false,
        status: "unreachable",
        message: classified.message,
        latencyMs,
        endpointTested: modelsUrl,
      };
    }
  }

  async verifyInference(
    modelId: string,
    signal?: AbortSignal,
  ): Promise<ConnectionValidationResult> {
    const startedAt = Date.now();
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      let sawStepFinish = false;
      for await (const event of this.stream(
        {
          modelId,
          messages: [{ role: "user", content: "Reply with OK." }],
          tools: [],
          maxOutputTokens: 8,
          temperature: 0,
        },
        controller.signal,
      )) {
        if (event.type === "step-finish") {
          sawStepFinish = true;
        }
      }
      return {
        ok: sawStepFinish,
        status: sawStepFinish ? "inference_verified" : "unreachable",
        message: sawStepFinish
          ? `Inference verified for ${modelId} (${Date.now() - startedAt}ms)`
          : `Stream ended without step completion for ${modelId}`,
        latencyMs: Date.now() - startedAt,
        endpointTested: resolveEndpointUrl(this.baseUrl, this.chatPath),
      };
    } catch (err) {
      const normalized = classifyThrownError(err, this.displayName);
      return {
        ok: false,
        status:
          normalized.code === "AUTH_ERROR"
            ? "auth_failed"
            : normalized.code === "INSUFFICIENT_CREDITS"
              ? "insufficient_credits"
              : normalized.code === "RATE_LIMIT"
                ? "rate_limited"
                : "unreachable",
        message: normalized.message,
        latencyMs: Date.now() - startedAt,
        endpointTested: resolveEndpointUrl(this.baseUrl, this.chatPath),
      };
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }

  async *stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    const apiKey = this.getApiKey()?.trim();
    if (!apiKey && !this.allowKeyless) {
      throw new HarnessError("AUTH_ERROR", `${this.displayName} API key is not configured`, {
        retryable: false,
      });
    }
    if (signal.aborted) {
      throw new HarnessError("CANCELLED", "Request cancelled before provider call");
    }

    const chatUrl = resolveEndpointUrl(this.baseUrl, this.chatPath);
    const { headers, hasSensitiveAuth, secrets } = this.buildHeaders(true);
    const fetchFn = this.customFetch ?? fetch;

    const body: Record<string, unknown> = {
      model: request.modelId,
      messages: toOpenAIMessages(request.messages, request.systemPrompt, {
        replayReasoning: this.compat.replayReasoningContent,
      }),
      stream: true,
    };

    if (this.compat.supportsStreamUsage) {
      body.stream_options = { include_usage: true };
    }
    if (request.maxOutputTokens !== undefined) {
      const field = this.compat.maxTokensField ?? "max_tokens";
      body[field] = request.maxOutputTokens;
    }
    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }
    if (request.tools.length > 0) {
      body.tools = request.tools.map((spec) => ({
        type: "function",
        function: {
          name: spec.name,
          description: spec.description,
          parameters: resolveToolParameters(spec),
        },
      }));
      body.tool_choice = "auto";
    }

    const combinedAbort = new AbortController();
    let timedOut = false;
    let inactivityTimer: ReturnType<typeof setTimeout> | undefined;

    const resetTimer = () => {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(() => {
        timedOut = true;
        combinedAbort.abort();
      }, this.inactivityTimeoutMs);
    };

    const onParentAbort = () => combinedAbort.abort();
    signal.addEventListener("abort", onParentAbort, { once: true });
    resetTimer();

    try {
      const response = await fetchWithRedirectSafety(
        fetchFn,
        chatUrl,
        {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: combinedAbort.signal,
        },
        hasSensitiveAuth,
      );

      if (!response.ok) {
        const bodyText = await response.text();
        throw classifyHttpError({
          status: response.status,
          bodyText,
          headers: response.headers,
          providerName: this.displayName,
          secrets,
        }).error;
      }

      if (!response.body) {
        throw new HarnessError("PROTOCOL_ERROR", `${this.displayName} returned empty stream body`);
      }

      const toolAccumulators = new Map<
        number,
        { id: string; name: string; rawArguments: string }
      >();
      let finishReason: ProviderFinishReason = "other";
      let usage:
        | {
            inputTokens: number;
            outputTokens: number;
            cachedInputTokens: number;
            reasoningTokens: number;
            totalTokens: number;
          }
        | undefined;

      for await (const sseEvent of parseSseStream(response.body, combinedAbort.signal)) {
        resetTimer();
        if (sseEvent.data === "[DONE]") {
          break;
        }

        let chunk: OpenAIStreamChunk;
        try {
          chunk = JSON.parse(sseEvent.data) as OpenAIStreamChunk;
        } catch {
          throw new HarnessError(
            "PROTOCOL_ERROR",
            `${this.displayName} sent malformed SSE JSON frame`,
          );
        }

        if (chunk.error) {
          throw classifyHttpError({
            status: 400,
            bodyText: JSON.stringify({ error: chunk.error }),
            providerName: this.displayName,
            secrets,
          }).error;
        }

        if (chunk.usage) {
          const inputTokens = chunk.usage.prompt_tokens ?? 0;
          const outputTokens = chunk.usage.completion_tokens ?? 0;
          const cachedInputTokens =
            chunk.usage.prompt_tokens_details?.cached_tokens ??
            chunk.usage.prompt_cache_hit_tokens ??
            0;
          const reasoningTokens = chunk.usage.completion_tokens_details?.reasoning_tokens ?? 0;
          usage = {
            inputTokens,
            outputTokens,
            cachedInputTokens,
            reasoningTokens,
            totalTokens: chunk.usage.total_tokens ?? inputTokens + outputTokens,
          };
        }

        const choice = chunk.choices?.[0];
        if (!choice) continue;

        if (choice.finish_reason) {
          finishReason = mapFinishReason(choice.finish_reason);
        }

        const delta = choice.delta;
        if (!delta) continue;

        const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
        if (typeof reasoningDelta === "string" && reasoningDelta.length > 0) {
          yield { type: "reasoning-delta", delta: reasoningDelta };
        }

        if (typeof delta.content === "string" && delta.content.length > 0) {
          yield { type: "text-delta", delta: delta.content };
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            let acc = toolAccumulators.get(idx);
            if (!acc) {
              acc = {
                id: tc.id ?? `call_${idx}_${Date.now()}`,
                name: tc.function?.name ?? "",
                rawArguments: "",
              };
              toolAccumulators.set(idx, acc);
            } else {
              if (tc.id) acc.id = tc.id;
              if (tc.function?.name) acc.name = tc.function.name;
            }
            const argsDelta = tc.function?.arguments ?? "";
            if (argsDelta.length > 0) {
              acc.rawArguments += argsDelta;
              yield {
                type: "tool-call-delta",
                toolCallId: acc.id,
                toolName: acc.name || undefined,
                argsDelta,
              };
            }
          }
        }
      }

      if (toolAccumulators.size > 0 && finishReason === "other") {
        finishReason = "tool-calls";
      }

      const orderedIndices = Array.from(toolAccumulators.keys()).sort((a, b) => a - b);
      for (const idx of orderedIndices) {
        const tc = toolAccumulators.get(idx);
        if (!tc) continue;
        if (!tc.name) {
          throw new HarnessError(
            "PROTOCOL_ERROR",
            `${this.displayName} emitted tool call without a tool name`,
          );
        }
        const parsedArgs = safeParseToolArguments(tc.rawArguments);
        if (!parsedArgs.ok) {
          throw new HarnessError(
            "PROTOCOL_ERROR",
            `${this.displayName} emitted invalid JSON arguments for tool "${tc.name}"`,
          );
        }
        yield {
          type: "tool-call-complete",
          toolCallId: tc.id,
          toolName: tc.name,
          input: parsedArgs.input,
          rawArguments: tc.rawArguments,
        };
      }

      yield {
        type: "step-finish",
        finishReason: finishReason === "other" ? "stop" : finishReason,
        usage: usage
          ? {
              ...usage,
              source: "provider",
            }
          : undefined,
      };
    } catch (err) {
      throw classifyThrownError(err, this.displayName, { timedOut, secrets });
    } finally {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      signal.removeEventListener("abort", onParentAbort);
    }
  }
}
