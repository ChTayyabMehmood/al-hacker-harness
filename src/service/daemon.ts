import { existsSync, lstatSync, realpathSync, unlinkSync } from "node:fs";
import { resolve, join } from "node:path";
import { loadConfig } from "../config/schema.ts";
import { HarnessRuntime, type HarnessRuntimeOptions } from "../core/runtime.ts";
import { getDefaultDataDir } from "../infrastructure/credentials/store.ts";
import { HarnessError } from "../shared/errors.ts";
import { ExecutionService, LOCAL_OWNER } from "./execution.ts";
import { acquireServiceLease, servicePaths } from "./lease.ts";
import { publicError, serveTaskMcp } from "./mcp.ts";
import { localRequest } from "./protocol.ts";

export function startDaemon(
  options: {
    dataDir?: string;
    port?: number;
    schedules?: boolean;
    runtime?: HarnessRuntimeOptions;
  } = {},
) {
  const dataDir = resolve(options.dataDir ?? getDefaultDataDir());
  const paths = servicePaths(dataDir);
  const release = acquireServiceLease(dataDir);
  let runtime: HarnessRuntime | undefined;
  let service: ExecutionService | undefined;
  let http: ReturnType<typeof serveTaskMcp> | undefined;
  try {
    // Bind only after taking the lock. A stale socket cannot represent a live daemon.
    if (existsSync(paths.socket)) {
      if (!lstatSync(paths.socket).isSocket()) throw new Error("Control path is not a socket");
      unlinkSync(paths.socket);
    }
    runtime = new HarnessRuntime({
      userDataDir: dataDir,
      dbPath: join(dataDir, "alhacker.sqlite"),
      artifactDir: join(dataDir, "artifacts"),
      config: loadConfig(),
      ...options.runtime,
      managedExecution: true,
    });
    const agent = runtime;
    service = new ExecutionService(agent, realpathSync(dataDir));
    const execution = service;
    if (options.port !== undefined) http = serveTaskMcp(execution, options.port);
    let closing: Promise<void> | undefined;
    const status = () => ({
      running: true,
      stopping: !!closing,
      pid: process.pid,
      mcpPort: http?.port ?? null,
    });
    const control = Bun.serve({
      unix: paths.socket,
      maxRequestBodySize: 64 * 1024,
      async fetch(request) {
        if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
        const credential = request.headers.get("authorization");
        const owner = credential === null ? LOCAL_OWNER : execution.identify(credential);
        if (!owner) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
        try {
          const call = localRequest.parse(await request.json());
          if (closing && call.action !== "status")
            throw new HarnessError("CONFLICT", "Daemon is shutting down");
          if (call.action !== "tool" && owner !== LOCAL_OWNER)
            throw new HarnessError("PERMISSION_DENIED", "Local operator only");
          switch (call.action) {
            case "tool": {
              if (call.asClient && owner !== LOCAL_OWNER)
                throw new HarnessError("PERMISSION_DENIED", "Local operator only");
              return success(
                execution.invoke(call.asClient ?? owner, call.name, call.input, call.selected),
              );
            }
            case "status":
              return success(status());
            case "stop": {
              setTimeout(() => {
                void close();
              }, 10);
              return success({ stopping: true });
            }
            case "add_project":
              return success(execution.addProject(call.project));
            case "ensure_project":
              return success(execution.ensureProject(call.project));
            case "create_client":
              return success(execution.createClient(call.client));
            case "rotate_client":
              return success(execution.rotateClient(call.client));
            case "grant":
            case "revoke":
              return success(execution.grant(call.client, call.project, call.action === "grant"));
            case "approvals":
              return success({ approvals: execution.pending() });
            case "decide":
              return success(execution.decide(call.approvalId, call.allow));
          }
        } catch (error) {
          return Response.json({ ok: false, error: publicError(error) }, { status: 400 });
        }
      },
    });
    const scheduler = setInterval(() => {
      try {
        execution.tickAutomations();
        execution.refreshScheduleRuns();
        if (options.schedules) execution.queueSchedules();
      } catch (error) {
        process.stderr.write(`Schedule queue: ${publicError(error)}\n`);
      }
    }, 1000);
    function close() {
      closing ??= (async () => {
        clearInterval(scheduler);
        try {
          await Promise.all([http?.close(), execution.close()]);
          await control.stop(true);
        } finally {
          try {
            agent.close();
            if (existsSync(paths.socket)) unlinkSync(paths.socket);
          } finally {
            release();
          }
        }
      })();
      return closing;
    }
    return { status, close };
  } catch (error) {
    void http?.close();
    service?.close().finally(() => {
      runtime?.close();
      release();
    });
    if (!service) {
      runtime?.close();
      release();
    }
    throw error;
  }
}

function success(value: unknown): Response {
  return Response.json({ ok: true, value });
}
