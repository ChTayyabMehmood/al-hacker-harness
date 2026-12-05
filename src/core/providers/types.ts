import type { z } from "zod";
import type { ModelPricing, StepUsage } from "../telemetry/usage.ts";

export interface ModelCapabilities {
  streaming: boolean;
  toolCalling: boolean;
  reasoning: boolean;
  promptCaching: boolean;
  parallelToolCalls?: boolean;
  vision?: boolean;
  structuredOutput?: boolean;
  usageReporting?: boolean;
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
  description?: string;
}

export type ProviderAuthMethod = "api-key" | "keyless" | "custom-header" | "oauth" | "cloud-iam";

export type ProviderProtocol =
  | "openai-compatible"
  | "openai-responses"
  | "anthropic-messages"
  | "gemini"
  | "deepseek"
  | "mock";

export type ProviderCategory = "core" | "preset" | "local" | "custom" | "enterprise";

export type ConnectionVerificationState =
  | "not_configured"
  | "configured_unverified"
  | "auth_verified"
  | "discovery_verified"
  | "inference_verified"
  | "auth_failed"
  | "insufficient_credits"
  | "rate_limited"
  | "unreachable";

export interface ConnectionValidationResult {
  ok: boolean;
  status?: ConnectionVerificationState;
  message: string;
  models?: ModelInfo[];
  latencyMs?: number;
  httpStatus?: number;
  endpointTested?: string;
  limitations?: string[];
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
  | { type: "image"; mimeType: string; dataBase64: string; filename?: string }
  | { type: "reasoning"; text: string; providerMetadata?: Record<string, unknown> }
  | {
      type: "tool-call";
      toolCallId: string;
      toolName: string;
      input: Record<string, unknown>;
      rawArguments?: string;
      providerMetadata?: Record<string, unknown>;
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
  jsonSchema?: Record<string, unknown>;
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
  readonly protocol?: ProviderProtocol;
  readonly category?: ProviderCategory;
  readonly isLocal?: boolean;
  readonly authMethod?: ProviderAuthMethod;
  readonly baseUrl?: string;
  listModels(): Promise<ModelInfo[]>;
  validateConnection(signal?: AbortSignal): Promise<ConnectionValidationResult>;
  verifyInference?(modelId: string, signal?: AbortSignal): Promise<ConnectionValidationResult>;
  stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ProviderStreamEvent>;
}
