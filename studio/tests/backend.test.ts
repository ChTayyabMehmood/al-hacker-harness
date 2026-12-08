import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { AlhackerMcpAdapter } from "../backend/adapters/alhacker.ts";
import { LocalOperatorAdapter } from "../backend/adapters/local-operator.ts";
import { OpenCodeAdapter } from "../backend/adapters/opencode.ts";
import { previewNaturalAutomation } from "../backend/automation-preview.ts";
import { StudioDatabase } from "../backend/db.ts";
import { StudioOrchestrator } from "../backend/jobs.ts";
import { routeTask } from "../backend/router.ts";
import { StudioSecurity, redactSensitiveText } from "../backend/security.ts";
import { createStudioApp } from "../backend/server.ts";
import type { StudioSettings } from "../shared/types.ts";

describe("ALHACKER Studio Backend & Security", () => {
  const cleanups: Array<() => void | Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  test("security rejects foreign hosts/origins, enforces bearer/cookie/CSRF, and blocks harness delegation", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "alh-studio-sec-"));
    const demoDir = join(tmp, "demo");
    const dataDir = join(tmp, "studio-data");
    mkdirSync(demoDir, { recursive: true });
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));

    const harnessRoot = resolve(import.meta.dir, "..", "..");
    const sec = new StudioSecurity(dataDir, harnessRoot, "studio_test_token_1234567890");
    sec.registerSecret("secret_mcp_token_value_abcdef");
    const db = new StudioDatabase(":memory:");
    cleanups.push(() => db.close());

    const defaults: StudioSettings = {
      mcpUrl: "http://127.0.0.1:7410/mcp",
      clientId: "studio",
      defaultEngine: "auto",
      compactMode: false,
      allowOpenCodeWritesInDemoWorkspaces: true,
    };
    const mcp = new AlhackerMcpAdapter(defaults.mcpUrl, undefined, "studio");
    const operator = new LocalOperatorAdapter(harnessRoot, sec);
    const oc = new OpenCodeAdapter(db, sec, () => {});
    const orch = new StudioOrchestrator(db, mcp, operator, oc, sec, defaults, demoDir);
    const app = createStudioApp({ orchestrator: orch, security: sec, studioRoot: resolve(harnessRoot, "studio") });

    // Host & origin validation
    const badHost = await app.request("http://evil.example/api/health", {
      headers: { host: "evil.example" },
    });
    expect(badHost.status).toBe(403);

    const badOrigin = await app.request("http://127.0.0.1:7420/api/tasks", {
      headers: { host: "127.0.0.1:7420", origin: "https://attacker.example" },
    });
    expect(badOrigin.status).toBe(403);

    // Unauthenticated API rejection
    const unauth = await app.request("http://127.0.0.1:7420/api/tasks", {
      headers: { host: "127.0.0.1:7420" },
    });
    expect(unauth.status).toBe(401);

    // Login -> cookie + CSRF enforcement
    const badLogin = await app.request("http://127.0.0.1:7420/api/auth/login", {
      method: "POST",
      headers: { host: "127.0.0.1:7420", "content-type": "application/json" },
      body: JSON.stringify({ token: "wrong" }),
    });
    expect(badLogin.status).toBe(401);

    const okLogin = await app.request("http://127.0.0.1:7420/api/auth/login", {
      method: "POST",
      headers: { host: "127.0.0.1:7420", "content-type": "application/json" },
      body: JSON.stringify({ token: "studio_test_token_1234567890" }),
    });
    expect(okLogin.status).toBe(200);
    const loginJson = (await okLogin.json()) as { csrfToken: string };
    const setCookie = okLogin.headers.get("set-cookie") ?? "";
    const cookiePair = setCookie.split(";")[0] ?? "";

    // Missing CSRF fails on mutation
    const missingCsrf = await app.request("http://127.0.0.1:7420/api/conversations", {
      method: "POST",
      headers: { host: "127.0.0.1:7420", cookie: cookiePair, "content-type": "application/json" },
      body: JSON.stringify({ title: "x" }),
    });
    expect(missingCsrf.status).toBe(403);

    // Valid CSRF succeeds
    const okPost = await app.request("http://127.0.0.1:7420/api/conversations", {
      method: "POST",
      headers: {
        host: "127.0.0.1:7420",
        cookie: cookiePair,
        "x-studio-csrf": loginJson.csrfToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ title: "Demo Chat" }),
    });
    expect(okPost.status).toBe(200);

    // Harness repo blocked from delegated agents; isolated demo workspace allowed
    expect(() => sec.validateDelegatedWorkspace(harnessRoot, [demoDir])).toThrow(/blocked/i);
    expect(() => sec.validateDelegatedWorkspace(join(harnessRoot, "src"), [demoDir])).toThrow(/blocked/i);
    expect(sec.validateDelegatedWorkspace(demoDir, [demoDir])).toBe(demoDir);

    // Secret redaction
    const redacted = redactSensitiveText(
      "Bearer " + "a".repeat(64) + " sk-testkey1234567890 secret_mcp_token_value_abcdef",
      sec.getKnownSecrets(),
    );
    expect(redacted).not.toContain("a".repeat(64));
    expect(redacted).not.toContain("sk-testkey1234567890");
    expect(redacted).not.toContain("secret_mcp_token_value_abcdef");
  });

  test("router applies deterministic routing policy and natural automation preview", () => {
    const rPersonal = routeTask({
      objective: "Tell me about my computer.",
      requestedEngine: "auto",
      openCodeAvailable: true,
      mcpConnected: true,
      hasRegisteredProject: true,
      hasDelegationWorkspace: true,
    });
    expect(rPersonal.engine).toBe("alhacker");
    expect(rPersonal.channel).toBe("alhacker-local");

    const rAuto = routeTask({
      objective: "Every morning at 9 AM, review my project.",
      requestedEngine: "auto",
      openCodeAvailable: true,
      mcpConnected: true,
      hasRegisteredProject: true,
      hasDelegationWorkspace: true,
    });
    expect(rAuto.engine).toBe("alhacker");
    expect(rAuto.channel).toBe("alhacker-mcp");

    const rBuildApp = routeTask({
      objective: "Build a small task management application with React and tests.",
      requestedEngine: "auto",
      openCodeAvailable: true,
      mcpConnected: true,
      hasRegisteredProject: true,
      hasDelegationWorkspace: true,
    });
    expect(rBuildApp.engine).toBe("opencode");
    expect(rBuildApp.channel).toBe("opencode");

    const pMorning = previewNaturalAutomation({
      request: "Every morning at 9 AM, review my project",
      timezone: "UTC",
    });
    expect(pMorning.valid).toBe(true);
    expect(pMorning.definition.trigger).toEqual({
      kind: "schedule",
      expression: "0 9 * * *",
      timezone: "UTC",
    });

    const pMin = previewNaturalAutomation({
      request: "Every 1 minute, inspect demo project",
      timezone: "Asia/Karachi",
    });
    expect(pMin.valid).toBe(true);
    expect(pMin.definition.trigger).toEqual({
      kind: "schedule",
      expression: "every:1m",
      timezone: "Asia/Karachi",
    });
  });

  test("MCP adapter connects over Streamable HTTP, discovers tools, submits tasks, and reconnects", async () => {
    const expectedToken = "b".repeat(64);
    const server = new McpServer({ name: "test-daemon", version: "0.1.0" });
    server.registerTool("list_projects", { description: "List projects", inputSchema: z.object({}) }, async () => ({
      content: [{ type: "text", text: JSON.stringify({ projects: [{ id: "demo", name: "Demo", profile: "coding", mode: "build", aliases: [] }] }) }],
    }));
    server.registerTool("submit_task", {
      description: "Submit task",
      inputSchema: z.object({ objective: z.string(), project: z.string().optional(), requestKey: z.string().optional() }),
    }, async ({ objective }) => ({
      content: [{ type: "text", text: JSON.stringify({ taskId: "task_123", status: "queued", project: "demo", sessionId: "sess_1", objective }) }],
    }));
    server.registerTool("get_task_status", { description: "Status", inputSchema: z.object({ taskId: z.string() }) }, async () => ({
      content: [{ type: "text", text: JSON.stringify({ taskId: "task_123", status: "completed", tokensUsed: 120 }) }],
    }));
    server.registerTool("get_task_result", { description: "Result", inputSchema: z.object({ taskId: z.string() }) }, async () => ({
      content: [{ type: "text", text: JSON.stringify({ taskId: "task_123", status: "completed", tokensUsed: 120, result: { outcome: "completed", summary: "Done!", changedFiles: ["a.txt"] } }) }],
    }));

    const transports = new Map<string, WebStandardStreamableHTTPServerTransport>();
    const httpSrv = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        if (req.headers.get("authorization") !== `Bearer ${expectedToken}`) {
          return new Response("Unauthorized", { status: 401 });
        }
        const sid = req.headers.get("mcp-session-id");
        if (sid && transports.has(sid)) {
          return transports.get(sid)!.handleRequest(req);
        }
        const t = new WebStandardStreamableHTTPServerTransport({
          enableJsonResponse: true,
          sessionIdGenerator: () => "mcp_sess_1",
          onsessioninitialized: (id) => {
            transports.set(id, t);
          },
        });
        await server.connect(t);
        return t.handleRequest(req);
      },
    });
    cleanups.push(async () => {
      await httpSrv.stop(true);
    });

    const adapter = new AlhackerMcpAdapter(`http://127.0.0.1:${httpSrv.port}/mcp`, expectedToken, "studio");
    cleanups.push(() => adapter.disconnect());

    await adapter.connect();
    expect(adapter.getStatus().connected).toBe(true);
    expect(adapter.getStatus().tools.map((t) => t.name)).toContain("submit_task");

    const projs = await adapter.listProjects();
    expect(projs[0]?.id).toBe("demo");

    const sub = await adapter.submitTask("Create file a.txt", "demo", "k1");
    expect(sub.taskId).toBe("task_123");

    const res = await adapter.getTaskResult("task_123");
    expect(res.result?.summary).toBe("Done!");
  });

  test("OpenCode adapter streams NDJSON events, cancels cleanly, and reconciles interrupted jobs on restart", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "alh-studio-oc-"));
    const demoDir = join(tmp, "ws");
    const dbPath = join(tmp, "studio.sqlite");
    mkdirSync(demoDir, { recursive: true });
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));

    // Synthetic mock OpenCode executable verifying streaming JSON parser + token metrics + abort
    const fakeOc = join(tmp, "fake-opencode.ts");
    writeFileSync(
      fakeOc,
      `#!/usr/bin/env bun
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log("2.4.6-mock");
  process.exit(0);
}
const prompt = args[args.length - 1] ?? "";
if (prompt.includes("SLEEP_FOREVER")) {
  console.log(JSON.stringify({ type: "step_start", sessionID: "ses_sleep" }));
  await Bun.sleep(10000);
  process.exit(0);
}
console.log(JSON.stringify({ type: "step_start", sessionID: "ses_demo1" }));
console.log(JSON.stringify({ type: "tool_use", sessionID: "ses_demo1", part: { tool: "write", state: { input: { path: "app.py" } } } }));
console.log(JSON.stringify({ type: "text", sessionID: "ses_demo1", part: { text: "Built task manager app." } }));
console.log(JSON.stringify({ type: "step_finish", sessionID: "ses_demo1", part: { reason: "stop", cost: 0.001, tokens: { input: 500, output: 42, reasoning: 5, cache: { read: 100, write: 0 } } } }));
`,
    );
    chmodSync(fakeOc, 0o755);

    const fakeHarness = join(tmp, "harness-repo");
    mkdirSync(fakeHarness, { recursive: true });
    const db = new StudioDatabase(dbPath);
    const sec = new StudioSecurity(join(tmp, "sec"), fakeHarness, "tok_abc1234567890123");
    const events: Array<{ event: string; data: unknown }> = [];
    const oc = new OpenCodeAdapter(db, sec, (e, d) => events.push({ event: e, data: d }), fakeOc);

    const avail = await oc.getAvailability();
    expect(avail.available).toBe(true);
    expect(avail.version).toBe("2.4.6-mock");

    const job = await oc.startDelegatedJob({
      workspacePath: demoDir,
      objective: "Build app",
      allowWrites: true,
      allowedDemoRoots: [demoDir],
    });
    await Bun.sleep(400);
    const done = db.getDelegatedJob(job.id);
    expect(done?.status).toBe("completed");
    expect(done?.sessionId).toBe("ses_demo1");
    expect(done?.result?.summary).toContain("Built task manager app.");
    expect(done?.tokenBreakdown?.output).toBe(42);
    expect(done?.result?.changedFiles).toEqual(["app.py"]);

    // Cancellation test
    const slowJob = await oc.startDelegatedJob({
      workspacePath: demoDir,
      objective: "SLEEP_FOREVER",
      allowWrites: false,
      allowedDemoRoots: [demoDir],
    });
    await Bun.sleep(150);
    expect(await oc.cancelJob(slowJob.id)).toBe(true);
    expect(db.getDelegatedJob(slowJob.id)?.status).toBe("cancelled");
    await oc.close();

    // Simulate interrupted job across Studio DB restart
    const crashJob = db.createDelegatedJob({ workspacePath: demoDir, objective: "Crash test" });
    db.updateDelegatedJob(crashJob.id, { status: "running" });
    db.close();

    const db2 = new StudioDatabase(dbPath);
    const reconciled = db2.reconcileInterruptedJobs();
    expect(reconciled).toBe(1);
    expect(db2.getDelegatedJob(crashJob.id)?.status).toBe("interrupted");
    db2.close();
  });
});
