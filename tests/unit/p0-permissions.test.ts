import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessConfigSchema, HarnessRuntime, ScriptedMockProvider } from "../../src/index.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";
import { resolveCanonicalTarget } from "../../src/core/permissions/engine.ts";

describe("P0 Problem A: Default mode, tilde expansion, external mkdir approval, and Plan->Build continuity", () => {
  const dirs: string[] = [];
  const runtimes: HarnessRuntime[] = [];

  afterEach(() => {
    while (runtimes.length > 0) runtimes.pop()?.close();
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  test("default profile is unified and mode is build cleanly", () => {
    const cfg = HarnessConfigSchema.parse({});
    expect(cfg.defaults.profile).toBe("unified");
    expect(cfg.defaults.mode).toBe("build");
  });

  test("resolveCanonicalTarget expands leading ~ and ~/ to homedir outside workspace", () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-p0-ws-"));
    dirs.push(ws);

    const res = resolveCanonicalTarget("~/Desktop/alhacker-test-dir", ws);
    expect(res.canonicalPath).toBe(join(realpathSync(homedir()), "Desktop", "alhacker-test-dir"));
    expect(res.insideWorkspace).toBe(false);
    expect(res.isSymlinkEscape).toBe(false);

    const sensitive = resolveCanonicalTarget("~/.ssh/id_rsa", ws);
    expect(sensitive.canonicalPath).toBe(join(realpathSync(homedir()), ".ssh", "id_rsa"));
  });

  test("mkdir outside workspace asks in build & personal modes, executes on approval, and denies without", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-p0-ws-"));
    const externalParent = mkdtempSync(join(tmpdir(), "alhacker-p0-ext-"));
    dirs.push(ws, externalParent);
    const targetDenied = join(externalParent, "denied-folder");
    const targetAllowed = join(externalParent, "allowed-folder");

    // 1. Denied external mkdir
    const rtDenied = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(ws, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(ws, "creds.json"), env: {} }),
      providers: [
        new ScriptedMockProvider([
          { toolCalls: [{ toolCallId: "m1", toolName: "mkdir", input: { path: targetDenied } }] },
          { textChunks: ["Denied cleanly."], finishReason: "stop" },
        ]),
      ],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rtDenied);
    const sDenied = rtDenied.createSession({ workspaceRoot: ws });
    expect(sDenied.mode).toBe("build");
    let askedScope = "";
    await rtDenied.submitTask({
      sessionId: sDenied.id,
      prompt: `Create folder ${targetDenied}`,
      approvalHandler: async (rec) => {
        askedScope = rec.scope;
        return { decision: "deny", reason: "Not allowed" };
      },
    });
    expect(askedScope).toContain("outside-workspace:");
    expect(existsSync(targetDenied)).toBe(false);

    // 2. Approved external mkdir in coding Build mode (and repeated access via session rule)
    let promptCount = 0;
    const rtAllowed = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(ws, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(ws, "creds.json"), env: {} }),
      providers: [
        new ScriptedMockProvider([
          { toolCalls: [{ toolCallId: "m2", toolName: "mkdir", input: { path: targetAllowed } }] },
          { toolCalls: [{ toolCallId: "m3", toolName: "mkdir", input: { path: targetAllowed } }] },
          { textChunks: ["Created folder."], finishReason: "stop" },
        ]),
      ],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rtAllowed);
    const sAllowed = rtAllowed.createSession({ workspaceRoot: ws });
    await rtAllowed.submitTask({
      sessionId: sAllowed.id,
      prompt: `Create folder ${targetAllowed}`,
      approvalHandler: async (rec) => {
        promptCount += 1;
        expect(rec.canApproveSession).toBe(true);
        return { decision: "allow_session" };
      },
    });
    expect(promptCount).toBe(1);
    expect(existsSync(targetAllowed)).toBe(true);
  });

  test("switching Plan -> Build in the same session enables mkdir without restarting", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-p0-switch-"));
    dirs.push(ws);
    mkdirSync(ws, { recursive: true });
    const folder = join(ws, "inside-folder");

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(ws, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(ws, "creds.json"), env: {} }),
      providers: [
        new ScriptedMockProvider([
          {
            toolCalls: [{ toolCallId: "p1", toolName: "mkdir", input: { path: "inside-folder" } }],
          },
          { textChunks: ["Blocked in plan."], finishReason: "stop" },
          {
            toolCalls: [{ toolCallId: "p2", toolName: "mkdir", input: { path: "inside-folder" } }],
          },
          { textChunks: ["Created in build."], finishReason: "stop" },
        ]),
      ],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: ws, mode: "plan" });
    await rt.submitTask({ sessionId: session.id, prompt: "Create inside-folder" });
    expect(existsSync(folder)).toBe(false);

    // Switch mode seamlessly on the same session.
    rt.updateSessionDefaults(session.id, { mode: "build" });
    await rt.submitTask({
      sessionId: session.id,
      prompt: "Now create inside-folder",
      approvalHandler: async () => ({ decision: "allow_once" }),
    });
    expect(existsSync(folder)).toBe(true);
  });
});
