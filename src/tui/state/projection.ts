import type { AgentProfileId, CodingMode } from "../../config/schema.ts";
import type {
  PlanStepView,
  RunState,
  RuntimeEvent,
  UsageSnapshot,
} from "../../core/events/types.ts";
import { sanitizeTerminalText } from "../../shared/sanitize.ts";

export interface ToolRowView {
  toolCallId: string;
  toolName: string;
  verb: string;
  target: string;
  status:
    | "pending"
    | "running"
    | "completed"
    | "failed"
    | "denied"
    | "cancelled"
    | "needs_approval";
  durationMs?: number;
  summary?: string;
  errorMessage?: string;
  artifactId?: string;
  diffPreview?: string;
  changedFiles?: string[];
  exitCode?: number;
  outputPreview?: string;
}

export interface PendingApprovalView {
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
}

export interface DelegationView {
  taskId: string;
  engine: "opencode";
  status: "running" | "completed" | "failed" | "cancelled";
  lines: string[];
}

export interface AssistantTurnView {
  id: string;
  runId: string;
  state: RunState;
  startedAtMs: number;
  elapsedMs: number;
  thinkingText: string;
  text: string;
  tools: ToolRowView[];
  planSteps: PlanStepView[];
  delegation?: DelegationView;
  outcomeLabel?: string;
  outcomeKind?: string;
  outcomeSummary?: string;
  changedFiles: string[];
  activeProcessesStopped?: boolean;
}

export type ConversationEntry =
  | { kind: "user"; id: string; text: string; timestamp: string }
  | { kind: "assistant"; turn: AssistantTurnView }
  | { kind: "system"; id: string; text: string; tone: "info" | "warning" | "error" };

export interface TuiState {
  sessionId: string;
  sessionTitle: string;
  workspaceRoot: string;
  profile: AgentProfileId;
  mode: CodingMode;
  providerId: string;
  modelId: string;
  providerConfigured: boolean;
  runId?: string;
  runState: RunState;
  entries: ConversationEntry[];
  activeToolCount: number;
  pendingApproval?: PendingApprovalView;
  usage: UsageSnapshot;
  toolStats: { total: number; ok: number; failed: number };
  compactions: number;
  lastDiff?: { target: string; diffPreview: string; applied: boolean };
  selectedToolCallId?: string;
  lastAppliedSequence: number;
}

export function createInitialTuiState(params: {
  sessionId: string;
  sessionTitle: string;
  workspaceRoot: string;
  profile: AgentProfileId;
  mode: CodingMode;
  providerId: string;
  modelId: string;
  providerConfigured: boolean;
  contextWindowTokens?: number | null;
  outputReserveTokens?: number;
}): TuiState {
  return {
    sessionId: params.sessionId,
    sessionTitle: params.sessionTitle,
    workspaceRoot: params.workspaceRoot,
    profile: params.profile,
    mode: params.mode,
    providerId: params.providerId,
    modelId: params.modelId,
    providerConfigured: params.providerConfigured,
    runState: "IDLE",
    entries: [],
    activeToolCount: 0,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      reasoningTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: null,
      currency: "USD",
      source: "provider",
      contextUsedTokens: 0,
      contextWindowTokens: params.contextWindowTokens ?? null,
      outputReserveTokens: params.outputReserveTokens ?? 4096,
    },
    toolStats: { total: 0, ok: 0, failed: 0 },
    compactions: 0,
    lastAppliedSequence: 0,
  };
}

function findOrCreateAssistantTurn(
  entries: ConversationEntry[],
  runId: string,
  timestamp: string,
): AssistantTurnView {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const e = entries[i];
    if (e?.kind === "assistant" && e.turn.runId === runId) {
      return e.turn;
    }
  }
  const turn: AssistantTurnView = {
    id: `turn_${runId}`,
    runId,
    state: "PREPARING",
    startedAtMs: Date.parse(timestamp) || Date.now(),
    elapsedMs: 0,
    thinkingText: "",
    text: "",
    tools: [],
    planSteps: [],
    changedFiles: [],
  };
  entries.push({ kind: "assistant", turn });
  return turn;
}

export function applyRuntimeEvent(prev: TuiState, event: RuntimeEvent): TuiState {
  if (event.sequence <= prev.lastAppliedSequence) {
    return prev;
  }

  const next: TuiState = {
    ...prev,
    lastAppliedSequence: event.sequence,
    entries: prev.entries.map((e) =>
      e.kind === "assistant"
        ? {
            kind: "assistant",
            turn: {
              ...e.turn,
              tools: e.turn.tools.map((t) => ({ ...t })),
              planSteps: e.turn.planSteps.map((p) => ({ ...p })),
              changedFiles: [...e.turn.changedFiles],
              delegation: e.turn.delegation
                ? { ...e.turn.delegation, lines: [...e.turn.delegation.lines] }
                : undefined,
            },
          }
        : e,
    ),
  };

  switch (event.kind) {
    case "session.created": {
      const p = event.payload as RuntimeEvent<"session.created">["payload"];
      next.sessionId = event.sessionId;
      next.sessionTitle = p.title;
      next.workspaceRoot = p.workspaceRoot;
      next.profile = p.profile;
      next.mode = p.mode;
      break;
    }

    case "run.started": {
      const p = event.payload as RuntimeEvent<"run.started">["payload"];
      next.runId = event.runId;
      next.runState = "PREPARING";
      next.profile = p.profile;
      next.mode = p.mode;
      next.providerId = p.providerId;
      next.modelId = p.modelId;
      next.pendingApproval = undefined;
      next.entries.push({
        kind: "user",
        id: `usr_${event.sequence}`,
        text: sanitizeTerminalText(p.prompt),
        timestamp: event.timestamp,
      });
      if (event.runId) {
        findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
      }
      break;
    }

    case "run.state.changed": {
      const p = event.payload as RuntimeEvent<"run.state.changed">["payload"];
      next.runState = p.to;
      if (event.runId) {
        const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
        turn.state = p.to;
        turn.elapsedMs = Math.max(
          0,
          (Date.parse(event.timestamp) || Date.now()) - turn.startedAtMs,
        );
      }
      break;
    }

    case "message.delta": {
      const p = event.payload as RuntimeEvent<"message.delta">["payload"];
      if (!event.runId) break;
      const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
      if (p.channel === "reasoning") {
        turn.thinkingText += sanitizeTerminalText(p.delta);
      } else {
        turn.text += sanitizeTerminalText(p.delta);
      }
      turn.elapsedMs = Math.max(0, (Date.parse(event.timestamp) || Date.now()) - turn.startedAtMs);
      break;
    }

    case "message.completed": {
      const p = event.payload as RuntimeEvent<"message.completed">["payload"];
      if (!event.runId) break;
      const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
      if (p.text && turn.text.length === 0) {
        turn.text = sanitizeTerminalText(p.text);
      }
      if (p.reasoningSummary && turn.thinkingText.length === 0) {
        turn.thinkingText = sanitizeTerminalText(p.reasoningSummary);
      }
      break;
    }

    case "tool.requested": {
      const p = event.payload as RuntimeEvent<"tool.requested">["payload"];
      if (!event.runId) break;
      const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
      const existing = turn.tools.find((t) => t.toolCallId === p.toolCallId);
      if (!existing) {
        turn.tools.push({
          toolCallId: p.toolCallId,
          toolName: p.toolName,
          verb: p.verb,
          target: sanitizeTerminalText(p.target),
          status: "pending",
        });
      }
      next.selectedToolCallId = p.toolCallId;
      break;
    }

    case "tool.started": {
      const p = event.payload as RuntimeEvent<"tool.started">["payload"];
      if (!event.runId) break;
      const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
      const row = turn.tools.find((t) => t.toolCallId === p.toolCallId);
      if (row) {
        row.status = "running";
      } else {
        turn.tools.push({
          toolCallId: p.toolCallId,
          toolName: p.toolName,
          verb: p.verb,
          target: sanitizeTerminalText(p.target),
          status: "running",
        });
      }
      next.activeToolCount = turn.tools.filter((t) => t.status === "running").length;
      next.selectedToolCallId = p.toolCallId;
      break;
    }

    case "tool.completed": {
      const p = event.payload as RuntimeEvent<"tool.completed">["payload"];
      if (!event.runId) break;
      const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
      const row = turn.tools.find((t) => t.toolCallId === p.toolCallId);
      if (row) {
        row.status = "completed";
        row.durationMs = p.durationMs;
        row.summary = sanitizeTerminalText(p.summary);
        row.exitCode = p.exitCode;
        row.artifactId = p.artifactId;
        row.diffPreview = p.diffPreview;
        row.changedFiles = p.changedFiles;
        row.outputPreview = p.outputPreview;
      }
      if (p.diffPreview) {
        next.lastDiff = {
          target: p.target,
          diffPreview: p.diffPreview,
          applied: true,
        };
      }
      if (p.changedFiles) {
        for (const f of p.changedFiles) {
          if (!turn.changedFiles.includes(f)) turn.changedFiles.push(f);
        }
      }
      next.activeToolCount = turn.tools.filter((t) => t.status === "running").length;
      next.toolStats = {
        ...next.toolStats,
        total: next.toolStats.total + 1,
        ok: next.toolStats.ok + 1,
      };
      break;
    }

    case "tool.failed": {
      const p = event.payload as RuntimeEvent<"tool.failed">["payload"];
      if (!event.runId) break;
      const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
      const row = turn.tools.find((t) => t.toolCallId === p.toolCallId);
      if (row) {
        row.status = p.denied ? "denied" : "failed";
        row.durationMs = p.durationMs;
        row.errorMessage = sanitizeTerminalText(p.errorMessage);
        row.artifactId = p.artifactId;
        row.outputPreview = p.outputPreview;
      } else {
        turn.tools.push({
          toolCallId: p.toolCallId,
          toolName: p.toolName,
          verb: p.verb,
          target: sanitizeTerminalText(p.target),
          status: p.denied ? "denied" : "failed",
          durationMs: p.durationMs,
          errorMessage: sanitizeTerminalText(p.errorMessage),
          artifactId: p.artifactId,
          outputPreview: p.outputPreview,
        });
      }
      next.activeToolCount = turn.tools.filter((t) => t.status === "running").length;
      next.toolStats = {
        ...next.toolStats,
        total: next.toolStats.total + 1,
        failed: next.toolStats.failed + 1,
      };
      break;
    }

    case "tool.cancelled": {
      const p = event.payload as RuntimeEvent<"tool.cancelled">["payload"];
      if (!event.runId) break;
      const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
      const row = turn.tools.find((t) => t.toolCallId === p.toolCallId);
      if (row) {
        row.status = "cancelled";
        row.errorMessage = sanitizeTerminalText(p.reason);
      }
      next.activeToolCount = turn.tools.filter((t) => t.status === "running").length;
      break;
    }

    case "approval.requested": {
      const p = event.payload as RuntimeEvent<"approval.requested">["payload"];
      next.pendingApproval = p;
      if (event.runId) {
        const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
        const row = turn.tools.find((t) => t.toolCallId === p.toolCallId);
        if (row) row.status = "needs_approval";
      }
      break;
    }

    case "approval.resolved": {
      const p = event.payload as RuntimeEvent<"approval.resolved">["payload"];
      if (next.pendingApproval?.approvalId === p.approvalId) {
        next.pendingApproval = undefined;
      }
      break;
    }

    case "plan.updated": {
      const p = event.payload as RuntimeEvent<"plan.updated">["payload"];
      if (!event.runId) break;
      const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
      turn.planSteps = p.steps;
      break;
    }

    case "delegation.progress": {
      const p = event.payload as RuntimeEvent<"delegation.progress">["payload"];
      if (!event.runId) break;
      const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
      const detail = sanitizeTerminalText(p.detail);
      if (!turn.delegation || turn.delegation.taskId !== p.taskId) {
        turn.delegation = {
          taskId: p.taskId,
          engine: p.engine,
          status: p.status,
          lines: [detail],
        };
      } else {
        turn.delegation.status = p.status;
        if (!turn.delegation.lines.includes(detail)) turn.delegation.lines.push(detail);
        if (turn.delegation.lines.length > 14) {
          turn.delegation.lines = turn.delegation.lines.slice(-14);
        }
      }
      break;
    }

    case "context.compacted": {
      const p = event.payload as RuntimeEvent<"context.compacted">["payload"];
      next.compactions += 1;
      next.entries.push({
        kind: "system",
        id: `cmp_${event.sequence}`,
        text: `Compacted ${p.summarizedCount} older messages (${p.beforeTokens} -> ${p.afterTokens} est. tokens)`,
        tone: "info",
      });
      break;
    }

    case "usage.updated": {
      const p = event.payload as RuntimeEvent<"usage.updated">["payload"];
      next.usage = p.usage;
      break;
    }

    case "run.completed": {
      const p = event.payload as RuntimeEvent<"run.completed">["payload"];
      next.runState = "IDLE";
      next.runId = undefined;
      next.activeToolCount = 0;
      next.pendingApproval = undefined;
      next.usage = p.usage;
      if (event.runId) {
        const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
        turn.state = "COMPLETED";
        turn.elapsedMs = p.elapsedMs;
        turn.outcomeKind = "completed";
        turn.outcomeLabel = "done";
        turn.changedFiles = p.changedFiles;
        if (!turn.text) turn.text = sanitizeTerminalText(p.summary);
      }
      break;
    }

    case "run.cancelled": {
      const p = event.payload as RuntimeEvent<"run.cancelled">["payload"];
      next.runState = "IDLE";
      next.runId = undefined;
      next.activeToolCount = 0;
      next.pendingApproval = undefined;
      next.usage = p.usage;
      if (event.runId) {
        const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
        turn.state = "CANCELLED";
        turn.elapsedMs = p.elapsedMs;
        turn.outcomeKind = "cancelled";
        turn.outcomeLabel = "stopped";
        turn.outcomeSummary = sanitizeTerminalText(p.reason);
        turn.changedFiles = p.changedFiles;
        turn.activeProcessesStopped = p.activeProcessesStopped;
      }
      break;
    }

    case "run.failed": {
      const p = event.payload as RuntimeEvent<"run.failed">["payload"];
      next.runState = "IDLE";
      next.runId = undefined;
      next.activeToolCount = 0;
      next.pendingApproval = undefined;
      next.usage = p.usage;
      if (event.runId) {
        const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
        turn.state = "FAILED";
        turn.elapsedMs = p.elapsedMs;
        turn.outcomeKind = p.outcome;
        turn.outcomeLabel = p.outcome === "partial_limit" ? "partial" : "failed";
        turn.outcomeSummary = sanitizeTerminalText(p.message);
        turn.changedFiles = p.changedFiles;
      }
      break;
    }

    case "run.interrupted": {
      const p = event.payload as RuntimeEvent<"run.interrupted">["payload"];
      next.runState = "IDLE";
      next.runId = undefined;
      next.activeToolCount = 0;
      if (event.runId) {
        const turn = findOrCreateAssistantTurn(next.entries, event.runId, event.timestamp);
        turn.state = "FAILED";
        turn.elapsedMs = p.elapsedMs;
        turn.outcomeKind = "interrupted";
        turn.outcomeLabel = "interrupted";
        turn.outcomeSummary = sanitizeTerminalText(p.reason);
        turn.changedFiles = p.changedFiles;
      }
      break;
    }
  }

  return next;
}
