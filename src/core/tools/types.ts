import type { z } from "zod";
import type { AgentProfileId, CodingMode } from "../../config/schema.ts";
import type { SharedBudgetLedger } from "../agent/budgets.ts";
import type { ActionCategory, ApprovalHandler, RiskLevel } from "../permissions/types.ts";

export interface ArtifactStoreRef {
  saveText(kind: string, content: string): { artifactId: string; path: string; bytes: number };
}

export interface ToolContext {
  sessionId: string;
  runId: string;
  toolCallId: string;
  profile: AgentProfileId;
  mode: CodingMode;
  workspaceRoot: string;
  signal: AbortSignal;
  maxOutputChars: number;
  knownSecrets: readonly string[];
  artifacts?: ArtifactStoreRef;
  depth?: number;
  budgetLedger?: SharedBudgetLedger;
  parentTaskId?: string;
  approvalHandler?: ApprovalHandler;
  onPlanUpdate?: (
    steps: Array<{
      id: string;
      title: string;
      status: "pending" | "in_progress" | "completed" | "failed" | "skipped";
    }>,
  ) => void;
  onAskUser?: (
    question: string,
    options?: string[],
  ) => Promise<{ answered: boolean; answer?: string }>;
}

export interface ToolExecutionResult {
  processTerminationConfirmed?: boolean;
  summary: string;
  outputText: string;
  exitCode?: number;
  changedFiles?: string[];
  diffPreview?: string;
  artifactId?: string;
  metadata?: Record<string, unknown>;
}

export interface ToolDefinition<TInput = unknown> {
  readonly name: string;
  readonly verb: string;
  readonly description: string;
  readonly category: ActionCategory;
  readonly risk: RiskLevel;
  readonly readOnly: boolean;
  readonly concurrencySafe: boolean;
  readonly timeoutMs?: number;
  readonly profiles?: readonly AgentProfileId[];
  readonly inputSchema: z.ZodType<TInput>;
  readonly rawJsonSchema?: Record<string, unknown>;
  validateInput?(raw: unknown): { ok: true; data: TInput } | { ok: false; error: string };
  describeTarget(input: TInput): string;
  resolvePath?(input: TInput): string | undefined;
  resolvePaths?(input: TInput): string[];
  describeReason?(input: TInput): string;
  canApproveSession?(input: TInput): boolean;
  resolvePermission?(input: TInput): {
    category?: ActionCategory;
    risk?: RiskLevel;
    readOnly?: boolean;
  };
  execute(input: TInput, ctx: ToolContext): Promise<ToolExecutionResult>;
}
