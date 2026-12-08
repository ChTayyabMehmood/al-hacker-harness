import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { ScriptedMockProvider } from "../../src/core/providers/mock.ts";
import { callDaemon } from "../../src/service/client.ts";
import { startDaemon } from "../../src/service/daemon.ts";
import { LocalOperatorAdapter } from "../backend/adapters/local-operator.ts";
import { XiaozhiBridgeManager } from "../backend/integrations/xiaozhi/bridge.ts";
import { XiaozhiStdioTransport } from "../backend/integrations/xiaozhi/transport.ts";
import { createStudioApp } from "../backend/server.ts";
import { StudioDatabase } from "../backend/db.ts";
import { StudioOrchestrator } from "../backend/jobs.ts";
import { AlhackerMcpAdapter } from "../backend/adapters/alhacker.ts";
import { OpenCodeAdapter } from "../backend/adapters/opencode.ts";
import {
  maskXiaozhiEndpoint,
  redactSensitiveText,
  StudioSecurity,
  validateXiaozhiEndpointUrl,
} from "../backend/security.ts";
import type { StudioSettings, XiaozhiStatusSnapshot } from "../shared/types.ts";

async function getFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((e) => (e ? rej(e) : res(port)));
    });
  });
}

async function waitFor<T>(
  check: () => T | Promise<T>,
  predicate: (val: T) => boolean,
  timeoutMs = 10_000,
  intervalMs = 150,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last!: T;
  while (Date.now() < deadline) {
    last = await check();
    if (predicate(last)) return last;
    await Bun.sleep(intervalMs);
  }
  throw new Error(`Timed out waiting after ${timeoutMs}ms. Last value: ${JSON.stringify(last)}`);
}

interface MockXiaozhiSocket {
  ws: Bun.ServerWebSocket<{ path: string }>;
  rpc(method: string, params?: Record<string, unknown>, id?: string | number): Promise<any>;
  notify(method: string, params?: Record<string, unknown>): void;
  sendRaw(raw: string): void;
  close(code?: number, reason?: string): void;
}

function createMockXiaozhiServer(options: {
  expectedToken?: string;
  authMode?: "accept" | "http401" | "ws4001";
} = {}) {
  let reqSeq = 1;
  const pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  const connections: MockXiaozhiSocket[] = [];
  const rawIncoming: string[] = [];
  let waitConnResolvers: Array<(c: MockXiaozhiSocket) => void> = [];

  const server = Bun.serve<{ path: string }>({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      const u = new URL(req.url);
      if (options.authMode === "http401") {
        return new Response("Unauthorized Xiaozhi token", { status: 401 });
      }
      if (options.expectedToken && u.searchParams.get("token") !== options.expectedToken) {
        return new Response("Forbidden token", { status: 403 });
      }
      if (srv.upgrade(req, { data: { path: u.pathname } })) {
        return;
      }
      return new Response("Mock Xiaozhi endpoint");
    },
    websocket: {
      open(ws) {
        if (options.authMode === "ws4001") {
          ws.close(4001, "Invalid Xiaozhi credential");
          return;
        }
        const handle: MockXiaozhiSocket = {
          ws,
          rpc(method, params = {}, id = `xz-${reqSeq++}`) {
            const key = String(id);
            return new Promise((resolve, reject) => {
              const timer = setTimeout(() => {
                pending.delete(key);
                reject(new Error(`Timeout waiting for reply to ${method} (id=${key})`));
              }, 12_000);
              pending.set(key, {
                resolve: (val) => {
                  clearTimeout(timer);
                  resolve(val);
                },
                reject: (err) => {
                  clearTimeout(timer);
                  reject(err);
                },
              });
              ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
            });
          },
          notify(method, params = {}) {
            ws.send(JSON.stringify({ jsonrpc: "2.0", method, params }));
          },
          sendRaw(raw: string) {
            ws.send(raw);
          },
          close(code = 1000, reason = "Server close") {
            ws.close(code, reason);
          },
        };
        connections.push(handle);
        const waiters = waitConnResolvers;
        waitConnResolvers = [];
        for (const w of waiters) w(handle);
      },
      message(_ws, msg) {
        const text = typeof msg === "string" ? msg : new TextDecoder("utf-8").decode(msg);
        rawIncoming.push(text);
        try {
          const parsed = JSON.parse(text) as { id?: string | number; result?: unknown; error?: any };
          if (parsed.id !== undefined && parsed.id !== null) {
            const entry = pending.get(String(parsed.id));
            if (entry) {
              pending.delete(String(parsed.id));
              entry.resolve(parsed);
            }
          }
        } catch {
          // Recorded raw for inspection if invalid.
        }
      },
      close() {
        for (const p of pending.values()) {
          p.reject(new Error("WebSocket connection closed while RPC in flight"));
        }
        pending.clear();
      },
    },
  });

  return {
    port: server.port,
    connections,
    rawIncoming,
    waitForConnection(index = connections.length, timeoutMs = 8_000): Promise<MockXiaozhiSocket> {
      if (connections[index]) return Promise.resolve(connections[index]!);
      return new Promise((res, rej) => {
        const timer = setTimeout(
          () => rej(new Error(`Timed out waiting for WS connection #${index}`)),
          timeoutMs,
        );
        waitConnResolvers.push((conn) => {
          if (connections[index] === conn || connections.length > index) {
            clearTimeout(timer);
            res(connections[index]!);
          } else {
            waitConnResolvers.push((next) => {
              if (connections[index] === next || connections.length > index) {
                clearTimeout(timer);
                res(connections[index]!);
              }
            });
          }
        });
      });
    },
    stop() {
      server.stop(true);
    },
  };
}

describe("Native Xiaozhi WebSocket MCP Integration", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  test("enforces wss:// URL policy, masks credentials, and redacts sensitive tokens", () => {
    const rawWss = "wss://api.xiaozhi.me/mcp/?token=eyJhbGciOiJIUzI1NiJ9.payloadsecret.sig1234abcd";
    expect(validateXiaozhiEndpointUrl(rawWss, false).hostname).toBe("api.xiaozhi.me");

    expect(() =>
      validateXiaozhiEndpointUrl("ws://api.xiaozhi.me/mcp/?token=abc1234567", true),
    ).toThrow(/loopback|localhost|Plain ws:\/\//i);
    expect(() => validateXiaozhiEndpointUrl("ws://127.0.0.1:8080/mcp/?token=abc", false)).toThrow(
      /Plain ws:\/\//i,
    );
    expect(validateXiaozhiEndpointUrl("ws://127.0.0.1:8080/mcp/?token=abc1234567", true).port).toBe(
      "8080",
    );
    expect(() => validateXiaozhiEndpointUrl("https://api.xiaozhi.me/mcp", true)).toThrow(
      /Unsupported Xiaozhi endpoint protocol/i,
    );

    const masked = maskXiaozhiEndpoint(rawWss);
    expect(masked.protocol).toBe("wss");
    expect(masked.host).toBe("api.xiaozhi.me");
    expect(masked.masked).not.toContain("payloadsecret");
    expect(masked.masked).toContain("••••abcd");

    const redacted = redactSensitiveText(
      `Connection failed to ${rawWss} with Bearer supersecretbearertoken123`,
      ["my_extra_secret_val"],
    );
    expect(redacted).not.toContain("payloadsecret");
    expect(redacted).not.toContain("supersecretbearertoken123");
    expect(redacted).toContain("[REDACTED_TOKEN]");
  });

  test("handles fragmented UTF-8 lines, rejects malformed/oversized stdout, and isolates stderr", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "alh-xz-stdio-"));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));

    const harnessRoot = resolve(import.meta.dir, "..", "..");
    const sec = new StudioSecurity(join(tmp, "sec"), harnessRoot, "studio_test_token_123456");
    sec.registerSecret("secret_xz_tok_998877");

    // Inline fixture script posing as `alhacker` (ignores args `mcp serve` and speaks stdio)
    const fixtureScript = join(tmp, "fake-stdio.ts");
    writeFileSync(
      fixtureScript,
      `
const decoder = new TextDecoder();
let buf = "";
console.error("boot debug token=secret_xz_tok_998877");
// Emit malformed non-JSON line on stdout first
process.stdout.write("NOT_VALID_JSON_BANNER\\n");
// Emit a fragmented multibyte UTF-8 JSON line across chunks
const msg1 = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { greeting: "你好 Xiaozhi 🚀 café" } }) + "\\n";
const bytes = new TextEncoder().encode(msg1);
process.stdout.write(bytes.subarray(0, 12));
await Bun.sleep(25);
process.stdout.write(bytes.subarray(12, 27));
await Bun.sleep(25);
process.stdout.write(bytes.subarray(27));
// Emit an oversized line (> 150 bytes cap) followed by another valid JSON message
const huge = JSON.stringify({ jsonrpc: "2.0", id: 99, result: { data: "X".repeat(300) } }) + "\\n";
process.stdout.write(huge);
await Bun.sleep(25);
process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { recovered: true } }) + "\\n");

for await (const chunk of Bun.stdin.stream()) {
  buf += decoder.decode(chunk);
  if (buf.includes("ping")) {
    console.error("stderr ping note");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 3, result: { pong: true } }) + "\\n");
    break;
  }
}
`,
    );

    const received: Array<Record<string, unknown>> = [];
    const malformed: string[] = [];
    const oversized: number[] = [];
    const stderrLines: string[] = [];

    const transport = new XiaozhiStdioTransport({
      binCmd: [process.execPath, "run", fixtureScript],
      cwd: tmp,
      token: "alh_client_token_abcd1234",
      security: sec,
      maxMessageBytes: 180,
      onMessage: (m) => {
        if (!Array.isArray(m)) received.push(m);
      },
      onMalformedOutput: (d) => malformed.push(d),
      onOversizedMessage: (n) => oversized.push(n),
      onStderr: (l) => stderrLines.push(l),
    });
    cleanups.push(() => transport.stop());

    transport.start();
    await waitFor(
      () => received.length,
      (n) => n >= 2,
      5_000,
    );

    expect(malformed.length).toBe(1);
    expect(malformed[0]).toContain("NOT_VALID_JSON_BANNER");
    expect(oversized.length).toBe(1);
    expect(oversized[0]).toBeGreaterThan(180);
    expect((received[0]?.result as { greeting?: string })?.greeting).toBe("你好 Xiaozhi 🚀 café");
    expect((received[1]?.result as { recovered?: boolean })?.recovered).toBe(true);
    expect(stderrLines.some((l) => l.includes("secret_xz_tok_998877"))).toBe(false);
    expect(stderrLines.some((l) => l.includes("[REDACTED]"))).toBe(true);

    await transport.writeMessage({ jsonrpc: "2.0", id: 3, method: "ping" });
    await waitFor(
      () => received.length,
      (n) => n >= 3,
      3_000,
    );
    expect((received[2]?.result as { pong?: boolean })?.pong).toBe(true);

    await transport.stop();
    expect(transport.isAlive).toBe(false);
  });

  test("runs full MCP discovery, read/write tools, permissions, approvals, secret redaction, and reconnect against real ALHACKER daemon", async () => {
    const harnessRoot = resolve(import.meta.dir, "..", "..");
    const tmp = mkdtempSync(join(tmpdir(), "alh-xz-e2e-"));
    const dataDir = join(tmp, "alh-data");
    const studioData = join(tmp, "studio-data");
    const buildProjDir = join(tmp, "proj-build");
    const planProjDir = join(tmp, "proj-plan");
    const ungrantedProjDir = join(tmp, "proj-secret");

    mkdirSync(dataDir, { recursive: true });
    mkdirSync(studioData, { recursive: true });
    mkdirSync(buildProjDir, { recursive: true });
    mkdirSync(planProjDir, { recursive: true });
    mkdirSync(ungrantedProjDir, { recursive: true });

    writeFileSync(join(buildProjDir, "README.md"), "# Build Workspace\nInitial line\n");
    writeFileSync(join(planProjDir, "README.md"), "# Plan Readonly Workspace\n");
    writeFileSync(join(ungrantedProjDir, "secret.txt"), "restricted content\n");

    const envVars: Record<string, string | undefined> = {
      ALHACKER_DATA_DIR: dataDir,
    };
    const prevDataDir = process.env.ALHACKER_DATA_DIR;
    process.env.ALHACKER_DATA_DIR = dataDir;
    cleanups.push(() => {
      if (prevDataDir === undefined) delete process.env.ALHACKER_DATA_DIR;
      else process.env.ALHACKER_DATA_DIR = prevDataDir;
    });

    const scriptedProvider = new ScriptedMockProvider([
      // Step 1: Read README in build project
      {
        toolCalls: [{ toolCallId: "rc-1", toolName: "read", input: { path: "README.md" } }],
      },
      {
        textChunks: ["Read build README cleanly."],
      },
      // Step 2: Authorized write in build project
      {
        toolCalls: [
          {
            toolCallId: "wc-1",
            toolName: "write",
            input: { path: "xiaozhi-note.txt", content: "Created via Xiaozhi WS MCP\n" },
          },
        ],
      },
      {
        textChunks: ["Created xiaozhi-note.txt cleanly."],
      },
      // Step 3: Attempted write in Plan project -> denied by PermissionEngine
      {
        toolCalls: [
          {
            toolCallId: "wc-plan",
            toolName: "write",
            input: { path: "blocked.txt", content: "Should not write" },
          },
        ],
      },
      {
        textChunks: ["Write blocked because project is in Plan read-only mode."],
      },
      // Step 4: Sensitive mutating operation -> waiting_approval -> denied
      {
        toolCalls: [
          {
            toolCallId: "wr-deny",
            toolName: "write",
            input: { path: "denied.txt", content: "SHOULD_NOT_WRITE\n" },
          },
        ],
      },
      {
        textChunks: ["Operation was denied by human operator."],
      },
      // Step 5: Sensitive mutating operation -> waiting_approval -> approved
      {
        toolCalls: [
          {
            toolCallId: "wr-allow",
            toolName: "write",
            input: { path: "approved.txt", content: "APPROVED_BY_HUMAN" },
          },
        ],
      },
      {
        textChunks: ["Executed write after human approval."],
      },
      // Step 6: Background task across WS drop & reconnect
      {
        delayMs: 350,
        textChunks: ["Background task finished while Xiaozhi was reconnecting."],
      },
    ]);

    const service = startDaemon({
      dataDir,
      port: 0,
      schedules: true,
      runtime: {
        config: HarnessConfigSchema.parse({
          provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
        }),
        providers: [scriptedProvider],
      },
    });
    cleanups.push(async () => {
      await service.close();
      rmSync(tmp, { recursive: true, force: true });
    });

    const local = (req: Parameters<typeof callDaemon>[0]) => callDaemon(req, { dataDir });

    await waitFor(
      () => local({ action: "status" }).catch(() => ({ running: false })),
      (s) => Boolean((s as { running?: boolean }).running),
      5_000,
    );

    await local({
      action: "add_project",
      project: {
        id: "build-app",
        path: buildProjDir,
        name: "Build App",
        profile: "coding",
        mode: "build",
        aliases: [],
        provider: "mock",
        model: "mock-model-v1",
      },
    });
    await local({
      action: "add_project",
      project: {
        id: "plan-app",
        path: planProjDir,
        name: "Plan App",
        profile: "coding",
        mode: "plan",
        aliases: [],
        provider: "mock",
        model: "mock-model-v1",
      },
    });
    await local({
      action: "add_project",
      project: {
        id: "secret-app",
        path: ungrantedProjDir,
        name: "Secret App",
        profile: "coding",
        mode: "build",
        aliases: [],
        provider: "mock",
        model: "mock-model-v1",
      },
    });

    const xzClient = (await local({
      action: "create_client",
      client: "xiaozhi",
    })) as { client: string; token: string };
    expect(xzClient.token).toBeTruthy();

    await local({ action: "grant", client: "xiaozhi", project: "build-app" });
    await local({ action: "grant", client: "xiaozhi", project: "plan-app" });

    const xzServerToken = "xz_live_fixture_secret_987654";
    const mockWs = createMockXiaozhiServer({ expectedToken: xzServerToken });
    cleanups.push(() => mockWs.stop());

    const sec = new StudioSecurity(studioData, harnessRoot, "studio_test_admin_token_xyz");
    sec.registerSecret(xzClient.token);
    const db = new StudioDatabase(":memory:");
    cleanups.push(() => db.close());

    const defaults: StudioSettings = {
      mcpUrl: `http://127.0.0.1:${service.status().mcpPort ?? 0}/mcp`,
      clientId: "studio",
      defaultEngine: "auto",
      compactMode: false,
      allowOpenCodeWritesInDemoWorkspaces: true,
    };
    const mcp = new AlhackerMcpAdapter(defaults.mcpUrl, undefined, "studio");
    const operator = new LocalOperatorAdapter(harnessRoot, sec);
    const oc = new OpenCodeAdapter(db, sec, () => {});
    const orch = new StudioOrchestrator(db, mcp, operator, oc, sec, defaults, join(tmp, "demo"));
    cleanups.push(() => orch.stop());

    const snapshots: XiaozhiStatusSnapshot[] = [];
    const bridge = new XiaozhiBridgeManager({
      dataDir: studioData,
      harnessRoot,
      security: sec,
      operator,
      emitEvent: (_ev, data) => {
        if (data && typeof data === "object" && "state" in data) {
          snapshots.push(data as XiaozhiStatusSnapshot);
        }
      },
      envOverrides: envVars,
      explicitToken: xzClient.token,
      defaultConfig: {
        allowInsecureLocalWs: true,
        autoReconnect: true,
        reconnectBaseMs: 80,
        reconnectMaxMs: 300,
        maxReconnectAttempts: 5,
        keepaliveIntervalMs: 0,
      },
    });
    cleanups.push(() => bridge.stop());

    const app = createStudioApp({ orchestrator: orch, xiaozhi: bridge, security: sec, studioRoot: resolve(harnessRoot, "studio") });

    expect(bridge.getSnapshot().state).toBe("not_configured");

    const wsEndpoint = `ws://127.0.0.1:${mockWs.port}/mcp/?token=${xzServerToken}`;
    const saveRes = await app.request("http://127.0.0.1/api/xiaozhi/config", {
      method: "POST",
      headers: {
        Host: "127.0.0.1:7420",
        Authorization: `Bearer ${sec.studioToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        endpointUrl: wsEndpoint,
        allowInsecureLocalWs: true,
        autoReconnect: true,
        connectNow: true,
      }),
    });
    expect(saveRes.status).toBe(200);
    const saveJson = (await saveRes.json()) as { ok: boolean; status: XiaozhiStatusSnapshot };
    expect(saveJson.ok).toBe(true);
    expect(saveJson.status.config.endpointMasked).toContain("••••");
    expect(JSON.stringify(saveJson)).not.toContain(xzServerToken);
    expect(JSON.stringify(saveJson)).not.toContain(xzClient.token);

    const conn0 = await mockWs.waitForConnection(0, 8_000);
    await waitFor(
      () => bridge.getSnapshot().state,
      (s) => s === "ws_connected",
      5_000,
    );

    // 1. Initialize & Tools Discovery
    const initReply = await conn0.rpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "xiaozhi-cloud-test", version: "1.0.0" },
    });
    expect(initReply.result?.serverInfo?.name).toBeTruthy();
    conn0.notify("notifications/initialized", {});

    await waitFor(
      () => bridge.getSnapshot().mcpInitialized,
      (v) => v === true,
      5_000,
    );

    const listReply = await conn0.rpc("tools/list", {});
    const toolNames = (listReply.result?.tools as Array<{ name: string }>).map((t) => t.name);
    expect(toolNames.length).toBeGreaterThanOrEqual(16);
    expect(toolNames).toContain("submit_task");
    expect(toolNames).toContain("automation_create");

    const readySnap = await waitFor(
      () => bridge.getSnapshot(),
      (s) => s.state === "ready" && s.ready && s.authorizedProjects.includes("build-app"),
      5_000,
    );
    expect(readySnap.capabilities.read).toBe(true);
    expect(readySnap.capabilities.write).toBe(true);
    expect(readySnap.capabilities.automation).toBe(true);
    expect(readySnap.authorizedProjects).not.toContain("secret-app");

    // Helper to call MCP tool over Xiaozhi WebSocket
    const callTool = async (name: string, args: Record<string, unknown>) => {
      const reply = await conn0.rpc("tools/call", { name, arguments: args });
      const text = reply.result?.content?.[0]?.text ?? "";
      return {
        raw: reply,
        isError: Boolean(reply.result?.isError || reply.error),
        text,
        json: (() => {
          try {
            return JSON.parse(text) as any;
          } catch {
            return null;
          }
        })(),
      };
    };

    // 2. Read operations
    const sysInfo = await callTool("get_system_info", {});
    expect(sysInfo.isError).toBe(false);
    expect(sysInfo.json?.platform).toBeTruthy();

    const projList = await callTool("list_projects", {});
    expect(projList.json.projects.map((p: any) => p.id)).toEqual(["build-app", "plan-app"]);

    const selRes = await callTool("select_project", { project: "build-app" });
    expect(selRes.json.project).toBe("build-app");

    // Submit read task via Xiaozhi WS
    const readSubmit = await callTool("submit_task", {
      project: "build-app",
      objective: "Read README.md",
      requestKey: "xz-read-1",
    });
    expect(readSubmit.isError).toBe(false);
    const readTaskId = readSubmit.json.taskId as string;

    const readStatus = await waitFor(
      () => callTool("get_task_status", { taskId: readTaskId }),
      (r) =>
        r.json?.status === "completed" ||
        r.json?.status === "failed" ||
        (r.isError && r.text.includes("rate limit")),
      10_000,
      250,
    );
    expect(readStatus.isError).toBe(false);
    expect(readStatus.json.status).toBe("completed");
    const readResult = await callTool("get_task_result", { taskId: readTaskId });
    expect(readResult.json.result.summary).toContain("Read build README cleanly.");

    // 3. Authorized write task (requires human approval in daemon for external MCP clients)
    const writeSubmit = await callTool("submit_task", {
      project: "build-app",
      objective: "Write xiaozhi-note.txt",
      requestKey: "xz-write-1",
    });
    const writeTaskId = writeSubmit.json.taskId as string;
    await waitFor(
      () => callTool("get_task_status", { taskId: writeTaskId }),
      (r) => r.json?.status === "waiting_approval",
      10_000,
      200,
    );
    const writeApprovals = await callTool("list_pending_approvals", {});
    const writeApproval = writeApprovals.json.approvals.find((a: any) => a.taskId === writeTaskId);
    expect(writeApproval).toBeTruthy();
    await local({ action: "decide", approvalId: writeApproval.approvalId, allow: true });

    await waitFor(
      () => callTool("get_task_status", { taskId: writeTaskId }),
      (r) => r.json?.status === "completed" || r.json?.status === "failed",
      10_000,
      200,
    );
    expect(readFileSync(join(buildProjDir, "xiaozhi-note.txt"), "utf8")).toBe(
      "Created via Xiaozhi WS MCP\n",
    );

    // Idempotent requestKey dedup check: re-submitting same requestKey must NOT create a new task
    const dupWrite = await callTool("submit_task", {
      project: "build-app",
      objective: "Write xiaozhi-note.txt",
      requestKey: "xz-write-1",
    });
    expect(dupWrite.json.taskId).toBe(writeTaskId);

    // 4. Memory & Automation operations
    const rem = await callTool("remember", {
      project: "build-app",
      title: "Xiaozhi pref",
      content: "Keep responses concise via WebSocket bridge",
    });
    expect(rem.json.memoryId).toBeTruthy();
    const rec = await callTool("recall", { project: "build-app", query: "WebSocket bridge" });
    expect(rec.json.memories.length).toBeGreaterThanOrEqual(1);

    const autoCreate = await callTool("automation_create", {
      natural: { request: "Every 30 minutes, check Build App", project: "build-app", timezone: "UTC" },
    });
    const autoId = autoCreate.json.automationId as string;
    expect(autoCreate.json.state).toBe("active");
    await callTool("automation_manage", { action: "pause", automationId: autoId });
    const autoShown = await callTool("automation_manage", { action: "show", automationId: autoId });
    expect(autoShown.json.state).toBe("paused");
    await callTool("automation_manage", { action: "cancel", automationId: autoId });

    // 5. Security: ungranted project is rejected
    const denyUngranted = await callTool("submit_task", {
      project: "secret-app",
      objective: "Read secret.txt",
    });
    expect(denyUngranted.isError).toBe(true);

    // 6. Security: Plan mode project blocks write
    const planWrite = await callTool("submit_task", {
      project: "plan-app",
      objective: "Write blocked.txt",
    });
    const planTaskId = planWrite.json.taskId as string;
    await waitFor(
      () => callTool("get_task_status", { taskId: planTaskId }),
      (r) => r.json?.status === "completed" || r.json?.status === "failed",
      10_000,
      250,
    );
    expect(existsSync(join(planProjDir, "blocked.txt"))).toBe(false);

    // 7. Security: Human approval workflow (deny then allow)
    const shDenySubmit = await callTool("submit_task", {
      project: "build-app",
      objective: "Run denied command",
    });
    const shDenyTaskId = shDenySubmit.json.taskId as string;
    const waitDeny = await waitFor(
      () => callTool("get_task_status", { taskId: shDenyTaskId }),
      (r) => r.json?.status === "waiting_approval",
      10_000,
      250,
    );
    expect(waitDeny.json.status).toBe("waiting_approval");
    const pendingList1 = await callTool("list_pending_approvals", {});
    const approval1 = pendingList1.json.approvals.find((a: any) => a.taskId === shDenyTaskId);
    expect(approval1).toBeTruthy();

    await local({
      action: "decide",
      approvalId: approval1.approvalId,
      allow: false,
    });
    await waitFor(
      () => callTool("get_task_status", { taskId: shDenyTaskId }),
      (r) => r.json?.status === "completed" || r.json?.status === "failed",
      10_000,
      250,
    );
    expect(existsSync(join(buildProjDir, "denied.txt"))).toBe(false);

    const shAllowSubmit = await callTool("submit_task", {
      project: "build-app",
      objective: "Run approved command",
    });
    const shAllowTaskId = shAllowSubmit.json.taskId as string;
    await waitFor(
      () => callTool("get_task_status", { taskId: shAllowTaskId }),
      (r) => r.json?.status === "waiting_approval",
      10_000,
      250,
    );
    const pendingList2 = await callTool("list_pending_approvals", {});
    const approval2 = pendingList2.json.approvals.find((a: any) => a.taskId === shAllowTaskId);
    expect(approval2).toBeTruthy();

    await local({
      action: "decide",
      approvalId: approval2.approvalId,
      allow: true,
    });
    await waitFor(
      () => callTool("get_task_status", { taskId: shAllowTaskId }),
      (r) => r.json?.status === "completed" || r.json?.status === "failed",
      10_000,
      250,
    );
    expect(readFileSync(join(buildProjDir, "approved.txt"), "utf8")).toBe("APPROVED_BY_HUMAN");

    // 8. MCP PingRequest forwarding & resiliency on unexpected WebSocket drop while task runs
    const pingRes = await conn0.rpc("ping", {});
    expect(pingRes.error).toBeUndefined();
    expect(bridge.getSnapshot().diagnostics.pingRequestsForwarded).toBeGreaterThanOrEqual(1);

    const bgTask = await callTool("submit_task", {
      project: "build-app",
      objective: "Long task across drop",
      requestKey: "xz-bg-drop-1",
    });
    const bgTaskId = bgTask.json.taskId as string;

    // Force drop WebSocket mid-flight
    conn0.close(1011, "Simulated cloud disconnect");

    const conn1 = await mockWs.waitForConnection(1, 8_000);
    await conn1.rpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "xiaozhi-cloud-test", version: "1.0.0" },
    });
    conn1.notify("notifications/initialized", {});
    await conn1.rpc("tools/list", {});

    const bgDone = await waitFor(
      async () => {
        const res = await conn1.rpc("tools/call", {
          name: "get_task_status",
          arguments: { taskId: bgTaskId },
        });
        return JSON.parse(res.result.content[0].text) as { status: string };
      },
      (r) => r.status === "completed",
      10_000,
      250,
    );
    expect(bgDone.status).toBe("completed");
    const bgResult = await conn1.rpc("tools/call", {
      name: "get_task_result",
      arguments: { taskId: bgTaskId },
    });
    expect(JSON.parse(bgResult.result.content[0].text).result.summary).toContain(
      "Background task finished while Xiaozhi was reconnecting.",
    );

    // 9. Verify clean manual disconnect & zero secret leakage in Studio API responses
    const discRes = await app.request("http://127.0.0.1/api/xiaozhi/disconnect", {
      method: "POST",
      headers: {
        Host: "127.0.0.1:7420",
        Authorization: `Bearer ${sec.studioToken}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    const discJson = (await discRes.json()) as { status: XiaozhiStatusSnapshot };
    expect(discJson.status.state).toBe("disconnected");
    expect(discJson.status.diagnostics.childPid).toBeNull();
    expect(JSON.stringify(snapshots)).not.toContain(xzServerToken);
    expect(JSON.stringify(snapshots)).not.toContain(xzClient.token);

    // 10. Regression test: LocalOperatorAdapter client provisioning must NOT save [REDACTED_HEX64]
    // and /api/xiaozhi/projects/grant must grant/revoke cleanly against live daemon.
    const cliProvisionedTok = await operator.ensureClientCredentialFile(
      join(studioData, "xiaozhi-cli-provisioned.json"),
      "xiaozhi-cli",
    );
    expect(cliProvisionedTok).toBeTruthy();
    expect(cliProvisionedTok).toMatch(/^[a-f0-9]{64}$/);
    const cliStatusCheck = await callDaemon(
      { action: "tool", name: "list_projects", input: {} },
      { token: cliProvisionedTok, dataDir },
    );
    expect((cliStatusCheck as { projects?: unknown[] }).projects).toEqual([]);

    const grantRes = await app.request("http://127.0.0.1/api/xiaozhi/projects/grant", {
      method: "POST",
      headers: {
        Host: "127.0.0.1:7420",
        Authorization: `Bearer ${sec.studioToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ project: "secret-app", action: "grant" }),
    });
    const grantJson = (await grantRes.json()) as { ok: boolean; status: XiaozhiStatusSnapshot };
    expect(grantJson.ok).toBe(true);
    expect(grantJson.status.authorizedProjects).toContain("secret-app");

    const revokeRes = await app.request("http://127.0.0.1/api/xiaozhi/projects/grant", {
      method: "POST",
      headers: {
        Host: "127.0.0.1:7420",
        Authorization: `Bearer ${sec.studioToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ project: "secret-app", action: "revoke" }),
    });
    const revokeJson = (await revokeRes.json()) as { ok: boolean; status: XiaozhiStatusSnapshot };
    expect(revokeJson.ok).toBe(true);
    expect(revokeJson.status.authorizedProjects).not.toContain("secret-app");
  }, 25_000);

  test("classifies HTTP 401 and WS 4001 authentication rejections as auth_failed without secret leakage", async () => {
    const harnessRoot = resolve(import.meta.dir, "..", "..");
    const tmp = mkdtempSync(join(tmpdir(), "alh-xz-auth-"));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));

    const sec = new StudioSecurity(join(tmp, "sec"), harnessRoot, "studio_auth_test_tok_999");
    const db = new StudioDatabase(":memory:");
    cleanups.push(() => db.close());

    const operator = new LocalOperatorAdapter(harnessRoot, sec);
    const mcp = new AlhackerMcpAdapter("http://127.0.0.1:1/mcp", undefined, "studio");
    const oc = new OpenCodeAdapter(db, sec, () => {});
    const orch = new StudioOrchestrator(
      db,
      mcp,
      operator,
      oc,
      sec,
      {
        mcpUrl: "http://127.0.0.1:1/mcp",
        clientId: "studio",
        defaultEngine: "auto",
        compactMode: false,
        allowOpenCodeWritesInDemoWorkspaces: true,
      },
      join(tmp, "ws"),
    );
    cleanups.push(() => orch.stop());

    const secret401 = "super_bad_401_token_value";
    const srv401 = createMockXiaozhiServer({ authMode: "http401" });
    cleanups.push(() => srv401.stop());

    const bridge = new XiaozhiBridgeManager({
      dataDir: join(tmp, "xz1"),
      harnessRoot,
      security: sec,
      operator,
      emitEvent: () => {},
      explicitToken: "dummy_client_token_1234567890",
      defaultConfig: {
        allowInsecureLocalWs: true,
        autoReconnect: true,
        reconnectBaseMs: 50,
        reconnectMaxMs: 200,
        keepaliveIntervalMs: 0,
      },
    });
    cleanups.push(() => bridge.stop());

    await bridge.saveConfig({
      endpointUrl: `ws://127.0.0.1:${srv401.port}/mcp/?token=${secret401}`,
      allowInsecureLocalWs: true,
      connectNow: true,
    });

    const snap401 = await waitFor(
      () => bridge.getSnapshot(),
      (s) => s.state === "auth_failed",
      5_000,
    );
    expect(snap401.state).toBe("auth_failed");
    expect(snap401.lastError).toBeTruthy();
    expect(snap401.lastError).not.toContain(secret401);
    expect(snap401.diagnostics.reconnectAttempts).toBe(0);

    // Also test WS close 4001 classification
    const srv4001 = createMockXiaozhiServer({ authMode: "ws4001" });
    cleanups.push(() => srv4001.stop());
    const secret4001 = "another_secret_4001_token_xyz";
    await bridge.saveConfig({
      endpointUrl: `ws://127.0.0.1:${srv4001.port}/mcp/?token=${secret4001}`,
      allowInsecureLocalWs: true,
      connectNow: true,
    });
    const snap4001 = await waitFor(
      () => bridge.getSnapshot(),
      (s) =>
        s.state === "auth_failed" &&
        Boolean(s.lastError?.includes("4001") || s.lastError?.includes("Invalid")),
      5_000,
    );
    expect(snap4001.lastError).not.toContain(secret4001);
    expect(snap4001.diagnostics.reconnectAttempts).toBe(0);
  });

  test("transitions through reconnecting to connection_failed when bounded retries exhaust on unreachable endpoint", async () => {
    const harnessRoot = resolve(import.meta.dir, "..", "..");
    const tmp = mkdtempSync(join(tmpdir(), "alh-xz-retry-"));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));

    const sec = new StudioSecurity(join(tmp, "sec"), harnessRoot, "studio_retry_tok_123456");
    const db = new StudioDatabase(":memory:");
    cleanups.push(() => db.close());

    const operator = new LocalOperatorAdapter(harnessRoot, sec);
    const closedPort = await getFreePort();
    const seenStates: string[] = [];

    const bridge = new XiaozhiBridgeManager({
      dataDir: join(tmp, "xz"),
      harnessRoot,
      security: sec,
      operator,
      emitEvent: (_ev, data) => {
        if (data && typeof data === "object" && "state" in data) {
          seenStates.push(String((data as { state: unknown }).state));
        }
      },
      explicitToken: "dummy_client_token_retry_123456",
      defaultConfig: {
        allowInsecureLocalWs: true,
        autoReconnect: true,
        reconnectBaseMs: 40,
        reconnectMaxMs: 80,
        maxReconnectAttempts: 2,
        keepaliveIntervalMs: 0,
      },
    });
    cleanups.push(() => bridge.stop());

    await bridge.saveConfig({
      endpointUrl: `ws://127.0.0.1:${closedPort}/mcp/?token=retry_secret_xyz999`,
      allowInsecureLocalWs: true,
      autoReconnect: true,
      connectNow: true,
    });

    const finalSnap = await waitFor(
      () => bridge.getSnapshot(),
      (s) => s.state === "connection_failed",
      5_000,
    );
    expect(seenStates).toContain("connecting");
    expect(seenStates).toContain("reconnecting");
    expect(finalSnap.diagnostics.reconnectAttempts).toBe(2);
    expect(finalSnap.lastError).not.toContain("retry_secret_xyz999");
  });
});
