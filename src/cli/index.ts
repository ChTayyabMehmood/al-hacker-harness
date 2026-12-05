#!/usr/bin/env bun
import { Command } from "commander";
import { HarnessRuntime } from "../core/runtime.ts";
import { HARNESS_CLI_NAME, HARNESS_VERSION } from "../shared/version.ts";
import { runDoctorCommand } from "./commands/doctor.ts";
import { executeHeadlessRun } from "./commands/run.ts";

const program = new Command();

program
  .name(HARNESS_CLI_NAME)
  .description("ALHACKER HARNESS — standalone local-first AI agent harness")
  .version(HARNESS_VERSION);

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
  .option("--json", "Emit JSON")
  .action((opts: { json?: boolean }) => {
    const rt = new HarnessRuntime();
    try {
      const list = rt.listSessions();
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

if (import.meta.main) {
  await program.parseAsync(process.argv);
}
