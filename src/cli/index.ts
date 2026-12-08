#!/usr/bin/env bun
import { Command } from "commander";
import { resolve } from "node:path";
import { loadImportedMcpConfigsFromFile } from "../core/mcp/importer.ts";
import { AgentProfileIdSchema } from "../config/schema.ts";
import { installSkillFromDir, validateSkillDir } from "../core/skills/engine.ts";
import { HarnessRuntime } from "../core/runtime.ts";
import { getDefaultDataDir } from "../infrastructure/credentials/store.ts";
import { HARNESS_CLI_NAME, HARNESS_VERSION } from "../shared/version.ts";
import { startInteractiveTui } from "../tui/app.tsx";
import { runDoctorCommand } from "./commands/doctor.ts";
import { executeHeadlessRun } from "./commands/run.ts";

import { callDaemon } from "../service/client.ts";
import { createLocalCliRuntime } from "./create-runtime.ts";
import { registerAutomationCommands } from "./commands/automations.ts";
import { registerConfigCommands } from "./commands/config.ts";
import { registerOpenCodeCommand } from "./commands/opencode.ts";
import { registerServiceCommands } from "./commands/service.ts";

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
      const runtime = createLocalCliRuntime();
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
  .option("-a, --agent <profile>", "Agent profile (unified | coding | personal)", "unified")
  .option("-m, --mode <mode>", "Execution mode (plan | build)", "build")
  .option("-s, --session <sessionId>", "Existing session ID to continue")
  .option("-p, --provider <providerId>", "Provider ID (e.g. deepseek)")
  .option("--model <modelId>", "Model ID")
  .option("--cwd <path>", "Workspace root directory")
  .option("--thinking", "Enable provider reasoning/thinking mode when supported")
  .option("--attach <files...>", "Attach local image files (requires a vision-capable model)")
  .option("--json", "Emit machine-readable JSON outcome to stdout")
  .action(async (prompt: string, opts) => {
    const code = await executeHeadlessRun(prompt, {
      ...opts,
      cwd: program.opts().cwd ?? opts.cwd,
    });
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
    const rt = new HarnessRuntime({ skipReconcile: true });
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

sessionsCmd
  .command("set-profile")
  .description("Move an existing session (or all sessions) to a profile without deleting history")
  .argument("[sessionId]", "Session ID to update")
  .requiredOption("--to <profile>", "unified | coding | personal")
  .option("--all", "Apply to every existing session")
  .option("--json", "Emit JSON")
  .action((sessionId: string | undefined, opts: { to: string; all?: boolean; json?: boolean }) => {
    const parsed = AgentProfileIdSchema.safeParse(opts.to);
    if (!parsed.success) {
      process.stderr.write("Invalid profile; expected unified, coding, or personal.\n");
      process.exitCode = 2;
      return;
    }
    const rt = new HarnessRuntime();
    try {
      const targets = opts.all ? rt.listSessions() : sessionId ? [rt.resumeSession(sessionId)] : [];
      if (targets.length === 0) {
        process.stderr.write(
          opts.all ? "No sessions found.\n" : "Provide a session ID or --all.\n",
        );
        process.exitCode = 2;
        return;
      }
      let updated = 0;
      for (const session of targets) {
        rt.updateSessionDefaults(session.id, { profile: parsed.data });
        updated += 1;
      }
      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ updated, profile: parsed.data })}\n`);
      } else {
        process.stdout.write(
          `Updated ${updated} session(s) to profile "${parsed.data}" (history preserved).\n`,
        );
      }
    } finally {
      rt.close();
    }
  });

const skillsCmd = program.command("skills").description("Inspect and manage runtime skills");
skillsCmd
  .command("list")
  .description("List discovered skills")
  .option("--json", "Emit JSON")
  .action((opts: { json?: boolean }) => {
    const rt = new HarnessRuntime({ skipReconcile: true });
    try {
      const list = rt.skills.list();
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(list)}\n`);
      } else if (list.length === 0) {
        process.stdout.write("No skills found.\n");
      } else {
        for (const sk of list) {
          process.stdout.write(
            `${sk.id}  [${sk.status}${sk.trusted ? "" : ", untrusted"}]  ${sk.description}\n`,
          );
        }
      }
    } finally {
      rt.close();
    }
  });

skillsCmd
  .command("inspect")
  .description("Inspect a skill definition, references, and scripts")
  .argument("<skillId>", "Skill identifier")
  .option("--json", "Emit JSON")
  .action((skillId: string, opts: { json?: boolean }) => {
    const rt = new HarnessRuntime({ skipReconcile: true });
    try {
      const entry = rt.skills.get(skillId);
      if (!entry) {
        process.stderr.write(`Skill not found: ${skillId}\n`);
        process.exitCode = 1;
        return;
      }
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(entry)}\n`);
      } else {
        process.stdout.write(
          `id=${entry.id}\nname=${entry.name}\nstatus=${entry.status}\ntrusted=${entry.trusted}\ndescription=${entry.description}\nreferences=${(entry.references ?? []).join(", ") || "none"}\nscripts=${(entry.scripts ?? []).join(", ") || "none"}\n`,
        );
      }
    } finally {
      rt.close();
    }
  });

skillsCmd
  .command("enable")
  .description("Enable a disabled skill")
  .argument("<skillId>", "Skill identifier")
  .action((skillId: string) => {
    const rt = new HarnessRuntime();
    try {
      const ok = rt.setSkillEnabled(skillId, true, true);
      if (!ok) {
        process.stderr.write(`Skill not found: ${skillId}\n`);
        process.exitCode = 1;
      } else {
        process.stdout.write(`Enabled skill "${skillId}"\n`);
      }
    } finally {
      rt.close();
    }
  });

skillsCmd
  .command("disable")
  .description("Disable a skill cleanly in config")
  .argument("<skillId>", "Skill identifier")
  .action((skillId: string) => {
    const rt = new HarnessRuntime();
    try {
      const ok = rt.setSkillEnabled(skillId, false, true);
      if (!ok) {
        process.stderr.write(`Skill not found: ${skillId}\n`);
        process.exitCode = 1;
      } else {
        process.stdout.write(`Disabled skill "${skillId}"\n`);
      }
    } finally {
      rt.close();
    }
  });

skillsCmd
  .command("validate")
  .description("Validate a local skill directory structure and SKILL.md frontmatter")
  .argument("<dir>", "Path to skill directory")
  .option("--json", "Emit JSON")
  .action((dir: string, opts: { json?: boolean }) => {
    const res = validateSkillDir(dir);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(res)}\n`);
    } else if (!res.ok) {
      process.stderr.write(`Invalid skill: ${res.error}\n`);
    } else {
      process.stdout.write(
        `Valid skill "${res.id}" (${res.references.length} refs, ${res.scripts.length} scripts)\n`,
      );
    }
    if (!res.ok) process.exitCode = 1;
  });

skillsCmd
  .command("install")
  .description(
    "Install a validated local skill directory into user data skills/ (marked untrusted)",
  )
  .argument("<sourceDir>", "Path to source skill directory")
  .option("--json", "Emit JSON")
  .action((sourceDir: string, opts: { json?: boolean }) => {
    const targetRoot = resolve(getDefaultDataDir(), "skills");
    const installed = installSkillFromDir(sourceDir, targetRoot);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(installed)}\n`);
    } else {
      process.stdout.write(
        `Installed skill "${installed.id}" to ${installed.installedPath} (trusted=${installed.trusted}, scripts=${installed.scripts.length})\n`,
      );
    }
  });

const commandsCmd = program
  .command("commands")
  .description("Inspect custom Markdown slash commands");
commandsCmd
  .command("list")
  .description("List discovered .alhacker/commands/*.md and user commands")
  .option("--json", "Emit JSON")
  .action((opts: { json?: boolean }) => {
    const rt = new HarnessRuntime({ skipReconcile: true });
    try {
      const cmds = rt.listCustomCommands();
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(cmds)}\n`);
      } else if (cmds.length === 0) {
        process.stdout.write("No custom markdown commands found.\n");
      } else {
        for (const c of cmds) {
          process.stdout.write(`/${c.name}  [${c.source}]  ${c.description}\n`);
        }
      }
    } finally {
      rt.close();
    }
  });

const agentsCmd = program.command("agents").description("Inspect built-in and custom subagents");
agentsCmd
  .command("list")
  .description("List custom agent profiles from config and .alhacker/agents/*.md")
  .option("--json", "Emit JSON")
  .action((opts: { json?: boolean }) => {
    const rt = new HarnessRuntime({ skipReconcile: true });
    try {
      const agents = rt.listCustomAgents();
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(agents)}\n`);
      } else if (agents.length === 0) {
        process.stdout.write("No custom agent profiles configured.\n");
      } else {
        for (const a of agents) {
          process.stdout.write(
            `${a.id}  [${a.source}, ${a.readOnly ? "read-only" : "write-capable"}]  ${a.description}\n`,
          );
        }
      }
    } finally {
      rt.close();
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
    const rt = new HarnessRuntime({ skipReconcile: true });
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
  .description("Create a scheduled task (--every, --once, or --cron)")
  .requiredOption("--name <name>", "Task name")
  .requiredOption("--prompt <prompt>", "Prompt to run")
  .option("--every <interval>", "Recurring interval (e.g. every:15m, every:1h)")
  .option("--once <when>", "One-shot reminder (e.g. once:10m or once:2026-12-31T09:00:00Z)")
  .option("--cron <expr>", "Standard 5-field cron expression (e.g. '0 9 * * 1-5')")
  .option("--timezone <tz>", "IANA timezone (default local)")
  .option("--agent <profile>", "Agent profile (unified | coding | personal)", "unified")
  .option("--mode <mode>", "Execution mode (plan | build)", "build")
  .option("--cwd <path>", "Workspace root", process.cwd())
  .action(
    async (opts: {
      name: string;
      prompt: string;
      every?: string;
      once?: string;
      cron?: string;
      timezone?: string;
      agent: string;
      mode: string;
      cwd: string;
    }) => {
      const scheduleExpr = opts.every ?? opts.once ?? opts.cron;
      if (!scheduleExpr) {
        process.stderr.write("Provide one of --every, --once, or --cron.\n");
        process.exitCode = 2;
        return;
      }
      const root = resolve(program.opts().cwd ?? opts.cwd);
      const rt = createLocalCliRuntime({ workspaceRoot: root });
      try {
        const profileParse = AgentProfileIdSchema.safeParse(opts.agent);
        const profile = profileParse.success ? profileParse.data : "unified";
        const mode = opts.mode === "plan" ? "plan" : "build";
        let projectWarning = "";
        if (rt.automationGateway?.ensureWorkspaceProject) {
          try {
            await rt.automationGateway.ensureWorkspaceProject(profile, mode);
          } catch {
            projectWarning =
              "Warning: daemon workspace registration failed; start the daemon and re-register for automatic firing.";
          }
        }
        const task = rt.scheduler.createTask({
          name: opts.name,
          prompt: opts.prompt,
          schedule: scheduleExpr,
          timezone: opts.timezone,
          workspaceRoot: root,
          profile,
          mode,
        });
        if (projectWarning) process.stderr.write(`${projectWarning}\n`);
        process.stdout.write(`${JSON.stringify(task, null, 2)}\n`);
      } finally {
        rt.close();
      }
    },
  );

scheduleCmd
  .command("run-now")
  .description("Execute a scheduled task immediately (headless, no auto-approval)")
  .argument("<taskId>", "Scheduled task ID")
  .action(async (taskId: string) => {
    const rt = new HarnessRuntime();
    try {
      const res = await rt.scheduler.runNow(rt, taskId);
      process.stdout.write(`${JSON.stringify(res)}\n`);
    } finally {
      rt.close();
    }
  });

scheduleCmd
  .command("history")
  .description("Show scheduled task execution history")
  .option("--task <taskId>", "Filter by scheduled task ID")
  .option("--limit <n>", "Max entries", "30")
  .option("--json", "Emit JSON")
  .action((opts: { task?: string; limit: string; json?: boolean }) => {
    const rt = new HarnessRuntime({ skipReconcile: true });
    try {
      const runs = rt.scheduler.listHistory(opts.task, Number(opts.limit) || 30);
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(runs)}\n`);
      } else if (runs.length === 0) {
        process.stdout.write("No schedule runs recorded.\n");
      } else {
        for (const r of runs) {
          process.stdout.write(
            `${r.id}  task=${r.taskId}  [${r.status}]  outcome=${r.outcome ?? "-"}  ${r.startedAt}\n`,
          );
        }
      }
    } finally {
      rt.close();
    }
  });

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
    const rt = new HarnessRuntime({ skipReconcile: true });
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
    const rt = new HarnessRuntime({ skipReconcile: true });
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
  .command("import")
  .description("Import MCP servers from OpenCode (opencode.json) or mcpServers JSON/JSONC")
  .argument("<file>", "Path to opencode.json or MCP config JSONC file")
  .option("--trusted", "Explicitly mark imported servers trusted (defaults to untrusted)")
  .action((file: string, opts: { trusted?: boolean }) => {
    const rt = new HarnessRuntime();
    try {
      const imported = loadImportedMcpConfigsFromFile(resolve(file), {
        trusted: Boolean(opts.trusted),
      });
      for (const entry of imported) {
        rt.saveAndRegisterMcpServer(entry.name, entry.config);
      }
      process.stdout.write(
        `Imported ${imported.length} MCP server(s) from ${file} (trusted=${Boolean(opts.trusted)}): ${imported.map((e) => e.name).join(", ")}\n`,
      );
    } finally {
      rt.close();
    }
  });

mcpCmd
  .command("preset")
  .description("Configure a built-in MCP server preset (requires --trusted to enable execution)")
  .argument("<presetName>", "Preset name (playwright)")
  .option("--headless", "Configure Playwright MCP to launch Chromium headlessly")
  .option("--trusted", "Explicitly mark preset trusted for execution")
  .action((presetName: string, opts: { headless?: boolean; trusted?: boolean }) => {
    if (presetName !== "playwright") {
      process.stderr.write(`Unknown MCP preset "${presetName}". Supported presets: playwright\n`);
      process.exitCode = 2;
      return;
    }
    const rt = new HarnessRuntime();
    try {
      const args = ["-y", "@playwright/mcp@latest", "--image-responses", "omit"];
      if (opts.headless) args.push("--headless");
      rt.saveAndRegisterMcpServer("playwright", {
        transport: "stdio",
        command: "npx",
        args,
        env: {},
        headers: {},
        allowInsecureHttp: false,
        enabled: true,
        trusted: Boolean(opts.trusted),
        timeoutMs: 30_000,
        startupTimeoutMs: 30_000,
        source: "user",
      });
      process.stdout.write(
        `Configured MCP preset "playwright" (headless=${Boolean(opts.headless)}, trusted=${Boolean(opts.trusted)}).\n`,
      );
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
  .description("List persistent tasks or delegated subagent tasks")
  .option("--session <sessionId>", "Filter delegated work by session")
  .option("--delegated", "List delegated subagent work")
  .option("--client <id>", "Inspect tasks for an MCP client")
  .option("--json", "Emit JSON")
  .action(
    async (opts: { session?: string; delegated?: boolean; json?: boolean; client?: string }) => {
      if (!opts.session && !opts.delegated) {
        const status = await callDaemon({ action: "status" }).catch(() => undefined);
        if (status || opts.client) {
          const result = await callDaemon({
            action: "tool",
            name: "list_tasks",
            input: {},
            asClient: opts.client,
          });
          process.stdout.write(`${JSON.stringify(result, null, opts.json ? undefined : 2)}\n`);
          return;
        }
      }
      const rt = new HarnessRuntime({ skipReconcile: true });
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
    },
  );

registerServiceCommands(program, mcpCmd, tasksCmd);
registerAutomationCommands(program);
registerConfigCommands(program);
registerOpenCodeCommand(program);

if (import.meta.main) {
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Command failed"}\n`);
    process.exitCode = 1;
  }
}
