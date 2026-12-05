import type { UsageSnapshot } from "../events/types.ts";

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

  recordStep(stepUsage: StepUsage): void {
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
    };
  }
}

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}
