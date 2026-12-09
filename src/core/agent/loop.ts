import type { AgentProfileId, CodingMode, ExecutionBudgets } from "../../config/schema.ts";
import type { HarnessDatabase } from "../../infrastructure/database/sqlite.ts";
import { HarnessError } from "../../shared/errors.ts";
import { redactSecrets, sanitizeTerminalText } from "../../shared/sanitize.ts";
import type { RuntimeEventDispatcher } from "../events/dispatcher.ts";
import type {
  ModelRequestUsageRecord,
  RequestComponentTokens,
  RunOutcomeKind,
  UsageSnapshot,
} from "../events/types.ts";
import type { ApprovalHandler, ApprovalRecord } from "../permissions/types.ts";
import {
  buildUserMessageContent,
  type ImageAttachmentPart,
  messageHasImages,
} from "../providers/attachments.ts";
import type {
  ModelInfo,
  ModelProvider,
  NormalizedMessage,
  NormalizedMessagePart,
  ProviderFinishReason,
} from "../providers/types.ts";
import {
  UsageTracker,
  estimateTokenCount,
  measureToolDefinitionsTokens,
} from "../telemetry/usage.ts";
import type { ArtifactStoreRef } from "../tools/types.ts";
import type { DispatchedToolOutcome, ToolExecutor, ToolRegistry } from "../tools/registry.ts";
import { SharedBudgetLedger } from "./budgets.ts";
import { getAgentProfile } from "./profiles.ts";
import { RunStateController } from "./state.ts";
import { pairInterruptedToolCalls, sanitizeMessagesForProvider } from "../context/sanitize.ts";

export interface RunExecutionParams {
  sessionId: string;
  runId: string;
  prompt: string;
  workspaceRoot: string;
  profile: AgentProfileId;
  mode: CodingMode;
  provider: ModelProvider;
  modelId: string;
  thinkingEnabled?: boolean;
  attachments?: ImageAttachmentPart[];
  fallbackTargets?: Array<{ provider: ModelProvider; modelId: string }>;
  budgets: ExecutionBudgets;
  knownSecrets: readonly string[];
  db: HarnessDatabase;
  events: RuntimeEventDispatcher;
  registry: ToolRegistry;
  executor: ToolExecutor;
  artifacts?: ArtifactStoreRef;
  approvalHandler?: ApprovalHandler;
  signal: AbortSignal;
  depth?: number;
  budgetLedger?: SharedBudgetLedger;
  parentTaskId?: string;
  getExtendedToolsHint?: (params: {
    sessionId: string;
    profile: AgentProfileId;
    mode: CodingMode;
  }) => string;
  buildSystemContext?: (params: {
    sessionId: string;
    workspaceRoot: string;
    profile: AgentProfileId;
    mode: CodingMode;
    prompt: string;
    extendedToolsHint?: string;
  }) => Promise<string> | string;
  systemContextMetrics?: {
    agentsMdTokens: number;
    skillsTokens: number;
    memoryTokens: number;
  };
  maybeCompactContext?: (params: {
    sessionId: string;
    runId: string;
    contextUsedTokens: number;
    contextWindowTokens: number | null;
    provider: ModelProvider;
    modelId: string;
    signal: AbortSignal;
  }) => Promise<boolean>;
  onAskUser?: (
    question: string,
    options?: string[],
  ) => Promise<{ answered: boolean; answer?: string }>;
}

export interface RunResult {
  runId: string;
  sessionId: string;
  outcome: RunOutcomeKind;
  summary: string;
  changedFiles: string[];
  elapsedMs: number;
  steps: number;
  usage: UsageSnapshot;
  requestUsages?: ModelRequestUsageRecord[];
  verifiedWithCommands?: string[];
  activeProcessesStopped?: boolean;
  errorCode?: string;
  errorMessage?: string;
  pendingApprovalId?: string;
}

function pruneStaleToolOutputsForModel(messages: NormalizedMessage[]): NormalizedMessage[] {
  // Keep recent 6 messages untouched so the current turn never loses fresh tool output.
  const recentCutoff = Math.max(0, messages.length - 6);
  return messages.map((msg, idx) => {
    if (idx >= recentCutoff || msg.role !== "tool" || !Array.isArray(msg.content)) {
      return msg;
    }
    let changed = false;
    const prunedParts = msg.content.map((part) => {
      if (part.type === "tool-result" && part.outputText.length > 600) {
        changed = true;
        return {
          ...part,
          outputText: `${part.outputText.slice(0, 600)}\n[...pruned ${part.outputText.length} chars from earlier turn]`,
        };
      }
      return part;
    });
    return changed ? { ...msg, content: prunedParts } : msg;
  });
}

function computeMessageComponentTokens(
  messages: NormalizedMessage[],
  baseSystemTokens: number,
  toolDefinitionsTokens: number,
  toolCount: number,
  metrics?: { agentsMdTokens: number; skillsTokens: number; memoryTokens: number },
): RequestComponentTokens {
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  let historyMessagesTokens = 0;
  let toolResultsTokens = 0;
  let userPromptTokens = 0;

  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (!m) continue;
    const tok = estimateTokenCount(
      typeof m.content === "string" ? m.content : JSON.stringify(m.content),
    );
    if (m.role === "tool") {
      toolResultsTokens += tok;
    } else if (i === lastUserIdx) {
      userPromptTokens += tok;
    } else {
      historyMessagesTokens += tok;
    }
  }

  const agentsMdTokens = metrics?.agentsMdTokens ?? 0;
  const skillsTokens = metrics?.skillsTokens ?? 0;
  const memoryTokens = metrics?.memoryTokens ?? 0;

  return {
    systemPromptTokens: baseSystemTokens,
    agentsMdTokens,
    skillsTokens,
    memoryTokens,
    toolDefinitionsTokens,
    toolCount,
    historyMessagesTokens,
    toolResultsTokens,
    userPromptTokens,
    estimatedTotalInputTokens:
      baseSystemTokens +
      agentsMdTokens +
      skillsTokens +
      memoryTokens +
      toolDefinitionsTokens +
      historyMessagesTokens +
      toolResultsTokens +
      userPromptTokens,
  };
}

async function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new HarnessError("CANCELLED", "Aborted during retry backoff"));
    };
    if (signal.aborted) {
      clearTimeout(timer);
      reject(new HarnessError("CANCELLED", "Aborted during retry backoff"));
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function executeAgentRun(params: RunExecutionParams): Promise<RunResult> {
  const startedAtMs = Date.now();
  const state = new RunStateController(params.sessionId, params.runId, params.events);
  const budgetLedger = params.budgetLedger ?? new SharedBudgetLedger(params.budgets);
  const currentDepth = params.depth ?? 0;
  const changedFilesSet = new Set<string>();
  const verificationCommandsRan: string[] = [];
  let activeProcessesStopped = true;
  let stepsExecuted = 0;
  let lastTextResponse = "";

  let activeProvider = params.provider;
  let activeModelId = params.modelId;
  const models = await activeProvider.listModels().catch(() => []);
  let activeModelInfo: ModelInfo | undefined = models.find((m) => m.id === activeModelId);
  const usageTracker = new UsageTracker({
    contextWindowTokens: activeModelInfo?.contextWindowTokens ?? null,
    outputReserveTokens: params.budgets.outputReserveTokens,
    pricing: activeModelInfo?.pricing,
  });

  const finalize = (
    outcome: RunOutcomeKind,
    summary: string,
    extra?: { errorCode?: string; errorMessage?: string; pendingApprovalId?: string },
  ): RunResult => {
    const reason: unknown = params.signal.reason;
    if (
      outcome === "cancelled" &&
      reason instanceof HarnessError &&
      reason.code === "BUDGET_EXCEEDED"
    ) {
      outcome = "partial_limit";
      summary = reason.message;
      extra = { errorCode: reason.code, errorMessage: reason.message };
    }
    const elapsedMs = Date.now() - startedAtMs;
    const changedFiles = [...changedFilesSet];
    const usage = usageTracker.snapshot();
    const endedAt = new Date().toISOString();
    const sanitizedSummary = sanitizeTerminalText(redactSecrets(summary, params.knownSecrets));
    const sanitizedError = extra?.errorMessage
      ? sanitizeTerminalText(redactSecrets(extra.errorMessage, params.knownSecrets))
      : undefined;

    const terminalStatus =
      outcome === "completed" ? "COMPLETED" : outcome === "cancelled" ? "CANCELLED" : "FAILED";

    params.db.updateRun(params.runId, {
      status: terminalStatus,
      outcome,
      summary: sanitizedSummary,
      errorCode: extra?.errorCode,
      errorMessage: sanitizedError,
      endedAt,
    });
    params.db.recordUsage(params.sessionId, params.runId, usage);

    if (outcome === "completed") {
      if (state.state !== "COMPLETED") state.transition("COMPLETED", "run completed");
      params.events.emit(
        "run.completed",
        params.sessionId,
        { outcome: "completed", summary: sanitizedSummary, changedFiles, elapsedMs, usage },
        params.runId,
      );
    } else if (outcome === "cancelled") {
      if (state.state !== "CANCELLED") state.transition("CANCELLED", sanitizedSummary);
      params.events.emit(
        "run.cancelled",
        params.sessionId,
        {
          outcome: "cancelled",
          reason: sanitizedSummary,
          changedFiles,
          activeProcessesStopped,
          elapsedMs,
          usage,
        },
        params.runId,
      );
    } else if (outcome === "interrupted") {
      if (state.state !== "FAILED") state.transition("FAILED", sanitizedError ?? sanitizedSummary);
      params.events.emit(
        "run.interrupted",
        params.sessionId,
        {
          outcome: "interrupted",
          reason: sanitizedError ?? sanitizedSummary,
          changedFiles,
          elapsedMs,
        },
        params.runId,
      );
    } else {
      if (state.state !== "FAILED") state.transition("FAILED", sanitizedError ?? sanitizedSummary);
      params.events.emit(
        "run.failed",
        params.sessionId,
        {
          outcome,
          errorCode: extra?.errorCode ?? "INTERNAL_ERROR",
          message: sanitizedError ?? sanitizedSummary,
          changedFiles,
          elapsedMs,
          usage,
          pendingApprovalId: extra?.pendingApprovalId,
        },
        params.runId,
      );
    }

    return {
      runId: params.runId,
      sessionId: params.sessionId,
      outcome,
      summary: sanitizedSummary,
      changedFiles,
      verifiedWithCommands: verificationCommandsRan,
      ...(outcome === "cancelled" ? { activeProcessesStopped } : {}),
      elapsedMs,
      steps: stepsExecuted,
      usage,
      requestUsages: usageTracker.getRequests(),
      errorCode: extra?.errorCode,
      errorMessage: sanitizedError,
      pendingApprovalId: extra?.pendingApprovalId,
    };
  };

  try {
    if (params.signal.aborted) {
      return finalize("cancelled", "Task cancelled before start");
    }

    params.db.createRun({
      id: params.runId,
      sessionId: params.sessionId,
      profile: params.profile,
      mode: params.mode,
      providerId: params.provider.id,
      modelId: params.modelId,
      prompt: params.prompt,
      status: "PREPARING",
      startedAt: new Date(startedAtMs).toISOString(),
    });

    params.events.emit(
      "run.started",
      params.sessionId,
      {
        profile: params.profile,
        mode: params.mode,
        providerId: params.provider.id,
        modelId: params.modelId,
        prompt: params.prompt,
      },
      params.runId,
    );

    state.transition("PREPARING", "validating session and persisting user turn");

    const userContent = buildUserMessageContent(params.prompt, params.attachments);
    params.db.appendMessage(params.sessionId, { role: "user", content: userContent }, params.runId);

    const profileDef = getAgentProfile(params.profile);
    const baseSystem = profileDef.systemPrompt(params.mode);
    const extendedToolsHint = params.getExtendedToolsHint
      ? params.getExtendedToolsHint({
          sessionId: params.sessionId,
          profile: params.profile,
          mode: params.mode,
        })
      : params.registry.formatExtendedCatalogHint(params.profile, params.mode, params.sessionId);
    const extraSystem = params.buildSystemContext
      ? await params.buildSystemContext({
          sessionId: params.sessionId,
          workspaceRoot: params.workspaceRoot,
          profile: params.profile,
          mode: params.mode,
          prompt: params.prompt,
          extendedToolsHint: extendedToolsHint || undefined,
        })
      : "";
    const systemPrompt = extraSystem ? `${baseSystem}\n\n${extraSystem}` : baseSystem;
    const baseSystemTokens = estimateTokenCount(baseSystem);

    let lastFailureSig = "";
    let consecutiveSameFailure = 0;

    while (true) {
      // Recompute tool specs per step so progressive tool discovery (`discover_tools`) unlocks tools for next step.
      const toolSpecs = params.registry.toProviderSpecs(
        params.profile,
        params.sessionId,
        params.mode,
      );
      if (params.signal.aborted) {
        return finalize("cancelled", "Task cancelled by user");
      }

      const sharedExhausted = budgetLedger.exhaustedReason();
      if (sharedExhausted) {
        return finalize("partial_limit", sharedExhausted, {
          errorCode: "BUDGET_EXCEEDED",
          errorMessage: sharedExhausted,
        });
      }

      const elapsedSoFar = Date.now() - startedAtMs;
      if (elapsedSoFar >= params.budgets.maxWallTimeMs) {
        return finalize(
          "partial_limit",
          `Wall-time budget reached (${params.budgets.maxWallTimeMs}ms)`,
          {
            errorCode: "BUDGET_EXCEEDED",
            errorMessage: `Exceeded maxWallTimeMs (${params.budgets.maxWallTimeMs}ms)`,
          },
        );
      }

      if (stepsExecuted >= params.budgets.maxSteps) {
        return finalize("partial_limit", `Step limit reached (${params.budgets.maxSteps} steps)`, {
          errorCode: "BUDGET_EXCEEDED",
          errorMessage: `Exceeded maxSteps (${params.budgets.maxSteps})`,
        });
      }

      if (
        params.budgets.maxTotalTokens !== undefined &&
        usageTracker.getTotalTokens() >= params.budgets.maxTotalTokens
      ) {
        return finalize(
          "partial_limit",
          `Token budget reached (${params.budgets.maxTotalTokens})`,
          {
            errorCode: "BUDGET_EXCEEDED",
            errorMessage: `Exceeded maxTotalTokens (${params.budgets.maxTotalTokens})`,
          },
        );
      }

      const cost = usageTracker.getEstimatedCostUsd();
      if (
        params.budgets.maxCostUsd !== undefined &&
        cost !== null &&
        cost >= params.budgets.maxCostUsd
      ) {
        return finalize("partial_limit", `Cost budget reached ($${params.budgets.maxCostUsd})`, {
          errorCode: "BUDGET_EXCEEDED",
          errorMessage: `Exceeded maxCostUsd ($${params.budgets.maxCostUsd})`,
        });
      }

      const activeHistory = params.db.getActiveMessages(params.sessionId).map((m) => m.message);
      const summaries = params.db.listContextSummaries(params.sessionId);
      const contextMessages: NormalizedMessage[] = [];
      if (summaries.length > 0) {
        const merged = summaries
          .map((s) => `[Previous summary #${s.fromSeq}-${s.toSeq}]\n${s.summaryText}`)
          .join("\n\n");
        contextMessages.push({ role: "user", content: merged });
      }
      contextMessages.push(...activeHistory);

      const estContextTokens =
        estimateTokenCount(systemPrompt) +
        contextMessages.reduce((acc, m) => acc + estimateTokenCount(JSON.stringify(m.content)), 0);
      usageTracker.setContextUsedTokens(estContextTokens);

      const contextLimit = activeModelInfo?.contextWindowTokens ?? null;
      if (
        params.maybeCompactContext &&
        contextLimit !== null &&
        estContextTokens >
          (contextLimit - params.budgets.outputReserveTokens) *
            params.budgets.compactionTriggerRatio
      ) {
        state.transition("COMPACTING", "context threshold reached");
        await params.maybeCompactContext({
          sessionId: params.sessionId,
          runId: params.runId,
          contextUsedTokens: estContextTokens,
          contextWindowTokens: contextLimit,
          provider: activeProvider,
          modelId: activeModelId,
          signal: params.signal,
        });
      }

      stepsExecuted += 1;
      state.transition("GENERATING", `model step ${stepsExecuted}`);
      params.events.emit(
        "model.started",
        params.sessionId,
        { step: stepsExecuted, providerId: activeProvider.id, modelId: activeModelId },
        params.runId,
      );

      let stepText = "";
      let stepReasoning = "";
      let finishReason: ProviderFinishReason = "other";
      const completedToolCalls: Array<{
        toolCallId: string;
        toolName: string;
        input: Record<string, unknown>;
      }> = [];
      let streamSucceeded = false;
      let attempt = 0;
      let fallbackCursor = 0;

      while (!streamSucceeded) {
        stepText = "";
        stepReasoning = "";
        completedToolCalls.length = 0;
        finishReason = "other";

        try {
          const refreshedHistory = params.db
            .getActiveMessages(params.sessionId)
            .map((m) => m.message);
          const refreshedSummaries = params.db.listContextSummaries(params.sessionId);
          const refreshedMessages: NormalizedMessage[] = [];
          if (refreshedSummaries.length > 0) {
            refreshedMessages.push({
              role: "user",
              content: refreshedSummaries
                .map((s) => `[Previous summary #${s.fromSeq}-${s.toSeq}]\n${s.summaryText}`)
                .join("\n\n"),
            });
          }
          refreshedMessages.push(...refreshedHistory);

          // Enforce vision capability gating rather than silently dropping image parts.
          const hasImages = refreshedMessages.some((m) => messageHasImages(m.content));
          if (hasImages && activeModelInfo && !activeModelInfo.capabilities.vision) {
            throw new HarnessError(
              "UNSUPPORTED_CAPABILITY",
              `Model "${activeProvider.id}/${activeModelId}" does not support image/vision inputs.`,
              { retryable: false },
            );
          }

          const providerMessages = pruneStaleToolOutputsForModel(
            sanitizeMessagesForProvider(
              pairInterruptedToolCalls(refreshedMessages),
              activeProvider.id,
              activeModelId,
            ),
          );
          const toolDefsTokens = measureToolDefinitionsTokens(toolSpecs);
          const reqBreakdown = computeMessageComponentTokens(
            providerMessages,
            baseSystemTokens,
            toolDefsTokens,
            toolSpecs.length,
            params.systemContextMetrics,
          );

          const stream = activeProvider.stream(
            {
              modelId: activeModelId,
              systemPrompt,
              messages: providerMessages,
              tools: toolSpecs,
              thinkingEnabled: params.thinkingEnabled,
            },
            params.signal,
          );

          for await (const ev of stream) {
            if (params.signal.aborted) {
              return finalize("cancelled", "Task cancelled during generation");
            }
            if (ev.type === "text-delta") {
              stepText += ev.delta;
              params.events.emit(
                "message.delta",
                params.sessionId,
                { step: stepsExecuted, channel: "text", delta: sanitizeTerminalText(ev.delta) },
                params.runId,
              );
            } else if (ev.type === "reasoning-delta") {
              stepReasoning += ev.delta;
              params.events.emit(
                "message.delta",
                params.sessionId,
                {
                  step: stepsExecuted,
                  channel: "reasoning",
                  delta: sanitizeTerminalText(ev.delta),
                },
                params.runId,
              );
            } else if (ev.type === "tool-call-complete") {
              completedToolCalls.push({
                toolCallId: ev.toolCallId,
                toolName: ev.toolName,
                input: ev.input,
              });
            } else if (ev.type === "step-finish") {
              finishReason = ev.finishReason;
              const prevTokens = usageTracker.getTotalTokens();
              const prevCost = usageTracker.getEstimatedCostUsd() ?? 0;
              const stepUsage = ev.usage ?? {
                inputTokens: reqBreakdown.estimatedTotalInputTokens,
                outputTokens: estimateTokenCount(stepText + stepReasoning),
                cachedInputTokens: 0,
                reasoningTokens: estimateTokenCount(stepReasoning),
                totalTokens:
                  reqBreakdown.estimatedTotalInputTokens +
                  estimateTokenCount(stepText + stepReasoning),
                source: "estimated" as const,
              };
              usageTracker.recordStep(stepUsage, {
                step: stepsExecuted,
                attempt: attempt + 1,
                providerId: activeProvider.id,
                modelId: activeModelId,
                breakdown: reqBreakdown,
              });
              const lastReq = usageTracker.getRequests().at(-1);
              if (lastReq) {
                try {
                  params.db.recordModelRequest(params.sessionId, params.runId, lastReq);
                } catch {
                  // Never abort run if telemetry row insert hits transient error.
                }
              }
              const nextTokens = usageTracker.getTotalTokens();
              const nextCost = usageTracker.getEstimatedCostUsd() ?? 0;
              budgetLedger.recordUsageDelta({
                steps: 1,
                tokens: Math.max(0, nextTokens - prevTokens),
                costUsd: Math.max(0, nextCost - prevCost),
              });
              params.events.emit(
                "usage.updated",
                params.sessionId,
                { usage: usageTracker.snapshot() },
                params.runId,
              );
            }
          }
          usageTracker.recordApiRequest(true);
          streamSucceeded = true;
        } catch (err) {
          usageTracker.recordApiRequest(false);
          if (params.signal.aborted) {
            return finalize("cancelled", "Task cancelled during generation");
          }
          const hErr =
            err instanceof HarnessError
              ? err
              : new HarnessError(
                  "PROTOCOL_ERROR",
                  err instanceof Error ? err.message : String(err),
                );

          if (hErr.retryable && attempt < params.budgets.maxTransientRetries) {
            attempt += 1;
            state.transition(
              "RECOVERING",
              `retrying transient provider error (${attempt}/${params.budgets.maxTransientRetries})`,
            );
            const baseBackoff = 250 * 2 ** (attempt - 1);
            const jitter = Math.floor(Math.random() * 150);
            const headerDelay =
              typeof hErr.details?.retryAfterMs === "number" ? hErr.details.retryAfterMs : 0;
            const remainingBudgetMs = Math.max(
              0,
              params.budgets.maxWallTimeMs - (Date.now() - startedAtMs) - 500,
            );
            const delayMs = Math.min(
              Math.max(baseBackoff + jitter, headerDelay),
              remainingBudgetMs,
            );
            await sleepWithAbort(delayMs, params.signal);
            state.transition("GENERATING", `retrying model step ${stepsExecuted}`);
            continue;
          }

          // Explicit opt-in provider fallback chain only when configured by user.
          if (
            params.fallbackTargets &&
            fallbackCursor < params.fallbackTargets.length &&
            hErr.code !== "UNSUPPORTED_CAPABILITY" &&
            hErr.code !== "CANCELLED"
          ) {
            const nextTarget = params.fallbackTargets[fallbackCursor];
            fallbackCursor += 1;
            if (nextTarget) {
              const prevLabel = `${activeProvider.id}/${activeModelId}`;
              activeProvider = nextTarget.provider;
              activeModelId = nextTarget.modelId;
              const fbModels = await activeProvider.listModels().catch(() => []);
              activeModelInfo = fbModels.find((m) => m.id === activeModelId);
              attempt = 0;
              state.transition(
                "RECOVERING",
                `switching to configured fallback ${activeProvider.id}/${activeModelId}`,
              );
              params.events.emit(
                "message.delta",
                params.sessionId,
                {
                  step: stepsExecuted,
                  channel: "text",
                  delta: `[Fallback: switched from ${prevLabel} to ${activeProvider.id}/${activeModelId} after ${hErr.code}]\n`,
                },
                params.runId,
              );
              state.transition("GENERATING", `fallback model step ${stepsExecuted}`);
              continue;
            }
          }

          return finalize("failed", hErr.message, {
            errorCode: hErr.code,
            errorMessage: hErr.message,
          });
        }
      }

      if (stepText.trim().length > 0) {
        lastTextResponse = stepText;
      }

      params.events.emit(
        "message.completed",
        params.sessionId,
        {
          step: stepsExecuted,
          text: sanitizeTerminalText(stepText),
          reasoningSummary: stepReasoning
            ? sanitizeTerminalText(stepReasoning.slice(0, 500))
            : undefined,
          finishReason,
        },
        params.runId,
      );

      // Persist assistant turn only after complete stream.
      const assistantParts: NormalizedMessagePart[] = [];
      if (stepReasoning.length > 0) {
        assistantParts.push({ type: "reasoning", text: stepReasoning });
      }
      if (stepText.length > 0) {
        assistantParts.push({ type: "text", text: stepText });
      }
      for (const tc of completedToolCalls) {
        assistantParts.push({
          type: "tool-call",
          toolCallId: tc.toolCallId,
          toolName: tc.toolName,
          input: tc.input,
        });
      }
      if (assistantParts.length > 0) {
        params.db.appendMessage(
          params.sessionId,
          {
            role: "assistant",
            content: assistantParts,
            providerMetadata: {
              providerId: params.provider.id,
              modelId: params.modelId,
            },
          },
          params.runId,
        );
      }

      // A complete-looking tool call in an incomplete stream is not authority
      // to execute it. Persisting it above preserves history; continuation will
      // pair it with an interrupted result rather than replaying the side effect.
      if (finishReason === "length") {
        return finalize("partial_limit", stepText || "Response truncated at model output limit", {
          errorCode: "OUTPUT_LIMIT",
          errorMessage: "Model stopped with finishReason=length before completing response",
        });
      }
      if (finishReason === "cancelled") {
        return finalize("cancelled", "Provider cancelled the response before completion");
      }
      if (
        finishReason === "content-filter" ||
        finishReason === "error" ||
        finishReason === "other"
      ) {
        return finalize("failed", `Provider stopped with finishReason=${finishReason}`, {
          errorCode: "PROTOCOL_ERROR",
          errorMessage: `Provider finished abnormally: ${finishReason}`,
        });
      }
      if (completedToolCalls.length === 0) {
        if (finishReason === "tool-calls") {
          return finalize("failed", "Provider reported tool calls without a complete tool call", {
            errorCode: "PROTOCOL_ERROR",
          });
        }
        return finalize("completed", stepText || "Completed.");
      }

      state.transition("VALIDATING", `validating ${completedToolCalls.length} tool call(s)`);

      const outcomesByIndex: Array<DispatchedToolOutcome | undefined> = new Array(
        completedToolCalls.length,
      );
      let pendingApprovalPause: ApprovalRecord | undefined;

      // Partition into safe parallel read-only calls vs sequential/guarded calls.
      const canBatchAll =
        completedToolCalls.length > 1 &&
        completedToolCalls.every((tc) => {
          const def = params.registry.get(tc.toolName);
          return def?.concurrencySafe === true && def.readOnly === true;
        });

      const runOneTool = async (tc: {
        toolCallId: string;
        toolName: string;
        input: Record<string, unknown>;
      }): Promise<DispatchedToolOutcome> => {
        params.db.recordToolCallIntent({
          id: tc.toolCallId,
          runId: params.runId,
          sessionId: params.sessionId,
          toolName: tc.toolName,
          argsJson: redactSecrets(JSON.stringify(tc.input), params.knownSecrets),
        });

        const outcome = await params.executor.execute({
          sessionId: params.sessionId,
          runId: params.runId,
          toolCallId: tc.toolCallId,
          toolName: tc.toolName,
          rawArgs: tc.input,
          profile: params.profile,
          mode: params.mode,
          workspaceRoot: params.workspaceRoot,
          signal: params.signal,
          maxOutputChars: params.budgets.maxToolOutputChars,
          defaultTimeoutMs: params.budgets.defaultToolTimeoutMs,
          knownSecrets: params.knownSecrets,
          artifacts: params.artifacts,
          depth: currentDepth,
          budgetLedger,
          parentTaskId: params.parentTaskId,
          approvalHandler: params.approvalHandler
            ? async (record, sig) => {
                const handler = params.approvalHandler;
                if (!handler) {
                  throw new HarnessError("APPROVAL_REQUIRED", "No approval handler configured");
                }
                state.transition("AWAITING_APPROVAL", record.operation);
                const decision = await handler(record, sig);
                state.transition("EXECUTING", record.operation);
                return decision;
              }
            : undefined,
          onApprovalResolved: (record) => {
            params.db.recordPermissionDecision(record);
          },
          onPlanUpdate: (steps) => {
            params.events.emit("plan.updated", params.sessionId, { steps }, params.runId);
          },
          onAskUser: params.onAskUser,
        });

        if (outcome.result?.processTerminationConfirmed === false) activeProcessesStopped = false;

        params.db.recordToolCallOutcome({
          toolCallId: tc.toolCallId,
          status: outcome.status,
          ok: outcome.ok,
          summary: outcome.result?.summary ?? outcome.errorMessage ?? outcome.status,
          outputText: outcome.result?.outputText ?? outcome.errorMessage ?? "",
          exitCode: outcome.result?.exitCode,
          changedFiles: outcome.result?.changedFiles,
          artifactId: outcome.result?.artifactId,
          durationMs: outcome.durationMs,
          errorCode: outcome.errorCode,
          errorMessage: outcome.errorMessage,
        });

        if (outcome.result?.changedFiles) {
          for (const f of outcome.result.changedFiles) {
            changedFilesSet.add(f);
          }
        }
        if (outcome.ok && tc.toolName === "shell" && outcome.result?.exitCode === 0) {
          const argv = tc.input.argv;
          const command =
            Array.isArray(argv) && argv.every((arg) => typeof arg === "string")
              ? argv.map((arg) => JSON.stringify(arg)).join(" ")
              : typeof tc.input.command === "string"
                ? tc.input.command
                : undefined;
          if (command)
            verificationCommandsRan.push(
              sanitizeTerminalText(redactSecrets(command, params.knownSecrets)),
            );
        }
        return outcome;
      };

      state.transition("EXECUTING", `running ${completedToolCalls.length} tool call(s)`);

      if (canBatchAll) {
        const concurrency = Math.min(params.budgets.maxParallelTools, completedToolCalls.length);
        let nextIdx = 0;
        const worker = async () => {
          while (nextIdx < completedToolCalls.length) {
            const idx = nextIdx;
            nextIdx += 1;
            const tc = completedToolCalls[idx];
            if (!tc) break;
            outcomesByIndex[idx] = await runOneTool(tc);
          }
        };
        await Promise.all(Array.from({ length: concurrency }, () => worker()));
      } else {
        for (let i = 0; i < completedToolCalls.length; i += 1) {
          const tc = completedToolCalls[i];
          if (!tc) continue;
          const out = await runOneTool(tc);
          outcomesByIndex[i] = out;
          if (out.status === "approval_required" && out.pendingApproval) {
            pendingApprovalPause = out.pendingApproval;
            break;
          }
          if (params.signal.aborted || out.status === "cancelled") {
            return finalize("cancelled", "Task cancelled during tool execution");
          }
        }
      }

      if (pendingApprovalPause) {
        params.db.recordPermissionDecision(pendingApprovalPause);
        return finalize(
          "approval_required",
          `Approval required for ${pendingApprovalPause.operation}`,
          {
            errorCode: "APPROVAL_REQUIRED",
            errorMessage: pendingApprovalPause.reason,
            pendingApprovalId: pendingApprovalPause.approvalId,
          },
        );
      }

      // Append tool results in exact matching order of completedToolCalls.
      const toolResultParts: NormalizedMessagePart[] = [];
      for (let i = 0; i < completedToolCalls.length; i += 1) {
        const tc = completedToolCalls[i];
        const out = outcomesByIndex[i];
        if (!tc || !out) continue;

        const outputText = out.ok
          ? (out.result?.outputText ?? out.result?.summary ?? "ok")
          : `Error (${out.errorCode ?? "FAILED"}): ${out.errorMessage ?? "Tool execution failed"}${out.result?.outputText ? `\n${out.result.outputText}` : ""}`;

        toolResultParts.push({
          type: "tool-result",
          toolCallId: tc.toolCallId,
          toolName: tc.toolName,
          outputText,
          isError: !out.ok,
        });

        if (!out.ok) {
          const sig = `${tc.toolName}:${JSON.stringify(tc.input)}:${out.errorCode ?? "ERR"}`;
          if (sig === lastFailureSig) {
            consecutiveSameFailure += 1;
          } else {
            lastFailureSig = sig;
            consecutiveSameFailure = 1;
          }
          if (consecutiveSameFailure >= 3) {
            // Still persist tool result before failing so history stays linked and valid.
            params.db.appendMessage(
              params.sessionId,
              { role: "tool", content: toolResultParts },
              params.runId,
            );
            return finalize(
              "failed",
              `Stopped after ${consecutiveSameFailure} repeated identical failures on ${tc.toolName}`,
              {
                errorCode: "REPEATED_FAILURE",
                errorMessage: out.errorMessage ?? "Repeated identical tool failure",
              },
            );
          }
        } else {
          lastFailureSig = "";
          consecutiveSameFailure = 0;
        }
      }

      if (toolResultParts.length > 0) {
        params.db.appendMessage(
          params.sessionId,
          { role: "tool", content: toolResultParts },
          params.runId,
        );
      }
    }
  } catch (err) {
    if (params.signal.aborted) {
      return finalize("cancelled", lastTextResponse || "Task cancelled");
    }
    const msg = err instanceof Error ? err.message : String(err);
    const code = err instanceof HarnessError ? err.code : "INTERNAL_ERROR";
    return finalize("failed", msg, { errorCode: code, errorMessage: msg });
  }
}
