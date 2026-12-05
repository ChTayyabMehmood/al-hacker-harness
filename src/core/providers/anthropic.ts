/**
 * Native Anthropic Messages API Fetch + SSE adapter (`https://api.anthropic.com`).
 *
 * Adapted protocol details from:
 * - OpenCode (`packages/ai/src/protocols/anthropic-messages.ts`, commit b1134be8, MIT)
 */

import { HarnessError } from "../../shared/errors.ts";
import { classifyHttpError, classifyThrownError } from "./errors.ts";
import { resolveToolParameters, safeParseToolArguments } from "./schema.ts";
import {
  fetchWithRedirectSafety,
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
  ProviderFinishReason,
  ProviderStreamEvent,
} from "./types.ts";

export interface AnthropicProviderConfig {
  id?: string;
  displayName?: string;
  baseUrl?: string;
  apiKey?: string | (() => string | undefined);
  anthropicVersion?: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  inactivityTimeoutMs?: number;
  defaultModels?: ModelInfo[];
}

const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";
const DEFAULT_ANTHROPIC_VERSION = "2023-06-01";

export const BASELINE_ANTHROPIC_MODELS: ModelInfo[] = [
  {
    id: "claude-sonnet-4-5-20250929",
    providerId: "anthropic",
    displayName: "Claude Sonnet 4.5",
    contextWindowTokens: 200_000,
    maxOutputTokens: 64_000,
    capabilities: {
      streaming: true,
      toolCalling: true,
      reasoning: true,
      promptCaching: true,
      parallelToolCalls: true,
      vision: true,
      usageReporting: true,
    },
    pricingStatus: "unknown",
  },
  {
    id: "claude-opus-4-5",
    providerId: "anthropic",
    displayName: "Claude Opus 4.5",
    contextWindowTokens: 200_000,
    maxOutputTokens: 32_000,
    capabilities: {
      streaming: true,
      toolCalling: true,
      reasoning: true,
      promptCaching: true,
      parallelToolCalls: true,
      vision: true,
      usageReporting: true,
    },
    pricingStatus: "unknown",
  },
  {
    id: "claude-haiku-4-5",
    providerId: "anthropic",
    displayName: "Claude Haiku 4.5",
    contextWindowTokens: 200_000,
    maxOutputTokens: 16_000,
    capabilities: {
      streaming: true,
      toolCalling: true,
      reasoning: true,
      promptCaching: true,
      parallelToolCalls: true,
      vision: true,
      usageReporting: true,
    },
    pricingStatus: "unknown",
  },
];

function mapStopReason(reason: string | null | undefined): ProviderFinishReason {
  switch (reason) {
    case "end_turn":
    case "stop_sequence":
      return "stop";
    case "tool_use":
      return "tool-calls";
    case "max_tokens":
      return "length";
    case "refusal":
      return "content-filter";
    default:
      return "other";
  }
}

export function toAnthropicMessages(
  messages: NormalizedMessage[],
  systemPrompt?: string,
): { system?: string; messages: Array<Record<string, unknown>> } {
  const sysParts: string[] = [];
  if (systemPrompt && systemPrompt.trim().length > 0) {
    sysParts.push(systemPrompt);
  }
  const out: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      if (typeof msg.content === "string" && msg.content.trim().length > 0) {
        sysParts.push(msg.content);
      }
      continue;
    }

    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        out.push({
          role: "user",
          content: [{ type: "text", text: msg.content }],
        });
      } else {
        const blocks: Array<Record<string, unknown>> = [];
        for (const part of msg.content) {
          if (part.type === "text") {
            blocks.push({ type: "text", text: part.text });
          } else if (part.type === "image") {
            blocks.push({
              type: "image",
              source: {
                type: "base64",
                media_type: part.mimeType,
                data: part.dataBase64,
              },
            });
          }
        }
        out.push({
          role: "user",
          content: blocks.length > 0 ? blocks : [{ type: "text", text: "" }],
        });
      }
      continue;
    }

    if (msg.role === "assistant") {
      if (typeof msg.content === "string") {
        out.push({ role: "assistant", content: [{ type: "text", text: msg.content }] });
        continue;
      }
      const blocks: Array<Record<string, unknown>> = [];
      for (const part of msg.content) {
        if (part.type === "text" && part.text.length > 0) {
          blocks.push({ type: "text", text: part.text });
        } else if (part.type === "tool-call") {
          blocks.push({
            type: "tool_use",
            id: part.toolCallId,
            name: part.toolName,
            input: part.input,
          });
        }
        // Unsigned/foreign thinking blocks are intentionally omitted unless accompanied by Anthropic signature
      }
      if (blocks.length > 0) {
        out.push({ role: "assistant", content: blocks });
      }
      continue;
    }

    if (msg.role === "tool" && Array.isArray(msg.content)) {
      const toolResults = msg.content
        .filter((p): p is Extract<typeof p, { type: "tool-result" }> => p.type === "tool-result")
        .map((p) => ({
          type: "tool_result",
          tool_use_id: p.toolCallId,
          content: p.outputText,
          ...(p.isError ? { is_error: true } : {}),
        }));
      if (toolResults.length > 0) {
        out.push({ role: "user", content: toolResults });
      }
    }
  }

  return {
    system: sysParts.length > 0 ? sysParts.join("\n\n") : undefined,
    messages: out,
  };
}

export class AnthropicProvider implements ModelProvider {
  public readonly id: string;
  public readonly displayName: string;
  public readonly protocol = "anthropic-messages" as const;
  public readonly category = "core" as const;
  public readonly isLocal = false;
  public readonly authMethod = "api-key" as const;
  public readonly baseUrl: string;

  private readonly getApiKey: () => string | undefined;
  private readonly anthropicVersion: string;
  private readonly extraHeaders: Record<string, string>;
  private readonly defaultModels: ModelInfo[];
  private readonly customFetch?: typeof fetch;
  private readonly inactivityTimeoutMs: number;

  constructor(config: AnthropicProviderConfig = {}) {
    this.id = config.id ?? "anthropic";
    this.displayName = config.displayName ?? "Anthropic";
    this.baseUrl = validateEndpointUrl(config.baseUrl ?? DEFAULT_ANTHROPIC_BASE_URL, {
      allowInsecureHttp: false,
    });
    const keyOption = config.apiKey;
    this.getApiKey =
      typeof keyOption === "function"
        ? keyOption
        : () => keyOption ?? process.env.ANTHROPIC_API_KEY;
    this.anthropicVersion = config.anthropicVersion ?? DEFAULT_ANTHROPIC_VERSION;
    this.extraHeaders = { ...(config.headers ?? {}) };
    this.defaultModels = config.defaultModels ?? BASELINE_ANTHROPIC_MODELS;
    this.customFetch = config.fetch;
    this.inactivityTimeoutMs = config.inactivityTimeoutMs ?? 60_000;
  }

  private buildHeaders(includeContentType = true): {
    headers: Record<string, string>;
    secrets: string[];
  } {
    const apiKey = this.getApiKey()?.trim();
    const headers: Record<string, string> = {
      "anthropic-version": this.anthropicVersion,
      ...this.extraHeaders,
    };
    if (includeContentType) {
      headers["Content-Type"] = "application/json";
    }
    const secrets: string[] = [];
    if (apiKey) {
      headers["x-api-key"] = apiKey;
      secrets.push(apiKey);
    }
    return { headers, secrets };
  }

  async listModels(): Promise<ModelInfo[]> {
    const apiKey = this.getApiKey()?.trim();
    if (!apiKey) {
      return this.defaultModels;
    }
    const modelsUrl = resolveEndpointUrl(this.baseUrl, "v1/models");
    const { headers } = this.buildHeaders(false);
    const fetchFn = this.customFetch ?? fetch;
    try {
      const res = await fetchWithRedirectSafety(
        fetchFn,
        modelsUrl,
        { method: "GET", headers },
        true,
      );
      if (!res.ok) {
        return this.defaultModels;
      }
      const payload = (await res.json()) as {
        data?: Array<{ id?: string; display_name?: string }>;
      };
      if (!Array.isArray(payload.data) || payload.data.length === 0) {
        return this.defaultModels;
      }
      const merged = new Map<string, ModelInfo>();
      for (const item of payload.data) {
        if (!item.id) continue;
        const known = this.defaultModels.find((m) => m.id === item.id);
        merged.set(
          item.id,
          known ?? {
            id: item.id,
            providerId: this.id,
            displayName: item.display_name || item.id,
            contextWindowTokens: 200_000,
            maxOutputTokens: 16_384,
            capabilities: {
              streaming: true,
              toolCalling: true,
              reasoning: item.id.includes("3-7") || item.id.includes("-4-"),
              promptCaching: true,
              parallelToolCalls: true,
              vision: true,
              usageReporting: true,
            },
            pricingStatus: "unknown",
          },
        );
      }
      return Array.from(merged.values());
    } catch {
      return this.defaultModels;
    }
  }

  async validateConnection(signal?: AbortSignal): Promise<ConnectionValidationResult> {
    const startedAt = Date.now();
    const apiKey = this.getApiKey()?.trim();
    if (!apiKey) {
      return {
        ok: false,
        status: "not_configured",
        message: "Missing ANTHROPIC_API_KEY",
      };
    }

    const modelsUrl = resolveEndpointUrl(this.baseUrl, "v1/models");
    const { headers, secrets } = this.buildHeaders(false);
    const fetchFn = this.customFetch ?? fetch;

    try {
      const res = await fetchWithRedirectSafety(
        fetchFn,
        modelsUrl,
        { method: "GET", headers, signal },
        true,
      );
      const latencyMs = Date.now() - startedAt;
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
      const models = await this.listModels();
      return {
        ok: true,
        status: "discovery_verified",
        message: `Connected (${models.length} models, ${latencyMs}ms)`,
        models,
        latencyMs,
        httpStatus: res.status,
        endpointTested: modelsUrl,
      };
    } catch (err) {
      const classified = classifyThrownError(err, this.displayName, { secrets });
      return {
        ok: false,
        status: "unreachable",
        message: classified.message,
        latencyMs: Date.now() - startedAt,
        endpointTested: modelsUrl,
      };
    }
  }

  async *stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    const apiKey = this.getApiKey()?.trim();
    if (!apiKey) {
      throw new HarnessError("AUTH_ERROR", "Anthropic API key is not configured", {
        retryable: false,
      });
    }
    if (signal.aborted) {
      throw new HarnessError("CANCELLED", "Request cancelled before provider call");
    }

    const messagesUrl = resolveEndpointUrl(this.baseUrl, "v1/messages");
    const { headers, secrets } = this.buildHeaders(true);
    const fetchFn = this.customFetch ?? fetch;
    const translated = toAnthropicMessages(request.messages, request.systemPrompt);

    const body: Record<string, unknown> = {
      model: request.modelId,
      max_tokens: request.maxOutputTokens ?? 4096,
      stream: true,
      messages: translated.messages,
    };
    if (translated.system) {
      body.system = translated.system;
    }
    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }
    if (request.thinkingEnabled) {
      const budgetTokens = Math.max(1024, Math.min(8192, (request.maxOutputTokens ?? 4096) - 512));
      body.thinking = { type: "enabled", budget_tokens: budgetTokens };
    }
    if (request.tools.length > 0) {
      body.tools = request.tools.map((spec) => ({
        name: spec.name,
        description: spec.description,
        input_schema: resolveToolParameters(spec),
      }));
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
        messagesUrl,
        {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: combinedAbort.signal,
        },
        true,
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
        throw new HarnessError("PROTOCOL_ERROR", "Anthropic returned empty stream body");
      }

      const activeBlocks = new Map<
        number,
        { type: "text" | "thinking" | "tool_use"; id?: string; name?: string; rawJson: string }
      >();
      let finishReason: ProviderFinishReason = "other";
      let inputTokens = 0;
      let outputTokens = 0;
      let cachedInputTokens = 0;

      for await (const sseEvent of parseSseStream(response.body, combinedAbort.signal)) {
        resetTimer();
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(sseEvent.data) as Record<string, unknown>;
        } catch {
          throw new HarnessError("PROTOCOL_ERROR", "Anthropic emitted malformed SSE JSON frame");
        }

        const eventType = (typeof data.type === "string" ? data.type : sseEvent.event) ?? "";
        if (eventType === "error") {
          throw classifyHttpError({
            status: 400,
            bodyText: JSON.stringify(data),
            providerName: this.displayName,
            secrets,
          }).error;
        }

        if (eventType === "message_start") {
          const messageObj = data.message as
            | { usage?: { input_tokens?: number; cache_read_input_tokens?: number } }
            | undefined;
          if (messageObj?.usage) {
            inputTokens += messageObj.usage.input_tokens ?? 0;
            cachedInputTokens += messageObj.usage.cache_read_input_tokens ?? 0;
          }
        } else if (eventType === "content_block_start") {
          const index = typeof data.index === "number" ? data.index : 0;
          const block = data.content_block as
            | { type?: string; id?: string; name?: string }
            | undefined;
          if (block?.type === "tool_use") {
            activeBlocks.set(index, {
              type: "tool_use",
              id: block.id ?? `toolu_${index}`,
              name: block.name ?? "",
              rawJson: "",
            });
          } else if (block?.type === "thinking") {
            activeBlocks.set(index, { type: "thinking", rawJson: "" });
          } else {
            activeBlocks.set(index, { type: "text", rawJson: "" });
          }
        } else if (eventType === "content_block_delta") {
          const index = typeof data.index === "number" ? data.index : 0;
          const delta = data.delta as
            | { type?: string; text?: string; thinking?: string; partial_json?: string }
            | undefined;
          if (!delta) continue;

          if (
            delta.type === "text_delta" &&
            typeof delta.text === "string" &&
            delta.text.length > 0
          ) {
            yield { type: "text-delta", delta: delta.text };
          } else if (
            delta.type === "thinking_delta" &&
            typeof delta.thinking === "string" &&
            delta.thinking.length > 0
          ) {
            yield { type: "reasoning-delta", delta: delta.thinking };
          } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
            const acc = activeBlocks.get(index);
            if (acc && acc.type === "tool_use") {
              acc.rawJson += delta.partial_json;
              yield {
                type: "tool-call-delta",
                toolCallId: acc.id ?? `toolu_${index}`,
                toolName: acc.name,
                argsDelta: delta.partial_json,
              };
            }
          }
        } else if (eventType === "content_block_stop") {
          const index = typeof data.index === "number" ? data.index : 0;
          const acc = activeBlocks.get(index);
          if (acc?.type === "tool_use") {
            if (!acc.name) {
              throw new HarnessError("PROTOCOL_ERROR", "Anthropic tool_use block missing name");
            }
            const parsed = safeParseToolArguments(acc.rawJson);
            if (!parsed.ok) {
              throw new HarnessError(
                "PROTOCOL_ERROR",
                `Anthropic emitted malformed JSON for tool "${acc.name}"`,
              );
            }
            yield {
              type: "tool-call-complete",
              toolCallId: acc.id ?? `toolu_${index}`,
              toolName: acc.name,
              input: parsed.input,
              rawArguments: acc.rawJson,
            };
            activeBlocks.delete(index);
          }
        } else if (eventType === "message_delta") {
          const delta = data.delta as { stop_reason?: string | null } | undefined;
          if (delta?.stop_reason) {
            finishReason = mapStopReason(delta.stop_reason);
          }
          const usage = data.usage as { output_tokens?: number } | undefined;
          if (usage?.output_tokens !== undefined) {
            outputTokens = usage.output_tokens;
          }
        }
      }

      yield {
        type: "step-finish",
        finishReason: finishReason === "other" ? "stop" : finishReason,
        usage: {
          inputTokens,
          outputTokens,
          cachedInputTokens,
          reasoningTokens: 0,
          totalTokens: inputTokens + outputTokens,
          source: "provider",
        },
      };
    } catch (err) {
      throw classifyThrownError(err, this.displayName, { timedOut, secrets });
    } finally {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      signal.removeEventListener("abort", onParentAbort);
    }
  }
}
