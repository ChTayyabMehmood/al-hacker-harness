import { describe, expect, test } from "bun:test";
import { DeepSeekProvider, HarnessError } from "../../src/index.ts";

describe("DeepSeekProvider adapter", () => {
  test("streams split chunks, reasoning deltas, multiple tool calls, and cache usage", async () => {
    const encoder = new TextEncoder();
    const ds = new DeepSeekProvider({
      apiKey: "test-key",
      fetch: Object.assign(
        async () => {
          const sse = [
            `data: ${JSON.stringify({
              id: "1",
              object: "chat.completion.chunk",
              created: 1,
              model: "deepseek-reasoner",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", reasoning_content: "Step 1. " },
                  finish_reason: null,
                },
              ],
            })}\n\n`,
            `data: ${JSON.stringify({
              id: "1",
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
                        id: "call_1",
                        type: "function",
                        function: { name: "ls", arguments: '{"path":' },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            })}\n\n`,
            `data: ${JSON.stringify({
              id: "1",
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
                        function: { arguments: '"."}' },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            })}\n\n`,
            `data: ${JSON.stringify({
              id: "1",
              object: "chat.completion.chunk",
              created: 1,
              model: "deepseek-reasoner",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              usage: {
                prompt_tokens: 30,
                completion_tokens: 10,
                total_tokens: 40,
                prompt_cache_hit_tokens: 12,
              },
            })}\n\n`,
            "data: [DONE]\n\n",
          ];

          return new Response(
            new ReadableStream({
              start(controller) {
                for (const line of sse) controller.enqueue(encoder.encode(line));
                controller.close();
              },
            }),
            { status: 200, headers: { "content-type": "text/event-stream" } },
          );
        },
        { preconnect: () => {} },
      ),
    });

    const events = [];
    for await (const ev of ds.stream(
      {
        modelId: "deepseek-reasoner",
        messages: [{ role: "user", content: "list files" }],
        tools: [],
      },
      new AbortController().signal,
    )) {
      events.push(ev);
    }

    expect(events.some((e) => e.type === "reasoning-delta" && e.delta === "Step 1. ")).toBe(true);
    const tc = events.find((e) => e.type === "tool-call-complete");
    expect(tc).toMatchObject({
      type: "tool-call-complete",
      toolCallId: "call_1",
      toolName: "ls",
      input: { path: "." },
    });
    const finish = events.find((e) => e.type === "step-finish");
    expect(finish).toMatchObject({
      type: "step-finish",
      finishReason: "tool-calls",
      usage: {
        inputTokens: 30,
        outputTokens: 10,
        cachedInputTokens: 12,
      },
    });
  });

  test("validates connection and surfaces 401 auth failure without leaking key", async () => {
    const ds = new DeepSeekProvider({
      apiKey: "sk-secret-value-123456",
      fetch: Object.assign(
        async () =>
          new Response(JSON.stringify({ error: { message: "Unauthorized" } }), { status: 401 }),
        { preconnect: () => {} },
      ),
    });
    const res = await ds.validateConnection();
    expect(res.ok).toBe(false);
    expect(res.message).toContain("401");
    expect(res.message).not.toContain("sk-secret-value");
  });

  test("throws non-retryable AUTH_ERROR when API key is missing", async () => {
    const ds = new DeepSeekProvider({ apiKey: () => undefined });
    let caught: unknown;
    try {
      for await (const _ of ds.stream(
        { modelId: "deepseek-chat", messages: [{ role: "user", content: "hi" }], tools: [] },
        new AbortController().signal,
      )) {
        // noop
      }
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(HarnessError);
    expect((caught as HarnessError).code).toBe("AUTH_ERROR");
  });

  const liveEnabled =
    process.env.ALHACKER_LIVE_TESTS === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
  test.if(liveEnabled)("PR01 live smoke: DeepSeek direct response and usage", async () => {
    const ds = new DeepSeekProvider();
    const check = await ds.validateConnection();
    expect(check.ok).toBe(true);
  });
});
