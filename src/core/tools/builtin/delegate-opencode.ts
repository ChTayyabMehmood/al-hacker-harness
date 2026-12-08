import { mkdirSync, statSync } from "node:fs";
import { z } from "zod";
import { HarnessError } from "../../../shared/errors.ts";
import type { OpenCodeDelegator, OpenCodeProgress } from "../../delegation/opencode.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const DelegateInputSchema = z.object({
  objective: z
    .string()
    .min(1)
    .max(12_000)
    .describe("Complete, self-contained software engineering objective for the specialist"),
  workspace: z
    .string()
    .default(".")
    .describe("Authorized project directory, relative to the active workspace"),
  allowWrites: z
    .boolean()
    .default(true)
    .describe("Allow the Smart Agent to edit files inside the authorized workspace"),
  model: z.string().min(1).max(150).optional().describe("Optional Smart Agent provider/model id"),
  timeoutMs: z.number().int().min(10_000).max(1_800_000).default(600_000),
  continueSessionId: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Continue a previous Smart Agent session id"),
});

export interface OpenCodeDelegateToolOptions {
  onProgress?: (event: OpenCodeProgress, ctx: { sessionId: string; runId: string }) => void;
}

export function createOpenCodeDelegateTool(
  delegator: OpenCodeDelegator,
  options: OpenCodeDelegateToolOptions = {},
): ToolDefinition<z.infer<typeof DelegateInputSchema>> {
  return {
    name: "delegate_opencode",
    verb: "Delegate",
    description:
      "Delegate a complex multi-file software engineering task to the Smart Agent coding specialist. Use selectively for large implementations, broad analysis, advanced debugging, refactors, or comprehensive tests; verify its actual output afterwards.",
    category: "execute",
    risk: "high",
    readOnly: false,
    concurrencySafe: false,
    timeoutMs: 1_800_000,
    inputSchema: DelegateInputSchema,
    describeTarget: (input) =>
      `${input.workspace} · ${input.objective.slice(0, 100).replace(/\s+/g, " ")}`,
    resolvePath: (input) => input.workspace,
    describeReason: (input) =>
      `Delegate software engineering to the Smart Agent in ${input.workspace} (${input.allowWrites ? "workspace writes enabled" : "read-only"})`,
    canApproveSession: () => true,
    async execute(input, ctx) {
      if (process.env.ALHACKER_DELEGATED === "1") {
        throw new HarnessError(
          "PERMISSION_DENIED",
          "Recursive Smart Agent delegation is not permitted",
        );
      }
      if (!delegator.binaryPath) {
        throw new HarnessError(
          "NOT_FOUND",
          "Smart Agent specialist is unavailable. Install/configure the coding engine or set ALHACKER_OPENCODE_BIN.",
        );
      }
      const target = resolveCanonicalTarget(input.workspace, ctx.workspaceRoot);
      if (!target.insideWorkspace) {
        throw new HarnessError(
          "PERMISSION_DENIED",
          "Smart Agent delegation must stay inside the authorized workspace",
        );
      }
      if (input.allowWrites) {
        mkdirSync(target.canonicalPath, { recursive: true });
      }
      try {
        if (!statSync(target.canonicalPath).isDirectory()) {
          throw new HarnessError("VALIDATION_ERROR", "Delegation target is not a directory");
        }
      } catch (error) {
        if (error instanceof HarnessError) throw error;
        throw new HarnessError("VALIDATION_ERROR", "Delegation workspace does not exist");
      }

      const result = await delegator.delegate({
        objective: input.objective,
        workspaceRoot: target.canonicalPath,
        allowWrites: input.allowWrites,
        timeoutMs: Math.min(input.timeoutMs, 1_800_000),
        model: input.model,
        continueSessionId: input.continueSessionId,
        signal: ctx.signal,
        onProgress: options.onProgress
          ? (event) => options.onProgress?.(event, { sessionId: ctx.sessionId, runId: ctx.runId })
          : undefined,
      });

      const toolLines =
        result.tools.length > 0 ? `\nTools: ${[...new Set(result.tools)].join(", ")}` : "";
      const changedLines =
        result.changedFiles.length > 0 ? `\nChanged files: ${result.changedFiles.join(", ")}` : "";
      const sessionLine = result.sessionId ? `\nSmart Agent session: ${result.sessionId}` : "";
      const usageLine = `\nTokens: in=${result.usage.inputTokens} out=${result.usage.outputTokens}${result.usage.costUsd > 0 ? ` cost=$${result.usage.costUsd.toFixed(4)}` : ""}`;
      const header = `Smart Agent delegation ${result.taskId} · ${result.status} · ${(result.durationMs / 1000).toFixed(1)}s${sessionLine}${toolLines}${changedLines}${usageLine}`;
      const body =
        result.outputText || result.errorMessage || "(Smart Agent produced no text output)";
      const outputText = `${header}\n\n${body}`;

      if (result.status === "cancelled") {
        throw new HarnessError("CANCELLED", "Smart Agent delegation cancelled");
      }
      return {
        summary:
          result.status === "completed"
            ? `Smart Agent completed (${result.tools.length} tool call(s), ${result.changedFiles.length} file(s))`
            : `Smart Agent ${result.status}: ${result.errorMessage ?? "delegation failed"}`,
        outputText,
        exitCode: result.status === "completed" ? 0 : result.status === "timed_out" ? 124 : 1,
        changedFiles: result.changedFiles,
        metadata: {
          taskId: result.taskId,
          engine: result.engine,
          sessionId: result.sessionId,
          status: result.status,
          usage: result.usage,
        },
      };
    },
  };
}
