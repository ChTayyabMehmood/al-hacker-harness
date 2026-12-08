import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Command } from "commander";
import { z } from "zod";
import { callDaemon } from "../../service/client.ts";
import { startDaemon } from "../../service/daemon.ts";
import { servicePaths } from "../../service/lease.ts";
import { createTaskMcp } from "../../service/mcp.ts";
import { projectInput } from "../../service/protocol.ts";
import { HarnessError } from "../../shared/errors.ts";

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function portNumber(value?: string): number | undefined {
  return value === undefined ? undefined : z.coerce.number().int().min(0).max(65535).parse(value);
}

function currentProject() {
  const file = join(servicePaths().directory, "selected-project");
  return existsSync(file) ? readFileSync(file, "utf8").trim() : undefined;
}

export function registerServiceCommands(program: Command, mcp: Command, tasks: Command): void {
  const daemon = program.command("daemon").description("Manage the persistent execution service");
  daemon
    .command("run")
    .option("--port <number>", "Enable loopback Streamable HTTP")
    .option("--schedules", "Queue due schedules for registered projects")
    .action(({ port, schedules }) => {
      const service = startDaemon({ port: portNumber(port), schedules });
      const stop = () => {
        void service.close();
      };
      process.once("SIGTERM", stop);
      process.once("SIGINT", stop);
      print(service.status());
    });
  daemon
    .command("start")
    .option("--port <number>", "Enable loopback Streamable HTTP")
    .option("--schedules", "Queue due schedules for registered projects")
    .action(async ({ port, schedules }) => {
      const parsed = portNumber(port);
      const existing = await callDaemon({ action: "status" }).catch(() => undefined);
      if (existing) return print(existing);
      const { directory } = servicePaths();
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const logPath = join(directory, "daemon.log");
      const log = openSync(logPath, "a", 0o600);
      const arg = process.argv[1];
      const prefix =
        arg && arg !== process.execPath && !arg.includes("$bunfs") && existsSync(arg)
          ? [resolve(arg)]
          : [];
      const args = [
        ...prefix,
        "daemon",
        "run",
        ...(parsed === undefined ? [] : ["--port", String(parsed)]),
        ...(schedules ? ["--schedules"] : []),
      ];
      try {
        const child = spawn(process.execPath, args, {
          detached: true,
          stdio: ["ignore", log, log],
        });
        child.on("error", () => {
          /* The readiness check reports startup failures. */
        });
        child.unref();
      } finally {
        closeSync(log);
      }
      for (let i = 0; i < 40; i++) {
        const status = await callDaemon({ action: "status" }).catch(() => undefined);
        if (status) return print(status);
        await Bun.sleep(50);
      }
      throw new Error(`Daemon did not start. Inspect ${logPath}`);
    });
  daemon
    .command("status")
    .action(async () =>
      print(await callDaemon({ action: "status" }).catch(() => ({ running: false }))),
    );
  daemon.command("stop").action(async () => {
    await callDaemon({ action: "stop" });
    for (let i = 0; i < 100; i++) {
      const status = await callDaemon({ action: "status" }).catch(() => undefined);
      if (!status) return print({ running: false });
      await Bun.sleep(50);
    }
    print({ stopping: true });
  });
  daemon.command("logs").action(() => {
    const file = join(servicePaths().directory, "daemon.log");
    if (existsSync(file)) process.stdout.write(readFileSync(file, "utf8"));
  });

  mcp
    .command("serve")
    .description("Connect an MCP client over stdio to the running daemon")
    .action(async () => {
      const token = process.env.ALHACKER_MCP_TOKEN;
      if (!token)
        throw new HarnessError(
          "PERMISSION_DENIED",
          "Set ALHACKER_MCP_TOKEN to a registered client credential",
        );
      await callDaemon({ action: "tool", name: "list_projects", input: {} }, { token });
      const server = createTaskMcp((name, input, selected) =>
        callDaemon({ action: "tool", name, input, selected }, { token }),
      );
      await server.connect(new StdioServerTransport());
    });
  mcp
    .command("status")
    .action(async () =>
      print(await callDaemon({ action: "status" }).catch(() => ({ running: false }))),
    );
  const clients = mcp
    .command("clients")
    .description("Manage MCP client credentials and access grants");
  clients
    .command("add <client>")
    .action(async (client) => print(await callDaemon({ action: "create_client", client })));
  clients
    .command("rotate <client>")
    .action(async (client) => print(await callDaemon({ action: "rotate_client", client })));
  for (const action of ["grant", "revoke"] as const) {
    clients
      .command(`${action} <client> <project>`)
      .action(async (client, project) => print(await callDaemon({ action, client, project })));
  }

  const projects = program.command("projects").description("Manage authorized daemon projects");
  projects
    .command("add <id> <path>")
    .option("--name <name>")
    .option("--alias <name...>", "Workspace aliases")
    .option("--provider <id>")
    .option("--model <id>")
    .option("--agent <profile>", "Default agent profile", "coding")
    .option("--mode <mode>", "Plan or build", "plan")
    .action(async (id, path, opts) =>
      print(
        await callDaemon({
          action: "add_project",
          project: projectInput.parse({
            id,
            path: resolve(path),
            name: opts.name ?? id,
            profile: opts.agent,
            mode: opts.mode,
            aliases: opts.alias,
            provider: opts.provider,
            model: opts.model,
          }),
        }),
      ),
    );
  projects
    .command("list")
    .action(async () =>
      print(await callDaemon({ action: "tool", name: "list_projects", input: {} })),
    );
  projects.command("select <project>").action(async (project) => {
    const output = await callDaemon({ action: "tool", name: "select_project", input: { project } });
    writeFileSync(join(servicePaths().directory, "selected-project"), project, { mode: 0o600 });
    print(output);
  });

  tasks.description("Submit and inspect persistent and delegated tasks");
  tasks
    .command("submit <objective>")
    .option("--project <id>")
    .option("--request-key <id>")
    .action(async (objective, opts) =>
      print(
        await callDaemon({
          action: "tool",
          name: "submit_task",
          input: {
            objective,
            project: opts.project ?? currentProject(),
            requestKey: opts.requestKey,
          },
        }),
      ),
    );
  for (const [command, name] of [
    ["status", "get_task_status"],
    ["result", "get_task_result"],
    ["cancel", "cancel_task"],
  ] as const) {
    tasks
      .command(`${command} <taskId>`)
      .option("--client <id>")
      .action(async (taskId, opts) =>
        print(await callDaemon({ action: "tool", name, input: { taskId }, asClient: opts.client })),
      );
  }
  tasks
    .command("continue <taskId> <objective>")
    .option("--request-key <id>")
    .option("--client <id>")
    .action(async (taskId, objective, opts) =>
      print(
        await callDaemon({
          action: "tool",
          name: "continue_task",
          input: { taskId, objective, requestKey: opts.requestKey },
          asClient: opts.client,
        }),
      ),
    );

  const approvals = program
    .command("approvals")
    .description("Review and decide pending managed task operations");
  approvals.command("list").action(async () => print(await callDaemon({ action: "approvals" })));
  for (const decision of ["allow", "deny"]) {
    approvals
      .command(`${decision} <approvalId>`)
      .action(async (approvalId) =>
        print(await callDaemon({ action: "decide", approvalId, allow: decision === "allow" })),
      );
  }
}
