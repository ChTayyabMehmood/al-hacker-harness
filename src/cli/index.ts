#!/usr/bin/env bun
import { Command } from "commander";
import { HARNESS_CLI_NAME, HARNESS_VERSION } from "../shared/version.ts";

const program = new Command();

program
  .name(HARNESS_CLI_NAME)
  .description("ALHACKER HARNESS — standalone local-first AI agent harness")
  .version(HARNESS_VERSION);

program
  .command("doctor")
  .description("Inspect runtime environment, dependencies, and configuration")
  .action(() => {
    const info = {
      name: HARNESS_CLI_NAME,
      version: HARNESS_VERSION,
      runtime: `bun ${Bun.version}`,
      platform: `${process.platform}-${process.arch}`,
      deepseekKeyConfigured: Boolean(process.env.DEEPSEEK_API_KEY),
      isolationMode: "unsandboxed-host-user (path and approval guardrails active)",
    };
    process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
  });

if (import.meta.main) {
  await program.parseAsync(process.argv);
}
