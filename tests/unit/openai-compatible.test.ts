import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { classifyHttpError, parseRetryAfterMs } from "../../src/core/providers/errors.ts";
import { OpenAICompatibleProvider } from "../../src/core/providers/openai-compatible.ts";
import type { ProviderStreamEvent } from "../../src/core/providers/types.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";
import { HarnessError } from "../../src/shared/errors.ts";

const activeServers: Array<ReturnType<typeof Bun.serve>> = [];
const tempDirs: string[] = [];

afterEach(() => {
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("OpenAICompatibleProvider & Foundation", () => {
  test("streams reasoning, text, chunked tool calls, and usage from local HTTP SSE server", async () => {
    let seenHeaders: Record<string, string> = {};
    let seenPath = "";
    let seenBody: Record<string, unknown> = {};

    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        seenPath = url.pathname;
        seenHeaders = Object.fromEntries(req.headers.entries());

        if (url.pathname === "/custom/v1/models") {
          return Response.json({
            data: [
              { id: "model-alpha", context_length: 65536 },
              { id: "model-reasoner-r1", context_length: 131072 },
            ],
          });
        }

        if (url.pathname === "/custom/v1/chat/completions") {
          seenBody = (await req.json()) as Record<string, unknown>;
          const stream = new ReadableStream({
            start(controller) {
              const enc = new TextEncoder();
              const frames = [
                'data: {"choices":[{"index":0,"delta":{"reasoning_content":"Thinking "}}]}\n\n',
                'data: {"choices":[{"index":0,"delta":{"content":"Working..."}}]}\n\n',
                'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"read","arguments":"{\\"path\\":"}}]}}]}\n\n',
                'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"README.md\\"}"}}]}}]}\n\n',
                'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":120,"completion_tokens":35,"total_tokens":155,"prompt_tokens_details":{"cached_tokens":40},"completion_tokens_details":{"reasoning_tokens":10}}}\n\n',
                "data: [DONE]\n\n",
              ];
              for (const f of frames) {
                controller.enqueue(enc.encode(f));
              }
              controller.close();
            },
          });
          return new Response(stream, {
            headers: { "Content-Type": "text/event-stream" },
          });
        }

        return new Response("not found", { status: 404 });
      },
    });
    activeServers.push(server);

    const provider = new OpenAICompatibleProvider({
      id: "custom-local",
      displayName: "Custom Local",
      baseUrl: `http://127.0.0.1:${server.port}/custom/v1/`,
      apiKey: "sk-test-secret-key",
      headers: { "X-Custom-Header": "alhacker-test" },
    });

    const validation = await provider.validateConnection();
    expect(validation.ok).toBe(true);
    expect(validation.status).toBe("discovery_verified");
    expect(validation.models?.map((m) => m.id)).toEqual(["model-alpha", "model-reasoner-r1"]);
    expect(validation.models?.[0]?.contextWindowTokens).toBe(65536);

    const events: ProviderStreamEvent[] = [];
    for await (const evt of provider.stream(
      {
        modelId: "model-alpha",
        systemPrompt: "You are concise.",
        messages: [{ role: "user", content: "Inspect README" }],
        tools: [
          {
            name: "read",
            description: "Read a file",
            inputSchema: z.object({ path: z.string() }),
          },
        ],
        maxOutputTokens: 256,
      },
      new AbortController().signal,
    )) {
      events.push(evt);
    }

    expect(seenPath).toBe("/custom/v1/chat/completions");
    expect(seenHeaders.authorization).toBe("Bearer sk-test-secret-key");
    expect(seenHeaders["x-custom-header"]).toBe("alhacker-test");
    expect(seenBody.model).toBe("model-alpha");
    expect(Array.isArray(seenBody.tools)).toBe(true);

    expect(events).toContainEqual({ type: "reasoning-delta", delta: "Thinking " });
    expect(events).toContainEqual({ type: "text-delta", delta: "Working..." });
    expect(events).toContainEqual({
      type: "tool-call-complete",
      toolCallId: "call_1",
      toolName: "read",
      input: { path: "README.md" },
      rawArguments: '{"path":"README.md"}',
    });
    const finish = events.find((e) => e.type === "step-finish");
    expect(finish).toMatchObject({
      type: "step-finish",
      finishReason: "tool-calls",
      usage: {
        inputTokens: 120,
        outputTokens: 35,
        cachedInputTokens: 40,
        reasoningTokens: 10,
        totalTokens: 155,
        source: "provider",
      },
    });
  });

  test("supports keyless local endpoints and custom /models fallback verification", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/v1/models") {
          return new Response("Not Found", { status: 404 });
        }
        if (url.pathname === "/v1/chat/completions") {
          return new Response(
            'data: {"choices":[{"index":0,"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            { headers: { "Content-Type": "text/event-stream" } },
          );
        }
        return new Response("bad", { status: 400 });
      },
    });
    activeServers.push(server);

    const provider = new OpenAICompatibleProvider({
      id: "local-gw",
      displayName: "Local GW",
      baseUrl: `http://127.0.0.1:${server.port}/v1`,
      allowKeyless: true,
      defaultModels: [
        {
          id: "qwen2.5-coder",
          providerId: "local-gw",
          displayName: "Qwen 2.5 Coder",
          contextWindowTokens: 32768,
          maxOutputTokens: 4096,
          capabilities: {
            streaming: true,
            toolCalling: true,
            reasoning: false,
            promptCaching: false,
          },
          pricingStatus: "unknown",
        },
      ],
    });

    const validation = await provider.validateConnection();
    expect(validation.ok).toBe(true);
    expect(validation.status).toBe("configured_unverified");
    expect(validation.models?.map((m) => m.id)).toEqual(["qwen2.5-coder"]);

    const inf = await provider.verifyInference("qwen2.5-coder");
    expect(inf.ok).toBe(true);
    expect(inf.status).toBe("inference_verified");
  });

  test("rejects plaintext remote HTTP unless allowInsecureHttp is enabled", () => {
    expect(
      () =>
        new OpenAICompatibleProvider({
          id: "remote-http",
          displayName: "Remote HTTP",
          baseUrl: "http://api.example.com/v1",
          apiKey: "sk-123456",
        }),
    ).toThrow(HarnessError);

    const allowed = new OpenAICompatibleProvider({
      id: "remote-http",
      displayName: "Remote HTTP",
      baseUrl: "http://api.example.com/v1",
      apiKey: "sk-123456",
      allowInsecureHttp: true,
    });
    expect(allowed.baseUrl).toBe("http://api.example.com/v1");
  });

  test("distinguishes insufficient credits, auth errors, rate limits, and Retry-After headers", () => {
    const credits = classifyHttpError({
      status: 402,
      bodyText: JSON.stringify({
        error: { message: "Insufficient Balance", code: "insufficient_quota" },
      }),
      providerName: "DeepSeek",
    });
    expect(credits.verificationStatus).toBe("insufficient_credits");
    expect(credits.error.code).toBe("INSUFFICIENT_CREDITS");
    expect(credits.error.retryable).toBe(false);

    const auth = classifyHttpError({
      status: 401,
      bodyText: JSON.stringify({ error: { message: "Invalid key sk-secret-123456" } }),
      providerName: "OpenAI",
      secrets: ["sk-secret-123456"],
    });
    expect(auth.verificationStatus).toBe("auth_failed");
    expect(auth.error.code).toBe("AUTH_ERROR");
    expect(auth.error.message).not.toContain("sk-secret-123456");

    const headers = new Headers({ "retry-after": "12" });
    expect(parseRetryAfterMs(headers)).toBe(12_000);
    const rate = classifyHttpError({
      status: 429,
      bodyText: JSON.stringify({ error: { message: "Too many requests" } }),
      headers,
      providerName: "Groq",
    });
    expect(rate.verificationStatus).toBe("rate_limited");
    expect(rate.error.code).toBe("RATE_LIMIT");
    expect(rate.retryAfterMs).toBe(12_000);
  });

  test("config schema & credential store support multi-env lookup and custom provider configs", () => {
    const cfg = HarnessConfigSchema.parse({
      providers: {
        "my-vllm": {
          displayName: "My vLLM",
          baseUrl: "http://127.0.0.1:8000/v1",
          authType: "keyless",
          apiKeyEnv: "MY_CUSTOM_VLLM_KEY",
          models: [{ id: "qwen3-32b", toolCalling: true }],
        },
      },
    });
    expect(cfg.providers["my-vllm"]?.displayName).toBe("My vLLM");
    expect(cfg.providers["my-vllm"]?.models[0]?.id).toBe("qwen3-32b");

    const dir = mkdtempSync(join(tmpdir(), "alhacker-creds-"));
    tempDirs.push(dir);
    const store = new LocalCredentialStore({
      filePath: join(dir, "credentials.json"),
      env: {
        GEMINI_API_KEY: "gemini-env-secret-val",
        MY_CUSTOM_VLLM_KEY: "vllm-env-secret-val",
      },
    });

    expect(store.getStatus("gemini").configured).toBe(true);
    expect(store.getStatus("gemini").envVarName).toBe("GEMINI_API_KEY");
    expect(store.getApiKey("my-vllm", ["MY_CUSTOM_VLLM_KEY"])).toBe("vllm-env-secret-val");
    expect(store.getKnownSecrets(["MY_CUSTOM_VLLM_KEY"])).toContain("vllm-env-secret-val");
  });
});
