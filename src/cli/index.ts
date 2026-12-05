#!/usr/bin/env bun
import { Command } from "commander";
import { resolve } from "node:path";
import { SkillEngine } from "../core/skills/engine.ts";
import { HarnessRuntime } from "../core/runtime.ts";
import { getDefaultDataDir } from "../infrastructure/credentials/store.ts";
import { HARNESS_CLI_NAME, HARNESS_VERSION } from "../shared/version.ts";
import { startInteractiveTui } from "../tui/app.tsx";
import { runDoctorCommand } from "./commands/doctor.ts";
import { executeHeadlessRun } from "./commands/run.ts";

const program = new Command();

program
  .name(HARNESS_CLI_NAME)
  .description("ALHACKER HARNESS — standalone local-first AI agent harness")
  .version(HARNESS_VERSION)
  .option("--session <sessionId>", "Resume existing session in interactive TUI")
  .option("--cwd <path>", "Workspace root directory")
  .option("--no-unicode", "Use ASCII fallback glyphs")
  .option("--reduced-motion", "Disable spinner and cursor animation")
  .option("--no-color", "Disable ANSI/hex colors")
  .action(
    async (opts: {
      session?: string;
      cwd?: string;
      unicode?: boolean;
      reducedMotion?: boolean;
      color?: boolean;
    }) => {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        process.stderr.write(
          'Interactive TUI requires a TTY. Use `alhacker run "<prompt>" --json` for headless execution.\n',
        );
        process.exitCode = 2;
        return;
      }
      const runtime = new HarnessRuntime();
      await startInteractiveTui({
        runtime,
        sessionId: opts.session,
        workspaceRoot: resolve(opts.cwd ?? process.cwd()),
        unicode: opts.unicode,
        reducedMotion: opts.reducedMotion,
        colorMode: opts.color === false ? "none" : undefined,
      });
    },
  );

program
  .command("run")
  .description("Execute a single prompt headlessly using the harness runtime")
  .argument("<prompt>", "Task prompt to run")
  .option("-a, --agent <profile>", "Agent profile (coding | personal)", "coding")
  .option("-m, --mode <mode>", "Coding execution mode (plan | build)", "plan")
  .option("-s, --session <sessionId>", "Existing session ID to continue")
  .option("-p, --provider <providerId>", "Provider ID (e.g. deepseek)")
  .option("--model <modelId>", "Model ID")
  .option("--cwd <path>", "Workspace root directory")
  .option("--thinking", "Enable provider reasoning/thinking mode when supported")
  .option("--json", "Emit machine-readable JSON outcome to stdout")
  .action(async (prompt: string, opts) => {
    const code = await executeHeadlessRun(prompt, opts);
    process.exitCode = code;
  });

program
  .command("doctor")
  .description("Inspect runtime environment, dependencies, and configuration")
  .option("--json", "Emit compact JSON to stdout")
  .action(async (opts: { json?: boolean }) => {
    process.exitCode = await runDoctorCommand(opts);
  });

const sessionsCmd = program.command("sessions").description("Manage persisted sessions");
sessionsCmd
  .command("list")
  .description("List stored sessions")
  .option("--query <text>", "Filter sessions by title or content")
  .option("--json", "Emit JSON")
  .action((opts: { query?: string; json?: boolean }) => {
    const rt = new HarnessRuntime();
    try {
      const list = rt.listSessions(opts.query);
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(list)}\n`);
      } else if (list.length === 0) {
        process.stdout.write("No sessions found.\n");
      } else {
        for (const s of list) {
          process.stdout.write(`${s.id}  ${s.profile}/${s.mode}  ${s.title}  (${s.updatedAt})\n`);
        }
      }
    } finally {
      rt.close();
    }
  });

sessionsCmd
  .command("rename")
  .description("Rename a session")
  .argument("<sessionId>", "Session ID")
  .argument("<title>", "New session title")
  .action((sessionId: string, title: string) => {
    const rt = new HarnessRuntime();
    try {
      const ok = rt.renameSession(sessionId, title);
      if (!ok) {
        process.stderr.write(`Session not found: ${sessionId}\n`);
        process.exitCode = 1;
      } else {
        process.stdout.write(`Renamed ${sessionId} -> ${title}\n`);
      }
    } finally {
      rt.close();
    }
  });

sessionsCmd
  .command("delete")
  .description("Delete a session and its artifacts")
  .argument("<sessionId>", "Session ID")
  .option("--yes", "Confirm deletion")
  .action((sessionId: string, opts: { yes?: boolean }) => {
    if (!opts.yes) {
      process.stderr.write("Refusing to delete session without --yes confirmation.\n");
      process.exitCode = 2;
      return;
    }
    const rt = new HarnessRuntime();
    try {
      const ok = rt.deleteSession(sessionId);
      if (!ok) {
        process.stderr.write(`Session not found: ${sessionId}\n`);
        process.exitCode = 1;
      } else {
        process.stdout.write(`Deleted ${sessionId}\n`);
      }
    } finally {
      rt.close();
    }
  });

sessionsCmd
  .command("undo")
  .description("Revert the latest or specified turn file checkpoint in a session")
  .argument("<sessionId>", "Session ID")
  .option("--checkpoint <id>", "Specific checkpoint ID to revert")
  .option("--force", "Overwrite files modified externally since the checkpoint")
  .option("--json", "Emit JSON")
  .action((sessionId: string, opts: { checkpoint?: string; force?: boolean; json?: boolean }) => {
    const rt = new HarnessRuntime();
    try {
      const res = rt.undoTurn(sessionId, { checkpointId: opts.checkpoint, force: opts.force });
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(res)}\n`);
      } else {
        process.stdout.write(
          `Reverted ${res.checkpointId}: restored [${res.restoredFiles.join(", ") || "none"}], deleted [${res.deletedFiles.join(", ") || "none"}]\n`,
        );
      }
    } finally {
      rt.close();
    }
  });

sessionsCmd
  .command("fork")
  .description("Fork a session history into a new independent branch session")
  .argument("<sessionId>", "Source session ID")
  .option("--up-to-seq <n>", "Copy messages only up to sequence number N")
  .option("--title <title>", "Custom title for the forked session")
  .option("--json", "Emit JSON")
  .action((sessionId: string, opts: { upToSeq?: string; title?: string; json?: boolean }) => {
    const rt = new HarnessRuntime();
    try {
      const upToSeq = opts.upToSeq !== undefined ? Number(opts.upToSeq) : undefined;
      const forked = rt.forkSession(sessionId, {
        upToSeq: Number.isFinite(upToSeq) ? upToSeq : undefined,
        title: opts.title,
      });
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(forked)}\n`);
      } else {
        process.stdout.write(`Forked ${sessionId} -> ${forked.id} (${forked.title})\n`);
      }
    } finally {
      rt.close();
    }
  });

const skillsCmd = program.command("skills").description("Inspect runtime skills");
skillsCmd
  .command("list")
  .description("List discovered skills")
  .option("--json", "Emit JSON")
  .action((opts: { json?: boolean }) => {
    const engine = new SkillEngine({
      roots: [
        { path: resolve(process.cwd(), "skills"), trusted: true },
        { path: resolve(getDefaultDataDir(), "skills"), trusted: false },
      ],
    });
    const list = engine.list();
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(list)}\n`);
    } else if (list.length === 0) {
      process.stdout.write("No skills found.\n");
    } else {
      for (const sk of list) {
        process.stdout.write(`${sk.id}  [${sk.status}]  ${sk.description}\n`);
      }
    }
  });

const scheduleCmd = program
  .command("schedule")
  .description("Manage persistent scheduled tasks (runs only while scheduler process is active)");

scheduleCmd
  .command("list")
  .description("List scheduled tasks")
  .option("--json", "Emit JSON")
  .action((opts: { json?: boolean }) => {
    const rt = new HarnessRuntime();
    try {
      const list = rt.scheduler.listTasks();
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(list)}\n`);
      } else if (list.length === 0) {
        process.stdout.write("No scheduled tasks.\n");
      } else {
        for (const t of list) {
          process.stdout.write(
            `${t.id}  [${t.enabled ? "enabled" : "paused"}]  ${t.cronOrInterval}  next=${t.nextRunAt}  ${t.name}\n`,
          );
        }
      }
    } finally {
      rt.close();
    }
  });

scheduleCmd
  .command("create")
  .description("Create a recurring scheduled task (e.g. every:15m)")
  .requiredOption("--name <name>", "Task name")
  .requiredOption("--prompt <prompt>", "Prompt to run")
  .requiredOption("--every <interval>", "Schedule interval (e.g. every:15m, every:1h)")
  .option("--agent <profile>", "Agent profile (coding | personal)", "personal")
  .option("--mode <mode>", "Coding mode (plan | build)", "plan")
  .option("--cwd <path>", "Workspace root", process.cwd())
  .action(
    (opts: {
      name: string;
      prompt: string;
      every: string;
      agent: string;
      mode: string;
      cwd: string;
    }) => {
      const rt = new HarnessRuntime();
      try {
        const task = rt.scheduler.createTask({
          name: opts.name,
          prompt: opts.prompt,
          schedule: opts.every,
          workspaceRoot: resolve(opts.cwd),
          profile: opts.agent === "coding" ? "coding" : "personal",
          mode: opts.mode === "build" ? "build" : "plan",
        });
        process.stdout.write(`${JSON.stringify(task, null, 2)}\n`);
      } finally {
        rt.close();
      }
    },
  );

scheduleCmd
  .command("delete")
  .description("Delete a scheduled task")
  .argument("<taskId>", "Scheduled task ID")
  .action((taskId: string) => {
    const rt = new HarnessRuntime();
    try {
      const ok = rt.scheduler.deleteTask(taskId);
      process.stdout.write(ok ? `Deleted ${taskId}\n` : `Not found: ${taskId}\n`);
      if (!ok) process.exitCode = 1;
    } finally {
      rt.close();
    }
  });

const mcpCmd = program.command("mcp").description("Manage configured MCP servers");

mcpCmd
  .command("list")
  .description("List configured MCP servers and their states")
  .option("--json", "Emit JSON")
  .action((opts: { json?: boolean }) => {
    const rt = new HarnessRuntime();
    try {
      const servers = rt.mcp.listServers();
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(servers)}\n`);
      } else if (servers.length === 0) {
        process.stdout.write("No MCP servers configured.\n");
      } else {
        for (const s of servers) {
          process.stdout.write(
            `${s.name.padEnd(18)} [${s.state}] transport=${s.transport} trusted=${s.trusted} tools=${s.tools.length}\n`,
          );
        }
      }
    } finally {
      rt.close();
    }
  });

mcpCmd
  .command("inspect")
  .description("Inspect a configured MCP server")
  .argument("<name>", "MCP server name")
  .action((name: string) => {
    const rt = new HarnessRuntime();
    try {
      const cfg = rt.mcp.getConfig(name);
      const status = rt.mcp.listServers().find((s) => s.name === name);
      if (!cfg) {
        process.stderr.write(`MCP server not found: ${name}\n`);
        process.exitCode = 1;
        return;
      }
      process.stdout.write(`${JSON.stringify({ config: cfg, status }, null, 2)}\n`);
    } finally {
      rt.close();
    }
  });

mcpCmd
  .command("add")
  .description("Register an MCP server in config (trusted=false by default unless --trusted)")
  .argument("<name>", "MCP server name")
  .option("--transport <type>", "Transport: stdio | streamable-http | sse", "stdio")
  .option("--command <cmd>", "Command for stdio transport")
  .option("--arg <args...>", "Arguments for stdio command")
  .option("--cwd <dir>", "Working directory for stdio command")
  .option("--url <url>", "Endpoint URL for streamable-http or sse transport")
  .option("--allow-insecure-http", "Explicitly allow local HTTP without TLS")
  .option("--auth <type>", "Remote auth type: none | bearer | oauth", "none")
  .option("--token-env <envVar>", "Environment variable holding bearer token")
  .option("--trusted", "Explicitly mark server trusted to run")
  .action(
    (
      name: string,
      opts: {
        transport: string;
        command?: string;
        arg?: string[];
        cwd?: string;
        url?: string;
        allowInsecureHttp?: boolean;
        auth: string;
        tokenEnv?: string;
        trusted?: boolean;
      },
    ) => {
      const rt = new HarnessRuntime();
      try {
        const transport =
          opts.transport === "streamable-http" || opts.transport === "sse"
            ? opts.transport
            : "stdio";
        rt.saveAndRegisterMcpServer(name, {
          transport,
          command: opts.command,
          args: opts.arg ?? [],
          cwd: opts.cwd ? resolve(opts.cwd) : undefined,
          env: {},
          url: opts.url,
          headers: {},
          allowInsecureHttp: Boolean(opts.allowInsecureHttp),
          auth:
            opts.auth === "bearer" || opts.auth === "oauth"
              ? { type: opts.auth, tokenEnv: opts.tokenEnv, scopes: [] }
              : undefined,
          enabled: true,
          trusted: Boolean(opts.trusted),
          timeoutMs: 15_000,
          startupTimeoutMs: 15_000,
          source: "user",
        });
        process.stdout.write(`Saved MCP server "${name}" (trusted=${Boolean(opts.trusted)}).\n`);
      } finally {
        rt.close();
      }
    },
  );

mcpCmd
  .command("connect")
  .description("Connect to a trusted MCP server and list discovered tools")
  .argument("<name>", "MCP server name")
  .action(async (name: string) => {
    const rt = new HarnessRuntime();
    try {
      const tools = await rt.connectMcpServer(name);
      process.stdout.write(`Connected "${name}" (${tools.length} tool(s)): ${tools.join(", ")}\n`);
      await rt.disconnectMcpServer(name);
    } catch (err) {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    } finally {
      rt.close();
    }
  });

mcpCmd
  .command("enable")
  .description("Enable a configured MCP server")
  .argument("<name>", "MCP server name")
  .action((name: string) => {
    const rt = new HarnessRuntime();
    try {
      rt.mcp.enableServer(name);
      if (rt.config.mcpServers[name]) {
        rt.saveAndRegisterMcpServer(name, { ...rt.config.mcpServers[name], enabled: true });
      }
      process.stdout.write(`Enabled MCP server "${name}".\n`);
    } finally {
      rt.close();
    }
  });

mcpCmd
  .command("disable")
  .description("Disable a configured MCP server")
  .argument("<name>", "MCP server name")
  .action(async (name: string) => {
    const rt = new HarnessRuntime();
    try {
      await rt.mcp.disableServer(name, rt.tools);
      if (rt.config.mcpServers[name]) {
        rt.saveAndRegisterMcpServer(name, { ...rt.config.mcpServers[name], enabled: false });
      }
      process.stdout.write(`Disabled MCP server "${name}".\n`);
    } finally {
      rt.close();
    }
  });

mcpCmd
  .command("remove")
  .description("Remove a configured MCP server")
  .argument("<name>", "MCP server name")
  .action(async (name: string) => {
    const rt = new HarnessRuntime();
    try {
      const ok = await rt.removeMcpServer(name);
      process.stdout.write(ok ? `Removed MCP server "${name}".\n` : `Not found: ${name}\n`);
      if (!ok) process.exitCode = 1;
    } finally {
      rt.close();
    }
  });

mcpCmd
  .command("auth")
  .description("Authenticate a remote OAuth MCP server")
  .argument("<name>", "MCP server name")
  .action(async (name: string) => {
    const rt = new HarnessRuntime();
    try {
      const res = await rt.mcp.authenticateOAuth(name, (url) => {
        process.stdout.write(`Open this authorization URL in your browser:\n${url}\n`);
      });
      process.stdout.write(`${res.message}\n`);
      if (!res.ok) process.exitCode = 1;
    } finally {
      rt.close();
    }
  });

const tasksCmd = program.command("tasks").description("Inspect delegated subagent tasks");
tasksCmd
  .command("list")
  .description("List delegated subagent tasks")
  .option("--session <sessionId>", "Filter by session ID")
  .option("--json", "Emit JSON")
  .action((opts: { session?: string; json?: boolean }) => {
    const rt = new HarnessRuntime();
    try {
      const list = rt.listDelegatedTasks(opts.session);
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(list)}\n`);
      } else if (list.length === 0) {
        process.stdout.write("No delegated tasks found.\n");
      } else {
        for (const t of list) {
          process.stdout.write(
            `${t.id}  [${t.status}]  ${t.subagent}  tokens=${t.tokensUsed}  ${t.objective}\n`,
          );
        }
      }
    } finally {
      rt.close();
    }
  });

if (import.meta.main) {
  await program.parseAsync(process.argv);
}
