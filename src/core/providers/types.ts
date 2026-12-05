import type { z } from "zod";
import type { ModelPricing, StepUsage } from "../telemetry/usage.ts";

export interface ModelCapabilities {
  streaming: boolean;
  toolCalling: boolean;
  reasoning: boolean;
  promptCaching: boolean;
}

export interface ModelInfo {
  id: string;
  providerId: string;
  displayName: string;
  contextWindowTokens: number | null;
  maxOutputTokens: number | null;
  capabilities: ModelCapabilities;
  pricing?: ModelPricing;
  pricingStatus: "known" | "unknown";
}

export type ProviderFinishReason =
  | "stop"
  | "tool-calls"
  | "length"
  | "content-filter"
  | "error"
  | "cancelled"
  | "other";

export type NormalizedMessagePart =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | {
      type: "tool-call";
      toolCallId: string;
      toolName: string;
      input: Record<string, unknown>;
      rawArguments?: string;
    }
  | {
      type: "tool-result";
      toolCallId: string;
      toolName: string;
      outputText: string;
      isError?: boolean;
    };

export interface NormalizedMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | NormalizedMessagePart[];
  providerMetadata?: Record<string, unknown>;
}

export interface ProviderToolSpec {
  name: string;
  description: string;
  inputSchema: z.ZodType;
}

export interface ModelRequest {
  modelId: string;
  systemPrompt?: string;
  messages: NormalizedMessage[];
  tools: ProviderToolSpec[];
  maxOutputTokens?: number;
  temperature?: number;
  thinkingEnabled?: boolean;
}

export type ProviderStreamEvent =
  | { type: "text-delta"; delta: string }
  | { type: "reasoning-delta"; delta: string }
  | { type: "tool-call-delta"; toolCallId: string; toolName?: string; argsDelta: string }
  | {
      type: "tool-call-complete";
      toolCallId: string;
      toolName: string;
      input: Record<string, unknown>;
      rawArguments?: string;
    }
  | {
      type: "step-finish";
      finishReason: ProviderFinishReason;
      usage?: StepUsage;
      providerMetadata?: Record<string, unknown>;
    };

export interface ModelProvider {
  readonly id: string;
  readonly displayName: string;
  listModels(): Promise<ModelInfo[]>;
  validateConnection(
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; message: string; models?: ModelInfo[] }>;
  stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ProviderStreamEvent>;
}
