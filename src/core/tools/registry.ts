import { randomUUID } from "node:crypto";
import type { AgentProfileId, CodingMode } from "../../config/schema.ts";
import { HarnessError } from "../../shared/errors.ts";
import { redactSecrets, sanitizeTerminalText } from "../../shared/sanitize.ts";
import type { RuntimeEventDispatcher } from "../events/dispatcher.ts";
import { type PermissionEngine, resolveCanonicalTarget } from "../permissions/engine.ts";
import type { ApprovalHandler, ApprovalRecord } from "../permissions/types.ts";
import type { ProviderToolSpec } from "../providers/types.ts";
import type { SharedBudgetLedger } from "../agent/budgets.ts";
import type { ArtifactStoreRef, ToolDefinition, ToolExecutionResult } from "./types.ts";

export interface DispatchToolInput {
  sessionId: string;
  runId: string;
  toolCallId: string;
  toolName: string;
  rawArgs: Record<string, unknown>;
  profile: AgentProfileId;
  mode: CodingMode;
  workspaceRoot: string;
  signal: AbortSignal;
  maxOutputChars: number;
  defaultTimeoutMs: number;
  knownSecrets: readonly string[];
  artifacts?: ArtifactStoreRef;
  depth?: number;
  budgetLedger?: SharedBudgetLedger;
  parentTaskId?: string;
  approvalHandler?: ApprovalHandler;
  onApprovalPending?: (record: ApprovalRecord) => void;
  onApprovalResolved?: (record: ApprovalRecord) => void;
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

export interface DispatchedToolOutcome {
  ok: boolean;
  status: "completed" | "denied" | "failed" | "cancelled" | "approval_required" | "invalid";
  durationMs: number;
  result?: ToolExecutionResult;
  errorCode?: string;
  errorMessage?: string;
  pendingApproval?: ApprovalRecord;
}

export const DEFAULT_CODING_CORE_TOOLS = new Set<string>([
  "ls",
  "glob",
  "read",
  "grep",
  "write",
  "edit",
  "mkdir",
  "shell",
  "ask_user",
  "discover_tools",
]);

export const DEFAULT_PLAN_CORE_TOOLS = new Set<string>([
  "ls",
  "glob",
  "read",
  "grep",
  "ask_user",
  "discover_tools",
]);

export const DEFAULT_PERSONAL_CORE_TOOLS = new Set<string>([
  "ls",
  "read",
  "write",
  "mkdir",
  "move",
  "copy",
  "delete",
  "batch_move",
  "system_info",
  "datetime",
  "web_fetch",
  "open_url",
  "launch_app",
  "media_control",
  "ask_user",
  "discover_tools",
]);

/**
 * Unified core catalog: the union of the coding and personal starting tools,
 * plus memory so "remember this" works without an extra discovery step. Git,
 * LSP, background processes, documents, schedules, delegation, skills,
 * subagents and MCP/browser tools remain progressive and are unlocked by
 * discover_tools. This keeps the initial prompt compact.
 */
export const DEFAULT_UNIFIED_CORE_TOOLS = new Set<string>([
  ...DEFAULT_CODING_CORE_TOOLS,
  "move",
  "copy",
  "system_info",
  "open_url",
  "launch_app",
  "media_control",
  "memory_search",
  "memory_save",
]);

export const DEFAULT_CORE_TOOLS = DEFAULT_UNIFIED_CORE_TOOLS;

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition<unknown>>();
  private progressiveEnabled = false;
  private customCoreToolNames = new Set<string>();
  private readonly unlockedBySession = new Map<string, Set<string>>();

  configureProgressiveDiscovery(options: { enabled: boolean; coreTools?: string[] }): void {
    this.progressiveEnabled = options.enabled;
    this.customCoreToolNames = new Set<string>(options.coreTools ?? []);
  }

  private isCoreTool(name: string, profile?: AgentProfileId, mode?: CodingMode): boolean {
    if (this.customCoreToolNames.has(name)) return true;
    if (profile === "personal") return DEFAULT_PERSONAL_CORE_TOOLS.has(name);
    if (profile === "unified") {
      if (mode === "plan") return DEFAULT_PLAN_CORE_TOOLS.has(name);
      return DEFAULT_UNIFIED_CORE_TOOLS.has(name);
    }
    if (profile === "coding" && mode === "plan") return DEFAULT_PLAN_CORE_TOOLS.has(name);
    return DEFAULT_CODING_CORE_TOOLS.has(name);
  }

  private isPermittedForMode(
    tool: ToolDefinition<unknown>,
    _profile?: AgentProfileId,
    mode?: CodingMode,
  ): boolean {
    if (mode === "plan") {
      return tool.readOnly || tool.name === "task";
    }
    return true;
  }

  isProgressiveDiscoveryEnabled(): boolean {
    return this.progressiveEnabled;
  }

  unlockToolsForSession(sessionId: string, names: readonly string[]): string[] {
    let unlocked = this.unlockedBySession.get(sessionId);
    if (!unlocked) {
      unlocked = new Set<string>();
      this.unlockedBySession.set(sessionId, unlocked);
    }
    const newlyUnlocked: string[] = [];
    for (const name of names) {
      if (this.tools.has(name) && !unlocked.has(name)) {
        unlocked.add(name);
        newlyUnlocked.push(name);
      }
    }
    return newlyUnlocked;
  }

  clearSessionUnlockedTools(sessionId: string): void {
    this.unlockedBySession.delete(sessionId);
  }

  register<TInput>(tool: ToolDefinition<TInput>): void {
    this.tools.set(tool.name, tool as ToolDefinition<unknown>);
  }

  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  get(name: string): ToolDefinition<unknown> | undefined {
    return this.tools.get(name);
  }

  list(profile?: AgentProfileId): ToolDefinition<unknown>[] {
    const all = [...this.tools.values()];
    if (!profile) return all;
    // Unified is the deliberate superset profile: every registered tool is
    // eligible, while runtime mode/permission checks still gate execution.
    if (profile === "unified") return all;
    return all.filter((t) => !t.profiles || t.profiles.includes(profile));
  }

  searchCatalog(
    profile: AgentProfileId | undefined,
    query: string,
    sessionId?: string,
    mode?: CodingMode,
  ): Array<{
    name: string;
    verb: string;
    description: string;
    category: string;
    risk: string;
    unlocked: boolean;
  }> {
    const q = query.trim().toLowerCase();
    const rawTokens = q && q !== "*" ? q.split(/[\s,]+/).filter(Boolean) : [];
    const tokens = rawTokens.map((tok) => (tok.startsWith("mcp:") ? `mcp_${tok.slice(4)}` : tok));
    const unlockedSet = sessionId ? this.unlockedBySession.get(sessionId) : undefined;
    const pool = this.list(profile).filter((t) => this.isPermittedForMode(t, profile, mode));

    const exactNameTokens = tokens.filter((tok) => pool.some((t) => t.name.toLowerCase() === tok));

    return pool
      .filter((t) => {
        if (tokens.length === 0) return true;
        if (exactNameTokens.length > 0) {
          return tokens.some(
            (tok) => t.name.toLowerCase() === tok || t.name.toLowerCase().includes(tok),
          );
        }
        const haystack = `${t.name} ${t.verb} ${t.category} ${t.description}`.toLowerCase();
        return (
          tokens.every((tok) => haystack.includes(tok)) ||
          (tokens.length > 1 && tokens.some((tok) => t.name.toLowerCase().includes(tok)))
        );
      })
      .map((t) => ({
        name: t.name,
        verb: t.verb,
        description: t.description,
        category: t.category,
        risk: t.risk,
        unlocked:
          !this.progressiveEnabled ||
          this.isCoreTool(t.name, profile, mode) ||
          Boolean(unlockedSet?.has(t.name)),
      }));
  }

  formatExtendedCatalogHint(
    profile: AgentProfileId,
    mode: CodingMode,
    sessionId?: string,
    trustedUnconnectedMcp: readonly string[] = [],
  ): string {
    if (!this.progressiveEnabled && trustedUnconnectedMcp.length === 0) return "";
    const unlockedSet = sessionId ? this.unlockedBySession.get(sessionId) : undefined;
    const extended = this.list(profile)
      .filter(
        (t) =>
          this.isPermittedForMode(t, profile, mode) &&
          !this.isCoreTool(t.name, profile, mode) &&
          !unlockedSet?.has(t.name),
      )
      .map((t) => t.name)
      .filter((name) => name !== "echo" && name !== "system_info" && name !== "datetime")
      .sort((a, b) => a.localeCompare(b));

    for (const mcpName of trustedUnconnectedMcp) {
      extended.push(`mcp:${mcpName}`);
    }

    if (extended.length === 0) return "";
    return `Extended tools (unlock with discover_tools): ${extended.join(", ")}`;
  }

  toProviderSpecs(
    profile?: AgentProfileId,
    sessionId?: string,
    mode?: CodingMode,
  ): ProviderToolSpec[] {
    const unlockedSet = sessionId ? this.unlockedBySession.get(sessionId) : undefined;
    const tools = this.list(profile).filter((t) => {
      if (!this.isPermittedForMode(t, profile, mode)) return false;
      if (!this.progressiveEnabled) return true;
      return this.isCoreTool(t.name, profile, mode) || Boolean(unlockedSet?.has(t.name));
    });
    return tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      jsonSchema: t.rawJsonSchema,
    }));
  }
}

export interface ToolExecutorHooks {
  restrictToWorkspace?: boolean;
  onBeforeMutate?: (
    sessionId: string,
    runId: string,
    workspaceRoot: string,
    canonicalPaths: readonly string[],
  ) => void;
}

export class ToolExecutor {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly permissions: PermissionEngine,
    private readonly events: RuntimeEventDispatcher,
    private readonly hooks?: ToolExecutorHooks,
  ) {}

  async execute(input: DispatchToolInput): Promise<DispatchedToolOutcome> {
    const startMs = Date.now();
    const tool = this.registry.get(input.toolName);
    if (!tool) {
      const msg = `Unknown tool "${input.toolName}"`;
      this.events.emit(
        "tool.failed",
        input.sessionId,
        {
          toolCallId: input.toolCallId,
          toolName: input.toolName,
          verb: "Call",
          target: input.toolName,
          durationMs: 0,
          errorCode: "NOT_FOUND",
          errorMessage: msg,
        },
        input.runId,
      );
      return {
        ok: false,
        status: "invalid",
        durationMs: 0,
        errorCode: "NOT_FOUND",
        errorMessage: msg,
      };
    }

    if (tool.profiles && input.profile !== "unified" && !tool.profiles.includes(input.profile)) {
      const msg = `Tool "${input.toolName}" is not enabled for profile "${input.profile}"`;
      this.events.emit(
        "tool.failed",
        input.sessionId,
        {
          toolCallId: input.toolCallId,
          toolName: tool.name,
          verb: tool.verb,
          target: tool.name,
          durationMs: 0,
          errorCode: "PERMISSION_DENIED",
          errorMessage: msg,
          denied: true,
        },
        input.runId,
      );
      return {
        ok: false,
        status: "denied",
        durationMs: 0,
        errorCode: "PERMISSION_DENIED",
        errorMessage: msg,
      };
    }

    let validArgs: unknown;
    if (tool.validateInput) {
      const validated = tool.validateInput(input.rawArgs);
      if (!validated.ok) {
        const msg = `Invalid arguments for "${tool.name}": ${validated.error}`;
        this.events.emit(
          "tool.failed",
          input.sessionId,
          {
            toolCallId: input.toolCallId,
            toolName: tool.name,
            verb: tool.verb,
            target: tool.name,
            durationMs: 0,
            errorCode: "VALIDATION_ERROR",
            errorMessage: msg,
          },
          input.runId,
        );
        return {
          ok: false,
          status: "invalid",
          durationMs: 0,
          errorCode: "VALIDATION_ERROR",
          errorMessage: msg,
        };
      }
      validArgs = validated.data;
    } else {
      const parsed = tool.inputSchema.safeParse(input.rawArgs);
      if (!parsed.success) {
        const msg = `Invalid arguments for "${tool.name}": ${parsed.error.message}`;
        this.events.emit(
          "tool.failed",
          input.sessionId,
          {
            toolCallId: input.toolCallId,
            toolName: tool.name,
            verb: tool.verb,
            target: tool.name,
            durationMs: 0,
            errorCode: "VALIDATION_ERROR",
            errorMessage: msg,
          },
          input.runId,
        );
        return {
          ok: false,
          status: "invalid",
          durationMs: 0,
          errorCode: "VALIDATION_ERROR",
          errorMessage: msg,
        };
      }
      validArgs = parsed.data;
    }
    const rawTarget = redactSecrets(
      sanitizeTerminalText(tool.describeTarget(validArgs)),
      input.knownSecrets,
    );
    let canonicalPath: string | undefined;
    const rawPath = tool.resolvePath?.(validArgs);
    if (rawPath !== undefined) {
      const resolved = resolveCanonicalTarget(rawPath, input.workspaceRoot);
      canonicalPath = resolved.canonicalPath;
    }

    const resolvedPerm = tool.resolvePermission?.(validArgs);
    const effectiveCategory = resolvedPerm?.category ?? tool.category;
    const effectiveRisk = resolvedPerm?.risk ?? tool.risk;

    // Validate multi-path tools (e.g., apply_patch, batch_move) against workspace boundaries & sensitive files.
    const extraPaths = tool.resolvePaths?.(validArgs) ?? [];
    for (const p of extraPaths) {
      const resolvedExtra = resolveCanonicalTarget(p, input.workspaceRoot);
      const extraEval = this.permissions.evaluate({
        sessionId: input.sessionId,
        runId: input.runId,
        profile: input.profile,
        mode: input.mode,
        workspaceRoot: input.workspaceRoot,
        toolName: tool.name,
        category: effectiveCategory,
        operation: tool.verb,
        target: p,
        canonicalPath: resolvedExtra.canonicalPath,
        risk: effectiveRisk,
        reason: `${tool.verb} ${p}`,
      });
      if (extraEval.decision === "deny") {
        const durationMs = Date.now() - startMs;
        this.events.emit(
          "tool.failed",
          input.sessionId,
          {
            toolCallId: input.toolCallId,
            toolName: tool.name,
            verb: tool.verb,
            target: rawTarget,
            durationMs,
            errorCode: "PERMISSION_DENIED",
            errorMessage: extraEval.reason,
            denied: true,
          },
          input.runId,
        );
        return {
          ok: false,
          status: "denied",
          durationMs,
          errorCode: "PERMISSION_DENIED",
          errorMessage: extraEval.reason,
        };
      }
    }

    this.events.emit(
      "tool.requested",
      input.sessionId,
      {
        toolCallId: input.toolCallId,
        toolName: tool.name,
        verb: tool.verb,
        target: rawTarget,
        argsSummary: redactSecrets(JSON.stringify(validArgs), input.knownSecrets).slice(0, 200),
      },
      input.runId,
    );

    const permRequest = {
      sessionId: input.sessionId,
      runId: input.runId,
      profile: input.profile,
      mode: input.mode,
      workspaceRoot: input.workspaceRoot,
      toolName: tool.name,
      category: effectiveCategory,
      operation: tool.verb,
      target: rawTarget,
      canonicalPath,
      risk: effectiveRisk,
      reason: tool.describeReason ? tool.describeReason(validArgs) : `${tool.verb} ${rawTarget}`,
      canApproveSession: tool.canApproveSession ? tool.canApproveSession(validArgs) : true,
    };

    let evaluation = this.permissions.evaluate(permRequest);
    // Tool schemas are not a security boundary: a provider can still emit an
    // unadvertised call. Native task delegation validates its own Plan-mode
    // subagent restrictions; all other mutating tools are denied here.
    if (input.mode === "plan" && !tool.readOnly && tool.name !== "task") {
      evaluation = {
        ...evaluation,
        decision: "deny",
        reason: "Mutating tools are not permitted in Plan mode",
        canApproveSession: false,
      };
    }
    const managedPaths = this.hooks?.restrictToWorkspace
      ? [rawPath, ...extraPaths]
          .filter((path) => path !== undefined)
          .map((path) => ({ path, ...resolveCanonicalTarget(path, input.workspaceRoot) }))
      : [];
    const workspaceStillMatches = () =>
      managedPaths.every((target) => {
        const current = resolveCanonicalTarget(target.path, input.workspaceRoot);
        return current.insideWorkspace && current.canonicalPath === target.canonicalPath;
      });

    if (this.hooks?.restrictToWorkspace && evaluation.decision !== "deny") {
      const paths = [rawPath, ...extraPaths].filter((path) => path !== undefined);
      if (
        paths.some((path) => !resolveCanonicalTarget(path, input.workspaceRoot).insideWorkspace)
      ) {
        evaluation = {
          ...evaluation,
          decision: "deny",
          reason: "Managed tasks are confined to the registered workspace",
        };
      } else if (
        effectiveCategory === "write" ||
        effectiveCategory === "delete" ||
        effectiveCategory === "execute"
      ) {
        if (input.mode === "plan") {
          evaluation = {
            ...evaluation,
            decision: "deny",
            reason: "Managed plan projects are read-only",
          };
        } else {
          evaluation = {
            ...evaluation,
            decision: "ask",
            reason: "Managed task requires local operator approval",
            canApproveSession: false,
          };
        }
      }
    }

    if (evaluation.decision === "deny") {
      const durationMs = Date.now() - startMs;
      this.events.emit(
        "tool.failed",
        input.sessionId,
        {
          toolCallId: input.toolCallId,
          toolName: tool.name,
          verb: tool.verb,
          target: rawTarget,
          durationMs,
          errorCode: "PERMISSION_DENIED",
          errorMessage: evaluation.reason,
          denied: true,
        },
        input.runId,
      );
      return {
        ok: false,
        status: "denied",
        durationMs,
        errorCode: "PERMISSION_DENIED",
        errorMessage: evaluation.reason,
      };
    }

    if (evaluation.decision === "ask") {
      const approvalRecord: ApprovalRecord = {
        approvalId: `appr_${randomUUID().slice(0, 12)}`,
        sessionId: input.sessionId,
        runId: input.runId,
        toolCallId: input.toolCallId,
        toolName: tool.name,
        operation: `${tool.verb} ${rawTarget}`,
        target: rawTarget,
        cwd: input.workspaceRoot,
        scope: evaluation.scope,
        risk: effectiveRisk,
        reason: evaluation.reason,
        ruleKey: evaluation.ruleKey,
        canApproveSession: evaluation.canApproveSession,
        createdAt: new Date().toISOString(),
      };

      if (!input.approvalHandler) {
        const durationMs = Date.now() - startMs;
        this.events.emit(
          "approval.requested",
          input.sessionId,
          {
            approvalId: approvalRecord.approvalId,
            toolCallId: input.toolCallId,
            toolName: tool.name,
            operation: approvalRecord.operation,
            target: rawTarget,
            cwd: input.workspaceRoot,
            scope: evaluation.scope,
            risk: effectiveRisk,
            reason: evaluation.reason,
            canApproveSession: evaluation.canApproveSession,
          },
          input.runId,
        );
        return {
          ok: false,
          status: "approval_required",
          durationMs,
          errorCode: "APPROVAL_REQUIRED",
          errorMessage: `Approval required for ${approvalRecord.operation} (${evaluation.reason})`,
          pendingApproval: approvalRecord,
        };
      }

      input.onApprovalPending?.(approvalRecord);
      this.events.emit(
        "approval.requested",
        input.sessionId,
        {
          approvalId: approvalRecord.approvalId,
          toolCallId: input.toolCallId,
          toolName: tool.name,
          operation: approvalRecord.operation,
          target: rawTarget,
          cwd: input.workspaceRoot,
          scope: evaluation.scope,
          risk: effectiveRisk,
          reason: evaluation.reason,
          canApproveSession: evaluation.canApproveSession,
        },
        input.runId,
      );

      let decisionResult: { decision: "allow_once" | "allow_session" | "deny"; reason?: string };
      try {
        decisionResult = await input.approvalHandler(approvalRecord, input.signal);
      } catch (err) {
        const durationMs = Date.now() - startMs;
        const isCancel =
          input.signal.aborted || (err instanceof HarnessError && err.code === "CANCELLED");
        if (isCancel) {
          this.events.emit(
            "tool.cancelled",
            input.sessionId,
            {
              toolCallId: input.toolCallId,
              toolName: tool.name,
              verb: tool.verb,
              target: rawTarget,
              reason: err instanceof Error ? err.message : "Approval cancelled",
            },
            input.runId,
          );
          return {
            ok: false,
            status: "cancelled",
            durationMs,
            errorCode: "CANCELLED",
            errorMessage: "Approval cancelled",
          };
        }
        const msg = err instanceof Error ? err.message : String(err);
        this.events.emit(
          "tool.failed",
          input.sessionId,
          {
            toolCallId: input.toolCallId,
            toolName: tool.name,
            verb: tool.verb,
            target: rawTarget,
            durationMs,
            errorCode: err instanceof HarnessError ? err.code : "INTERNAL_ERROR",
            errorMessage: msg,
          },
          input.runId,
        );
        return {
          ok: false,
          status: "failed",
          durationMs,
          errorCode: err instanceof HarnessError ? err.code : "INTERNAL_ERROR",
          errorMessage: msg,
        };
      }

      approvalRecord.decision = decisionResult.decision;
      approvalRecord.decisionReason = decisionResult.reason;
      approvalRecord.resolvedAt = new Date().toISOString();
      input.onApprovalResolved?.(approvalRecord);

      this.events.emit(
        "approval.resolved",
        input.sessionId,
        {
          approvalId: approvalRecord.approvalId,
          toolCallId: input.toolCallId,
          decision: decisionResult.decision,
          reason: decisionResult.reason,
        },
        input.runId,
      );

      if (decisionResult.decision === "deny") {
        const durationMs = Date.now() - startMs;
        const msg = decisionResult.reason
          ? `Denied by user: ${decisionResult.reason}`
          : "Denied by user";
        this.events.emit(
          "tool.failed",
          input.sessionId,
          {
            toolCallId: input.toolCallId,
            toolName: tool.name,
            verb: tool.verb,
            target: rawTarget,
            durationMs,
            errorCode: "PERMISSION_DENIED",
            errorMessage: msg,
            denied: true,
          },
          input.runId,
        );
        return {
          ok: false,
          status: "denied",
          durationMs,
          errorCode: "PERMISSION_DENIED",
          errorMessage: msg,
        };
      }

      if (decisionResult.decision === "allow_session") {
        if (!evaluation.canApproveSession) {
          // Enforce server-side: destructive/external cannot escalate to session rule unless permitted.
          evaluation = { ...evaluation, decision: "allow" };
        } else {
          this.permissions.grantSessionRule(permRequest);
        }
      }

      // Re-validate after approval before execution to catch any stale/changed state.
      const recheck = workspaceStillMatches()
        ? this.permissions.evaluate(permRequest)
        : { decision: "deny", reason: "The approved workspace target changed before execution" };
      if (recheck.decision === "deny") {
        const durationMs = Date.now() - startMs;
        this.events.emit(
          "tool.failed",
          input.sessionId,
          {
            toolCallId: input.toolCallId,
            toolName: tool.name,
            verb: tool.verb,
            target: rawTarget,
            durationMs,
            errorCode: "PERMISSION_DENIED",
            errorMessage: recheck.reason,
            denied: true,
          },
          input.runId,
        );
        return {
          ok: false,
          status: "denied",
          durationMs,
          errorCode: "PERMISSION_DENIED",
          errorMessage: recheck.reason,
        };
      }
    }

    if (input.signal.aborted) {
      const durationMs = Date.now() - startMs;
      this.events.emit(
        "tool.cancelled",
        input.sessionId,
        {
          toolCallId: input.toolCallId,
          toolName: tool.name,
          verb: tool.verb,
          target: rawTarget,
          reason: "Run cancelled before tool execution",
        },
        input.runId,
      );
      return {
        ok: false,
        status: "cancelled",
        durationMs,
        errorCode: "CANCELLED",
        errorMessage: "Cancelled",
      };
    }

    this.events.emit(
      "tool.started",
      input.sessionId,
      {
        toolCallId: input.toolCallId,
        toolName: tool.name,
        verb: tool.verb,
        target: rawTarget,
      },
      input.runId,
    );

    const timeoutMs = tool.timeoutMs ?? input.defaultTimeoutMs;
    const toolAbort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      toolAbort.abort();
    }, timeoutMs);
    const onParentAbort = () => toolAbort.abort();
    input.signal.addEventListener("abort", onParentAbort, { once: true });

    try {
      if (effectiveCategory === "write" || effectiveCategory === "delete") {
        const candidatePaths: string[] = [];
        if (canonicalPath) candidatePaths.push(canonicalPath);
        for (const extra of extraPaths) {
          candidatePaths.push(resolveCanonicalTarget(extra, input.workspaceRoot).canonicalPath);
        }
        if (candidatePaths.length > 0) {
          this.hooks?.onBeforeMutate?.(
            input.sessionId,
            input.runId,
            input.workspaceRoot,
            candidatePaths,
          );
        }
      }
      const execResult = await tool.execute(validArgs, {
        sessionId: input.sessionId,
        runId: input.runId,
        toolCallId: input.toolCallId,
        profile: input.profile,
        mode: input.mode,
        workspaceRoot: input.workspaceRoot,
        signal: toolAbort.signal,
        maxOutputChars: input.maxOutputChars,
        knownSecrets: input.knownSecrets,
        artifacts: input.artifacts,
        depth: input.depth,
        budgetLedger: input.budgetLedger,
        parentTaskId: input.parentTaskId,
        approvalHandler: input.approvalHandler,
        onPlanUpdate: input.onPlanUpdate,
        onAskUser: input.onAskUser,
      });

      const durationMs = Date.now() - startMs;
      const sanitizedOutput = sanitizeTerminalText(
        redactSecrets(execResult.outputText, input.knownSecrets),
      );
      let finalOutput = sanitizedOutput;
      let artifactId = execResult.artifactId;

      if (sanitizedOutput.length > input.maxOutputChars) {
        if (input.artifacts && !artifactId) {
          artifactId = input.artifacts.saveText(`tool-${tool.name}`, sanitizedOutput).artifactId;
        }
        const head = sanitizedOutput.slice(0, Math.floor(input.maxOutputChars * 0.6));
        const tail = sanitizedOutput.slice(-Math.floor(input.maxOutputChars * 0.3));
        finalOutput = `${head}\n... [truncated ${sanitizedOutput.length - head.length - tail.length} chars${artifactId ? `; full output in artifact ${artifactId}` : ""}] ...\n${tail}`;
      }

      const sanitizedSummary = sanitizeTerminalText(
        redactSecrets(execResult.summary, input.knownSecrets),
      );
      const finalResult: ToolExecutionResult = {
        ...execResult,
        summary: sanitizedSummary,
        outputText: finalOutput,
        artifactId,
      };

      if (execResult.exitCode !== undefined && execResult.exitCode !== 0) {
        this.events.emit(
          "tool.failed",
          input.sessionId,
          {
            toolCallId: input.toolCallId,
            toolName: tool.name,
            verb: tool.verb,
            target: rawTarget,
            durationMs,
            errorCode: "COMMAND_FAILED",
            errorMessage: sanitizedSummary,
            artifactId,
            outputPreview: finalOutput.slice(0, 2400),
          },
          input.runId,
        );
        return {
          ok: false,
          status: "failed",
          durationMs,
          result: finalResult,
          errorCode: "COMMAND_FAILED",
          errorMessage: sanitizedSummary,
        };
      }

      this.events.emit(
        "tool.completed",
        input.sessionId,
        {
          toolCallId: input.toolCallId,
          toolName: tool.name,
          verb: tool.verb,
          target: rawTarget,
          durationMs,
          summary: sanitizedSummary,
          exitCode: execResult.exitCode,
          changedFiles: execResult.changedFiles,
          artifactId,
          diffPreview: execResult.diffPreview,
          outputPreview: finalOutput.slice(0, 2400),
        },
        input.runId,
      );

      return { ok: true, status: "completed", durationMs, result: finalResult };
    } catch (err) {
      const durationMs = Date.now() - startMs;
      if (input.signal.aborted) {
        this.events.emit(
          "tool.cancelled",
          input.sessionId,
          {
            toolCallId: input.toolCallId,
            toolName: tool.name,
            verb: tool.verb,
            target: rawTarget,
            reason: "Cancelled by user or parent run",
          },
          input.runId,
        );
        return {
          ok: false,
          status: "cancelled",
          durationMs,
          errorCode: "CANCELLED",
          errorMessage: "Cancelled",
        };
      }
      const code = timedOut ? "TIMEOUT" : err instanceof HarnessError ? err.code : "INTERNAL_ERROR";
      const message = redactSecrets(
        sanitizeTerminalText(
          timedOut
            ? `Tool "${tool.name}" timed out after ${timeoutMs}ms`
            : err instanceof Error
              ? err.message
              : String(err),
        ),
        input.knownSecrets,
      );
      this.events.emit(
        "tool.failed",
        input.sessionId,
        {
          toolCallId: input.toolCallId,
          toolName: tool.name,
          verb: tool.verb,
          target: rawTarget,
          durationMs,
          errorCode: code,
          errorMessage: message,
        },
        input.runId,
      );
      return { ok: false, status: "failed", durationMs, errorCode: code, errorMessage: message };
    } finally {
      clearTimeout(timer);
      input.signal.removeEventListener("abort", onParentAbort);
    }
  }
}
