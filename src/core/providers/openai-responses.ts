/**
 * OpenAI Responses API Fetch + SSE adapter (`POST /responses` + `GET /models`).
 * Supports OpenAI reasoning models (`o3`, `o4-mini`, `gpt-5`) and custom Responses gateways.
 *
 * Adapted protocol details from:
 * - OpenCode (`packages/ai/src/protocols/openai-responses.ts`, commit b1134be8, MIT)
 */

import { HarnessError } from "../../shared/errors.ts";
import { classifyHttpError, classifyThrownError } from "./errors.ts";
import { OpenAICompatibleProvider } from "./openai-compatible.ts";
import { resolveToolParameters, safeParseToolArguments } from "./schema.ts";
import { fetchWithRedirectSafety, parseSseStream, resolveEndpointUrl } from "./sse.ts";
import type {
  ModelRequest,
  NormalizedMessage,
  ProviderFinishReason,
  ProviderStreamEvent,
} from "./types.ts";

export function toOpenAIResponsesInput(
  messages: NormalizedMessage[],
  systemPrompt?: string,
): { instructions?: string; input: Array<Record<string, unknown>> } {
  const instructionsList: string[] = [];
  if (systemPrompt && systemPrompt.trim().length > 0) {
    instructionsList.push(systemPrompt);
  }
  const input: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      if (typeof msg.content === "string" && msg.content.trim().length > 0) {
        instructionsList.push(msg.content);
      }
      continue;
    }

    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        input.push({
          role: "user",
          content: [{ type: "input_text", text: msg.content }],
        });
      } else {
        const items: Array<Record<string, unknown>> = [];
        for (const part of msg.content) {
          if (part.type === "text") {
            items.push({ type: "input_text", text: part.text });
          } else if (part.type === "image") {
            items.push({
              type: "input_image",
              image_url: `data:${part.mimeType};base64,${part.dataBase64}`,
            });
          }
        }
        input.push({
          role: "user",
          content: items.length > 0 ? items : [{ type: "input_text", text: "" }],
        });
      }
      continue;
    }

    if (msg.role === "assistant") {
      if (typeof msg.content === "string") {
        input.push({
          role: "assistant",
          content: [{ type: "output_text", text: msg.content }],
        });
        continue;
      }
      const textChunks: string[] = [];
      for (const part of msg.content) {
        if (part.type === "text") {
          textChunks.push(part.text);
        } else if (part.type === "tool-call") {
          if (textChunks.length > 0) {
            input.push({
              role: "assistant",
              content: [{ type: "output_text", text: textChunks.join("") }],
            });
            textChunks.length = 0;
          }
          input.push({
            type: "function_call",
            call_id: part.toolCallId,
            name: part.toolName,
            arguments:
              part.rawArguments !== undefined ? part.rawArguments : JSON.stringify(part.input),
          });
        }
      }
      if (textChunks.length > 0) {
        input.push({
          role: "assistant",
          content: [{ type: "output_text", text: textChunks.join("") }],
        });
      }
      continue;
    }

    if (msg.role === "tool" && Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === "tool-result") {
          input.push({
            type: "function_call_output",
            call_id: part.toolCallId,
            output: part.outputText,
          });
        }
      }
    }
  }

  return {
    instructions: instructionsList.length > 0 ? instructionsList.join("\n\n") : undefined,
    input,
  };
}

export class OpenAIResponsesProvider extends OpenAICompatibleProvider {
  public override readonly protocol = "openai-responses" as const;

  override async *stream(
    request: ModelRequest,
    signal: AbortSignal,
  ): AsyncIterable<ProviderStreamEvent> {
    const apiKey = this.getApiKey()?.trim();
    if (!apiKey && !this.allowKeyless) {
      throw new HarnessError("AUTH_ERROR", `${this.displayName} API key is not configured`, {
        retryable: false,
      });
    }
    if (signal.aborted) {
      throw new HarnessError("CANCELLED", "Request cancelled before provider call");
    }

    const responsesPath = this.chatPath === "chat/completions" ? "responses" : this.chatPath;
    const responsesUrl = resolveEndpointUrl(this.baseUrl, responsesPath);
    const { headers, hasSensitiveAuth, secrets } = this.buildHeaders(true);
    const fetchFn = this.customFetch ?? fetch;
    const translated = toOpenAIResponsesInput(request.messages, request.systemPrompt);

    const body: Record<string, unknown> = {
      model: request.modelId,
      input: translated.input,
      stream: true,
    };
    if (translated.instructions) {
      body.instructions = translated.instructions;
    }
    if (request.maxOutputTokens !== undefined) {
      body.max_output_tokens = request.maxOutputTokens;
    }
    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }
    if (request.tools.length > 0) {
      body.tools = request.tools.map((spec) => ({
        type: "function",
        name: spec.name,
        description: spec.description,
        parameters: resolveToolParameters(spec),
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
        responsesUrl,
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

      const calls = new Map<string, { callId: string; name: string; rawArgs: string }>();
      let sawToolCall = false;
      let finishReason: ProviderFinishReason = "stop";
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
        if (sseEvent.data === "[DONE]") break;

        let data: Record<string, unknown>;
        try {
          data = JSON.parse(sseEvent.data) as Record<string, unknown>;
        } catch {
          throw new HarnessError(
            "PROTOCOL_ERROR",
            `${this.displayName} emitted malformed Responses SSE JSON`,
          );
        }

        const type = typeof data.type === "string" ? data.type : (sseEvent.event ?? "");
        if (type === "response.failed" || type === "error") {
          throw classifyHttpError({
            status: 400,
            bodyText: JSON.stringify(data),
            providerName: this.displayName,
            secrets,
          }).error;
        }

        if (type === "response.output_text.delta" && typeof data.delta === "string") {
          yield { type: "text-delta", delta: data.delta };
        } else if (
          (type === "response.reasoning_summary_text.delta" ||
            type === "response.reasoning_text.delta") &&
          typeof data.delta === "string"
        ) {
          yield { type: "reasoning-delta", delta: data.delta };
        } else if (type === "response.output_item.added") {
          const item = data.item as
            | { id?: string; type?: string; call_id?: string; name?: string }
            | undefined;
          if (item?.type === "function_call") {
            const itemId = item.id ?? item.call_id ?? `fc_${calls.size}`;
            calls.set(itemId, {
              callId: item.call_id ?? itemId,
              name: item.name ?? "",
              rawArgs: "",
            });
          }
        } else if (type === "response.function_call_arguments.delta") {
          const itemId = String(data.item_id ?? "");
          const delta = typeof data.delta === "string" ? data.delta : "";
          const acc = calls.get(itemId);
          if (acc) {
            acc.rawArgs += delta;
            yield {
              type: "tool-call-delta",
              toolCallId: acc.callId,
              toolName: acc.name || undefined,
              argsDelta: delta,
            };
          }
        } else if (type === "response.function_call_arguments.done") {
          const itemId = String(data.item_id ?? "");
          const acc = calls.get(itemId);
          if (acc) {
            const raw = typeof data.arguments === "string" ? data.arguments : acc.rawArgs;
            const parsed = safeParseToolArguments(raw);
            if (!parsed.ok || !acc.name) {
              throw new HarnessError(
                "PROTOCOL_ERROR",
                `Malformed function_call_arguments in Responses stream`,
              );
            }
            sawToolCall = true;
            calls.delete(itemId);
            yield {
              type: "tool-call-complete",
              toolCallId: acc.callId,
              toolName: acc.name,
              input: parsed.input,
              rawArguments: raw,
            };
          }
        } else if (type === "response.completed") {
          const resp = data.response as
            | {
                status?: string;
                incomplete_details?: { reason?: string };
                usage?: {
                  input_tokens?: number;
                  output_tokens?: number;
                  total_tokens?: number;
                  input_tokens_details?: { cached_tokens?: number };
                  output_tokens_details?: { reasoning_tokens?: number };
                };
              }
            | undefined;
          if (resp?.incomplete_details?.reason === "max_output_tokens") {
            finishReason = "length";
          } else if (sawToolCall) {
            finishReason = "tool-calls";
          }
          if (resp?.usage) {
            const inputTokens = resp.usage.input_tokens ?? 0;
            const outputTokens = resp.usage.output_tokens ?? 0;
            usage = {
              inputTokens,
              outputTokens,
              cachedInputTokens: resp.usage.input_tokens_details?.cached_tokens ?? 0,
              reasoningTokens: resp.usage.output_tokens_details?.reasoning_tokens ?? 0,
              totalTokens: resp.usage.total_tokens ?? inputTokens + outputTokens,
            };
          }
        }
      }

      if (sawToolCall && finishReason === "stop") {
        finishReason = "tool-calls";
      }

      yield {
        type: "step-finish",
        finishReason,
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
