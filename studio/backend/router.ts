import type { EngineChoice, RouteDecision } from "../shared/types.ts";

export interface RoutingContext {
  objective: string;
  requestedEngine: EngineChoice;
  openCodeAvailable: boolean;
  mcpConnected: boolean;
  hasRegisteredProject: boolean;
  hasDelegationWorkspace: boolean;
}

const LOCAL_COMPUTER_INFO_RE =
  /\b(tell me about my computer|computer info|system info|hardware specs?|cpu|ram|memory usage|disk space|free space|uptime|installed apps?|launch |open application|open url|media playback|volume)\b/i;

const PERSONAL_RE =
  /\b(folder|directory|organize files|move files|rename files|personal assistant|document|notes?|remember|recall|memory|remind me)\b/i;

const AUTOMATION_RE =
  /\b(schedule|automate|automation|every morning|every day|every week|every \d+|cron|trigger|webhook|monitor this|notify me when|review my project every)\b/i;

const COMPLEX_CODING_RE =
  /\b((?:build|create|develop|write)\s+(?:a|an)\s+(?:small|minimal|full|complete|new\s+)?.*?(?:app|application|website|service|cli|api|tool|task manager|manager|server)|multi-file|refactor(?:ing)?|scaffold|implement\s+.*\s+system|add\s+.*\s+test suite|comprehensive tests|unit tests|migrate architecture)\b/i;

const SIMPLE_CODING_RE =
  /\b(fix (?:the )?bug|find and fix|analyze (?:my |this )?project|explain|read|check|debug|type error|lint)\b/i;

const WEB_RESEARCH_RE =
  /\b(travel|trip|itinerary|bus|train|flight|airline|hotel|ticket|fare|cheapest|cheap (?:bus|train|flight|hotel|ticket)|near me|restaurant|weather|news|latest news|search the web|web search|browse the web|look up .* online|current (?:price|schedule|fare)|compare .* (?:fare|price|schedule|ticket))\b/i;

export function routeTask(ctx: RoutingContext): RouteDecision {
  const prompt = ctx.objective.trim();
  const isLocalComputerQuery = LOCAL_COMPUTER_INFO_RE.test(prompt);
  const isAutomation = AUTOMATION_RE.test(prompt);
  const isPersonal = PERSONAL_RE.test(prompt);
  const isComplexCoding = COMPLEX_CODING_RE.test(prompt) || (prompt.length > 260 && !isAutomation);
  const isSimpleCoding = SIMPLE_CODING_RE.test(prompt);
  const isWebResearch =
    WEB_RESEARCH_RE.test(prompt) && !isAutomation && !isComplexCoding && !isSimpleCoding;

  if (ctx.requestedEngine === "opencode") {
    if (!ctx.openCodeAvailable) {
      return {
        requested: "opencode",
        engine: "alhacker",
        channel: "alhacker-mcp",
        reason: "Smart Agent engine unavailable; falling back to ALHACKER Harness.",
        uncertain: true,
        requiresWritableWorkspace: true,
      };
    }
    if (isLocalComputerQuery || isWebResearch) {
      return {
        requested: "opencode",
        engine: "alhacker",
        channel: "alhacker-local",
        harnessProfile: "personal",
        harnessMode: isWebResearch ? "build" : "plan",
        reason:
          "Smart Agent is reserved for coding work; this general task was routed to the local ALHACKER runtime with browser/MCP access.",
        uncertain: true,
        requiresWritableWorkspace: false,
      };
    }
    return {
      requested: "opencode",
      engine: "opencode",
      channel: "opencode",
      reason: "User explicitly selected the Smart Agent coding specialist.",
      uncertain: false,
      requiresWritableWorkspace: true,
    };
  }

  if (ctx.requestedEngine === "alhacker") {
    if (isLocalComputerQuery || isWebResearch) {
      return {
        requested: "alhacker",
        engine: "alhacker",
        channel: "alhacker-local",
        harnessProfile: "personal",
        harnessMode: isWebResearch ? "build" : "plan",
        reason: isWebResearch
          ? "Browser/web research routed to the local ALHACKER Personal runtime with Playwright/MCP access."
          : "ALHACKER local runtime selected for host inspection.",
        uncertain: false,
        requiresWritableWorkspace: false,
      };
    }
    return {
      requested: "alhacker",
      engine: "alhacker",
      channel: "alhacker-mcp",
      reason: "User selected ALHACKER native harness (persistent daemon MCP).",
      uncertain: false,
      requiresWritableWorkspace: false,
    };
  }

  // Deterministic Auto routing policy (no LLM call required)
  if (isAutomation) {
    return {
      requested: "auto",
      engine: "alhacker",
      channel: "alhacker-mcp",
      reason: "Scheduled and persistent automations run exclusively on ALHACKER Harness daemon.",
      uncertain: false,
      requiresWritableWorkspace: false,
    };
  }

  if (isLocalComputerQuery || isWebResearch) {
    return {
      requested: "auto",
      engine: "alhacker",
      channel: "alhacker-local",
      harnessProfile: "personal",
      harnessMode: isWebResearch ? "build" : "plan",
      reason: isWebResearch
        ? "Web/browser research routed to the local ALHACKER Personal runtime with browser/MCP access."
        : "Host inspection routed to the local ALHACKER runtime.",
      uncertain: false,
      requiresWritableWorkspace: false,
    };
  }

  if (isPersonal) {
    return {
      requested: "auto",
      engine: "alhacker",
      channel: "alhacker-mcp",
      reason: "Personal file operations, documents, and memory tasks routed to ALHACKER Harness.",
      uncertain: false,
      requiresWritableWorkspace: false,
    };
  }

  if (isComplexCoding) {
    if (ctx.openCodeAvailable && ctx.hasDelegationWorkspace) {
      return {
        requested: "auto",
        engine: "opencode",
        channel: "opencode",
        reason: "Multi-file build / complex application task routed to the Smart Agent coding specialist.",
        uncertain: false,
        requiresWritableWorkspace: true,
      };
    }
    return {
      requested: "auto",
      engine: "alhacker",
      channel: "alhacker-mcp",
      reason: ctx.openCodeAvailable
        ? "Complex coding task detected, but no isolated delegation workspace selected; routing to ALHACKER Harness."
        : "Smart Agent specialist unavailable; routing coding task to ALHACKER Harness.",
      uncertain: true,
      requiresWritableWorkspace: true,
    };
  }

  if (isSimpleCoding) {
    return {
      requested: "auto",
      engine: "alhacker",
      channel: "alhacker-mcp",
      reason: "Single-turn analysis or targeted bug fix routed to ALHACKER native Coding agent.",
      uncertain: false,
      requiresWritableWorkspace: false,
    };
  }

  return {
    requested: "auto",
    engine: "alhacker",
    channel: "alhacker-local",
    harnessProfile: "personal",
    harnessMode: "build",
    reason:
      "General task routed to the local ALHACKER Personal runtime; no coding specialist or daemon project is required.",
    uncertain: false,
    requiresWritableWorkspace: false,
  };
}
