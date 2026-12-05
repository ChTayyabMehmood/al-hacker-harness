/**
 * Native Google Gemini API Fetch + SSE adapter (`https://generativelanguage.googleapis.com/v1beta`).
 * Uses `x-goog-api-key` header (never query string `?key=`) to protect credentials from URL logging.
 *
 * Adapted protocol details from:
 * - OpenCode (`packages/ai/src/protocols/gemini.ts`, commit b1134be8, MIT)
 */

import { HarnessError } from "../../shared/errors.ts";
import { classifyHttpError, classifyThrownError } from "./errors.ts";
import { resolveToolParameters } from "./schema.ts";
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

export interface GeminiProviderConfig {
  id?: string;
  displayName?: string;
  baseUrl?: string;
  apiKey?: string | (() => string | undefined);
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  inactivityTimeoutMs?: number;
  defaultModels?: ModelInfo[];
}

const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export const BASELINE_GEMINI_MODELS: ModelInfo[] = [
  {
    id: "gemini-2.5-pro",
    providerId: "gemini",
    displayName: "Gemini 2.5 Pro",
    contextWindowTokens: 1_048_576,
    maxOutputTokens: 65_536,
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
    id: "gemini-2.5-flash",
    providerId: "gemini",
    displayName: "Gemini 2.5 Flash",
    contextWindowTokens: 1_048_576,
    maxOutputTokens: 65_536,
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
    id: "gemini-2.5-flash-lite",
    providerId: "gemini",
    displayName: "Gemini 2.5 Flash Lite",
    contextWindowTokens: 1_048_576,
    maxOutputTokens: 65_536,
    capabilities: {
      streaming: true,
      toolCalling: true,
      reasoning: false,
      promptCaching: true,
      parallelToolCalls: true,
      vision: true,
      usageReporting: true,
    },
    pricingStatus: "unknown",
  },
];

function resolveEnvGeminiKey(): string | undefined {
  return (
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_API_KEY?.trim() ||
    undefined
  );
}

function mapGeminiFinishReason(
  reason: string | undefined,
  hadToolCall: boolean,
): ProviderFinishReason {
  if (hadToolCall && reason === "STOP") {
    return "tool-calls";
  }
  switch (reason) {
    case "STOP":
      return "stop";
    case "MAX_TOKENS":
      return "length";
    case "SAFETY":
    case "RECITATION":
    case "PROHIBITED_CONTENT":
      return "content-filter";
    default:
      return "other";
  }
}

export function toGeminiContents(
  messages: NormalizedMessage[],
  systemPrompt?: string,
): {
  systemInstruction?: { parts: Array<{ text: string }> };
  contents: Array<Record<string, unknown>>;
} {
  const sysParts: string[] = [];
  if (systemPrompt && systemPrompt.trim().length > 0) {
    sysParts.push(systemPrompt);
  }
  const contents: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      if (typeof msg.content === "string" && msg.content.trim().length > 0) {
        sysParts.push(msg.content);
      }
      continue;
    }

    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        contents.push({ role: "user", parts: [{ text: msg.content }] });
      } else {
        const parts: Array<Record<string, unknown>> = [];
        for (const part of msg.content) {
          if (part.type === "text") {
            parts.push({ text: part.text });
          } else if (part.type === "image") {
            parts.push({
              inlineData: {
                mimeType: part.mimeType,
                data: part.dataBase64,
              },
            });
          }
        }
        contents.push({ role: "user", parts: parts.length > 0 ? parts : [{ text: "" }] });
      }
      continue;
    }

    if (msg.role === "assistant") {
      if (typeof msg.content === "string") {
        contents.push({ role: "model", parts: [{ text: msg.content }] });
        continue;
      }
      const parts: Array<Record<string, unknown>> = [];
      for (const part of msg.content) {
        if (part.type === "text" && part.text.length > 0) {
          parts.push({ text: part.text });
        } else if (part.type === "tool-call") {
          parts.push({
            functionCall: {
              name: part.toolName,
              args: part.input,
            },
          });
        }
      }
      if (parts.length > 0) {
        contents.push({ role: "model", parts });
      }
      continue;
    }

    if (msg.role === "tool" && Array.isArray(msg.content)) {
      const fnParts = msg.content
        .filter((p): p is Extract<typeof p, { type: "tool-result" }> => p.type === "tool-result")
        .map((p) => ({
          functionResponse: {
            name: p.toolName,
            response: p.isError ? { error: p.outputText } : { result: p.outputText },
          },
        }));
      if (fnParts.length > 0) {
        contents.push({ role: "user", parts: fnParts });
      }
    }
  }

  return {
    systemInstruction:
      sysParts.length > 0 ? { parts: [{ text: sysParts.join("\n\n") }] } : undefined,
    contents,
  };
}

export class GeminiProvider implements ModelProvider {
  public readonly id: string;
  public readonly displayName: string;
  public readonly protocol = "gemini" as const;
  public readonly category = "core" as const;
  public readonly isLocal = false;
  public readonly authMethod = "api-key" as const;
  public readonly baseUrl: string;

  private readonly getApiKey: () => string | undefined;
  private readonly extraHeaders: Record<string, string>;
  private readonly defaultModels: ModelInfo[];
  private readonly customFetch?: typeof fetch;
  private readonly inactivityTimeoutMs: number;

  constructor(config: GeminiProviderConfig = {}) {
    this.id = config.id ?? "gemini";
    this.displayName = config.displayName ?? "Google Gemini";
    this.baseUrl = validateEndpointUrl(config.baseUrl ?? DEFAULT_GEMINI_BASE_URL, {
      allowInsecureHttp: false,
    });
    const keyOption = config.apiKey;
    this.getApiKey =
      typeof keyOption === "function" ? keyOption : () => keyOption ?? resolveEnvGeminiKey();
    this.extraHeaders = { ...(config.headers ?? {}) };
    this.defaultModels = config.defaultModels ?? BASELINE_GEMINI_MODELS;
    this.customFetch = config.fetch;
    this.inactivityTimeoutMs = config.inactivityTimeoutMs ?? 60_000;
  }

  private buildHeaders(includeContentType = true): {
    headers: Record<string, string>;
    secrets: string[];
  } {
    const apiKey = this.getApiKey()?.trim();
    const headers: Record<string, string> = { ...this.extraHeaders };
    if (includeContentType) {
      headers["Content-Type"] = "application/json";
    }
    const secrets: string[] = [];
    if (apiKey) {
      headers["x-goog-api-key"] = apiKey;
      secrets.push(apiKey);
    }
    return { headers, secrets };
  }

  async listModels(): Promise<ModelInfo[]> {
    const apiKey = this.getApiKey()?.trim();
    if (!apiKey) {
      return this.defaultModels;
    }
    const modelsUrl = resolveEndpointUrl(this.baseUrl, "models");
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
        models?: Array<{
          name?: string;
          displayName?: string;
          inputTokenLimit?: number;
          outputTokenLimit?: number;
          supportedGenerationMethods?: string[];
        }>;
      };
      const items = (payload.models ?? []).filter((m) =>
        m.supportedGenerationMethods?.includes("generateContent"),
      );
      if (items.length === 0) {
        return this.defaultModels;
      }
      const merged = new Map<string, ModelInfo>();
      for (const item of items) {
        const shortId = (item.name ?? "").replace(/^models\//, "");
        if (!shortId) continue;
        const known = this.defaultModels.find((m) => m.id === shortId);
        merged.set(
          shortId,
          known ?? {
            id: shortId,
            providerId: this.id,
            displayName: item.displayName || shortId,
            contextWindowTokens: item.inputTokenLimit ?? null,
            maxOutputTokens: item.outputTokenLimit ?? null,
            capabilities: {
              streaming: true,
              toolCalling: true,
              reasoning:
                shortId.includes("2.5") || shortId.includes("thinking") || shortId.includes("3"),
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
        message: "Missing GEMINI_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY",
      };
    }

    const modelsUrl = resolveEndpointUrl(this.baseUrl, "models");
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
      throw new HarnessError("AUTH_ERROR", "Gemini API key is not configured", {
        retryable: false,
      });
    }
    if (signal.aborted) {
      throw new HarnessError("CANCELLED", "Request cancelled before provider call");
    }

    const modelPath = request.modelId.replace(/^models\//, "");
    const streamUrl = `${resolveEndpointUrl(this.baseUrl, `models/${encodeURIComponent(modelPath)}:streamGenerateContent`)}?alt=sse`;
    const { headers, secrets } = this.buildHeaders(true);
    const fetchFn = this.customFetch ?? fetch;
    const translated = toGeminiContents(request.messages, request.systemPrompt);

    const body: Record<string, unknown> = {
      contents: translated.contents,
    };
    if (translated.systemInstruction) {
      body.systemInstruction = translated.systemInstruction;
    }
    const generationConfig: Record<string, unknown> = {};
    if (request.maxOutputTokens !== undefined) {
      generationConfig.maxOutputTokens = request.maxOutputTokens;
    }
    if (request.temperature !== undefined) {
      generationConfig.temperature = request.temperature;
    }
    if (Object.keys(generationConfig).length > 0) {
      body.generationConfig = generationConfig;
    }
    if (request.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: request.tools.map((spec) => ({
            name: spec.name,
            description: spec.description,
            parameters: resolveToolParameters(spec),
          })),
        },
      ];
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
        streamUrl,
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
        throw new HarnessError("PROTOCOL_ERROR", "Gemini returned empty stream body");
      }

      let toolCounter = 0;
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
        let data: {
          error?: { message?: string; status?: string; code?: number };
          candidates?: Array<{
            finishReason?: string;
            content?: {
              parts?: Array<{
                text?: string;
                thought?: boolean;
                functionCall?: { name?: string; args?: Record<string, unknown> };
              }>;
            };
          }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            cachedContentTokenCount?: number;
            thoughtsTokenCount?: number;
            totalTokenCount?: number;
          };
        };

        try {
          data = JSON.parse(sseEvent.data) as typeof data;
        } catch {
          throw new HarnessError("PROTOCOL_ERROR", "Gemini emitted malformed SSE JSON frame");
        }

        if (data.error) {
          throw classifyHttpError({
            status: data.error.code ?? 400,
            bodyText: JSON.stringify({ error: data.error }),
            providerName: this.displayName,
            secrets,
          }).error;
        }

        if (data.usageMetadata) {
          const inputTokens = data.usageMetadata.promptTokenCount ?? 0;
          const outputTokens = data.usageMetadata.candidatesTokenCount ?? 0;
          const cachedInputTokens = data.usageMetadata.cachedContentTokenCount ?? 0;
          const reasoningTokens = data.usageMetadata.thoughtsTokenCount ?? 0;
          usage = {
            inputTokens,
            outputTokens,
            cachedInputTokens,
            reasoningTokens,
            totalTokens: data.usageMetadata.totalTokenCount ?? inputTokens + outputTokens,
          };
        }

        const candidate = data.candidates?.[0];
        if (!candidate) continue;

        let candidateHasTools = false;
        for (const part of candidate.content?.parts ?? []) {
          if (typeof part.text === "string" && part.text.length > 0) {
            if (part.thought) {
              yield { type: "reasoning-delta", delta: part.text };
            } else {
              yield { type: "text-delta", delta: part.text };
            }
          }
          if (part.functionCall?.name) {
            candidateHasTools = true;
            toolCounter += 1;
            const callId = `gemini_call_${toolCounter}`;
            yield {
              type: "tool-call-complete",
              toolCallId: callId,
              toolName: part.functionCall.name,
              input: part.functionCall.args ?? {},
            };
          }
        }

        if (candidate.finishReason || candidateHasTools) {
          finishReason = mapGeminiFinishReason(candidate.finishReason, candidateHasTools);
        }
      }

      yield {
        type: "step-finish",
        finishReason: finishReason === "other" ? "stop" : finishReason,
        usage: usage ? { ...usage, source: "provider" } : undefined,
      };
    } catch (err) {
      throw classifyThrownError(err, this.displayName, { timedOut, secrets });
    } finally {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      signal.removeEventListener("abort", onParentAbort);
    }
  }
}
