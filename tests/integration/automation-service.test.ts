import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { callDaemon } from "../../src/service/client.ts";

const object = z.record(z.string(), z.unknown());
const string = z.string();
const statuses = z.array(z.object({ state: z.string() }));

async function waitFor<T>(
  read: () => Promise<T>,
  filter: (value: T) => boolean,
  timeout = 8000,
): Promise<T> {
  const until = Date.now() + timeout;
  let value: T;
  do {
    value = await read();
    if (filter(value)) return value;
    await Bun.sleep(180);
  } while (Date.now() < until);
  throw new Error(`Timed out waiting on the automation daemon: ${JSON.stringify(value)}`);
}

test("daemon executes a restart-persistent schedule, application events, workspace changes and scoped HTTP webhooks", async () => {
  const root = mkdtempSync(join(tmpdir(), "automation-daemon-"));
  const dataDir = join(root, "data");
  const project = join(root, "repo");
  mkdirSync(project);
  const env = { ...process.env, ALHACKER_DATA_DIR: dataDir };
  writeFileSync(join(project, "watched.txt"), "before");
  const spawn = () =>
    Bun.spawn([process.execPath, "tests/fixtures/automation-daemon.ts"], {
      env,
      stdout: "ignore",
      stderr: "inherit",
    });
  const local = (request: Parameters<typeof callDaemon>[0]) => callDaemon(request, { dataDir });
  const clients: Client[] = [];
  let daemon = spawn();
  const ready = () =>
    waitFor(
      () => local({ action: "status" }).catch(() => ({}) as Record<string, unknown>),
      (status) => status.running === true,
    );
  const token = async (id: string) =>
    string.parse((await local({ action: "create_client", client: id })).token);
  const connect = async (port: unknown, token: string) => {
    const client = new Client({ name: "automation-sdk-test", version: "1.0.0" });
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    return client;
  };
  function caller(client: Client) {
    return async (name: string, input: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: input });
      if (result.isError) throw new Error(JSON.stringify(result.content));
      return object.parse(result.structuredContent);
    };
  }
  const completed = (call: ReturnType<typeof caller>, id: unknown) =>
    waitFor(
      () => call("automation_manage", { action: "history", automationId: id }),
      (history) => statuses.parse(history.runs).some((run) => run.state === "completed"),
    );
  try {
    const initial = await ready();
    await local({
      action: "add_project",
      project: { id: "demo", name: "Automation repo", path: project },
    });
    const alice = await token("alice");
    const bob = await token("bob");
    await local({ action: "grant", client: "alice", project: "demo" });
    await local({ action: "grant", client: "bob", project: "demo" });
    const first = await connect(initial.mcpPort, alice);
    const create = caller(first);
    await create("automation_workflow", {
      action: "save",
      id: "collect",
      project: "demo",
      steps: ["Collect", "Summarize"],
    });
    const once = await create("automation_create", {
      natural: { project: "demo", request: "In 3 seconds, write a status summary" },
    });
    await first.close();
    await local({ action: "stop" });
    expect(await daemon.exited).toBe(0);

    daemon = spawn();
    const next = await ready();
    const owner = await connect(next.mcpPort, alice);
    const callerAlice = caller(owner);
    const other = await connect(next.mcpPort, bob);
    const callerBob = caller(other);
    const wrong = await other.callTool({
      name: "automation_manage",
      arguments: { action: "show", automationId: once.automationId },
    });
    expect(wrong.isError).toBe(true);
    const delivered = await completed(callerAlice, once.automationId);
    expect(delivered.runs).toHaveLength(1);
    expect(
      (await callerBob("automation_manage", { action: "notifications" })).notifications,
    ).toEqual([]);
    expect(
      (await callerAlice("automation_manage", { action: "notifications" })).notifications,
    ).toHaveLength(1);
    const newAutomation = (
      name: string,
      trigger: Record<string, unknown>,
      extra: Record<string, unknown> = { steps: ["Inspect status"] },
    ) =>
      callerAlice("automation_create", {
        definition: { name, project: "demo", trigger, ...extra },
      });

    const watched = await newAutomation("Workspace change", {
      kind: "file",
      path: "watched.txt",
      event: "changed",
    });
    writeFileSync(join(project, "watched.txt"), "modified content");
    await completed(callerAlice, watched.automationId);
    await callerAlice("automation_manage", { action: "pause", automationId: watched.automationId });
    const edited = await callerAlice("automation_manage", {
      action: "edit",
      automationId: watched.automationId,
      patch: { name: "Watch status" },
    });
    expect(edited.name).toBe("Watch status");
    expect(
      (
        await callerAlice("automation_manage", {
          action: "resume",
          automationId: watched.automationId,
        })
      ).state,
    ).toBe("active");
    expect(
      (
        await callerAlice("automation_manage", {
          action: "cancel",
          automationId: watched.automationId,
        })
      ).state,
    ).toBe("cancelled");

    const app = await newAutomation(
      "Build completed",
      { kind: "application", event: "build-finished" },
      { workflow: "collect", rememberResult: true },
    );
    const event = { project: "demo", event: "build-finished", eventKey: "build-42" };
    await expect(callerBob("automation_emit", event)).resolves.toEqual({ deliveries: [] });
    const delivery = await callerAlice("automation_emit", event);
    const retry = await callerAlice("automation_emit", event);
    expect(delivery.deliveries).toMatchObject([{ duplicate: false }]);
    expect(retry.deliveries).toMatchObject([{ duplicate: true }]);
    const workflow = await completed(callerAlice, app.automationId);
    expect(workflow.runs).toMatchObject([
      { tasks: [{ status: "completed" }, { status: "completed" }] },
    ]);
    await callerAlice("select_project", { project: "demo" });
    expect((await callerAlice("recall", { query: "Build" })).memories).toHaveLength(1);

    const webhook = await newAutomation("Webhook", { kind: "webhook" });
    const hookUrl = `http://127.0.0.1:${next.mcpPort}/automation-hooks/${webhook.automationId}`;
    const post = (secret: unknown) =>
      fetch(hookUrl, {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Idempotency-Key": "ping-1" },
        body: "UNTRUSTED_WEBHOOK_PAYLOAD",
      });
    expect((await post(alice)).status).toBe(403);
    expect((await post(webhook.webhookToken)).status).toBe(202);
    expect((await post(webhook.webhookToken)).status).toBe(200);
    await completed(callerAlice, webhook.automationId);
    await local({ action: "revoke", project: "demo", client: "alice" });
    expect((await post(webhook.webhookToken)).status).toBe(403);
    expect((await callerAlice("automation_manage", { action: "list" })).automations).toEqual([]);
    await local({ action: "stop" });
    expect(await daemon.exited).toBe(0);
  } finally {
    await Promise.allSettled(clients.map((client) => client.close()));
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
    await daemon.exited;
    rmSync(root, { recursive: true, force: true });
  }
}, 25_000);
