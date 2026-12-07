import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runBenchmarkSuite } from "../../benchmarks/runner.ts";
import { HarnessConfigSchema, HarnessRuntime, ScriptedMockProvider } from "../../src/index.ts";

describe("Phase 5: Self-development & 20-task benchmark qualification", () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  test("P5.4: 100-task deterministic coding benchmark suite passes 100/100 mechanics & acceptance checks", async () => {
    const summary = await runBenchmarkSuite({ mode: "mock" });
    expect(summary.total).toBe(100);
    expect(summary.passed).toBe(100);
    expect(summary.failed).toBe(0);
  });

  test("P5.3: ALHACKER operates safely on an isolated copy of its own repository", async () => {
    const copyRoot = mkdtempSync(join(tmpdir(), "alhacker-dogfood-"));
    dirs.push(copyRoot);
    const repoCopy = join(copyRoot, "alhacker-harness");
    mkdirSync(repoCopy, { recursive: true });

    // Copy own source, tests, package.json, tsconfig.json, and AGENTS.md into isolated workspace.
    for (const entry of [
      "src",
      "tests/unit/foundation.test.ts",
      "package.json",
      "tsconfig.json",
      "AGENTS.md",
    ]) {
      const srcPath = resolve(process.cwd(), entry);
      if (existsSync(srcPath)) {
        cpSync(srcPath, join(repoCopy, entry), { recursive: true });
      }
    }

    const bunBin = process.execPath;
    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          { toolCallId: "d1", toolName: "read", input: { path: "src/shared/version.ts" } },
          {
            toolCallId: "d2",
            toolName: "write",
            input: {
              path: "tests/unit/dogfood-smoke.test.ts",
              content:
                'import { expect, test } from "bun:test";\nimport { HARNESS_NAME } from "../../src/shared/version.ts";\ntest("dogfood", () => expect(HARNESS_NAME).toBe("alhacker-harness"));\n',
            },
          },
        ],
      },
      {
        toolCalls: [
          {
            toolCallId: "d3",
            toolName: "shell",
            input: { argv: [bunBin, "test", "tests/unit/dogfood-smoke.test.ts"] },
          },
        ],
      },
      { textChunks: ["Added dogfood smoke test and verified pass."], finishReason: "stop" },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });

    const session = rt.createSession({ workspaceRoot: repoCopy, profile: "coding", mode: "build" });
    const res = await rt.submitTask({
      sessionId: session.id,
      prompt: "Add a regression test checking HARNESS_NAME and run bun test on it.",
      approvalHandler: async () => ({ decision: "allow_session" }),
    });
    rt.close();

    expect(res.outcome).toBe("completed");
    expect(res.changedFiles).toEqual(["tests/unit/dogfood-smoke.test.ts"]);
    expect(readFileSync(join(repoCopy, "src/shared/version.ts"), "utf8")).toContain(
      "alhacker-harness",
    );
  });
});
