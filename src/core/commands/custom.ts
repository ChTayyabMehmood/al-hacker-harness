import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type { AgentProfileId, CodingMode } from "../../config/schema.ts";

export interface CustomCommandSpec {
  name: string;
  description: string;
  template: string;
  source: "project" | "user";
  filePath: string;
  agent?: AgentProfileId | string;
  mode?: CodingMode;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const SAFE_COMMAND_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,48}$/;

function parseCommandFrontmatter(yamlText: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of yamlText.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function discoverCustomCommands(
  workspaceRoot: string,
  userDataDir: string,
): CustomCommandSpec[] {
  const roots: Array<{ dir: string; source: "project" | "user" }> = [
    { dir: join(workspaceRoot, ".alhacker", "commands"), source: "project" },
    { dir: join(userDataDir, "commands"), source: "user" },
  ];

  const found = new Map<string, CustomCommandSpec>();

  for (const root of roots) {
    if (!existsSync(root.dir)) continue;
    let files: string[] = [];
    try {
      files = readdirSync(root.dir).sort();
    } catch {
      continue;
    }

    for (const entry of files) {
      if (extname(entry).toLowerCase() !== ".md") continue;
      const name = basename(entry, extname(entry)).toLowerCase();
      if (!SAFE_COMMAND_NAME_RE.test(name)) continue;
      if (found.has(name)) continue; // Project overrides user with same name.

      const filePath = join(root.dir, entry);
      try {
        if (!statSync(filePath).isFile()) continue;
        const raw = readFileSync(filePath, "utf8");
        const match = FRONTMATTER_RE.exec(raw);
        const fm = match ? parseCommandFrontmatter(match[1] ?? "") : {};
        const body = (match ? (match[2] ?? "") : raw).trim();
        if (!body) continue;

        const mode = fm.mode === "plan" || fm.mode === "build" ? fm.mode : undefined;
        found.set(name, {
          name,
          description: fm.description || `Custom command (${root.source})`,
          template: body,
          source: root.source,
          filePath,
          agent: fm.agent,
          mode,
        });
      } catch {
        // Ignore unreadable custom command markdown file.
      }
    }
  }

  return [...found.values()];
}

export function expandCustomCommand(command: CustomCommandSpec, args: string): string {
  const trimmedArgs = args.trim();
  const hasPlaceholder =
    command.template.includes("$ARGUMENTS") || command.template.includes("{{args}}");
  let expanded = command.template
    .replaceAll("$ARGUMENTS", trimmedArgs)
    .replaceAll("{{args}}", trimmedArgs);

  if (!hasPlaceholder && trimmedArgs.length > 0) {
    expanded = `${expanded}\n\nArguments:\n${trimmedArgs}`;
  }
  return expanded;
}
