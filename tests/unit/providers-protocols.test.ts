import { afterEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { AnthropicProvider } from "../../src/core/providers/anthropic.ts";
import { GeminiProvider } from "../../src/core/providers/gemini.ts";
import {
  LlamaCppProvider,
  LmStudioProvider,
  OllamaProvider,
  VllmProvider,
} from "../../src/core/providers/local.ts";
import { OpenAIResponsesProvider } from "../../src/core/providers/openai-responses.ts";
import { buildDefaultProviders, PROVIDER_PRESETS } from "../../src/core/providers/presets.ts";
import { ProviderRegistry } from "../../src/core/providers/registry.ts";
import type { ProviderStreamEvent } from "../../src/core/providers/types.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";

const activeServers: Array<ReturnType<typeof Bun.serve>> = [];

afterEach(() => {
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
});

describe("Native protocol & local provider adapters", () => {
  test("AnthropicProvider handles Messages SSE stream, thinking, tool_use, and models", async () => {
    let seenApiKey = "";
    let seenVersion = "";
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        seenApiKey = req.headers.get("x-api-key") ?? "";
        seenVersion = req.headers.get("anthropic-version") ?? "";

        if (url.pathname === "/v1/models") {
          return Response.json({
            data: [{ id: "claude-sonnet-4-5-20250929", display_name: "Claude Sonnet 4.5" }],
          });
        }
        if (url.pathname === "/v1/messages") {
          const stream = new ReadableStream({
            start(ctrl) {
              const enc = new TextEncoder();
              const events = [
                'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":80,"cache_read_input_tokens":20}}}\n\n',
                'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking"}}\n\n',
                'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Plan carefully."}}\n\n',
                'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
                'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text"}}\n\n',
                'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Reading file."}}\n\n',
                'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
                'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_1","name":"read"}}\n\n',
                'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"src/index.ts\\"}"}}\n\n',
                'event: content_block_stop\ndata: {"type":"content_block_stop","index":2}\n\n',
                'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":42}}\n\n',
                'event: message_stop\ndata: {"type":"message_stop"}\n\n',
              ];
              for (const e of events) ctrl.enqueue(enc.encode(e));
              ctrl.close();
            },
          });
          return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
        }
        return new Response("not found", { status: 404 });
      },
    });
    activeServers.push(server);

    const provider = new AnthropicProvider({
      baseUrl: `http://127.0.0.1:${server.port}`.replace("http://", "https://"), // test validation? No: custom fetch intercepts below
      apiKey: "sk-ant-test-key",
      fetch: ((input, init) => {
        const u = String(input).replace(/^https:/, "http:");
        return fetch(u, init);
      }) as typeof fetch,
    });

    const validation = await provider.validateConnection();
    expect(validation.ok).toBe(true);
    expect(validation.status).toBe("discovery_verified");
    expect(seenApiKey).toBe("sk-ant-test-key");
    expect(seenVersion).toBe("2023-06-01");

    const events: ProviderStreamEvent[] = [];
    for await (const evt of provider.stream(
      {
        modelId: "claude-sonnet-4-5-20250929",
        systemPrompt: "Be concise.",
        messages: [{ role: "user", content: "Read src/index.ts" }],
        tools: [{ name: "read", description: "Read", inputSchema: z.object({ path: z.string() }) }],
        thinkingEnabled: true,
      },
      new AbortController().signal,
    )) {
      events.push(evt);
    }

    expect(events).toContainEqual({ type: "reasoning-delta", delta: "Plan carefully." });
    expect(events).toContainEqual({ type: "text-delta", delta: "Reading file." });
    expect(events).toContainEqual({
      type: "tool-call-complete",
      toolCallId: "toolu_1",
      toolName: "read",
      input: { path: "src/index.ts" },
      rawArguments: '{"path":"src/index.ts"}',
    });
    expect(events.find((e) => e.type === "step-finish")).toMatchObject({
      finishReason: "tool-calls",
      usage: { inputTokens: 80, outputTokens: 42, cachedInputTokens: 20, totalTokens: 122 },
    });
  });

  test("GeminiProvider sends x-goog-api-key header, parses SSE thought/functionCall parts and usageMetadata", async () => {
    let seenUrl = "";
    let seenHeaderKey = "";

    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        seenUrl = req.url;
        seenHeaderKey = req.headers.get("x-goog-api-key") ?? "";
        const url = new URL(req.url);

        if (url.pathname === "/v1beta/models") {
          return Response.json({
            models: [
              {
                name: "models/gemini-2.5-flash",
                displayName: "Gemini 2.5 Flash",
                inputTokenLimit: 1048576,
                outputTokenLimit: 65536,
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          });
        }
        if (url.pathname.includes(":streamGenerateContent")) {
          const frames = [
            'data: {"candidates":[{"content":{"parts":[{"text":"Checking...","thought":true},{"text":"Let me check."}]}}]}\n\n',
            'data: {"candidates":[{"finishReason":"STOP","content":{"parts":[{"functionCall":{"name":"ls","args":{"path":"."}}}]}}],"usageMetadata":{"promptTokenCount":50,"candidatesTokenCount":18,"thoughtsTokenCount":7,"totalTokenCount":75}}\n\n',
          ];
          return new Response(frames.join(""), {
            headers: { "Content-Type": "text/event-stream" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });
    activeServers.push(server);

    const provider = new GeminiProvider({
      baseUrl: `https://127.0.0.1:${server.port}/v1beta`,
      apiKey: "AIza-gemini-test-secret",
      fetch: ((input, init) =>
        fetch(String(input).replace(/^https:/, "http:"), init)) as typeof fetch,
    });

    const validation = await provider.validateConnection();
    expect(validation.ok).toBe(true);
    expect(seenHeaderKey).toBe("AIza-gemini-test-secret");
    expect(seenUrl).not.toContain("AIza-gemini-test-secret");

    const events: ProviderStreamEvent[] = [];
    for await (const evt of provider.stream(
      {
        modelId: "gemini-2.5-flash",
        messages: [{ role: "user", content: "List files" }],
        tools: [{ name: "ls", description: "List", inputSchema: z.object({ path: z.string() }) }],
      },
      new AbortController().signal,
    )) {
      events.push(evt);
    }

    expect(events).toContainEqual({ type: "reasoning-delta", delta: "Checking..." });
    expect(events).toContainEqual({ type: "text-delta", delta: "Let me check." });
    expect(events).toContainEqual({
      type: "tool-call-complete",
      toolCallId: "gemini_call_1",
      toolName: "ls",
      input: { path: "." },
    });
    expect(events.find((e) => e.type === "step-finish")).toMatchObject({
      finishReason: "tool-calls",
      usage: { inputTokens: 50, outputTokens: 18, reasoningTokens: 7, totalTokens: 75 },
    });
  });

  test("OpenAIResponsesProvider handles Responses SSE events and function calls", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/v1/responses") {
          const frames = [
            'event: response.reasoning_summary_text.delta\ndata: {"type":"response.reasoning_summary_text.delta","delta":"Step 1"}\n\n',
            'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Done"}\n\n',
            'event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{"id":"fc_1","type":"function_call","call_id":"call_abc","name":"echo"}}\n\n',
            'event: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","item_id":"fc_1","delta":"{\\"text\\":\\"hi\\"}"}\n\n',
            'event: response.function_call_arguments.done\ndata: {"type":"response.function_call_arguments.done","item_id":"fc_1","arguments":"{\\"text\\":\\"hi\\"}"}\n\n',
            'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":30,"output_tokens":12,"total_tokens":42}}}\n\n',
          ];
          return new Response(frames.join(""), {
            headers: { "Content-Type": "text/event-stream" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });
    activeServers.push(server);

    const provider = new OpenAIResponsesProvider({
      id: "openai-resp",
      displayName: "OpenAI Responses",
      baseUrl: `http://127.0.0.1:${server.port}/v1`,
      apiKey: "sk-resp-secret",
    });

    const events: ProviderStreamEvent[] = [];
    for await (const evt of provider.stream(
      {
        modelId: "o4-mini",
        messages: [{ role: "user", content: "Say hi" }],
        tools: [{ name: "echo", description: "Echo", inputSchema: z.object({ text: z.string() }) }],
      },
      new AbortController().signal,
    )) {
      events.push(evt);
    }

    expect(events).toContainEqual({ type: "reasoning-delta", delta: "Step 1" });
    expect(events).toContainEqual({ type: "text-delta", delta: "Done" });
    expect(events).toContainEqual({
      type: "tool-call-complete",
      toolCallId: "call_abc",
      toolName: "echo",
      input: { text: "hi" },
      rawArguments: '{"text":"hi"}',
    });
    expect(events.find((e) => e.type === "step-finish")).toMatchObject({
      finishReason: "tool-calls",
      usage: { inputTokens: 30, outputTokens: 12, totalTokens: 42 },
    });
  });

  test("Local server adapters discover models & capabilities via Ollama /api/tags, LM Studio /api/v1/models, llama.cpp, and vLLM", async () => {
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/api/tags") {
          return Response.json({
            models: [{ name: "qwen2.5-coder:7b", model: "qwen2.5-coder:7b" }],
          });
        }
        if (url.pathname === "/api/show") {
          return Response.json({
            capabilities: ["completion", "tools"],
            model_info: { "qwen2.context_length": 32768 },
          });
        }
        if (url.pathname === "/api/v1/models") {
          return Response.json({
            models: [
              {
                key: "lmstudio-coder",
                display_name: "LM Studio Coder",
                max_context_length: 65536,
                capabilities: { trained_for_tool_use: true, vision: false },
              },
            ],
          });
        }
        if (url.pathname === "/health") {
          return new Response("OK", { status: 200 });
        }
        if (url.pathname === "/v1/models") {
          return Response.json({
            data: [{ id: "served-local-model", max_model_len: 16384 }],
          });
        }
        return new Response("not found", { status: 404 });
      },
    });
    activeServers.push(server);

    const base = `http://127.0.0.1:${server.port}/v1`;
    const ollama = new OllamaProvider({ baseUrl: base });
    const lmstudio = new LmStudioProvider({ baseUrl: base });
    const llamacpp = new LlamaCppProvider({ baseUrl: base });
    const vllm = new VllmProvider({ baseUrl: base });

    const ollamaVal = await ollama.validateConnection();
    expect(ollamaVal.ok).toBe(true);
    expect(ollamaVal.models?.[0]?.contextWindowTokens).toBe(32768);
    expect(ollamaVal.models?.[0]?.capabilities.toolCalling).toBe(true);

    const lmModels = await lmstudio.listModels();
    expect(lmModels[0]?.id).toBe("lmstudio-coder");
    expect(lmModels[0]?.contextWindowTokens).toBe(65536);

    const llamaVal = await llamacpp.validateConnection();
    expect(llamaVal.ok).toBe(true);
    expect(llamaVal.models?.[0]?.id).toBe("served-local-model");

    const vllmVal = await vllm.validateConnection();
    expect(vllmVal.ok).toBe(true);
    expect(vllmVal.models?.[0]?.contextWindowTokens).toBe(16384);
  });

  test("Preset registry registers all Priority 1/2/3 providers plus custom providers", () => {
    const cfg = HarnessConfigSchema.parse({
      providers: {
        "my-gateway": {
          displayName: "My Gateway",
          protocol: "openai-compatible",
          baseUrl: "https://gw.example.com/v1",
          authType: "api-key",
          models: [{ id: "gw-coder", contextWindowTokens: 64000 }],
        },
      },
    });
    const creds = new LocalCredentialStore({ filePath: "/nonexistent/creds.json", env: {} });
    const built = buildDefaultProviders(cfg, creds);
    const registry = new ProviderRegistry();
    for (const p of built) registry.register(p);

    const catalog = registry.listCatalog();
    for (const requiredId of [
      "deepseek",
      "openai",
      "anthropic",
      "gemini",
      "openrouter",
      "groq",
      "xai",
      "mistral",
      "together",
      "fireworks",
      "cerebras",
      "nvidia",
      "alibaba",
      "moonshot",
      "zhipu",
      "huggingface",
      "ollama",
      "lmstudio",
      "llamacpp",
      "vllm",
      "my-gateway",
    ]) {
      expect(catalog.some((e) => e.id === requiredId && e.supported)).toBe(true);
    }

    // Honest unsupported enterprise profiles present with reasons
    const bedrock = catalog.find((e) => e.id === "aws-bedrock");
    expect(bedrock?.supported).toBe(false);
    expect(bedrock?.reason).toContain("SigV4");
    expect(PROVIDER_PRESETS.length).toBeGreaterThanOrEqual(20);
  });
});
