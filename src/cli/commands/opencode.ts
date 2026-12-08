import { resolve } from "node:path";
import type { Command } from "commander";
import { OpenCodeDelegator } from "../../core/delegation/opencode.ts";

export function registerOpenCodeCommand(program: Command): void {
  program
    .command("opencode")
    .description(
      "Explicitly delegate a software engineering objective to the installed OpenCode specialist",
    )
    .argument("<objective>", "Complete implementation or analysis objective")
    .option("--cwd <path>", "Authorized workspace", process.cwd())
    .option("--read-only", "Prevent OpenCode from editing files")
    .option("--model <provider/model>", "Optional OpenCode model id")
    .option("--timeout <ms>", "Delegation timeout in milliseconds", "600000")
    .option("--json", "Emit the structured delegation result")
    .action(
      async (
        objective: string,
        opts: {
          cwd: string;
          readOnly?: boolean;
          model?: string;
          timeout: string;
          json?: boolean;
        },
      ) => {
        const delegator = new OpenCodeDelegator();
        const availability = await delegator.getAvailability();
        if (!availability.available) {
          process.stderr.write(`${availability.error ?? "OpenCode is unavailable"}\n`);
          process.exitCode = 1;
          return;
        }
        const controller = new AbortController();
        const onSigint = () => controller.abort();
        process.once("SIGINT", onSigint);
        try {
          const result = await delegator.delegate({
            objective,
            workspaceRoot: resolve(opts.cwd),
            allowWrites: !opts.readOnly,
            timeoutMs: Math.max(10_000, Number(opts.timeout) || 600_000),
            model: opts.model,
            signal: controller.signal,
            onProgress: (event) => {
              if (!opts.json) {
                process.stderr.write(`[OpenCode] ${event.detail}\n`);
              }
            },
          });
          if (opts.json) {
            process.stdout.write(`${JSON.stringify(result)}\n`);
          } else {
            if (result.outputText) process.stdout.write(`${result.outputText}\n`);
            if (result.errorMessage) process.stderr.write(`${result.errorMessage}\n`);
            process.stdout.write(
              `engine=${result.engine} status=${result.status} exit=${result.exitCode} tools=${result.tools.length} changed=${result.changedFiles.length}\n`,
            );
          }
          process.exitCode = result.status === "completed" ? 0 : 1;
        } finally {
          process.off("SIGINT", onSigint);
        }
      },
    );
}
