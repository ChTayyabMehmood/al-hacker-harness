import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HarnessConfigSchema,
  HarnessRuntime,
  ScriptedMockProvider,
  isPrivateOrLocalHost,
} from "../../src/index.ts";

describe("Phase 6: Personal Agent workflows (PER01–PER02)", () => {
  const dirs: string[] = [];
  const runtimes: HarnessRuntime[] = [];

  afterEach(() => {
    while (runtimes.length > 0) runtimes.pop()?.close();
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  test("PER01: batch_move previews, handles collisions without overwriting, and preserves unrelated files", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-per-"));
    dirs.push(ws);
    mkdirSync(join(ws, "PDFs"), { recursive: true });
    writeFileSync(join(ws, "report.pdf"), "NEW_REPORT", "utf8");
    writeFileSync(join(ws, "notes.txt"), "KEEP_ME", "utf8");
    writeFileSync(join(ws, "PDFs/report.pdf"), "EXISTING_REPORT", "utf8");

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          { toolCallId: "p1", toolName: "ls", input: { path: "." } },
          {
            toolCallId: "p2",
            toolName: "batch_move",
            input: {
              items: [{ from: "report.pdf", to: "PDFs/report.pdf" }],
              onCollision: "rename",
              previewOnly: true,
            },
          },
        ],
      },
      {
        toolCalls: [
          {
            toolCallId: "p3",
            toolName: "batch_move",
            input: {
              items: [{ from: "report.pdf", to: "PDFs/report.pdf" }],
              onCollision: "rename",
              previewOnly: false,
            },
          },
        ],
      },
      {
        textChunks: ["Organized report.pdf safely without overwriting existing files."],
        finishReason: "stop",
      },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: ws, profile: "personal" });
    const res = await rt.submitTask({
      sessionId: session.id,
      prompt: "Organize my PDFs safely",
      approvalHandler: async () => ({ decision: "allow_once" }),
    });

    expect(res.outcome).toBe("completed");
    expect(existsSync(join(ws, "report.pdf"))).toBe(false);
    expect(readFileSync(join(ws, "PDFs/report.pdf"), "utf8")).toBe("EXISTING_REPORT");
    expect(readFileSync(join(ws, "PDFs/report (1).pdf"), "utf8")).toBe("NEW_REPORT");
    expect(readFileSync(join(ws, "notes.txt"), "utf8")).toBe("KEEP_ME");
  });

  test("PER02: system_info, datetime, memory isolation, and SSRF private-IP block on web_fetch", async () => {
    expect(isPrivateOrLocalHost("localhost")).toBe(true);
    expect(isPrivateOrLocalHost("127.0.0.1")).toBe(true);
    expect(isPrivateOrLocalHost("169.254.169.254")).toBe(true);
    expect(isPrivateOrLocalHost("192.168.1.50")).toBe(true);
    expect(isPrivateOrLocalHost("example.com")).toBe(false);

    const ws = mkdtempSync(join(tmpdir(), "alhacker-per2-"));
    dirs.push(ws);

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          { toolCallId: "i1", toolName: "system_info", input: {} },
          { toolCallId: "i2", toolName: "datetime", input: {} },
          {
            toolCallId: "i3",
            toolName: "web_fetch",
            input: { url: "http://127.0.0.1:8080/secret" },
          },
          {
            toolCallId: "i4",
            toolName: "memory_save",
            input: { title: "Theme", content: "Prefers brief replies" },
          },
        ],
      },
      {
        toolCalls: [{ toolCallId: "i5", toolName: "memory_search", input: { query: "brief" } }],
      },
      { textChunks: ["Done."], finishReason: "stop" },
    ]);

    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);

    const session = rt.createSession({ workspaceRoot: ws, profile: "personal" });
    const res = await rt.submitTask({
      sessionId: session.id,
      prompt: "Check system and save preference",
      approvalHandler: async () => ({ decision: "allow_session" }),
    });

    expect(res.outcome).toBe("completed");
    const msgs = JSON.stringify(rt.db.getActiveMessages(session.id));
    expect(msgs).toContain("totalMemoryMb");
    expect(msgs).toContain("Blocked private/local address fetch");
    expect(msgs).toContain("Prefers brief replies");
  });
});
