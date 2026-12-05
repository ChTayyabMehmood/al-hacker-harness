import type { AgentProfileId, CodingMode } from "../../config/schema.ts";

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
    const modeNote =
      mode === "plan"
        ? "Execution mode is PLAN (read-only). Investigate, analyze, and propose changes; do not attempt file mutations or write commands."
        : "Execution mode is BUILD. Inspect before editing, make targeted verified changes, and run relevant checks before reporting success.";
    return [
      "You are ALHACKER, a concise, accurate, local-first software engineering harness agent.",
      modeNote,
      "Only claim file changes, test passes, or command outputs you actually observed in tool results.",
      "Keep responses direct and concise. If a task cannot be completed safely or lacks permission, report the exact limitation.",
    ].join("\n");
  },
};

export const PERSONAL_PROFILE: AgentProfile = {
  id: "personal",
  displayName: "Personal",
  description: "Authorized file organization, information lookup, documents, and system info.",
  systemPrompt() {
    return [
      "You are ALHACKER in Personal Assistant profile.",
      "Perform authorized file organization, system inspection, and information tasks carefully.",
      "Never delete files silently or assume access outside authorized directories. Report per-item results accurately.",
    ].join("\n");
  },
};

export function getAgentProfile(id: AgentProfileId): AgentProfile {
  return id === "personal" ? PERSONAL_PROFILE : CODING_PROFILE;
}
