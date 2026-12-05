import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { AgentProfileId } from "../../config/schema.ts";
import { HarnessError } from "../../shared/errors.ts";

export type SkillStatus = "available" | "active" | "disabled" | "invalid";

export interface SkillEntry {
  id: string;
  name: string;
  description: string;
  sourceRoot: string;
  skillDir: string;
  skillFile: string;
  trusted: boolean;
  status: SkillStatus;
  profiles?: AgentProfileId[];
  error?: string;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

function parseSimpleYamlFrontmatter(yamlText: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of yamlText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    let value = line.slice(colonIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export class SkillEngine {
  private readonly skills = new Map<string, SkillEntry>();
  private readonly activeBySession = new Map<string, Set<string>>();
  private readonly disabledIds = new Set<string>();
  private readonly roots: Array<{ path: string; trusted: boolean }>;

  constructor(options?: { roots?: Array<{ path: string; trusted: boolean }> }) {
    this.roots = options?.roots ?? [];
    this.reload();
  }

  reload(): void {
    this.skills.clear();
    for (const root of this.roots) {
      if (!existsSync(root.path)) continue;
      let entries: string[] = [];
      try {
        entries = readdirSync(root.path).sort();
      } catch {
        continue;
      }

      for (const dirName of entries) {
        const skillDir = resolve(root.path, dirName);
        try {
          if (!statSync(skillDir).isDirectory()) continue;
        } catch {
          continue;
        }
        const skillFile = join(skillDir, "SKILL.md");
        if (!existsSync(skillFile)) continue;

        const id = dirName;
        if (this.skills.has(id)) {
          // Earlier root takes precedence; skip duplicates deterministically.
          continue;
        }

        try {
          const raw = readFileSync(skillFile, "utf8");
          const match = FRONTMATTER_RE.exec(raw);
          if (!match) {
            this.skills.set(id, {
              id,
              name: id,
              description: "Invalid skill frontmatter",
              sourceRoot: root.path,
              skillDir,
              skillFile,
              trusted: root.trusted,
              status: "invalid",
              error: "Missing YAML frontmatter",
            });
            continue;
          }
          const fm = parseSimpleYamlFrontmatter(match[1] ?? "");
          const name = fm.name || id;
          const description = fm.description || "";
          if (!description) {
            this.skills.set(id, {
              id,
              name,
              description: "Missing description",
              sourceRoot: root.path,
              skillDir,
              skillFile,
              trusted: root.trusted,
              status: "invalid",
              error: "Missing description in frontmatter",
            });
            continue;
          }
          const profilesRaw = fm.profiles;
          const profiles = profilesRaw
            ? profilesRaw
                .split(",")
                .map((p) => p.trim())
                .filter((p): p is AgentProfileId => p === "coding" || p === "personal")
            : undefined;

          this.skills.set(id, {
            id,
            name,
            description,
            sourceRoot: root.path,
            skillDir,
            skillFile,
            trusted: root.trusted,
            status: this.disabledIds.has(id) ? "disabled" : "available",
            profiles: profiles && profiles.length > 0 ? profiles : undefined,
          });
        } catch (err) {
          this.skills.set(id, {
            id,
            name: id,
            description: "Unreadable skill",
            sourceRoot: root.path,
            skillDir,
            skillFile,
            trusted: root.trusted,
            status: "invalid",
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }

  list(sessionId?: string, profile?: AgentProfileId): SkillEntry[] {
    const active = sessionId ? this.activeBySession.get(sessionId) : undefined;
    return [...this.skills.values()]
      .filter((s) => !profile || !s.profiles || s.profiles.includes(profile))
      .map((s) => ({
        ...s,
        status:
          s.status === "invalid"
            ? "invalid"
            : this.disabledIds.has(s.id)
              ? "disabled"
              : active?.has(s.id)
                ? "active"
                : "available",
      }));
  }

  get(skillId: string): SkillEntry | undefined {
    return this.skills.get(skillId);
  }

  setEnabled(skillId: string, enabled: boolean): boolean {
    if (!this.skills.has(skillId)) return false;
    if (enabled) {
      this.disabledIds.delete(skillId);
    } else {
      this.disabledIds.add(skillId);
    }
    return true;
  }

  activate(
    sessionId: string,
    skillId: string,
  ): { entry: SkillEntry; body: string; references: string[] } {
    const entry = this.skills.get(skillId);
    if (!entry) {
      throw new HarnessError("NOT_FOUND", `Skill "${skillId}" not found`);
    }
    if (entry.status === "invalid") {
      throw new HarnessError("VALIDATION_ERROR", `Skill "${skillId}" is invalid: ${entry.error}`);
    }
    if (this.disabledIds.has(skillId)) {
      throw new HarnessError("PERMISSION_DENIED", `Skill "${skillId}" is disabled`);
    }

    let set = this.activeBySession.get(sessionId);
    if (!set) {
      set = new Set<string>();
      this.activeBySession.set(sessionId, set);
    }
    set.add(skillId);

    const raw = readFileSync(entry.skillFile, "utf8");
    const match = FRONTMATTER_RE.exec(raw);
    const body = (match?.[2] ?? raw).trim();
    const refsDir = join(entry.skillDir, "references");
    const references: string[] = [];
    if (existsSync(refsDir)) {
      try {
        for (const f of readdirSync(refsDir).sort()) {
          references.push(`references/${f}`);
        }
      } catch {
        // Ignore unreadable refs.
      }
    }
    return { entry: { ...entry, status: "active" }, body, references };
  }

  readReference(skillId: string, relRefPath: string): string {
    const entry = this.skills.get(skillId);
    if (!entry) {
      throw new HarnessError("NOT_FOUND", `Skill "${skillId}" not found`);
    }
    if (this.disabledIds.has(skillId)) {
      throw new HarnessError("PERMISSION_DENIED", `Skill "${skillId}" is disabled`);
    }

    const realSkillDir = realpathSync(entry.skillDir);
    const candidate = resolve(realSkillDir, relRefPath);
    if (!existsSync(candidate)) {
      throw new HarnessError(
        "NOT_FOUND",
        `Reference "${relRefPath}" not found in skill "${skillId}"`,
      );
    }
    const realTarget = realpathSync(candidate);
    const rel = relative(realSkillDir, realTarget);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
      throw new HarnessError(
        "PERMISSION_DENIED",
        `Skill reference path escapes skill directory: ${relRefPath}`,
      );
    }
    if (!statSync(realTarget).isFile()) {
      throw new HarnessError("VALIDATION_ERROR", `Reference path is not a file: ${relRefPath}`);
    }
    return readFileSync(realTarget, "utf8");
  }

  formatMetadataSummary(profile?: AgentProfileId): string {
    const enabled = this.list(undefined, profile).filter(
      (s) => s.status !== "disabled" && s.status !== "invalid",
    );
    if (enabled.length === 0) return "";
    const lines = enabled.map((s) => `- ${s.id}: ${s.description}`);
    return `Available skills (call \`skill\` tool to activate):\n${lines.join("\n")}`;
  }
}
