export type EngineChoice = "auto" | "alhacker" | "opencode";
export type ResolvedEngine = "alhacker" | "opencode";
export type ExecutionChannel = "alhacker-mcp" | "alhacker-local" | "opencode";

export interface RouteDecision {
  requested: EngineChoice;
  engine: ResolvedEngine;
  channel: ExecutionChannel;
  harnessProfile?: "unified" | "coding" | "personal";
  harnessMode?: "plan" | "build";
  reason: string;
  uncertain: boolean;
  requiresWritableWorkspace: boolean;
}

export interface StudioProject {
  id: string;
  name: string;
  profile: "unified" | "coding" | "personal";
  mode: "plan" | "build";
  aliases: string[];
  source: "harness" | "studio-demo";
  path?: string;
}

export interface StudioTaskRecord {
  id: string;
  source: ExecutionChannel;
  engine: ResolvedEngine;
  objective: string;
  projectId?: string;
  workspacePath?: string;
  sessionId?: string;
  status: string;
  currentActivity?: string;
  completedModelSteps?: number;
  completedTools?: number;
  tokensUsed?: number;
  tokenBreakdown?: {
    input: number;
    output: number;
    reasoning?: number;
    cacheRead?: number;
    cacheWrite?: number;
    costUsd?: number | null;
  } | null;
  createdAt?: string;
  updatedAt?: string;
  elapsedMs?: number;
  result?: {
    outcome?: string;
    summary?: string;
    changedFiles?: string[];
  } | null;
  artifacts?: Array<{ id: string; kind: string; bytes: number }>;
  error?: string;
  events?: Array<{ seq: number; kind: string; detail: string; createdAt: string }>;
}

export interface StudioConversation {
  id: string;
  title: string;
  projectId?: string;
  workspacePath?: string;
  preferredEngine: EngineChoice;
  createdAt: string;
  updatedAt: string;
}

export interface StudioMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  engine?: ResolvedEngine;
  channel?: ExecutionChannel;
  taskId?: string;
  status?: string;
  text: string;
  metadata?: {
    route?: RouteDecision;
    changedFiles?: string[];
    tokens?: StudioTaskRecord["tokenBreakdown"];
    toolsCalled?: string[];
    error?: string;
  };
  createdAt: string;
}

export interface StudioApprovalItem {
  approvalId: string;
  taskId: string;
  toolName?: string;
  operation?: string;
  target?: string;
  cwd?: string;
  scope?: string;
  risk?: string;
  reason?: string;
  canApproveSession?: boolean;
  source: "mcp" | "operator";
}

export interface StudioAutomationItem {
  automationId: string;
  project: string;
  name: string;
  state: "active" | "paused" | "cancelled" | "completed";
  trigger:
    | { kind: "schedule"; expression: string; timezone: string }
    | { kind: "file"; path: string; event: "created" | "changed" | "deleted" }
    | { kind: "condition"; path: string; state: "exists" | "missing" | "nonempty" }
    | { kind: "application"; event: string }
    | { kind: "webhook" };
  steps: string[];
  nextCheckAt: string | null;
  maxRuns: number;
  notify: boolean;
  rememberResult: boolean;
  webhookToken?: string;
}

export interface StudioNotificationItem {
  id: string;
  source: "harness" | "studio-local";
  runId?: string;
  automationId?: string;
  project?: string;
  name?: string;
  outcome: string;
  message?: string;
  createdAt: string;
  read?: boolean;
}

export interface StudioMcpStatus {
  connected: boolean;
  url: string;
  clientId: string;
  selectedProject?: string;
  error?: string;
  tools: Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }>;
  externalServersRaw?: string;
}

export interface StudioSettings {
  mcpUrl: string;
  clientId: string;
  defaultEngine: EngineChoice;
  preferredProjectId?: string;
  opencodeBin?: string;
  compactMode: boolean;
  allowOpenCodeWritesInDemoWorkspaces: boolean;
}

export type XiaozhiConnectionState =
  | "not_configured"
  | "disconnected"
  | "connecting"
  | "ws_connected"
  | "mcp_initialized"
  | "ready"
  | "reconnecting"
  | "auth_failed"
  | "connection_failed";

export interface XiaozhiConfigSummary {
  configured: boolean;
  endpointMasked: string | null;
  endpointHost: string | null;
  protocol: "wss" | "ws" | null;
  allowInsecureLocalWs: boolean;
  autoConnect: boolean;
  autoReconnect: boolean;
  clientId: string;
  hasClientCredential: boolean;
  maxReconnectAttempts: number;
  reconnectBaseMs: number;
  reconnectMaxMs: number;
  keepaliveIntervalMs: number;
  maxMessageBytes: number;
}

export interface XiaozhiDiscoveredTool {
  name: string;
  description: string;
  capability: "read" | "write" | "mixed";
}

export interface XiaozhiDiagnostics {
  transportSpawned: boolean;
  childPid: number | null;
  childCommand: string | null;
  reconnectAttempts: number;
  nextReconnectAt: string | null;
  messagesFromWs: number;
  messagesToWs: number;
  pingRequestsForwarded: number;
  lastWsPingAt: string | null;
  lastMcpPingAt: string | null;
  lastToolCallAt: string | null;
  lastToolName: string | null;
  lastStderrLines: string[];
  pythonFallbackProcessCount: number;
  pythonFallbackPids: number[];
}

export interface XiaozhiStatusSnapshot {
  state: XiaozhiConnectionState;
  mcpInitialized: boolean;
  ready: boolean;
  config: XiaozhiConfigSummary;
  discoveredTools: XiaozhiDiscoveredTool[];
  authorizedProjects: string[];
  selectedProject: string | null;
  capabilities: {
    read: boolean;
    write: boolean;
    backgroundTasks: boolean;
    memory: boolean;
    automation: boolean;
    approvals: boolean;
  };
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastError: string | null;
  serverInfo: { name: string; version: string } | null;
  diagnostics: XiaozhiDiagnostics;
}

