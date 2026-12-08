import { readFileSync } from "node:fs";
import type { Command } from "commander";
import { callDaemon } from "../../service/client.ts";
import type { LocalRequest } from "../../service/protocol.ts";

type Invoke = Extract<LocalRequest, { action: "tool" }>;
type Options = { client?: string; project?: string };

function json(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

async function invoke(name: Invoke["name"], input: unknown, opts?: Options) {
  const result = await callDaemon({ action: "tool", name, input, asClient: opts?.client });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

export function registerAutomationCommands(program: Command): void {
  const automation = program.command("automations").description("Manage persistent automations");
  automation
    .command("create <request>")
    .option("--project <id>")
    .option("--timezone <zone>", "IANA timezone", "UTC")
    .action(async (request, opts) =>
      invoke("automation_create", {
        natural: { request, project: opts.project, timezone: opts.timezone },
      }),
    );
  automation
    .command("add <definition.json>")
    .action(async (path) => invoke("automation_create", { definition: json(path) }));
  automation
    .command("list")
    .option("--client <id>")
    .action(async (opts) => invoke("automation_manage", { action: "list" }, opts));
  for (const action of ["show", "pause", "resume", "cancel", "history"]) {
    automation
      .command(`${action} <automationId>`)
      .option("--client <id>")
      .action(async (automationId, opts) =>
        invoke("automation_manage", { action, automationId }, opts),
      );
  }
  automation
    .command("edit <automationId> <patch.json>")
    .option("--client <id>")
    .action(async (automationId, file, opts) =>
      invoke("automation_manage", { action: "edit", automationId, patch: json(file) }, opts),
    );
  automation
    .command("notifications")
    .option("--read", "Mark returned notifications read")
    .option("--client <id>")
    .action(async (opts) =>
      invoke("automation_manage", { action: "notifications", markRead: opts.read }, opts),
    );
  automation
    .command("emit <event> <eventKey>")
    .option("--project <id>")
    .option("--client <id>")
    .action(async (event, eventKey, opts) =>
      invoke("automation_emit", { event, eventKey, project: opts.project }, opts),
    );
  const workflow = automation.command("workflow").description("Manage reusable instructions");
  workflow
    .command("save <id> <steps.json>")
    .option("--project <id>")
    .action(async (id, file, opts) =>
      invoke(
        "automation_workflow",
        { action: "save", id, project: opts.project, steps: json(file) },
        opts,
      ),
    );
  workflow
    .command("list")
    .option("--project <id>")
    .action(async (opts) =>
      invoke("automation_workflow", { action: "list", project: opts.project }, opts),
    );
}
