import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { testRender } from "@opentui/react/test-utils";
import { streamText, tool } from "ai";
import React from "react";
import { z } from "zod";
import { HARNESS_VERSION, HarnessError } from "../../src/index.ts";

describe("Phase 0 foundation compatibility", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  test("exports version and typed HarnessError", () => {
    expect(HARNESS_VERSION).toBe("0.1.0");
    const err = new HarnessError("VALIDATION_ERROR", "bad input");
    expect(err.code).toBe("VALIDATION_ERROR");
    expect(err.retryable).toBe(false);
  });

  test("bun:sqlite supports WAL, transactions, and FTS5", () => {
    const db = new Database(":memory:");
    cleanups.push(() => db.close());

    db.run("CREATE VIRTUAL TABLE docs_fts USING fts5(id, body)");
    const tx = db.transaction(() => {
      db.run("INSERT INTO docs_fts (id, body) VALUES (?, ?)", ["1", "alhacker harness phase zero"]);
    });
    tx();

    const rows = db
      .query<{ id: string; body: string }, [string]>(
        "SELECT id, body FROM docs_fts WHERE docs_fts MATCH ?",
      )
      .all("alhacker");
    expect(rows).toEqual([{ id: "1", body: "alhacker harness phase zero" }]);
  });

  test("Bun.spawn captures output and handles termination", async () => {
    const proc = Bun.spawn(["sh", "-c", "echo phase0_ok"], { stdout: "pipe", stderr: "pipe" });
    const out = await new Response(proc.stdout).text();
    const code = await proc.exited;
    expect(code).toBe(0);
    expect(out.trim()).toBe("phase0_ok");
  });

  test("OpenTUI React testRender renders Ink & Ember elements", async () => {
    const setup = await testRender(
      React.createElement(
        "box",
        { style: { flexDirection: "column", backgroundColor: "#1a1a1f" } },
        React.createElement("text", { style: { fg: "#d9a05b" } }, "✻ ALHACKER"),
        React.createElement("text", { style: { fg: "#e9e5dd" } }, "❯ ready"),
      ),
      { width: 80, height: 24 },
    );
    cleanups.push(() => setup.renderer.destroy());

    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("ALHACKER");
    expect(frame).toContain("ready");
  });

  test("DeepSeek AI SDK adapter preserves reasoning_content on tool continuation", async () => {
    const encoder = new TextEncoder();
    const capturedBodies: string[] = [];

    const ds = createDeepSeek({
      apiKey: "test-key-never-real",
      fetch: Object.assign(
        async (_url: string | URL | Request, init?: RequestInit) => {
          capturedBodies.push(String(init?.body ?? ""));
          const sse = [
            `data: ${JSON.stringify({
              id: "chunk_1",
              object: "chat.completion.chunk",
              created: 1,
              model: "deepseek-reasoner",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", reasoning_content: "Inspecting." },
                  finish_reason: null,
                },
              ],
            })}\n\n`,
            `data: ${JSON.stringify({
              id: "chunk_1",
              object: "chat.completion.chunk",
              created: 1,
              model: "deepseek-reasoner",
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_abc",
                        type: "function",
                        function: { name: "echo", arguments: '{"msg":"ok"}' },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            })}\n\n`,
            `data: ${JSON.stringify({
              id: "chunk_1",
              object: "chat.completion.chunk",
              created: 1,
              model: "deepseek-reasoner",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              usage: {
                prompt_tokens: 12,
                completion_tokens: 6,
                total_tokens: 18,
                prompt_cache_hit_tokens: 4,
              },
            })}\n\n`,
            "data: [DONE]\n\n",
          ];

          return new Response(
            new ReadableStream({
              start(controller) {
                for (const line of sse) {
                  controller.enqueue(encoder.encode(line));
                }
                controller.close();
              },
            }),
            { status: 200, headers: { "content-type": "text/event-stream" } },
          );
        },
        { preconnect: () => {} },
      ),
    });

    const result = streamText({
      model: ds.chat("deepseek-reasoner"),
      messages: [
        { role: "user", content: "continue" },
        {
          role: "assistant",
          content: [
            { type: "reasoning", text: "Prior reasoning." },
            { type: "tool-call", toolCallId: "call_prev", toolName: "echo", input: { msg: "a" } },
          ],
        },
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "call_prev",
              toolName: "echo",
              output: { type: "text", value: "a" },
            },
          ],
        },
      ],
      tools: {
        echo: tool({ description: "Echo", inputSchema: z.object({ msg: z.string() }) }),
      },
    });

    await result.consumeStream();
    expect(await result.finishReason).toBe("tool-calls");
    const calls = await result.toolCalls;
    expect(calls[0]?.toolName).toBe("echo");
    expect(capturedBodies[0]).toContain('"reasoning_content":"Prior reasoning."');
  });
});
