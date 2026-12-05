import { z } from "zod";
import type { SkillEngine } from "../../skills/engine.ts";
import type { ToolDefinition } from "../types.ts";

const SkillInputSchema = z.object({
  action: z.enum(["list", "activate", "read_reference", "read_script"]),
  skillId: z.string().min(1).optional(),
  referencePath: z.string().min(1).optional(),
});

export function createSkillTool(
  engine: SkillEngine,
): ToolDefinition<z.infer<typeof SkillInputSchema>> {
  return {
    name: "skill",
    verb: "Skill",
    description:
      "List available skills, activate a skill to load its SKILL.md instructions, or read a reference file inside that skill.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: SkillInputSchema,
    describeTarget(input) {
      return input.skillId ? `${input.action} ${input.skillId}` : input.action;
    },
    async execute(input, ctx) {
      if (input.action === "list") {
        const skills = engine.list(ctx.sessionId, ctx.profile);
        return {
          summary: `${skills.length} skill(s)`,
          outputText:
            skills.map((s) => `[${s.status}] ${s.id}: ${s.description}`).join("\n") ||
            "No skills available.",
        };
      }

      if (!input.skillId) {
        return {
          summary: "missing skillId",
          outputText: "Error: skillId is required for activate and read_reference",
          exitCode: 1,
        };
      }

      if (input.action === "activate") {
        const res = engine.activate(ctx.sessionId, input.skillId);
        const refNote =
          res.references.length > 0
            ? `\n\nReferences available:\n${res.references.join("\n")}`
            : "";
        const scriptNote =
          res.scripts.length > 0
            ? `\n\nScripts available (read-only inspection only unless approved):\n${res.scripts.join("\n")}`
            : "";
        const secNote = res.securityNote ? `\n\nSecurity notice: ${res.securityNote}` : "";
        return {
          summary: `activated ${res.entry.id}`,
          outputText: `# Skill: ${res.entry.name}\n\n${res.body}${refNote}${scriptNote}${secNote}`,
        };
      }

      if (!input.referencePath) {
        return {
          summary: "missing referencePath",
          outputText: `Error: referencePath is required for ${input.action}`,
          exitCode: 1,
        };
      }

      const content =
        input.action === "read_script"
          ? engine.readScript(input.skillId, input.referencePath)
          : engine.readReference(input.skillId, input.referencePath);
      return {
        summary: `read ${input.skillId}/${input.referencePath}`,
        outputText: content,
      };
    },
  };
}
