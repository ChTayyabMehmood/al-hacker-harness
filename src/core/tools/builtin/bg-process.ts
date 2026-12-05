import { z } from "zod";
import type { BackgroundProcessManager } from "../../../infrastructure/process/bg-manager.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

export function createBgProcessTools(
  bgManager: BackgroundProcessManager,
): ToolDefinition<unknown>[] {
  const BgStartSchema = z.object({
    command: z.string().min(1),
    cwd: z.string().default("."),
  });

  const bgStartTool: ToolDefinition<z.infer<typeof BgStartSchema>> = {
    name: "bg_start",
    verb: "BgStart",
    description:
      "Start a supervised background process (e.g. dev server, watcher) inside the workspace and capture logs.",
    category: "execute",
    risk: "high",
    readOnly: false,
    concurrencySafe: false,
    profiles: ["coding"],
    inputSchema: BgStartSchema,
    canApproveSession() {
      return false;
    },
    describeTarget(input) {
      return input.command.slice(0, 72);
    },
    resolvePath(input) {
      return input.cwd || ".";
    },
    describeReason(input) {
      return `Start background process: ${input.command}`;
    },
    async execute(input, ctx) {
      const resolvedCwd = resolveCanonicalTarget(input.cwd || ".", ctx.workspaceRoot);
      const row = bgManager.start({
        sessionId: ctx.sessionId,
        command: input.command,
        cwd: resolvedCwd.canonicalPath,
        knownSecrets: ctx.knownSecrets,
      });
      return {
        summary: `Started ${row.id} (pid ${row.pid})`,
        outputText: JSON.stringify(row, null, 2),
        metadata: { processId: row.id, pid: row.pid, logPath: row.logPath },
      };
    },
  };

  const BgListSchema = z.object({
    sessionOnly: z.boolean().default(true),
  });

  const bgListTool: ToolDefinition<z.infer<typeof BgListSchema>> = {
    name: "bg_list",
    verb: "BgList",
    description: "List supervised background processes started in this session or workspace.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    profiles: ["coding"],
    inputSchema: BgListSchema,
    describeTarget() {
      return "background processes";
    },
    async execute(input, ctx) {
      const rows = bgManager.list(input.sessionOnly ? ctx.sessionId : undefined);
      if (rows.length === 0) {
        return {
          summary: "0 background process(es)",
          outputText: "No background processes recorded.",
        };
      }
      const lines = rows.map(
        (r) =>
          `${r.id} [${r.status}${r.exitCode !== undefined ? ` exit=${r.exitCode}` : ""}] pid=${r.pid} cmd="${r.command}"`,
      );
      return {
        summary: `${rows.length} background process(es)`,
        outputText: lines.join("\n"),
      };
    },
  };

  const BgLogsSchema = z.object({
    id: z.string().min(1),
    tailLines: z.number().int().min(1).max(500).default(80),
  });

  const bgLogsTool: ToolDefinition<z.infer<typeof BgLogsSchema>> = {
    name: "bg_logs",
    verb: "BgLogs",
    description: "Read recent stdout/stderr log lines from a background process.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    profiles: ["coding"],
    inputSchema: BgLogsSchema,
    describeTarget(input) {
      return input.id;
    },
    async execute(input, ctx) {
      const logs = bgManager.readLogs(input.id, input.tailLines, ctx.knownSecrets);
      return {
        summary: `${logs.process.id} (${logs.process.status}, ${logs.totalLines} lines)`,
        outputText:
          logs.content ||
          `Process ${logs.process.id} (${logs.process.status}) has produced no output yet.`,
      };
    },
  };

  const BgStopSchema = z.object({
    id: z.string().min(1),
  });

  const bgStopTool: ToolDefinition<z.infer<typeof BgStopSchema>> = {
    name: "bg_stop",
    verb: "BgStop",
    description: "Gracefully terminate a supervised background process group (SIGTERM -> SIGKILL).",
    category: "execute",
    risk: "medium",
    readOnly: false,
    concurrencySafe: false,
    profiles: ["coding"],
    inputSchema: BgStopSchema,
    describeTarget(input) {
      return input.id;
    },
    describeReason(input) {
      return `Stop background process ${input.id}`;
    },
    async execute(input) {
      const updated = await bgManager.stop(input.id);
      return {
        summary: `Stopped ${updated.id} (${updated.status})`,
        outputText: JSON.stringify(updated, null, 2),
      };
    },
  };

  return [
    bgStartTool as ToolDefinition<unknown>,
    bgListTool as ToolDefinition<unknown>,
    bgLogsTool as ToolDefinition<unknown>,
    bgStopTool as ToolDefinition<unknown>,
  ];
}
