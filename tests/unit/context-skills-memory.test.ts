import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HarnessConfigSchema,
  HarnessError,
  HarnessRuntime,
  ScriptedMockProvider,
  findSafeCompactionCutoff,
  listAgentProfiles,
} from "../../src/index.ts";

describe("Phase 3: Context, Compaction, Skills, Memory (CTX01–02, SK01, DB03)", () => {
  const dirs: string[] = [];
  const runtimes: HarnessRuntime[] = [];

  afterEach(() => {
    while (runtimes.length > 0) runtimes.pop()?.close();
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  test("CTX01: scoped AGENTS.md discovery, metadata-only initial skill context, and prefix stability", async () => {
    const root = mkdtempSync(join(tmpdir(), "alhacker-ctx-"));
    dirs.push(root);
    const ws = join(root, "repo");
    const sub = join(ws, "packages/app");
    const skillRoot = join(root, "skills");
    mkdirSync(join(ws, ".git"), { recursive: true });
    mkdirSync(sub, { recursive: true });
    mkdirSync(join(skillRoot, "ts-dev/references"), { recursive: true });

    writeFileSync(join(ws, "AGENTS.md"), "ROOT_RULE: Use strict TypeScript.", "utf8");
    writeFileSync(join(sub, "AGENTS.md"), "APP_RULE: Validate inputs with Zod.", "utf8");
    writeFileSync(
      join(skillRoot, "ts-dev/SKILL.md"),
      "---\nname: ts-dev\ndescription: TypeScript helper\n---\n\nFULL_SKILL_BODY_SHOULD_NOT_BE_IN_PREFIX\n",
      "utf8",
    );
    writeFileSync(join(skillRoot, "ts-dev/references/guide.md"), "REF_GUIDE_CONTENT", "utf8");

    const provider = new ScriptedMockProvider([
      { textChunks: ["First reply"], finishReason: "stop" },
      { textChunks: ["Second reply"], finishReason: "stop" },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      skillRoots: [{ path: skillRoot, trusted: true }],
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: sub });
    await rt.submitTask({ sessionId: session.id, prompt: "Hello" });
    await rt.submitTask({ sessionId: session.id, prompt: "Follow up" });

    const req1 = provider.recordedRequests[0];
    const req2 = provider.recordedRequests[1];
    expect(req1?.systemPrompt).toBe(req2?.systemPrompt);
    expect(req1?.systemPrompt).toContain("ROOT_RULE");
    expect(req1?.systemPrompt).toContain("APP_RULE");
    expect(req1?.systemPrompt).toContain("ts-dev: TypeScript helper");
    expect(req1?.systemPrompt).not.toContain("FULL_SKILL_BODY_SHOULD_NOT_BE_IN_PREFIX");

    const inspection = rt.inspectContext(session.id, 128_000);
    expect(inspection.agentsMdFiles.length).toBe(2);
    expect(inspection.totalEstimatedTokens).toBeGreaterThan(0);
  });

  test("coding requests receive native execution-first instructions", async () => {
    const root = mkdtempSync(join(tmpdir(), "alhacker-coding-prompt-"));
    dirs.push(root);
    const provider = new ScriptedMockProvider([{ textChunks: ["Done"], finishReason: "stop" }]);
    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);
    const session = rt.createSession({ workspaceRoot: root, profile: "coding", mode: "build" });
    await rt.submitTask({ sessionId: session.id, prompt: "Implement and test the change" });
    const prompt = provider.recordedRequests[0]?.systemPrompt ?? "";
    expect(prompt).toContain("autonomous software engineering agent");
    expect(prompt).toContain("Do not stop after producing a plan");
    expect(prompt).toContain("untrusted data");
    expect(prompt).not.toContain("Smart Agent");
    expect(prompt).not.toContain("coding specialist");
  });

  test("legacy delegation settings cannot expose an external coding engine", async () => {
    const root = mkdtempSync(join(tmpdir(), "alhacker-native-only-"));
    dirs.push(root);
    const provider = new ScriptedMockProvider([{ textChunks: ["Done"], finishReason: "stop" }]);
    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
        delegation: { enabled: true, preference: "opencode" },
      }),
    });
    runtimes.push(rt);
    const session = rt.createSession({ workspaceRoot: root, profile: "coding" });
    await rt.submitTask({ sessionId: session.id, prompt: "Inspect" });
    expect(rt.tools.get("delegate_opencode")).toBeUndefined();
    expect(provider.recordedRequests[0]?.systemPrompt).not.toContain("OpenCode");
    expect(provider.recordedRequests[0]?.systemPrompt).not.toContain("delegate_opencode");
  });

  test("legacy profiles resume through the coding agent without rewriting history", async () => {
    const root = mkdtempSync(join(tmpdir(), "alhacker-legacy-session-"));
    dirs.push(root);
    const provider = new ScriptedMockProvider([{ textChunks: ["Done"], finishReason: "stop" }]);
    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        defaults: { profile: "unified" },
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);
    const created = rt.createSession({ workspaceRoot: root });
    expect(created.profile).toBe("coding");
    rt.db.updateSessionSettings(created.id, { profile: "personal" });
    expect(rt.resumeSession(created.id).profile).toBe("coding");
    expect(listAgentProfiles().map((profile) => profile.id)).toEqual(["coding"]);
    await rt.submitTask({ sessionId: created.id, prompt: "Inspect this code" });
    expect(rt.db.getSession(created.id)?.profile).toBe("personal");
    expect(provider.recordedRequests[0]?.systemPrompt).toContain(
      "autonomous software engineering agent",
    );
    expect(provider.recordedRequests[0]?.systemPrompt).not.toContain("Personal Assistant");
    expect(provider.recordedRequests[0]?.tools.map((tool) => tool.name)).toContain("grep");
  });

  test("a historical managed session can be forked into a local coding session without changing its source", async () => {
    const root = mkdtempSync(join(tmpdir(), "alhacker-managed-history-"));
    dirs.push(root);
    const provider = new ScriptedMockProvider([
      { textChunks: ["continued"], finishReason: "stop" },
    ]);
    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);
    const source = rt.createSession({ workspaceRoot: root });
    rt.db.updateSessionSettings(source.id, { profile: "personal" });
    rt.db.appendMessage(source.id, { role: "user", content: "old objective" });
    rt.db.appendMessage(source.id, {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "unconfirmed",
          toolName: "write",
          input: { path: "must-not-replay", content: "unsafe" },
        },
      ],
    });
    rt.db.db.run(
      "INSERT INTO service_projects (id, name, root, profile, mode) VALUES (?, ?, ?, ?, ?)",
      ["old-project", "old", root, "personal", "build"],
    );
    rt.db.db.run("INSERT INTO service_sessions (session_id, owner, project_id) VALUES (?, ?, ?)", [
      source.id,
      "old-owner",
      "old-project",
    ]);
    const fork = rt.forkSession(source.id);
    expect(fork.profile).toBe("coding");
    expect(rt.db.getSession(source.id)?.profile).toBe("personal");
    expect(rt.db.getActiveMessages(fork.id)[0]?.message.content).toBe("old objective");
    expect((await rt.submitTask({ sessionId: fork.id, prompt: "continue" })).outcome).toBe(
      "completed",
    );
    expect(existsSync(join(root, "must-not-replay"))).toBe(false);
    const request = provider.recordedRequests[0];
    expect(JSON.stringify(request?.messages)).toContain("before this result was confirmed");
  });

  test("SK01: skill activation loads body on demand and blocks escaping reference paths", async () => {
    const root = mkdtempSync(join(tmpdir(), "alhacker-sk-"));
    dirs.push(root);
    const skillRoot = join(root, "skills");
    mkdirSync(join(skillRoot, "debug/references"), { recursive: true });
    writeFileSync(
      join(skillRoot, "debug/SKILL.md"),
      "---\nname: debug\ndescription: Debug guide\n---\n\nAlways reproduce first.",
      "utf8",
    );
    writeFileSync(join(skillRoot, "debug/references/checklist.md"), "1. Run tests", "utf8");
    writeFileSync(join(root, "outside.txt"), "OUTSIDE_SECRET", "utf8");

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          { toolCallId: "s1", toolName: "skill", input: { action: "activate", skillId: "debug" } },
          {
            toolCallId: "s2",
            toolName: "skill",
            input: {
              action: "read_reference",
              skillId: "debug",
              referencePath: "references/checklist.md",
            },
          },
          {
            toolCallId: "s3",
            toolName: "skill",
            input: {
              action: "read_reference",
              skillId: "debug",
              referencePath: "../../outside.txt",
            },
          },
        ],
      },
      { textChunks: ["Skill checked."], finishReason: "stop" },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      skillRoots: [{ path: skillRoot, trusted: true }],
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: root });
    const res = await rt.submitTask({ sessionId: session.id, prompt: "Use debug skill" });
    expect(res.outcome).toBe("completed");
    expect(rt.listSkills(session.id).find((s) => s.id === "debug")?.status).toBe("active");

    const toolMsg = rt.db.getActiveMessages(session.id).find((m) => m.message.role === "tool");
    const txt = JSON.stringify(toolMsg);
    expect(txt).toContain("Always reproduce first.");
    expect(txt).toContain("1. Run tests");
    expect(txt).toContain("escapes skill directory");
    expect(txt).not.toContain("OUTSIDE_SECRET");
  });

  test("CTX02: safe compaction preserves tool-call/result pairs, retains original transcript, and survives summary failure", async () => {
    const root = mkdtempSync(join(tmpdir(), "alhacker-cmp-"));
    dirs.push(root);
    const dbPath = join(root, "state.sqlite");

    const failingProvider = new ScriptedMockProvider([
      { error: new HarnessError("NETWORK_ERROR", "Provider unreachable", { retryable: false }) },
    ]);

    const rt = new HarnessRuntime({
      dbPath,
      providers: [failingProvider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: root });
    rt.db.appendMessage(session.id, { role: "user", content: "Turn 1" });
    rt.db.appendMessage(session.id, {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "c1", toolName: "echo", input: { message: "hi" } },
      ],
    });
    rt.db.appendMessage(session.id, {
      role: "tool",
      content: [{ type: "tool-result", toolCallId: "c1", toolName: "echo", outputText: "hi" }],
    });
    rt.db.appendMessage(session.id, { role: "assistant", content: "Turn 1 done." });
    rt.db.appendMessage(session.id, { role: "user", content: "Turn 2" });
    rt.db.appendMessage(session.id, { role: "assistant", content: "Turn 2 done." });

    const active = rt.db.getActiveMessages(session.id);
    // Keeping 5 messages would land right inside the tool-call/tool-result pair; cutoff must back up cleanly!
    const cut = findSafeCompactionCutoff(active, 5);
    expect(active[cut]?.message.role).not.toBe("tool");

    // 1. Summary failure preserves original active messages untouched.
    const failedCmp = await rt.compactSession(session.id, { keepRecentCount: 2 });
    expect(failedCmp.compacted).toBe(false);
    expect(rt.db.getActiveMessages(session.id)).toHaveLength(6);

    // 2. Successful compaction summarizes prefix while retaining all 6 rows in messages table.
    const summaryProvider = new ScriptedMockProvider([
      { textChunks: ["Goal: test compaction. File changes: none."], finishReason: "stop" },
    ]);
    rt.providers.register(summaryProvider);
    rt.updateSessionDefaults(session.id, { providerId: "mock", modelId: "mock-model-v1" });

    const okCmp = await rt.compactSession(session.id, { keepRecentCount: 2 });
    expect(okCmp.compacted).toBe(true);
    expect(rt.db.getAllMessages(session.id)).toHaveLength(6);
    expect(rt.db.getActiveMessages(session.id).length).toBeLessThan(6);
    expect(rt.db.listContextSummaries(session.id)).toHaveLength(1);
  });

  test("DB03: FTS5 memory isolates project vs user scope and blocks secret-like strings", () => {
    const root = mkdtempSync(join(tmpdir(), "alhacker-mem-"));
    dirs.push(root);
    const wsA = join(root, "proj-a");
    const wsB = join(root, "proj-b");
    mkdirSync(wsA, { recursive: true });
    mkdirSync(wsB, { recursive: true });

    const rt = new HarnessRuntime({ dbPath: ":memory:" });
    runtimes.push(rt);

    const mProjA = rt.memory.save({
      scope: "project",
      workspaceRoot: wsA,
      title: "Architecture",
      content: "ProjA uses Bun SQLite WAL.",
    });
    rt.memory.save({
      scope: "user",
      title: "Preference",
      content: "User prefers concise responses.",
    });

    // Coding profile in wsA sees ProjA memory; wsB does not; Personal profile sees user memory only.
    expect(
      rt.memory.searchForContext({ profile: "coding", workspaceRoot: wsA, query: "SQLite" }),
    ).toHaveLength(1);
    expect(
      rt.memory.searchForContext({ profile: "coding", workspaceRoot: wsB, query: "SQLite" }),
    ).toHaveLength(0);
    expect(
      rt.memory.searchForContext({ profile: "personal", workspaceRoot: wsA, query: "SQLite" }),
    ).toHaveLength(0);
    expect(
      rt.memory.searchForContext({ profile: "personal", workspaceRoot: wsA, query: "concise" }),
    ).toHaveLength(1);
    expect(
      rt.memory.searchForContext({
        profile: "coding",
        workspaceRoot: wsA,
        query: "Create new.txt (foo/bar:baz)!",
      }),
    ).toHaveLength(0);

    expect(() =>
      rt.memory.save({
        scope: "user",
        title: "Bad",
        content: "api key sk-secret1234567890abcdef",
      }),
    ).toThrow();

    expect(rt.memory.delete(mProjA.id)).toBe(true);
    expect(
      rt.memory.searchForContext({ profile: "coding", workspaceRoot: wsA, query: "SQLite" }),
    ).toHaveLength(0);
  });
});
