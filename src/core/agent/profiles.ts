import type { AgentProfileId, CodingMode } from "../../config/schema.ts";
import {
  buildCodingSystemPrompt,
  buildPersonalSystemPrompt,
  buildUnifiedSystemPrompt,
} from "./system-prompt.ts";

export interface AgentProfile {
  id: AgentProfileId;
  displayName: string;
  description: string;
  systemPrompt(mode: CodingMode): string;
}

/**
 * The default interactive agent. It is a genuine superset of the specialised
 * Coding and Personal profiles: the runtime exposes every authorized tool
 * category to it, while permissions still gate risky operations.
 */
export const UNIFIED_PROFILE: AgentProfile = {
  id: "unified",
  displayName: "ALHACKER",
  description:
    "Unified execution agent: coding, terminal, files, apps, browser, media, web, documents, memory, schedules, automation, MCP, skills, subagents and Smart Agent delegation.",
  systemPrompt(mode) {
    return buildUnifiedSystemPrompt(mode);
  },
};

export const CODING_PROFILE: AgentProfile = {
  id: "coding",
  displayName: "Coding",
  description: "Software development, repository inspection, edits, builds, tests, and Git.",
  systemPrompt(mode) {
    return buildCodingSystemPrompt(mode);
  },
};

export const PERSONAL_PROFILE: AgentProfile = {
  id: "personal",
  displayName: "Personal",
  description: "Authorized files, apps, browser/websites, media playback, and system info.",
  systemPrompt() {
    return buildPersonalSystemPrompt();
  },
};

export const AGENT_PROFILES: AgentProfile[] = [UNIFIED_PROFILE, CODING_PROFILE, PERSONAL_PROFILE];

export function getAgentProfile(id: AgentProfileId): AgentProfile {
  if (id === "unified") return UNIFIED_PROFILE;
  if (id === "personal") return PERSONAL_PROFILE;
  return CODING_PROFILE;
}

export function listAgentProfiles(): Array<
  Pick<AgentProfile, "id" | "displayName" | "description">
> {
  return AGENT_PROFILES.map(({ id, displayName, description }) => ({
    id,
    displayName,
    description,
  }));
}
