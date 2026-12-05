import type { AgentProfileId, CodingMode } from "../../config/schema.ts";

export type ActionCategory =
  | "read"
  | "search"
  | "write"
  | "delete"
  | "execute"
  | "network"
  | "system"
  | "unknown";

export type RiskLevel = "low" | "medium" | "high" | "critical";

export type PermissionDecisionKind = "allow" | "ask" | "deny";

export interface PermissionRequest {
  sessionId: string;
  runId: string;
  profile: AgentProfileId;
  mode: CodingMode;
  workspaceRoot: string;
  toolName: string;
  category: ActionCategory;
  operation: string;
  target: string;
  canonicalPath?: string;
  risk: RiskLevel;
  reason: string;
  canApproveSession?: boolean;
}

export interface PermissionEvaluation {
  decision: PermissionDecisionKind;
  reason: string;
  scope: string;
  ruleKey: string;
  canApproveSession: boolean;
}

export interface ApprovalRecord {
  approvalId: string;
  sessionId: string;
  runId: string;
  toolCallId: string;
  toolName: string;
  operation: string;
  target: string;
  cwd: string;
  scope: string;
  risk: RiskLevel;
  reason: string;
  ruleKey: string;
  canApproveSession: boolean;
  decision?: "allow_once" | "allow_session" | "deny";
  decisionReason?: string;
  createdAt: string;
  resolvedAt?: string;
}

export type ApprovalHandler = (
  request: ApprovalRecord,
  signal: AbortSignal,
) => Promise<{ decision: "allow_once" | "allow_session" | "deny"; reason?: string }>;
