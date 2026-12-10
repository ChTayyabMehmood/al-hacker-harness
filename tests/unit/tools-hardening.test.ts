import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UsageTracker } from "../../src/core/telemetry/usage.ts";
import { editTool } from "../../src/core/tools/builtin/edit.ts";
import { writeTool } from "../../src/core/tools/builtin/write.ts";
import { atomicWriteFile } from "../../src/infrastructure/filesystem/safe-io.ts";
import type { ToolContext } from "../../src/core/tools/types.ts";
import { HarnessError } from "../../src/shared/errors.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeCtx(workspaceRoot: string): ToolContext {
  return {
    workspaceRoot,
    sessionId: "sess_1",
    runId: "run_1",
    toolCallId: "tc_1",
    maxOutputChars: 12_000,
    knownSecrets: [],
    profile: "coding",
    mode: "build",
    signal: new AbortController().signal,
  };
}

describe("Coding edit and telemetry hardening", () => {
  test("write refuses to replace an existing file unless overwrite is explicit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-write-existing-"));
    tempDirs.push(dir);
    const target = join(dir, "existing.txt");
    writeFileSync(target, "user content");
    const input = writeTool.inputSchema.parse({ path: "existing.txt", content: "replacement" });
    await expect(writeTool.execute(input, makeCtx(dir))).rejects.toThrow("overwrite=false");
    expect(readFileSync(target, "utf8")).toBe("user content");
    expect(() => atomicWriteFile(target, "race", { createOnly: true })).toThrow();
    expect(readFileSync(target, "utf8")).toBe("user content");
    await writeTool.execute({ ...input, overwrite: true }, makeCtx(dir));
    expect(readFileSync(target, "utf8")).toBe("replacement");
  });

  test("atomic replacement rejects a stale expected file snapshot", () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-stale-write-"));
    tempDirs.push(dir);
    const target = join(dir, "existing.txt");
    writeFileSync(target, "concurrent change");
    expect(() =>
      atomicWriteFile(target, "replacement", { expectedContent: "old content" }),
    ).toThrow("changed");
    expect(readFileSync(target, "utf8")).toBe("concurrent change");
  });
  test("editing preserves executable and private file permissions", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-edit-mode-"));
    tempDirs.push(dir);
    for (const mode of [0o755, 0o600]) {
      const file = join(dir, `file-${mode}`);
      writeFileSync(file, "before\n");
      chmodSync(file, mode);
      await editTool.execute(
        { path: file, oldText: "before", newText: "after", replaceAll: false },
        makeCtx(dir),
      );
      expect(statSync(file).mode & 0o777).toBe(mode);
      expect(readFileSync(file, "utf8")).toBe("after\n");
    }
  });
  test("editTool handles trailing whitespace / typographic fallback, no-op rejection, and line-numbered mismatch hints", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-edit-hard-"));
    tempDirs.push(dir);
    const filePath = join(dir, "sample.ts");
    writeFileSync(
      filePath,
      ['const greeting = "hello";   ', "export function greet() {", "  return greeting;", "}"].join(
        "\n",
      ),
      "utf8",
    );

    const ctx = makeCtx(dir);

    // 1. Typographic smart quote + omitted trailing whitespace fallback succeeds cleanly
    const res = await editTool.execute(
      {
        path: "sample.ts",
        oldText: "const greeting = “hello”;\nexport function greet() {",
        newText: 'const greeting = "hi";\nexport function greet() {',
        replaceAll: false,
      },
      ctx,
    );
    expect(res.summary).toContain("sample.ts");
    expect(readFileSync(filePath, "utf8")).toContain('const greeting = "hi";');

    // 2. No-op edit rejected
    await expect(
      editTool.execute(
        {
          path: "sample.ts",
          oldText: "return greeting;",
          newText: "return greeting;",
          replaceAll: false,
        },
        ctx,
      ),
    ).rejects.toThrow(HarnessError);

    // 3. Mismatch provides nearest matching line context
    try {
      await editTool.execute(
        {
          path: "sample.ts",
          oldText: "export function greet() {\n  return wrongVar;",
          newText: "export function greet() {\n  return greeting;",
          replaceAll: false,
        },
        ctx,
      );
      expect(true).toBe(false);
    } catch (err) {
      expect(err).toBeInstanceOf(HarnessError);
      expect((err as Error).message).toContain("Nearest matching context:");
      expect((err as Error).message).toContain("export function greet()");
    }
  });

  test("UsageTracker computes uncached input tokens, API request stats, and elapsedMs", () => {
    const tracker = new UsageTracker({ contextWindowTokens: 128_000 });
    tracker.recordApiRequest(false);
    tracker.recordApiRequest(true);
    tracker.recordStep({
      inputTokens: 1000,
      outputTokens: 200,
      cachedInputTokens: 600,
      reasoningTokens: 50,
      totalTokens: 1200,
      source: "provider",
    });

    const snap = tracker.snapshot();
    expect(snap.uncachedInputTokens).toBe(400);
    expect(snap.apiRequestsTotal).toBe(2);
    expect(snap.apiRequestsFailed).toBe(1);
    expect(snap.elapsedMs).toBeGreaterThanOrEqual(0);
  });
});
