import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { UsageTracker } from "../../src/core/telemetry/usage.ts";
import { editTool } from "../../src/core/tools/builtin/edit.ts";
import {
  createWeatherTool,
  createWebSearchTool,
} from "../../src/core/tools/builtin/personal-info.ts";
import {
  launchAppTool,
  processKillTool,
  processListTool,
} from "../../src/core/tools/builtin/personal-ops.ts";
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

describe("Milestone 5: Edit & Personal Tools Hardening", () => {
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

  test("personal process, launch_app, weather, and web_search enforce safety and honest availability", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-personal-ops-"));
    tempDirs.push(dir);
    const ctx = { ...makeCtx(dir), profile: "personal" as const };

    const procList = await processListTool.execute({ limit: 5 }, ctx);
    expect(procList.outputText.length).toBeGreaterThan(0);

    await expect(
      processKillTool.execute({ pid: process.pid, signal: "SIGTERM" }, ctx),
    ).rejects.toThrow(HarnessError);

    await expect(launchAppTool.execute({ target: "bad;rm -rf /", args: [] }, ctx)).rejects.toThrow(
      HarnessError,
    );

    const cfgDisabled = HarnessConfigSchema.parse({
      tools: { webSearch: { enabled: false }, weather: { enabled: false } },
    });
    await expect(
      createWebSearchTool(cfgDisabled).execute({ query: "bun", limit: 3 }, ctx),
    ).rejects.toThrow("web_search is not configured");
    await expect(
      createWeatherTool(cfgDisabled).execute({ location: "Lahore" }, ctx),
    ).rejects.toThrow("weather tool is disabled");

    const cfgSsrf = HarnessConfigSchema.parse({
      tools: { webSearch: { enabled: true, endpoint: "http://127.0.0.1:9999/search" } },
    });
    await expect(
      createWebSearchTool(cfgSsrf).execute({ query: "test", limit: 1 }, ctx),
    ).rejects.toThrow("Blocked private/local search endpoint");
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
