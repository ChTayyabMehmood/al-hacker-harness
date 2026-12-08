import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import type { AgentProfileId, CodingMode } from "../../config/schema.ts";
import type { HarnessDatabase } from "../../infrastructure/database/sqlite.ts";
import { sanitizeTerminalText } from "../../shared/sanitize.ts";
import { getAgentProfile } from "../agent/profiles.ts";
import type { MemoryManager } from "../memory/manager.ts";
import type { SkillEngine } from "../skills/engine.ts";
import { estimateTokenCount } from "../telemetry/usage.ts";

const MAX_AGENTS_MD_CHARS = 4000;

export interface SystemContextBuildResult {
  text: string;
  agentsMdTokens: number;
  skillsTokens: number;
  memoryTokens: number;
}

export interface DiscoveredAgentsDoc {
  path: string;
  relPath: string;
  content: string;
}

export function discoverAgentsMd(workspaceRoot: string): DiscoveredAgentsDoc[] {
  const root = resolve(workspaceRoot);
  const candidates: string[] = [];

  // Walk upward from workspaceRoot up to 4 levels (stopping at git root if encountered).
  let cursor = root;
  const upward: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    upward.unshift(cursor);
    if (existsSync(join(cursor, ".git"))) break;
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  for (const dir of upward) {
    const file = join(dir, "AGENTS.md");
    if (existsSync(file)) {
      candidates.push(file);
    }
  }

  const docs: DiscoveredAgentsDoc[] = [];
  for (const filePath of candidates) {
    try {
      const st = statSync(filePath);
      if (!st.isFile()) continue;
      const raw = readFileSync(filePath, "utf8");
      const trimmed = sanitizeTerminalText(raw).slice(0, MAX_AGENTS_MD_CHARS);
      docs.push({
        path: filePath,
        relPath: relative(root, filePath) || "AGENTS.md",
        content: trimmed,
      });
    } catch {
      // Ignore unreadable AGENTS.md.
    }
  }
  return docs;
}

export interface ContextInspection {
  sessionId: string;
  profile: AgentProfileId;
  mode: CodingMode;
  workspaceRoot: string;
  systemPromptTokens: number;
  agentsMdFiles: string[];
  agentsMdTokens: number;
  skillsMetadataTokens: number;
  memoryTokens: number;
  summaryTokens: number;
  activeHistoryTokens: number;
  totalEstimatedTokens: number;
  outputReserveTokens: number;
  contextWindowTokens: number | null;
}

export class ContextAssembler {
  constructor(
    private readonly db: HarnessDatabase,
    private readonly skills: SkillEngine,
    private readonly memory: MemoryManager,
  ) {}

  buildSystemContextWithMetrics(params: {
    sessionId: string;
    workspaceRoot: string;
    profile: AgentProfileId;
    mode: CodingMode;
    prompt: string;
    extendedToolsHint?: string;
  }): SystemContextBuildResult {
    const sections: string[] = [];

    // 1. Deterministic workspace header
    sections.push(`Workspace: ${params.workspaceRoot}`);

    // 2. Scoped AGENTS.md (coding/unified profiles; untrusted project guidance, never overrides runtime policy)
    let agentsText = "";
    if (params.profile === "coding" || params.profile === "unified") {
      const docs = discoverAgentsMd(params.workspaceRoot);
      for (const doc of docs) {
        const block = `Project (${doc.relPath}):\n${doc.content}`;
        sections.push(block);
        agentsText += `${block}\n`;
      }
    }

    // 3. Metadata-only skill catalog (deterministic alphabetical order for prefix cache stability)
    const skillMeta = this.skills.formatMetadataSummary(params.profile);
    if (skillMeta) {
      sections.push(skillMeta);
    }

    // 4. Compact progressive extended tool catalog hint (deterministic per session/mode)
    if (params.extendedToolsHint) {
      sections.push(params.extendedToolsHint);
    }

    // 5. Scoped relevant memory (bounded)
    let memoryBlock = "";
    const memories = this.memory.searchForContext({
      profile: params.profile,
      workspaceRoot: params.workspaceRoot,
      query: params.prompt,
      limit: 5,
    });
    if (memories.length > 0) {
      const memLines = memories.map((m) => `- [${m.scope}] ${m.title}: ${m.content}`);
      memoryBlock = `Relevant memory:\n${memLines.join("\n")}`;
      sections.push(memoryBlock);
    }

    return {
      text: sections.join("\n\n"),
      agentsMdTokens: estimateTokenCount(agentsText),
      skillsTokens: estimateTokenCount(skillMeta),
      memoryTokens: estimateTokenCount(memoryBlock),
    };
  }

  buildSystemContext(params: {
    sessionId: string;
    workspaceRoot: string;
    profile: AgentProfileId;
    mode: CodingMode;
    prompt: string;
  }): string {
    return this.buildSystemContextWithMetrics(params).text;
  }

  inspectContext(params: {
    sessionId: string;
    contextWindowTokens: number | null;
    outputReserveTokens: number;
  }): ContextInspection {
    const session = this.db.getSession(params.sessionId);
    if (!session) {
      throw new Error(`Session not found: ${params.sessionId}`);
    }

    const baseSystem = getAgentProfile(session.profile).systemPrompt(session.mode);
    const docs =
      session.profile === "coding" || session.profile === "unified"
        ? discoverAgentsMd(session.workspaceRoot)
        : [];
    const agentsText = docs.map((d) => d.content).join("\n");
    const skillsMeta = this.skills.formatMetadataSummary(session.profile);
    const memories = this.memory.searchForContext({
      profile: session.profile,
      workspaceRoot: session.workspaceRoot,
      limit: 5,
    });
    const memoryText = memories.map((m) => `${m.title}: ${m.content}`).join("\n");
    const summaries = this.db.listContextSummaries(session.id);
    const summaryText = summaries.map((s) => s.summaryText).join("\n");
    const activeMsgs = this.db.getActiveMessages(session.id);
    const activeText = activeMsgs.map((m) => JSON.stringify(m.message.content)).join("\n");

    const systemPromptTokens = estimateTokenCount(baseSystem);
    const agentsMdTokens = estimateTokenCount(agentsText);
    const skillsMetadataTokens = estimateTokenCount(skillsMeta);
    const memoryTokens = estimateTokenCount(memoryText);
    const summaryTokens = estimateTokenCount(summaryText);
    const activeHistoryTokens = estimateTokenCount(activeText);

    return {
      sessionId: session.id,
      profile: session.profile,
      mode: session.mode,
      workspaceRoot: session.workspaceRoot,
      systemPromptTokens,
      agentsMdFiles: docs.map((d) => d.relPath),
      agentsMdTokens,
      skillsMetadataTokens,
      memoryTokens,
      summaryTokens,
      activeHistoryTokens,
      totalEstimatedTokens:
        systemPromptTokens +
        agentsMdTokens +
        skillsMetadataTokens +
        memoryTokens +
        summaryTokens +
        activeHistoryTokens,
      outputReserveTokens: params.outputReserveTokens,
      contextWindowTokens: params.contextWindowTokens,
    };
  }
}
