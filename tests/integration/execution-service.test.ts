import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { callDaemon } from "../../src/service/client.ts";

async function eventually<T>(read: () => Promise<T>, matches: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 160; attempt++) {
    const value = await read();
    if (matches(value)) return value;
    await Bun.sleep(25);
  }
  throw new Error("Service condition timed out");
}

test("separate daemon accepts SDK MCP clients, approves tools locally, continues, cancels and recovers", async () => {
  const root = mkdtempSync(join(tmpdir(), "alhacker-service-"));
  const dataDir = join(root, "data");
  const workspace = join(root, "workspace");
  mkdirSync(workspace);
  writeFileSync(join(workspace, "source.txt"), "Source evidence");
  const env = { ...process.env, ALHACKER_DATA_DIR: dataDir };
  const spawn = (phase: "initial" | "recovered" = "initial") =>
    Bun.spawn([process.execPath, "tests/fixtures/execution-daemon.ts", phase], {
      env,
      stdout: "ignore",
      stderr: "inherit",
    });
  const local = (args: Parameters<typeof callDaemon>[0]) => callDaemon(args, { dataDir });
  let daemon = spawn();
  const clients: Client[] = [];
  const tokenSchema = z.object({ token: z.string() });
  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw new Error(JSON.stringify(result.content));
    return z.record(z.string(), z.unknown()).parse(result.structuredContent);
  };
  try {
    const start = () =>
      eventually(
        () => local({ action: "status" }).catch(() => ({}) as Record<string, unknown>),
        (status) => status.running === true,
      );
    const opened = await start();
    const duplicate = Bun.spawn([process.execPath, "tests/fixtures/execution-daemon.ts"], {
      env,
      stdout: "ignore",
      stderr: "ignore",
    });
    expect(await duplicate.exited).not.toBe(0);
    await local({
      action: "add_project",
      project: {
        id: "demo",
        path: workspace,
        name: "Demo",
        aliases: ["sample"],
        profile: "coding",
        mode: "build",
      },
    });
    const alice = tokenSchema.parse(
      await local({ action: "create_client", client: "alice" }),
    ).token;
    const bob = tokenSchema.parse(await local({ action: "create_client", client: "bob" })).token;
    await local({ action: "grant", client: "alice", project: "demo" });
    const connect = async (port: unknown, token: string) => {
      const client = new Client({ name: "independent-http", version: "1.0.0" });
      clients.push(client);
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      );
      return client;
    };
    const http = await connect(opened.mcpPort, alice);
    const other = await connect(opened.mcpPort, bob);
    const unauthorized = await fetch(`http://127.0.0.1:${opened.mcpPort}/mcp`);
    expect(unauthorized.status).toBe(401);
    expect((await http.listTools()).tools).toHaveLength(16);
    expect(await call(http, "get_system_info")).toMatchObject({
      platform: process.platform,
      architecture: process.arch,
    });
    expect((await call(other, "list_projects")).projects).toEqual([]);
    expect((await call(http, "select_project", { project: "sample" })).project).toBe("demo");
    await call(http, "remember", { title: "Private", content: "A private note" });
    expect((await call(http, "recall", { query: "private" })).memories).toHaveLength(1);
    const request = { objective: "Read the source and create a report", requestKey: "demo-1" };
    const submitted = await call(http, "submit_task", request);
    expect(submitted.status).toBe("queued");
    const taskId = z.string().parse(submitted.taskId);
    expect((await call(http, "submit_task", request)).taskId).toBe(taskId);
    expect((await other.callTool({ name: "get_task_status", arguments: { taskId } })).isError).toBe(
      true,
    );

    await local({ action: "grant", client: "bob", project: "demo" });
    await call(other, "select_project", { project: "demo" });
    expect((await call(other, "recall", { query: "private" })).memories).toEqual([]);
    expect((await other.callTool({ name: "get_task_result", arguments: { taskId } })).isError).toBe(
      true,
    );
    expect((await other.callTool({ name: "cancel_task", arguments: { taskId } })).isError).toBe(
      true,
    );

    const stdio = new Client({ name: "independent-stdio", version: "1.0.0" });
    clients.push(stdio);
    await stdio.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["src/cli/index.ts", "mcp", "serve"],
        env: { ...env, ALHACKER_MCP_TOKEN: alice } as Record<string, string>,
      }),
    );
    expect((await stdio.listTools()).tools).toHaveLength(16);
    await http.close();
    await eventually(
      () => call(stdio, "get_task_status", { taskId }),
      (value) => value.status === "waiting_approval",
    );
    // A real interactive CLI can inspect the daemon and close while its task stays active.
    let terminalOutput = "";
    const decoder = new TextDecoder();
    const terminal = Bun.spawn(
      [process.execPath, "src/cli/index.ts", "--cwd", workspace, "--no-color"],
      {
        env: { ...env, TERM: "xterm-256color" },
        terminal: {
          cols: 100,
          rows: 30,
          data(_, bytes) {
            terminalOutput += decoder.decode(bytes, { stream: true });
          },
        },
      },
    );
    try {
      await eventually(
        async () => terminalOutput,
        (output) => output.includes("ALHACKER"),
      );
      terminal.terminal?.write("/daemon\r");
      await eventually(
        async () => terminalOutput,
        (output) => output.includes("mcpPort"),
      );
      terminal.terminal?.write("/exit\r");
      expect(await terminal.exited).toBe(0);
    } finally {
      if (terminal.exitCode === null) terminal.kill();
      await terminal.exited;
      terminal.terminal?.close();
    }
    expect((await call(stdio, "get_task_status", { taskId })).status).toBe("waiting_approval");
    const waits = await call(stdio, "list_pending_approvals");
    const approvals = z
      .array(z.object({ approvalId: z.string(), taskId: z.string() }))
      .parse(waits.approvals);
    const approval = approvals[0];
    if (!approval) throw new Error("Expected persisted approval");
    expect(approval.taskId).toBe(taskId);
    await expect(
      callDaemon(
        { action: "decide", approvalId: approval.approvalId, allow: true },
        { token: alice, dataDir },
      ),
    ).rejects.toThrow("Local operator only");
    await local({ action: "decide", approvalId: approval.approvalId, allow: true });
    const result = await eventually(
      () => call(stdio, "get_task_result", { taskId }),
      (value) => value.status === "completed",
    );
    expect(result.result).toMatchObject({
      summary: "Read the source and wrote the report.",
      changedFiles: ["report.txt"],
    });
    expect(result.completedModelSteps).toBe(3);
    expect(readFileSync(join(workspace, "report.txt"), "utf8")).toBe("Fixture report");

    const continued = await call(stdio, "continue_task", {
      taskId,
      objective: "Continue the conversation",
    });
    await eventually(
      () => call(stdio, "get_task_result", { taskId: continued.taskId }),
      (value) => value.status === "completed",
    );
    const cancelled = await call(stdio, "submit_task", { objective: "Wait", project: "demo" });
    await eventually(
      () => call(stdio, "get_task_status", cancelled),
      (value) => value.currentActivity === "Generating response",
    );
    expect((await call(stdio, "cancel_task", cancelled)).cancellation).toBe("requested");
    await eventually(
      () => call(stdio, "get_task_status", cancelled),
      (value) => value.status === "cancelled",
    );
    const abandoned = await call(stdio, "submit_task", { objective: "Interrupt", project: "demo" });
    await eventually(
      () => call(stdio, "get_task_status", abandoned),
      (value) => value.status === "waiting_approval",
    );
    const saved = await call(stdio, "submit_task", {
      objective: "Run after restart",
      project: "demo",
    });
    expect(saved.status).toBe("queued");
    daemon.kill("SIGKILL");
    await daemon.exited;
    daemon = spawn("recovered");
    const restarted = await start();
    const reconnected = await connect(restarted.mcpPort, alice);
    expect((await call(reconnected, "get_task_status", abandoned)).status).toBe("interrupted");
    expect((await call(reconnected, "get_task_result", { taskId })).status).toBe("completed");
    expect((await call(reconnected, "list_pending_approvals")).approvals).toEqual([]);
    expect(existsSync(join(workspace, "interrupted.txt"))).toBe(false);
    const queued = await eventually(
      () => call(reconnected, "get_task_result", saved),
      (value) => value.status === "completed",
    );
    expect(queued.result).toMatchObject({ summary: "Queued work survived restart." });
    const resumed = await call(reconnected, "continue_task", {
      taskId: abandoned.taskId,
      objective: "Check the interruption and report",
    });
    const recovered = await eventually(
      () => call(reconnected, "get_task_result", resumed),
      (value) => value.status === "completed",
    );
    expect(recovered.result).toMatchObject({
      summary: "Recovered conversation without replaying the old write.",
    });
    expect(existsSync(join(workspace, "interrupted.txt"))).toBe(false);
    const rotated = tokenSchema.parse(
      await local({ action: "rotate_client", client: "alice" }),
    ).token;
    expect(
      (
        await fetch(`http://127.0.0.1:${restarted.mcpPort}/mcp`, {
          headers: { Authorization: `Bearer ${alice}` },
        })
      ).status,
    ).toBe(401);
    const fresh = await connect(restarted.mcpPort, rotated);
    expect((await call(fresh, "get_task_status", { taskId })).status).toBe("completed");
    await local({ action: "stop" });
    expect(await daemon.exited).toBe(0);
  } finally {
    await Promise.allSettled(clients.map((client) => client.close()));
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
    await daemon.exited;
    rmSync(root, { recursive: true, force: true });
  }
}, 20_000);
