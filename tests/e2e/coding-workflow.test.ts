import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessConfigSchema, HarnessRuntime, ScriptedMockProvider } from "../../src/index.ts";

describe("Coding workflow end-to-end fixtures (COD01–COD04)", () => {
  const dirs: string[] = [];
  const runtimes: HarnessRuntime[] = [];

  afterEach(() => {
    while (runtimes.length > 0) runtimes.pop()?.close();
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  test("COD01–COD04: inspect TS project, find failing test, edit fix, run bun test, inspect git diff, preserve unrelated files", async () => {
    const root = mkdtempSync(join(tmpdir(), "alhacker-cod-"));
    dirs.push(root);
    const ws = join(root, "repo");
    const artifacts = join(root, "artifacts");
    mkdirSync(join(ws, "src"), { recursive: true });
    mkdirSync(join(ws, "tests"), { recursive: true });

    writeFileSync(
      join(ws, "src/math.ts"),
      "export function add(a: number, b: number): number {\n  return a - b;\n}\n",
      "utf8",
    );
    writeFileSync(
      join(ws, "tests/math.test.ts"),
      'import { expect, test } from "bun:test";\nimport { add } from "../src/math.ts";\ntest("adds", () => expect(add(2, 3)).toBe(5));\n',
      "utf8",
    );
    writeFileSync(join(ws, "README.md"), "# Fixture\nDo not modify this line.\n", "utf8");

    // Initialize git repo so git_status and git_diff run against real git state.
    Bun.spawnSync(["git", "init"], { cwd: ws });
    Bun.spawnSync(["git", "config", "user.email", "test@example.com"], { cwd: ws });
    Bun.spawnSync(["git", "config", "user.name", "Tester"], { cwd: ws });
    Bun.spawnSync(["git", "add", "."], { cwd: ws });
    Bun.spawnSync(["git", "commit", "-m", "initial"], { cwd: ws });

    const bunBin = process.execPath;

    const provider = new ScriptedMockProvider([
      // Step 1: glob + read + run failing test
      {
        toolCalls: [
          { toolCallId: "c1", toolName: "glob", input: { pattern: "**/*.ts" } },
          { toolCallId: "c2", toolName: "grep", input: { pattern: "return a - b" } },
          { toolCallId: "c3", toolName: "read", input: { path: "src/math.ts" } },
        ],
      },
      // Step 2: run bun test (expect failure)
      {
        toolCalls: [
          {
            toolCallId: "c4",
            toolName: "shell",
            input: { argv: [bunBin, "test"] },
          },
        ],
      },
      // Step 3: attempt stale edit (verify COD01 fails safely), then valid edit + apply_patch to create helper
      {
        toolCalls: [
          {
            toolCallId: "c5_stale",
            toolName: "edit",
            input: { path: "src/math.ts", oldText: "nonexistent line", newText: "x" },
          },
          {
            toolCallId: "c5_fix",
            toolName: "edit",
            input: { path: "src/math.ts", oldText: "  return a - b;", newText: "  return a + b;" },
          },
          {
            toolCallId: "c6_patch",
            toolName: "apply_patch",
            input: {
              operations: [
                {
                  path: "src/notes.txt",
                  action: "create",
                  content: "Fixed add().\n",
                },
              ],
            },
          },
        ],
      },
      // Step 4: re-run bun test & inspect git_status + git_diff
      {
        toolCalls: [
          { toolCallId: "c7", toolName: "shell", input: { argv: [bunBin, "test"] } },
          { toolCallId: "c8", toolName: "git_status", input: {} },
          { toolCallId: "c9", toolName: "git_diff", input: {} },
        ],
      },
      // Step 5: final answer
      {
        textChunks: ["Fixed `add()` in `src/math.ts`. `bun test` now passes."],
        finishReason: "stop",
        assertRequest: (req) => {
          const lastTool = [...req.messages].reverse().find((m) => m.role === "tool");
          const joined = JSON.stringify(lastTool);
          expect(joined).toContain("1 pass");
          expect(joined).toContain("+  return a + b;");
        },
      },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      artifactDir: artifacts,
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: ws, profile: "coding", mode: "build" });
    const res = await rt.submitTask({
      sessionId: session.id,
      prompt: "Find and fix the failing test",
      approvalHandler: async () => ({ decision: "allow_session" }),
    });

    expect(res.outcome).toBe("completed");
    expect(res.changedFiles).toContain("src/math.ts");
    expect(res.changedFiles).toContain("src/notes.txt");
    expect(existsSync(join(ws, "src/notes.txt"))).toBe(true);
    expect(readFileSync(join(ws, "README.md"), "utf8")).toBe(
      "# Fixture\nDo not modify this line.\n",
    );
  });

  test("CTX03: large tool output spills to artifact store and is retrievable via read_artifact", async () => {
    const root = mkdtempSync(join(tmpdir(), "alhacker-art-"));
    dirs.push(root);
    const ws = join(root, "repo");
    const artifacts = join(root, "artifacts");
    mkdirSync(ws, { recursive: true });
    writeFileSync(join(ws, "huge.txt"), "LINE_CONTENT_12345\n".repeat(400), "utf8");

    let capturedArtifactId = "";

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          {
            toolCallId: "r_huge",
            toolName: "read",
            input: { path: "huge.txt", startLine: 1, endLine: 400 },
          },
        ],
      },
      {
        toolCalls: [
          {
            toolCallId: "r_art",
            toolName: "read_artifact",
            input: { artifactId: "PLACEHOLDER", offset: 0, limit: 120 },
          },
        ],
        assertRequest: (req) => {
          const toolMsg = req.messages.find((m) => m.role === "tool");
          const txt = JSON.stringify(toolMsg);
          const match = txt.match(/art_[a-f0-9-]+/);
          expect(match).not.toBeNull();
          capturedArtifactId = match?.[0] ?? "";
        },
      },
      { textChunks: ["Verified artifact output."], finishReason: "stop" },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      artifactDir: artifacts,
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
        budgets: { maxToolOutputChars: 1200 },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: ws });
    // Run step 1 via a 1-step mock to get artifactId, then test read_artifact directly via executor.
    const r1 = await rt.submitTask({ sessionId: session.id, prompt: "Read huge file" });
    // Step 2 used PLACEHOLDER so it failed cleanly; now verify real artifact slice read works!
    expect(capturedArtifactId.startsWith("art_")).toBe(true);
    expect(r1.outcome).toBeDefined();

    const slice = rt.artifactStore.readArtifactSlice({
      artifactId: capturedArtifactId,
      sessionId: session.id,
      offset: 0,
      limit: 100,
    });
    expect(slice.content).toContain("LINE_CONTENT_12345");
    expect(slice.hasMore).toBe(true);
  });
});
