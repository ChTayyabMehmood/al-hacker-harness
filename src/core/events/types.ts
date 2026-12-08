import type { AgentProfileId } from "../../config/schema.ts";

export type RunState =
  | "IDLE"
  | "PREPARING"
  | "GENERATING"
  | "VALIDATING"
  | "AWAITING_APPROVAL"
  | "EXECUTING"
  | "COMPACTING"
  | "RECOVERING"
  | "COMPLETED"
  | "CANCELLED"
  | "FAILED";

export type RunOutcomeKind =
  | "completed"
  | "partial_limit"
  | "cancelled"
  | "approval_required"
  | "input_required"
  | "failed"
  | "interrupted";

export interface RequestComponentTokens {
  systemPromptTokens: number;
  agentsMdTokens: number;
  skillsTokens: number;
  memoryTokens: number;
  toolDefinitionsTokens: number;
  toolCount: number;
  historyMessagesTokens: number;
  toolResultsTokens: number;
  userPromptTokens: number;
  estimatedTotalInputTokens: number;
}

export interface ModelRequestUsageRecord {
  step: number;
  attempt: number;
  providerId: string;
  modelId: string;
  timestamp: string;
  inputTokens: number;
  cachedInputTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  source: "provider" | "estimated";
  breakdown?: RequestComponentTokens;
}

export interface UsageSnapshot {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  uncachedInputTokens?: number;
  reasoningTokens: number;
  totalTokens: number;
  apiRequestsTotal?: number;
  apiRequestsFailed?: number;
  elapsedMs?: number;
  estimatedCostUsd: number | null;
  currency: "USD";
  source: "provider" | "estimated" | "mixed";
  contextUsedTokens: number;
  contextWindowTokens: number | null;
  outputReserveTokens: number;
  lastRequestBreakdown?: RequestComponentTokens;
  requests?: ModelRequestUsageRecord[];
}

export interface PlanStepView {
  id: string;
  title: string;
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped";
}

export interface RuntimeEventPayloads {
  "session.created": {
    title: string;
    workspaceRoot: string;
    profile: AgentProfileId;
    mode: "plan" | "build";
  };
  "run.started": {
    profile: AgentProfileId;
    mode: "plan" | "build";
    providerId: string;
    modelId: string;
    prompt: string;
  };
  "run.state.changed": {
    from: RunState;
    to: RunState;
    detail?: string;
  };
  "model.started": {
    step: number;
    providerId: string;
    modelId: string;
  };
  "message.delta": {
    step: number;
    channel: "text" | "reasoning";
    delta: string;
  };
  "message.completed": {
    step: number;
    text: string;
    reasoningSummary?: string;
    finishReason: string;
  };
  "tool.requested": {
    toolCallId: string;
    toolName: string;
    verb: string;
    target: string;
    argsSummary: string;
  };
  "tool.started": {
    toolCallId: string;
    toolName: string;
    verb: string;
    target: string;
  };
  "tool.completed": {
    toolCallId: string;
    toolName: string;
    verb: string;
    target: string;
    durationMs: number;
    summary: string;
    exitCode?: number;
    changedFiles?: string[];
    artifactId?: string;
    diffPreview?: string;
    /** Bounded, redacted preview of the actual tool output for terminal visibility. */
    outputPreview?: string;
  };
  "tool.failed": {
    toolCallId: string;
    toolName: string;
    verb: string;
    target: string;
    durationMs: number;
    errorCode: string;
    errorMessage: string;
    denied?: boolean;
    artifactId?: string;
    outputPreview?: string;
  };
  "tool.cancelled": {
    toolCallId: string;
    toolName: string;
    verb: string;
    target: string;
    reason: string;
  };
  "approval.requested": {
    approvalId: string;
    toolCallId: string;
    toolName: string;
    operation: string;
    target: string;
    cwd: string;
    scope: string;
    risk: "low" | "medium" | "high" | "critical";
    reason: string;
    canApproveSession: boolean;
  };
  "approval.resolved": {
    approvalId: string;
    toolCallId: string;
    decision: "allow_once" | "allow_session" | "deny";
    reason?: string;
  };
  "plan.updated": {
    steps: PlanStepView[];
  };
  "delegation.progress": {
    taskId: string;
    engine: "opencode";
    status: "running" | "completed" | "failed" | "cancelled";
    detail: string;
    tool?: string;
  };
  "context.compacted": {
    summarizedCount: number;
    beforeTokens: number;
    afterTokens: number;
    summaryId: string;
  };
  "usage.updated": {
    usage: UsageSnapshot;
  };
  "run.completed": {
    outcome: "completed";
    summary: string;
    changedFiles: string[];
    elapsedMs: number;
    usage: UsageSnapshot;
  };
  "run.cancelled": {
    outcome: "cancelled";
    reason: string;
    changedFiles: string[];
    activeProcessesStopped: boolean;
    elapsedMs: number;
    usage: UsageSnapshot;
  };
  "run.failed": {
    outcome: "failed" | "partial_limit" | "approval_required" | "input_required";
    errorCode: string;
    message: string;
    changedFiles: string[];
    elapsedMs: number;
    usage: UsageSnapshot;
    pendingApprovalId?: string;
  };
  "run.interrupted": {
    outcome: "interrupted";
    reason: string;
    changedFiles: string[];
    elapsedMs: number;
  };
}

export type RuntimeEventKind = keyof RuntimeEventPayloads;

export interface RuntimeEvent<K extends RuntimeEventKind = RuntimeEventKind> {
  version: 1;
  sequence: number;
  sessionId: string;
  runId?: string;
  timestamp: string;
  kind: K;
  payload: RuntimeEventPayloads[K];
}
