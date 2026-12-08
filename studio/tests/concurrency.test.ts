import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { ScriptedMockProvider } from "../../src/core/providers/mock.ts";
import { HarnessRuntime } from "../../src/core/runtime.ts";
import { callDaemon } from "../../src/service/client.ts";
import { startDaemon } from "../../src/service/daemon.ts";
import { LocalOperatorAdapter } from "../backend/adapters/local-operator.ts";
import { StudioDatabase } from "../backend/db.ts";
import { StudioSecurity } from "../backend/security.ts";

describe("Studio + Daemon + TUI Concurrency & Personal Execution Isolation", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  test("executes real Personal system_info query via isolated personal-runtime concurrently with Daemon audit storm and TUI session", async () => {
    const harnessRoot = resolve(import.meta.dir, "..", "..");
    const tmp = mkdtempSync(join(tmpdir(), "alh-studio-conc-"));
    const homeDir = join(tmp, "home");
    const alhDir = join(homeDir, ".alhacker");
    const studioData = join(tmp, "studio-data");
    const projDir = join(tmp, "proj");
    mkdirSync(alhDir, { recursive: true, mode: 0o700 });
    mkdirSync(studioData, { recursive: true, mode: 0o700 });
    mkdirSync(projDir, { recursive: true });
    writeFileSync(join(projDir, "README.md"), "# Concurrency test\n");

    let step = 0;
    const llmServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/v1/models") {
          return Response.json({
            data: [{ id: "fixture-chat", object: "model" }],
          });
        }
        if (u.pathname === "/v1/chat/completions") {
          step += 1;
          const sse =
            step === 1
              ? [
                  `data: ${JSON.stringify({
                    id: "chatcmpl-1",
                    object: "chat.completion.chunk",
                    choices: [
                      {
                        index: 0,
                        delta: {
                          role: "assistant",
                          tool_calls: [
                            {
                              index: 0,
                              id: "tc_sys_1",
                              type: "function",
                              function: { name: "system_info", arguments: "{}" },
                            },
                          ],
                        },
                        finish_reason: null,
                      },
                    ],
                  })}\n\n`,
                  `data: ${JSON.stringify({
                    id: "chatcmpl-1",
                    object: "chat.completion.chunk",
                    choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
                    usage: { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 },
                  })}\n\n`,
                  "data: [DONE]\n\n",
                ].join("")
              : [
                  `data: ${JSON.stringify({
                    id: "chatcmpl-2",
                    object: "chat.completion.chunk",
                    choices: [
                      {
                        index: 0,
                        delta: { role: "assistant", content: "Host system telemetry collected cleanly." },
                        finish_reason: null,
                      },
                    ],
                  })}\n\n`,
                  `data: ${JSON.stringify({
                    id: "chatcmpl-2",
                    object: "chat.completion.chunk",
                    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                    usage: { prompt_tokens: 210, completion_tokens: 12, total_tokens: 222 },
                  })}\n\n`,
                  "data: [DONE]\n\n",
                ].join("");

          return new Response(sse, {
            headers: { "Content-Type": "text/event-stream" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });
    cleanups.push(() => llmServer.stop(true));

    writeFileSync(
      join(alhDir, "config.jsonc"),
      JSON.stringify({
        provider: { defaultProvider: "local-fixture", defaultModel: "fixture-chat" },
        providers: {
          "local-fixture": {
            displayName: "Local Fixture",
            protocol: "openai-compatible",
            baseUrl: `http://127.0.0.1:${llmServer.port}/v1`,
            authType: "keyless",
            allowInsecureHttp: true,
            models: [{ id: "fixture-chat", toolCalling: true }],
          },
        },
      }),
      { mode: 0o600 },
    );

    const prevHome = process.env.ALHACKER_HOME;
    const prevDataDir = process.env.ALHACKER_DATA_DIR;
    process.env.ALHACKER_HOME = homeDir;
    delete process.env.ALHACKER_DATA_DIR;
    cleanups.push(() => {
      if (prevHome === undefined) delete process.env.ALHACKER_HOME;
      else process.env.ALHACKER_HOME = prevHome;
      if (prevDataDir !== undefined) process.env.ALHACKER_DATA_DIR = prevDataDir;
      rmSync(tmp, { recursive: true, force: true });
    });

    const daemon = startDaemon({
      dataDir: alhDir,
      port: 0,
      schedules: true,
      runtime: {
        config: HarnessConfigSchema.parse({
          provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
        }),
        providers: [new ScriptedMockProvider([{ textChunks: ["daemon ok"] }])],
      },
    });
    cleanups.push(() => daemon.close());

    const local = (req: Parameters<typeof callDaemon>[0]) => callDaemon(req, { dataDir: alhDir });
    for (let i = 0; i < 40; i++) {
      const st = await local({ action: "status" }).catch(() => ({ running: false }));
      if ((st as { running?: boolean }).running) break;
      await Bun.sleep(40);
    }

    await local({
      action: "add_project",
      project: {
        id: "conc-proj",
        path: projDir,
        name: "Conc",
        aliases: [],
        profile: "coding",
        mode: "plan",
        provider: "mock",
        model: "mock-model-v1",
      },
    });
    const studioClient = (await local({ action: "create_client", client: "studio" })) as {
      token: string;
    };
    await local({ action: "grant", client: "studio", project: "conc-proj" });

    // Open a concurrent TUI-style local HarnessRuntime alongside Daemon + Studio
    const tuiRt = new HarnessRuntime({
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
      providers: [new ScriptedMockProvider([{ textChunks: ["tui session ok"] }])],
    });
    cleanups.push(() => tuiRt.close());
    const tuiSession = tuiRt.createSession({
      workspaceRoot: projDir,
      profile: "coding",
      mode: "plan",
    });

    // Hammer daemon service_audit writes concurrently while Studio runs CLI + personal queries
    let stopAuditStorm = false;
    const auditStorm = (async () => {
      while (!stopAuditStorm) {
        await Promise.all([
          callDaemon({ action: "tool", name: "list_tasks", input: {} }, { token: studioClient.token, dataDir: alhDir }).catch(() => {}),
          callDaemon({ action: "tool", name: "list_projects", input: {} }, { token: studioClient.token, dataDir: alhDir }).catch(() => {}),
        ]);
        await Bun.sleep(15);
      }
    })();

    const sec = new StudioSecurity(studioData, harnessRoot, "studio_conc_tok_123456");
    const operator = new LocalOperatorAdapter(harnessRoot, sec);

    // Parallel CLI read calls (serialized internally) + concurrent real personal system_info run (isolated in personal-runtime) + TUI run
    const [doctorRes, skillsRes, agentsRes, cmdRes, personalRes, tuiRes] = await Promise.all([
      operator.doctor(),
      operator.listSkills(),
      operator.listAgents(),
      operator.listCustomCommands(),
      operator.runLocalPersonalReadOnly({
        prompt: "Tell me about my computer.",
        cwd: projDir,
      }),
      tuiRt.submitTask({
        sessionId: tuiSession.id,
        prompt: "Inspect session cleanly",
        profile: "coding",
        mode: "plan",
      }),
    ]);

    stopAuditStorm = true;
    await auditStorm;

    expect(doctorRes.defaultProvider).toBe("local-fixture");
    expect(Array.isArray(skillsRes)).toBe(true);
    expect(Array.isArray(agentsRes)).toBe(true);
    expect(Array.isArray(cmdRes)).toBe(true);
    expect(tuiRes.outcome).toBe("completed");
    expect(personalRes.outcome).toBe("completed");
    expect(personalRes.summary).toContain("Host system telemetry collected cleanly.");
    expect(personalRes.errorMessage).toBeUndefined();
    expect(personalRes.steps).toBe(2);
    expect(personalRes.usage?.totalTokens).toBe(360);

    // Verify isolated Studio personal-runtime DB holds the personal session, keeping ~/.alhacker/alhacker.sqlite isolated
    const personalDb = join(studioData, "personal-runtime", "alhacker.sqlite");
    expect(readFileSync(join(studioData, "personal-runtime", "config.jsonc"), "utf8")).toContain(
      "local-fixture",
    );
    expect(Bun.file(personalDb).size).toBeGreaterThan(0);

    // Verify StudioDatabase immediate transactions & WAL settings
    const sdb = new StudioDatabase(join(studioData, "studio.sqlite"));
    cleanups.push(() => sdb.close());
    expect((sdb.db.query("PRAGMA journal_mode;").get() as { journal_mode: string }).journal_mode).toBe("wal");
    expect((sdb.db.query("PRAGMA busy_timeout;").get() as { timeout: number }).timeout).toBe(8000);
    const conv = sdb.createConversation({ title: "Conc test" });
    const msg = sdb.addMessage({ conversationId: conv.id, role: "assistant", text: "Working...", taskId: "t1" });
    sdb.updateMessageByTaskId("t1", { status: "completed", text: "Done" });
    expect(sdb.getMessages(conv.id).at(0)?.id).toBe(msg.id);
    expect(sdb.getMessages(conv.id).at(0)?.status).toBe("completed");
  }, 20_000);
});
