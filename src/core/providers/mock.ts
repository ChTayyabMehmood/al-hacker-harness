import { HarnessError } from "../../shared/errors.ts";
import type {
  ModelInfo,
  ModelProvider,
  ModelRequest,
  ProviderFinishReason,
  ProviderStreamEvent,
} from "./types.ts";

export interface ScriptedMockStep {
  events?: ProviderStreamEvent[];
  textChunks?: string[];
  reasoningChunks?: string[];
  toolCalls?: Array<{
    toolCallId: string;
    toolName: string;
    input?: Record<string, unknown>;
    argumentChunks?: string[];
  }>;
  finishReason?: ProviderFinishReason;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens?: number;
    reasoningTokens?: number;
  };
  error?: HarnessError;
  delayMs?: number;
  assertRequest?: (req: ModelRequest, stepIndex: number) => void;
}

export class ScriptedMockProvider implements ModelProvider {
  public readonly id = "mock";
  public readonly displayName = "Mock Provider";
  public readonly recordedRequests: ModelRequest[] = [];
  private readonly steps: ScriptedMockStep[];
  private cursor = 0;

  constructor(steps: ScriptedMockStep[]) {
    this.steps = steps;
  }

  async listModels(): Promise<ModelInfo[]> {
    return [
      {
        id: "mock-model-v1",
        providerId: this.id,
        displayName: "Mock Deterministic Model",
        contextWindowTokens: 32_768,
        maxOutputTokens: 4096,
        capabilities: {
          streaming: true,
          toolCalling: true,
          reasoning: true,
          promptCaching: true,
        },
        pricingStatus: "unknown",
      },
    ];
  }

  async validateConnection(): Promise<{ ok: boolean; message: string; models?: ModelInfo[] }> {
    return { ok: true, message: "Mock provider ready", models: await this.listModels() };
  }

  async *stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    if (signal.aborted) {
      throw new HarnessError("CANCELLED", "Request aborted before start");
    }

    const stepIndex = this.cursor;
    const step = this.steps[this.cursor];
    this.cursor += 1;
    this.recordedRequests.push(request);

    if (!step) {
      throw new HarnessError(
        "PROTOCOL_ERROR",
        `ScriptedMockProvider exhausted at step ${stepIndex}`,
      );
    }

    if (step.assertRequest) {
      step.assertRequest(request, stepIndex);
    }

    if (step.delayMs && step.delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, step.delayMs);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new HarnessError("CANCELLED", "Aborted during mock delay"));
          },
          { once: true },
        );
      });
    }

    if (step.error) {
      throw step.error;
    }

    if (step.events) {
      for (const ev of step.events) {
        if (signal.aborted) {
          throw new HarnessError("CANCELLED", "Aborted mid-stream");
        }
        yield ev;
      }
      return;
    }

    for (const chunk of step.reasoningChunks ?? []) {
      if (signal.aborted) throw new HarnessError("CANCELLED", "Aborted during reasoning");
      yield { type: "reasoning-delta", delta: chunk };
    }

    for (const chunk of step.textChunks ?? []) {
      if (signal.aborted) throw new HarnessError("CANCELLED", "Aborted during text");
      yield { type: "text-delta", delta: chunk };
    }

    for (const tc of step.toolCalls ?? []) {
      if (signal.aborted) throw new HarnessError("CANCELLED", "Aborted during tool call");
      if (tc.argumentChunks) {
        for (const argChunk of tc.argumentChunks) {
          yield {
            type: "tool-call-delta",
            toolCallId: tc.toolCallId,
            toolName: tc.toolName,
            argsDelta: argChunk,
          };
        }
        const joined = tc.argumentChunks.join("");
        let parsed: Record<string, unknown>;
        try {
          const obj: unknown = JSON.parse(joined);
          if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
            throw new Error("Tool arguments must be a JSON object");
          }
          parsed = obj as Record<string, unknown>;
        } catch (err) {
          throw new HarnessError(
            "PROTOCOL_ERROR",
            `Malformed tool arguments in stream: ${String(err)}`,
            {
              retryable: false,
            },
          );
        }
        yield {
          type: "tool-call-complete",
          toolCallId: tc.toolCallId,
          toolName: tc.toolName,
          input: parsed,
          rawArguments: joined,
        };
      } else {
        yield {
          type: "tool-call-complete",
          toolCallId: tc.toolCallId,
          toolName: tc.toolName,
          input: tc.input ?? {},
        };
      }
    }

    const inputTokens = step.usage?.inputTokens ?? 50;
    const outputTokens = step.usage?.outputTokens ?? 20;
    const cachedInputTokens = step.usage?.cachedInputTokens ?? 0;
    const reasoningTokens = step.usage?.reasoningTokens ?? 0;

    yield {
      type: "step-finish",
      finishReason: step.finishReason ?? (step.toolCalls?.length ? "tool-calls" : "stop"),
      usage: {
        inputTokens,
        outputTokens,
        cachedInputTokens,
        reasoningTokens,
        totalTokens: inputTokens + outputTokens,
        source: "provider",
      },
    };
  }
}
