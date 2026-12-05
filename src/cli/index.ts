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

if (import.meta.main) {
  await program.parseAsync(process.argv);
}
