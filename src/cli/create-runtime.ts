import { createHash } from "node:crypto";
import { basename, resolve } from "node:path";
import type { AgentProfileId, CodingMode } from "../config/schema.ts";
import { HarnessRuntime, type HarnessRuntimeOptions } from "../core/runtime.ts";
import type { AutomationGateway } from "../core/tools/builtin/automation-tools.ts";
import { HarnessError } from "../shared/errors.ts";
import { callDaemon } from "../service/client.ts";

function projectIdFor(workspaceRoot: string, profile: AgentProfileId, mode: CodingMode): string {
  const root = resolve(workspaceRoot);
  const slug = basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .slice(0, 36);
  const hash = createHash("sha256").update(root).digest("hex").slice(0, 8);
  return `local-${slug || "workspace"}-${hash}-${profile}-${mode}`;
}

/**
 * Local CLI/TUI automation gateway. Automations execute in the persistent
 * daemon, so the unified agent's automation tools call the existing local
 * control socket rather than duplicating a scheduler.
 */
export function createDaemonAutomationGateway(workspaceRoot: string): AutomationGateway {
  const root = resolve(workspaceRoot);
  const ensured = new Map<string, string>();

  const ensureProject = async (profile: AgentProfileId, mode: CodingMode) => {
    const projectId = projectIdFor(root, profile, mode);
    if (ensured.has(projectId)) return ensured.get(projectId) as string;
    let actualId = projectId;
    try {
      const result = await callDaemon({
        action: "ensure_project",
        project: {
          id: projectId,
          name: basename(root),
          path: root,
          profile,
          mode,
          aliases: [],
        },
      });
      if (typeof result.id === "string" && result.id.length > 0) actualId = result.id;
    } catch (error) {
      if (!(error instanceof HarnessError) || !/already exists|duplicate/i.test(error.message)) {
        throw error;
      }
    }
    ensured.set(projectId, actualId);
    return actualId;
  };

  return {
    async invoke(name, input) {
      let payload = input;
      if (name === "automation_create") {
        const projectId = await ensureProject("unified", "build");
        payload = { ...input };
        if (payload.definition && typeof payload.definition === "object") {
          const definition = payload.definition as Record<string, unknown>;
          // The local agent always targets the active workspace; never let a
          // model-visible project list redirect an automation elsewhere.
          payload.definition = { ...definition, project: projectId };
        } else if (payload.natural && typeof payload.natural === "object") {
          const natural = payload.natural as Record<string, unknown>;
          payload.natural = { ...natural, project: projectId };
        }
      } else if (name === "submit_task") {
        const projectId = await ensureProject("unified", "build");
        payload = { ...input, project: projectId };
      }
      return callDaemon({ action: "tool", name, input: payload });
    },
    async ensureWorkspaceProject(profile, mode) {
      return ensureProject(profile, mode);
    },
  };
}

export function createLocalCliRuntime(options: HarnessRuntimeOptions = {}): HarnessRuntime {
  const workspaceRoot = resolve(options.workspaceRoot ?? process.cwd());
  return new HarnessRuntime({
    ...options,
    workspaceRoot,
    automationGateway: options.automationGateway ?? createDaemonAutomationGateway(workspaceRoot),
  });
}
