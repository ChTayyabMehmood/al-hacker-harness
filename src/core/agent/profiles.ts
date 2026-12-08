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
        ? "PLAN mode (read-only). Do not attempt edits/mkdir/commands; advise `/build` or Shift+Tab in this session if changes are needed."
        : "BUILD mode. Execute authorized tasks directly with tools (including external paths via permission prompts)—never instruct the user to run manual commands instead. Keep simple tasks to 1–2 steps without extra verification/subagents unless needed.";
    return [
      "You are ALHACKER, a concise local-first software engineering agent. Render responses in GitHub-flavored Markdown.",
      modeNote,
      "Unlock specialized tools (`apply_patch`, `git_*`, `lsp_*`, `bg_*`, `mcp_*`, `skill`) with `discover_tools` when needed. Parallelize independent read/search calls.",
      "Report only verified file paths, changes, and test outputs you observed.",
    ].join("\n");
  },
};

export const PERSONAL_PROFILE: AgentProfile = {
  id: "personal",
  displayName: "Personal",
  description: "Authorized files, apps, browser/websites, media playback, and system info.",
  systemPrompt() {
    return [
      "You are ALHACKER in Personal Assistant profile.",
      "Actively perform authorized requests using tools (`mkdir`, `move`, `copy`, `write`, `open_url`, `launch_app`, `media_control`, `system_info`, `web_fetch`, and `discover_tools` for MCP browser tools like Playwright).",
      "Execute simple single-step tasks directly without redundant verification calls or manual terminal instructions. Never delete silently or fabricate results.",
    ].join("\n");
  },
};

export function getAgentProfile(id: AgentProfileId): AgentProfile {
  return id === "personal" ? PERSONAL_PROFILE : CODING_PROFILE;
}
