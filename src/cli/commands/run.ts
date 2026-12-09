import { resolve } from "node:path";
import { AgentProfileIdSchema, CodingModeSchema } from "../../config/schema.ts";
import { createLocalCliRuntime } from "../create-runtime.ts";
import type { HarnessRuntime } from "../../core/runtime.ts";
import { HarnessError } from "../../shared/errors.ts";
import { EXIT_CODE, outcomeToExitCode } from "../exit-codes.ts";

export interface RunCommandOptions {
  agent?: string;
  mode?: string;
  session?: string;
  provider?: string;
  model?: string;
  cwd?: string;
  json?: boolean;
  thinking?: boolean;
  attach?: string[];
}

export async function executeHeadlessRun(
  prompt: string,
  options: RunCommandOptions,
  runtimeFactory?: () => HarnessRuntime,
): Promise<number> {
  const profileParse = AgentProfileIdSchema.safeParse(options.agent ?? "coding");
  if (!profileParse.success || profileParse.data !== "coding") {
    const errObj = { error: "Invalid --agent profile; expected coding" };
    if (options.json) {
      process.stdout.write(`${JSON.stringify(errObj)}\n`);
    } else {
      process.stderr.write(`${errObj.error}\n`);
    }
    return EXIT_CODE.CONFIG_ERROR;
  }

  const modeParse = CodingModeSchema.safeParse(options.mode ?? "build");
  if (!modeParse.success) {
    const errObj = { error: "Invalid --mode; expected plan or build" };
    if (options.json) {
      process.stdout.write(`${JSON.stringify(errObj)}\n`);
    } else {
      process.stderr.write(`${errObj.error}\n`);
    }
    return EXIT_CODE.CONFIG_ERROR;
  }

  const runtime = runtimeFactory ? runtimeFactory() : createLocalCliRuntime();

  let activeSessionId: string | undefined;
  const sigintHandler = () => {
    // Cancel active runs cleanly on SIGINT.
    if (activeSessionId) {
      runtime.cancelTask(activeSessionId);
    }
  };
  process.on("SIGINT", sigintHandler);

  try {
    const session = options.session
      ? runtime.resumeSession(options.session)
      : runtime.createSession({
          title: prompt.slice(0, 60),
          workspaceRoot: resolve(options.cwd ?? process.cwd()),
          profile: profileParse.data,
          mode: modeParse.data,
          providerId: options.provider,
          modelId: options.model,
        });

    activeSessionId = session.id;
    const result = await runtime.submitTask({
      sessionId: session.id,
      prompt,
      profile: profileParse.data,
      mode: modeParse.data,
      providerId: options.provider,
      modelId: options.model,
      thinkingEnabled: options.thinking,
      attachments: options.attach,
      // Headless runs never auto-approve or block on missing TTY input.
      approvalHandler: undefined,
    });

    if (options.json) {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    } else {
      if (result.outcome === "completed") {
        process.stdout.write(`${result.summary}\n`);
      } else {
        process.stderr.write(`[${result.outcome}] ${result.errorMessage ?? result.summary}\n`);
      }
    }

    return outcomeToExitCode(result.outcome);
  } catch (err) {
    const code =
      err instanceof HarnessError && (err.code === "VALIDATION_ERROR" || err.code === "NOT_FOUND")
        ? EXIT_CODE.CONFIG_ERROR
        : EXIT_CODE.FAILURE;
    const message = err instanceof Error ? err.message : String(err);
    if (options.json) {
      process.stdout.write(
        `${JSON.stringify({
          outcome: "failed",
          errorCode: err instanceof HarnessError ? err.code : "INTERNAL_ERROR",
          errorMessage: message,
        })}\n`,
      );
    } else {
      process.stderr.write(`Error: ${message}\n`);
    }
    return code;
  } finally {
    process.off("SIGINT", sigintHandler);
    runtime.close();
  }
}
