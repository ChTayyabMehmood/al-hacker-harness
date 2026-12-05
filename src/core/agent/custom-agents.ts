import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type { CustomAgentProfileConfig } from "../../config/schema.ts";

export interface ResolvedCustomAgent {
  id: string;
  displayName: string;
  description: string;
  instructions: string;
  readOnly: boolean;
  allowedTools?: string[];
  skills: string[];
  maxSteps?: number;
  preferredProvider?: string;
  preferredModel?: string;
  reasoning?: boolean;
  source: "config" | "project" | "user";
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const SAFE_AGENT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,48}$/;

function parseSimpleFrontmatter(yamlText: string): Record<string, string> {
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

export function discoverCustomAgents(
  configCustomAgents: Record<string, CustomAgentProfileConfig>,
  workspaceRoot: string,
  userDataDir: string,
): Map<string, ResolvedCustomAgent> {
  const agents = new Map<string, ResolvedCustomAgent>();

  for (const [id, cfg] of Object.entries(configCustomAgents)) {
    const cleanId = id.trim().toLowerCase();
    if (!SAFE_AGENT_ID_RE.test(cleanId)) continue;
    agents.set(cleanId, {
      id: cleanId,
      displayName: cfg.displayName ?? cleanId,
      description: cfg.description,
      instructions: cfg.instructions,
      readOnly: cfg.readOnly,
      allowedTools: cfg.allowedTools,
      skills: cfg.skills,
      maxSteps: cfg.maxSteps,
      preferredProvider: cfg.preferredProvider,
      preferredModel: cfg.preferredModel,
      reasoning: cfg.reasoning,
      source: "config",
    });
  }

  const roots: Array<{ dir: string; source: "project" | "user" }> = [
    { dir: join(workspaceRoot, ".alhacker", "agents"), source: "project" },
    { dir: join(userDataDir, "agents"), source: "user" },
  ];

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
      const id = basename(entry, extname(entry)).toLowerCase();
      if (!SAFE_AGENT_ID_RE.test(id) || agents.has(id)) continue;

      const filePath = join(root.dir, entry);
      try {
        if (!statSync(filePath).isFile()) continue;
        const raw = readFileSync(filePath, "utf8");
        const match = FRONTMATTER_RE.exec(raw);
        if (!match) continue;
        const fm = parseSimpleFrontmatter(match[1] ?? "");
        const instructions = (match[2] ?? "").trim();
        if (!instructions) continue;

        const allowedTools = fm.allowedTools
          ? fm.allowedTools
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean)
          : undefined;
        const maxStepsRaw = fm.maxSteps ? Number(fm.maxSteps) : undefined;
        agents.set(id, {
          id,
          displayName: fm.displayName || id,
          description: fm.description || `Custom markdown agent (${root.source})`,
          instructions,
          // Project markdown agents default to read-only unless explicitly opted out via readOnly: false.
          readOnly: fm.readOnly !== "false",
          allowedTools,
          skills: fm.skills
            ? fm.skills
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean)
            : [],
          maxSteps:
            maxStepsRaw !== undefined && Number.isFinite(maxStepsRaw) && maxStepsRaw >= 1
              ? Math.min(30, Math.floor(maxStepsRaw))
              : undefined,
          preferredProvider: fm.preferredProvider,
          preferredModel: fm.preferredModel,
          source: root.source,
        });
      } catch {
        // Ignore invalid markdown agent file.
      }
    }
  }

  return agents;
}
