import type { AgentProfileId, CodingMode } from "../../config/schema.ts";
import { buildCodingSystemPrompt } from "./system-prompt.ts";

export interface AgentProfile {
  id: AgentProfileId;
  displayName: string;
  description: string;
  systemPrompt(mode: CodingMode): string;
}

export const CODING_PROFILE: AgentProfile = {
  id: "coding",
  displayName: "Coding",
  description: "Software development, repository inspection, edits, builds, tests, and Git.",
  systemPrompt(mode) {
    return buildCodingSystemPrompt(mode);
  },
};

export const AGENT_PROFILES: AgentProfile[] = [CODING_PROFILE];

// Legacy persisted profile values resolve to the native coding profile.
export function getAgentProfile(_id: AgentProfileId): AgentProfile {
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
