import { createDeepSeek } from "@ai-sdk/deepseek";
import { APICallError, jsonSchema, type ModelMessage, type ToolSet, streamText, tool } from "ai";
import type { JSONSchema7 } from "ai";
import { HarnessError } from "../../shared/errors.ts";
import type {
  ConnectionValidationResult,
  ModelInfo,
  ModelProvider,
  ModelRequest,
  NormalizedMessage,
  ProviderFinishReason,
  ProviderStreamEvent,
} from "./types.ts";

export interface DeepSeekProviderConfig {
  apiKey?: string | (() => string | undefined);
  baseUrl?: string;
  fetch?: typeof fetch;
  inactivityTimeoutMs?: number;
}

const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";

const BASELINE_DEEPSEEK_MODELS: ModelInfo[] = [
  {
    id: "deepseek-chat",
    providerId: "deepseek",
    displayName: "deepseek-chat",
    contextWindowTokens: 128_000,
    maxOutputTokens: 8_192,
    capabilities: {
      streaming: true,
      toolCalling: true,
      reasoning: false,
      promptCaching: true,
    },
    pricingStatus: "unknown",
  },
  {
    id: "deepseek-reasoner",
    providerId: "deepseek",
    displayName: "deepseek-reasoner",
    contextWindowTokens: 128_000,
    maxOutputTokens: 64_000,
    capabilities: {
      streaming: true,
      toolCalling: true,
      reasoning: true,
      promptCaching: true,
    },
    pricingStatus: "unknown",
  },
];

function mapFinishReason(reason: string | undefined): ProviderFinishReason {
  switch (reason) {
    case "stop":
      return "stop";
    case "tool-calls":
      return "tool-calls";
    case "length":
      return "length";
    case "content-filter":
      return "content-filter";
    case "error":
      return "error";
    default:
      return "other";
  }
}

export function normalizeProviderError(err: unknown): HarnessError {
  if (err instanceof HarnessError) {
    return err;
  }
  if (APICallError.isInstance(err)) {
    const status = err.statusCode;
    if (status === 401 || status === 403) {
      return new HarnessError("AUTH_ERROR", `Authentication failed (${status}): ${err.message}`, {
        retryable: false,
        cause: err,
      });
    }
    if (status === 429) {
      return new HarnessError("RATE_LIMIT", `Rate limit exceeded: ${err.message}`, {
        retryable: true,
        cause: err,
      });
    }
    if (status !== undefined && status >= 500) {
      return new HarnessError(
        "NETWORK_ERROR",
        `Provider server error (${status}): ${err.message}`,
        {
          retryable: true,
          cause: err,
        },
      );
    }
    return new HarnessError("PROTOCOL_ERROR", `Provider request rejected: ${err.message}`, {
      retryable: false,
      cause: err,
    });
  }
  if (err instanceof DOMException && err.name === "AbortError") {
    return new HarnessError("CANCELLED", "Provider request cancelled", {
      retryable: false,
      cause: err,
    });
  }
  if (err instanceof Error) {
    if (/abort/i.test(err.name) || /aborted/i.test(err.message)) {
      return new HarnessError("CANCELLED", err.message, { retryable: false, cause: err });
    }
    if (/timeout/i.test(err.message)) {
      return new HarnessError("TIMEOUT", err.message, { retryable: true, cause: err });
    }
    if (/fetch|network|econn|enotfound|etimedout/i.test(err.message)) {
      return new HarnessError("NETWORK_ERROR", err.message, { retryable: true, cause: err });
    }
    return new HarnessError("PROTOCOL_ERROR", err.message, { retryable: false, cause: err });
  }
  return new HarnessError("PROTOCOL_ERROR", String(err), { retryable: false });
}

function toAiSdkMessages(messages: NormalizedMessage[]): ModelMessage[] {
  const result: ModelMessage[] = [];
  for (const msg of messages) {
    if (msg.role === "system") {
      const text = typeof msg.content === "string" ? msg.content : "";
      result.push({ role: "system", content: text });
      continue;
    }
    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        result.push({ role: "user", content: msg.content });
      } else {
        const text = msg.content
          .filter((p): p is { type: "text"; text: string } => p.type === "text")
          .map((p) => p.text)
          .join("");
        result.push({ role: "user", content: text });
      }
      continue;
    }
    if (msg.role === "assistant") {
      if (typeof msg.content === "string") {
        result.push({ role: "assistant", content: msg.content });
      } else {
        const parts: Array<
          | { type: "text"; text: string }
          | { type: "reasoning"; text: string }
          | {
              type: "tool-call";
              toolCallId: string;
              toolName: string;
              input: Record<string, unknown>;
            }
        > = [];
        for (const p of msg.content) {
          if (p.type === "text") {
            parts.push({ type: "text", text: p.text });
          } else if (p.type === "reasoning") {
            parts.push({ type: "reasoning", text: p.text });
          } else if (p.type === "tool-call") {
            parts.push({
              type: "tool-call",
              toolCallId: p.toolCallId,
              toolName: p.toolName,
              input: p.input,
            });
          }
        }
        result.push({ role: "assistant", content: parts });
      }
      continue;
    }
    if (msg.role === "tool") {
      if (typeof msg.content === "string") continue;
      const toolParts = msg.content
        .filter((p): p is Extract<typeof p, { type: "tool-result" }> => p.type === "tool-result")
        .map((p) => ({
          type: "tool-result" as const,
          toolCallId: p.toolCallId,
          toolName: p.toolName,
          output: p.isError
            ? ({ type: "error-text", value: p.outputText } as const)
            : ({ type: "text", value: p.outputText } as const),
        }));
      if (toolParts.length > 0) {
        result.push({ role: "tool", content: toolParts });
      }
    }
  }
  return result;
}

export class DeepSeekProvider implements ModelProvider {
  public readonly id = "deepseek";
  public readonly displayName = "DeepSeek";
  public readonly protocol = "deepseek" as const;
  public readonly category = "core" as const;
  public readonly isLocal = false;
  public readonly authMethod = "api-key" as const;
  public readonly baseUrl: string;
  private readonly getApiKey: () => string | undefined;
  private readonly customFetch?: typeof fetch;
  private readonly inactivityTimeoutMs: number;

  constructor(config: DeepSeekProviderConfig = {}) {
    const keyOption = config.apiKey;
    this.getApiKey =
      typeof keyOption === "function" ? keyOption : () => keyOption ?? process.env.DEEPSEEK_API_KEY;
    this.baseUrl = (
      config.baseUrl ??
      process.env.DEEPSEEK_BASE_URL ??
      DEFAULT_DEEPSEEK_BASE_URL
    ).replace(/\/+$/, "");
    this.customFetch = config.fetch;
    this.inactivityTimeoutMs = config.inactivityTimeoutMs ?? 60_000;
  }

  async listModels(): Promise<ModelInfo[]> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      return BASELINE_DEEPSEEK_MODELS;
    }
    try {
      const fetchFn = this.customFetch ?? fetch;
      const res = await fetchFn(`${this.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) {
        return BASELINE_DEEPSEEK_MODELS;
      }
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      if (!Array.isArray(data.data) || data.data.length === 0) {
        return BASELINE_DEEPSEEK_MODELS;
      }
      return data.data
        .filter((m): m is { id: string } => typeof m.id === "string" && m.id.length > 0)
        .map((m) => {
          const known = BASELINE_DEEPSEEK_MODELS.find((k) => k.id === m.id);
          return (
            known ?? {
              id: m.id,
              providerId: "deepseek",
              displayName: m.id,
              contextWindowTokens: null,
              maxOutputTokens: null,
              capabilities: {
                streaming: true,
                toolCalling: true,
                reasoning: m.id.includes("reasoner"),
                promptCaching: true,
              },
              pricingStatus: "unknown" as const,
            }
          );
        });
    } catch {
      return BASELINE_DEEPSEEK_MODELS;
    }
  }

  async validateConnection(signal?: AbortSignal): Promise<ConnectionValidationResult> {
    const startedAt = Date.now();
    const apiKey = this.getApiKey();
    if (!apiKey) {
      return { ok: false, status: "not_configured", message: "Missing DEEPSEEK_API_KEY" };
    }
    try {
      const fetchFn = this.customFetch ?? fetch;
      const res = await fetchFn(`${this.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal,
      });
      const latencyMs = Date.now() - startedAt;
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          status: "auth_failed",
          httpStatus: res.status,
          latencyMs,
          message: `Invalid DeepSeek API key (HTTP ${res.status})`,
        };
      }
      if (res.status === 402) {
        return {
          ok: false,
          status: "insufficient_credits",
          httpStatus: res.status,
          latencyMs,
          message: "DeepSeek account has insufficient credits (HTTP 402)",
        };
      }
      if (res.status === 429) {
        return {
          ok: false,
          status: "rate_limited",
          httpStatus: res.status,
          latencyMs,
          message: "DeepSeek rate limit exceeded (HTTP 429)",
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          status: "unreachable",
          httpStatus: res.status,
          latencyMs,
          message: `Connection failed (HTTP ${res.status})`,
        };
      }
      const models = await this.listModels();
      return {
        ok: true,
        status: "discovery_verified",
        httpStatus: res.status,
        latencyMs,
        message: `Connected (${models.length} models)`,
        models,
      };
    } catch (err) {
      const normalized = normalizeProviderError(err);
      return {
        ok: false,
        status: "unreachable",
        latencyMs: Date.now() - startedAt,
        message: normalized.message,
      };
    }
  }

  async *stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new HarnessError("AUTH_ERROR", "DeepSeek API key is not configured", {
        retryable: false,
      });
    }

    const ds = createDeepSeek({
      apiKey,
      baseURL: this.baseUrl,
      fetch: this.customFetch,
    });

    const toolSet: ToolSet = {};
    for (const spec of request.tools) {
      toolSet[spec.name] = tool({
        description: spec.description,
        inputSchema: spec.jsonSchema
          ? jsonSchema(spec.jsonSchema as JSONSchema7)
          : spec.inputSchema,
      });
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
    if (signal.aborted) {
      throw new HarnessError("CANCELLED", "Request cancelled before provider call");
    }
    signal.addEventListener("abort", onParentAbort, { once: true });
    resetTimer();

    try {
      const result = streamText({
        model: ds.chat(request.modelId),
        system: request.systemPrompt,
        messages: toAiSdkMessages(request.messages),
        tools: Object.keys(toolSet).length > 0 ? toolSet : undefined,
        maxOutputTokens: request.maxOutputTokens,
        temperature: request.temperature,
        abortSignal: combinedAbort.signal,
        providerOptions:
          request.thinkingEnabled !== undefined
            ? {
                deepseek: {
                  thinking: { type: request.thinkingEnabled ? "enabled" : "disabled" },
                },
              }
            : undefined,
      });

      const activeToolNames = new Map<string, string>();
      let finishReason: ProviderFinishReason = "other";

      for await (const part of result.fullStream) {
        resetTimer();
        if (part.type === "text-delta") {
          yield { type: "text-delta", delta: part.text };
        } else if (part.type === "reasoning-delta") {
          yield { type: "reasoning-delta", delta: part.text };
        } else if (part.type === "tool-input-start") {
          activeToolNames.set(part.id, part.toolName);
        } else if (part.type === "tool-input-delta") {
          yield {
            type: "tool-call-delta",
            toolCallId: part.id,
            toolName: activeToolNames.get(part.id),
            argsDelta: part.delta,
          };
        } else if (part.type === "tool-call") {
          const inputObj =
            typeof part.input === "object" && part.input !== null && !Array.isArray(part.input)
              ? (part.input as Record<string, unknown>)
              : {};
          yield {
            type: "tool-call-complete",
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: inputObj,
          };
        } else if (part.type === "finish-step") {
          finishReason = mapFinishReason(part.finishReason);
        } else if (part.type === "abort") {
          throw new HarnessError(
            timedOut ? "TIMEOUT" : "CANCELLED",
            timedOut ? "Provider stream timed out" : "Provider stream aborted",
            {
              retryable: timedOut,
            },
          );
        } else if (part.type === "error") {
          throw normalizeProviderError(part.error);
        }
      }

      const usage = await result.usage;
      const finalReason = mapFinishReason(await result.finishReason);
      const inputTokens = usage.inputTokens ?? 0;
      const outputTokens = usage.outputTokens ?? 0;
      const cachedInputTokens = usage.inputTokenDetails?.cacheReadTokens ?? 0;
      const reasoningTokens = usage.outputTokenDetails?.reasoningTokens ?? 0;

      yield {
        type: "step-finish",
        finishReason: finalReason !== "other" ? finalReason : finishReason,
        usage: {
          inputTokens,
          outputTokens,
          cachedInputTokens,
          reasoningTokens,
          totalTokens: usage.totalTokens ?? inputTokens + outputTokens,
          source: "provider",
        },
      };
    } catch (err) {
      if (timedOut) {
        throw new HarnessError("TIMEOUT", "Provider inactivity timeout", {
          retryable: true,
          cause: err,
        });
      }
      if (signal.aborted) {
        throw new HarnessError("CANCELLED", "Provider stream cancelled", {
          retryable: false,
          cause: err,
        });
      }
      throw normalizeProviderError(err);
    } finally {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      signal.removeEventListener("abort", onParentAbort);
    }
  }
}
