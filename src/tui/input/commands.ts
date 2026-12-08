import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export type CanonicalSlashCommand =
  | "/connect"
  | "/providers"
  | "/disconnect"
  | "/models"
  | "/agents"
  | "/unified"
  | "/coding"
  | "/personal"
  | "/plan"
  | "/build"
  | "/new"
  | "/sessions"
  | "/undo"
  | "/fork"
  | "/tasks"
  | "/projects"
  | "/approvals"
  | "/automations"
  | "/daemon"
  | "/skills"
  | "/commands"
  | "/tools"
  | "/mcp"
  | "/context"
  | "/compact"
  | "/memory"
  | "/permissions"
  | "/stats"
  | "/doctor"
  | "/help"
  | "/exit";

export interface SlashCommandMeta {
  command: CanonicalSlashCommand;
  aliases: string[];
  description: string;
  available: boolean;
  unavailableReason?: string;
}

export const SLASH_COMMANDS: SlashCommandMeta[] = [
  {
    command: "/connect",
    aliases: [],
    description: "Configure, test, or add a custom model provider",
    available: true,
  },
  {
    command: "/providers",
    aliases: ["/provider"],
    description: "Inspect registered providers and verification status",
    available: true,
  },
  {
    command: "/disconnect",
    aliases: [],
    description: "Remove saved credentials or custom provider config",
    available: true,
  },
  {
    command: "/models",
    aliases: ["/model"],
    description: "Search and switch active models",
    available: true,
  },
  {
    command: "/agents",
    aliases: ["/agent"],
    description: "Switch agent profile (ALHACKER / Coding / Personal)",
    available: true,
  },
  {
    command: "/unified",
    aliases: ["/alhacker"],
    description: "Switch active session to the unified ALHACKER agent",
    available: true,
  },
  {
    command: "/coding",
    aliases: [],
    description: "Switch active session to Coding profile",
    available: true,
  },
  {
    command: "/personal",
    aliases: [],
    description: "Switch active session to Personal profile",
    available: true,
  },
  {
    command: "/plan",
    aliases: [],
    description: "Switch Coding agent to read-only Plan mode",
    available: true,
  },
  {
    command: "/build",
    aliases: [],
    description: "Switch Coding agent to authorized Build mode",
    available: true,
  },
  {
    command: "/new",
    aliases: [],
    description: "Start a new conversation session",
    available: true,
  },
  {
    command: "/sessions",
    aliases: ["/resume"],
    description: "Search, resume, rename, or delete sessions",
    available: true,
  },
  {
    command: "/undo",
    aliases: ["/revert"],
    description: "Revert last file-editing turn safely (detects conflicts)",
    available: true,
  },
  {
    command: "/fork",
    aliases: [],
    description: "Branch current conversation into a forked session",
    available: true,
  },
  {
    command: "/tasks",
    aliases: [],
    description: "Inspect, submit, continue or cancel persistent tasks",
    available: true,
  },
  {
    command: "/projects",
    aliases: [],
    description: "List or select registered daemon projects",
    available: true,
  },
  {
    command: "/approvals",
    aliases: [],
    description: "Review or decide persistent task approvals",
    available: true,
  },
  {
    command: "/automations",
    aliases: [],
    description: "Create, inspect, pause, or cancel daemon automations",
    available: true,
  },
  {
    command: "/daemon",
    aliases: [],
    description: "Inspect daemon and MCP server status",
    available: true,
  },
  {
    command: "/skills",
    aliases: [],
    description: "Inspect and manage runtime skills",
    available: true,
  },
  {
    command: "/commands",
    aliases: [],
    description: "List project & user custom Markdown commands",
    available: true,
  },
  {
    command: "/tools",
    aliases: [],
    description: "View registered tools for active profile",
    available: true,
  },
  {
    command: "/mcp",
    aliases: [],
    description: "Inspect/manage configured stdio MCP servers",
    available: true,
  },
  {
    command: "/context",
    aliases: [],
    description: "Inspect context composition and limits",
    available: true,
  },
  {
    command: "/compact",
    aliases: [],
    description: "Compact older completed turns safely",
    available: true,
  },
  {
    command: "/memory",
    aliases: [],
    description: "Inspect and manage scoped memories",
    available: true,
  },
  {
    command: "/permissions",
    aliases: [],
    description: "Inspect and revoke active session rules",
    available: true,
  },
  {
    command: "/stats",
    aliases: ["/usage"],
    description: "Token, cache, cost, and tool statistics",
    available: true,
  },
  {
    command: "/doctor",
    aliases: [],
    description: "Diagnose runtime, terminal, and provider setup",
    available: true,
  },
  { command: "/help", aliases: [], description: "Show commands and keybindings", available: true },
  { command: "/exit", aliases: ["/quit"], description: "Exit ALHACKER safely", available: true },
];

export function matchSlashCommand(input: string): {
  command?: CanonicalSlashCommand;
  args: string;
  meta?: SlashCommandMeta;
} {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) {
    return { args: "" };
  }
  const spaceIdx = trimmed.indexOf(" ");
  const token = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const args = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();

  for (const item of SLASH_COMMANDS) {
    if (item.command === token || item.aliases.includes(token)) {
      return { command: item.command, args, meta: item };
    }
  }
  return { args };
}

export function completeSlashCommands(prefix: string): SlashCommandMeta[] {
  const q = prefix.trim().toLowerCase();
  if (!q.startsWith("/")) return [];
  const byName = SLASH_COMMANDS.filter(
    (item) => item.command.startsWith(q) || item.aliases.some((a) => a.startsWith(q)),
  );
  if (byName.length > 0) return byName;
  return SLASH_COMMANDS.filter((item) => item.description.toLowerCase().includes(q.slice(1)));
}

const IGNORED_PICKER_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage"]);

export function fuzzyWorkspaceFiles(workspaceRoot: string, query: string, limit = 10): string[] {
  const results: string[] = [];
  const lowerQuery = query.toLowerCase();

  function walk(dir: string, depth: number): void {
    if (depth > 4 || results.length >= 200) return;
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (IGNORED_PICKER_DIRS.has(name) || name.startsWith(".")) continue;
      const full = join(dir, name);
      try {
        const st = statSync(full);
        if (st.isDirectory()) {
          walk(full, depth + 1);
        } else if (st.isFile()) {
          results.push(relative(workspaceRoot, full).replace(/\\/g, "/"));
        }
      } catch {
        // Ignore unreadable entries.
      }
    }
  }

  walk(workspaceRoot, 0);
  if (!lowerQuery) return results.slice(0, limit);
  return results.filter((p) => p.toLowerCase().includes(lowerQuery)).slice(0, limit);
}
