import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { executeHeadlessRun } from "../../src/cli/commands/run.ts";
import { EXIT_CODE } from "../../src/cli/exit-codes.ts";
import {
  HarnessConfigSchema,
  HarnessRuntime,
  ScriptedMockProvider,
  type ToolDefinition,
} from "../../src/index.ts";

describe("Headless CLI contract (CLI01–CLI02)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const dir = dirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  test("CLI01 & CLI02: headless run emits clean JSON and returns exit code 3 on unapproved mutation", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-cli-"));
    dirs.push(ws);

    const mutateTool: ToolDefinition<{ path: string }> = {
      name: "mock_write",
      verb: "Write",
      description: "Write test fixture",
      category: "write",
      risk: "medium",
      readOnly: false,
      concurrencySafe: false,
      inputSchema: z.object({ path: z.string() }),
      describeTarget: (i) => i.path,
      resolvePath: (i) => i.path,
      async execute(i) {
        return { summary: `wrote ${i.path}`, outputText: "ok", changedFiles: [i.path] };
      },
    };

    const provider = new ScriptedMockProvider([
      { toolCalls: [{ toolCallId: "tc_w", toolName: "mock_write", input: { path: "a.txt" } }] },
    ]);

    const chunks: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      chunks.push(typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk));
      return true;
    }) as typeof process.stdout.write;

    let exitCode = -1;
    try {
      exitCode = await executeHeadlessRun(
        "write a file",
        { agent: "coding", mode: "build", cwd: ws, json: true },
        () => {
          const rt = new HarnessRuntime({
            dbPath: ":memory:",
            providers: [provider],
            config: HarnessConfigSchema.parse({
              provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
            }),
          });
          rt.tools.register(mutateTool);
          return rt;
        },
      );
    } finally {
      process.stdout.write = origWrite;
    }

    expect(exitCode).toBe(EXIT_CODE.APPROVAL_REQUIRED);
    const parsed = JSON.parse(chunks.join("")) as { outcome: string; pendingApprovalId?: string };
    expect(parsed.outcome).toBe("approval_required");
    expect(parsed.pendingApprovalId).toBeDefined();
  });
});
