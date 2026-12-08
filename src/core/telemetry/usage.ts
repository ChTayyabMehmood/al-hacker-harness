import { z } from "zod";
import type {
  ModelRequestUsageRecord,
  RequestComponentTokens,
  UsageSnapshot,
} from "../events/types.ts";
import type { ProviderToolSpec } from "../providers/types.ts";

export interface ModelPricing {
  inputPerMillionUsd: number;
  cachedInputPerMillionUsd?: number;
  outputPerMillionUsd: number;
  currency: "USD";
  asOf: string;
}

export interface StepUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  source: "provider" | "estimated";
}

export class UsageTracker {
  private inputTokens = 0;
  private outputTokens = 0;
  private cachedInputTokens = 0;
  private reasoningTokens = 0;
  private totalTokens = 0;
  private contextUsedTokens = 0;
  private apiRequestsTotal = 0;
  private apiRequestsFailed = 0;
  private readonly startedAtMs = Date.now();
  private sawProvider = false;
  private sawEstimated = false;
  private readonly requestRecords: ModelRequestUsageRecord[] = [];
  private lastRequestBreakdown?: RequestComponentTokens;
  private readonly contextWindowTokens: number | null;
  private readonly outputReserveTokens: number;
  private readonly pricing?: ModelPricing;

  constructor(options?: {
    contextWindowTokens?: number | null;
    outputReserveTokens?: number;
    pricing?: ModelPricing;
  }) {
    this.contextWindowTokens = options?.contextWindowTokens ?? null;
    this.outputReserveTokens = options?.outputReserveTokens ?? 4096;
    this.pricing = options?.pricing;
  }

  recordApiRequest(succeeded: boolean): void {
    this.apiRequestsTotal += 1;
    if (!succeeded) {
      this.apiRequestsFailed += 1;
    }
  }

  recordStep(
    stepUsage: StepUsage,
    meta?: {
      step?: number;
      attempt?: number;
      providerId?: string;
      modelId?: string;
      breakdown?: RequestComponentTokens;
    },
  ): void {
    this.inputTokens += stepUsage.inputTokens;
    this.outputTokens += stepUsage.outputTokens;
    this.cachedInputTokens += stepUsage.cachedInputTokens;
    this.reasoningTokens += stepUsage.reasoningTokens;
    this.totalTokens += stepUsage.totalTokens;
    this.contextUsedTokens = stepUsage.inputTokens + stepUsage.outputTokens;
    if (stepUsage.source === "provider") {
      this.sawProvider = true;
    } else {
      this.sawEstimated = true;
    }
    if (meta?.breakdown) {
      this.lastRequestBreakdown = meta.breakdown;
    }
    if (meta) {
      this.requestRecords.push({
        step: meta.step ?? this.requestRecords.length + 1,
        attempt: meta.attempt ?? 1,
        providerId: meta.providerId ?? "unknown",
        modelId: meta.modelId ?? "unknown",
        timestamp: new Date().toISOString(),
        inputTokens: stepUsage.inputTokens,
        cachedInputTokens: stepUsage.cachedInputTokens,
        uncachedInputTokens: Math.max(0, stepUsage.inputTokens - stepUsage.cachedInputTokens),
        outputTokens: stepUsage.outputTokens,
        reasoningTokens: stepUsage.reasoningTokens,
        totalTokens: stepUsage.totalTokens,
        source: stepUsage.source,
        breakdown: meta.breakdown,
      });
    }
  }

  getRequests(): ModelRequestUsageRecord[] {
    return [...this.requestRecords];
  }

  setContextUsedTokens(tokens: number): void {
    this.contextUsedTokens = Math.max(0, tokens);
  }

  getTotalTokens(): number {
    return this.totalTokens;
  }

  getEstimatedCostUsd(): number | null {
    if (!this.pricing) {
      return null;
    }
    const uncachedInput = Math.max(0, this.inputTokens - this.cachedInputTokens);
    const cachedRate = this.pricing.cachedInputPerMillionUsd ?? this.pricing.inputPerMillionUsd;
    const cost =
      (uncachedInput / 1_000_000) * this.pricing.inputPerMillionUsd +
      (this.cachedInputTokens / 1_000_000) * cachedRate +
      (this.outputTokens / 1_000_000) * this.pricing.outputPerMillionUsd;
    return Number(cost.toFixed(6));
  }

  snapshot(): UsageSnapshot {
    const source: UsageSnapshot["source"] =
      this.sawProvider && this.sawEstimated
        ? "mixed"
        : this.sawEstimated
          ? "estimated"
          : "provider";
    return {
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      cachedInputTokens: this.cachedInputTokens,
      uncachedInputTokens: Math.max(0, this.inputTokens - this.cachedInputTokens),
      reasoningTokens: this.reasoningTokens,
      totalTokens: this.totalTokens,
      apiRequestsTotal: this.apiRequestsTotal,
      apiRequestsFailed: this.apiRequestsFailed,
      elapsedMs: Date.now() - this.startedAtMs,
      estimatedCostUsd: this.getEstimatedCostUsd(),
      currency: "USD",
      source,
      contextUsedTokens: this.contextUsedTokens,
      contextWindowTokens: this.contextWindowTokens,
      outputReserveTokens: this.outputReserveTokens,
      lastRequestBreakdown: this.lastRequestBreakdown,
      requests: this.requestRecords.length > 0 ? [...this.requestRecords] : undefined,
    };
  }
}

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export function measureToolDefinitionsTokens(specs: readonly ProviderToolSpec[]): number {
  if (specs.length === 0) return 0;
  let totalChars = 0;
  for (const spec of specs) {
    let schemaObj: unknown = spec.jsonSchema;
    if (!schemaObj && spec.inputSchema) {
      try {
        schemaObj = z.toJSONSchema(spec.inputSchema as z.ZodType);
      } catch {
        schemaObj = { type: "object" };
      }
    }
    totalChars += JSON.stringify({
      type: "function",
      function: {
        name: spec.name,
        description: spec.description,
        parameters: schemaObj ?? { type: "object" },
      },
    }).length;
  }
  return estimateTokenCount(" ".repeat(totalChars));
}
