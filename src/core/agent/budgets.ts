import type { ExecutionBudgets } from "../../config/schema.ts";

export class SharedBudgetLedger {
  private readonly startedAtMs: number;
  private stepsUsed = 0;
  private tokensUsed = 0;
  private costUsdUsed = 0;
  public activeChildren = 0;

  constructor(
    public readonly rootBudgets: ExecutionBudgets,
    public readonly maxDepth = 2,
    public readonly maxChildren = 12,
  ) {
    this.startedAtMs = Date.now();
  }

  recordUsageDelta(delta: { steps?: number; tokens?: number; costUsd?: number }): void {
    this.stepsUsed += delta.steps ?? 0;
    this.tokensUsed += delta.tokens ?? 0;
    this.costUsdUsed += delta.costUsd ?? 0;
  }

  getRemaining(): {
    steps: number;
    tokens?: number;
    costUsd?: number;
    wallTimeMs: number;
  } {
    const elapsed = Date.now() - this.startedAtMs;
    const wallTimeMs = Math.max(0, this.rootBudgets.maxWallTimeMs - elapsed);
    const steps = Math.max(0, this.rootBudgets.maxSteps - this.stepsUsed);
    const tokens =
      this.rootBudgets.maxTotalTokens !== undefined
        ? Math.max(0, this.rootBudgets.maxTotalTokens - this.tokensUsed)
        : undefined;
    const costUsd =
      this.rootBudgets.maxCostUsd !== undefined
        ? Math.max(0, Number((this.rootBudgets.maxCostUsd - this.costUsdUsed).toFixed(6)))
        : undefined;
    return { steps, tokens, costUsd, wallTimeMs };
  }

  exhaustedReason(): string | undefined {
    const rem = this.getRemaining();
    if (rem.wallTimeMs <= 0) {
      return `Shared wall-time budget exhausted (${this.rootBudgets.maxWallTimeMs}ms)`;
    }
    if (rem.tokens !== undefined && rem.tokens <= 0) {
      return `Shared token budget exhausted (${this.rootBudgets.maxTotalTokens})`;
    }
    if (rem.costUsd !== undefined && rem.costUsd <= 0) {
      return `Shared cost budget exhausted ($${this.rootBudgets.maxCostUsd})`;
    }
    return undefined;
  }

  createChildExecutionBudgets(requestedMaxSteps = 12): ExecutionBudgets {
    const rem = this.getRemaining();
    return {
      ...this.rootBudgets,
      maxSteps: Math.max(1, Math.min(requestedMaxSteps, rem.steps || 1)),
      maxTotalTokens:
        rem.tokens !== undefined ? Math.max(100, rem.tokens) : undefined,
      maxCostUsd: rem.costUsd !== undefined ? Math.max(0.0001, rem.costUsd) : undefined,
      maxWallTimeMs: Math.max(1000, rem.wallTimeMs),
    };
  }

  snapshot() {
    return {
      stepsUsed: this.stepsUsed,
      tokensUsed: this.tokensUsed,
      costUsdUsed: Number(this.costUsdUsed.toFixed(6)),
      remaining: this.getRemaining(),
    };
  }
}
