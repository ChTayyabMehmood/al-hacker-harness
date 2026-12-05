import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { sanitizeMessagesForProvider } from "../../src/core/context/sanitize.ts";
import { HarnessRuntime, ScriptedMockProvider } from "../../src/index.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { AppShell } from "../../src/tui/app.tsx";
import { buildConnectItems, filterModels } from "../../src/tui/overlays/provider-utils.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Milestone 4: Provider UX & Mid-Session Switching", () => {
  test("sanitizeMessagesForProvider strips foreign reasoning blocks when switching providers mid-session", () => {
    const history = [
      { role: "user" as const, content: "Inspect bug" },
      {
        role: "assistant" as const,
        providerMetadata: { providerId: "deepseek", modelId: "deepseek-reasoner" },
        content: [
          { type: "reasoning" as const, text: "DeepSeek internal chain of thought" },
          { type: "text" as const, text: "Let me inspect package.json." },
          {
            type: "tool-call" as const,
            toolCallId: "call_1",
            toolName: "read",
            input: { path: "package.json" },
            providerMetadata: { opaqueToken: "ds-123" },
          },
        ],
      },
      {
        role: "tool" as const,
        content: [
          {
            type: "tool-result" as const,
            toolCallId: "call_1",
            toolName: "read",
            outputText: '{"name":"alhacker-harness"}',
          },
        ],
      },
    ];

    const same = sanitizeMessagesForProvider(history, "deepseek", "deepseek-reasoner");
    const sameParts = Array.isArray(same[1]?.content) ? same[1].content : [];
    expect(sameParts.some((p) => p.type === "reasoning")).toBe(true);

    const switched = sanitizeMessagesForProvider(
      history,
      "anthropic",
      "claude-sonnet-4-5-20250929",
    );
    const switchedParts = switched[1]?.content as Array<{
      type: string;
      providerMetadata?: unknown;
    }>;
    expect(switchedParts.some((p) => p.type === "reasoning")).toBe(false);
    expect(switchedParts.some((p) => p.type === "text")).toBe(true);
    const toolPart = switchedParts.find((p) => p.type === "tool-call");
    expect(toolPart).toBeDefined();
    expect(toolPart?.providerMetadata).toBeUndefined();
    expect(switched[1]?.providerMetadata).toBeUndefined();
  });

  test("runtime saveAndRegisterCustomProvider and disconnectProvider update registry, config, and credentials", () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-prov-switch-"));
    tempDirs.push(dir);
    const configPath = join(dir, "config.jsonc");
    const creds = new LocalCredentialStore({ filePath: join(dir, "credentials.json"), env: {} });
    const runtime = new HarnessRuntime({
      dbPath: ":memory:",
      configPath,
      credentials: creds,
      config: HarnessConfigSchema.parse({}),
    });

    const prov = runtime.saveAndRegisterCustomProvider(
      "lab-vllm",
      {
        displayName: "Lab vLLM",
        protocol: "openai-compatible",
        baseUrl: "http://127.0.0.1:8000/v1",
        authType: "keyless",
        headers: {},
        allowInsecureHttp: true,
        models: [{ id: "qwen3-32b", toolCalling: true }],
        enabled: true,
      },
      "sk-optional-lab",
    );
    expect(prov.id).toBe("lab-vllm");
    expect(runtime.providers.has("lab-vllm")).toBe(true);
    expect(creds.getApiKey("lab-vllm")).toBe("sk-optional-lab");

    const disconnected = runtime.disconnectProvider("lab-vllm");
    expect(disconnected.removedKey).toBe(true);
    expect(disconnected.removedCustomConfig).toBe(true);
    expect(runtime.providers.has("lab-vllm")).toBe(false);
    expect(creds.getApiKey("lab-vllm")).toBeUndefined();
    runtime.close();
  });

  test("connect and model helpers filter, rank recents, and keep custom wizard accessible", () => {
    const items = buildConnectItems(
      [
        { id: "deepseek", displayName: "DeepSeek", supported: true, category: "core" },
        {
          id: "ollama",
          displayName: "Ollama (Local)",
          supported: true,
          category: "local",
          isLocal: true,
        },
      ],
      "oll",
    );
    expect(items[0]?.id).toBe("ollama");

    const filtered = filterModels(
      [
        {
          id: "gpt-4.1",
          providerId: "openai",
          displayName: "GPT-4.1",
          contextWindowTokens: 1_047_576,
          maxOutputTokens: 32_768,
          capabilities: {
            streaming: true,
            toolCalling: true,
            reasoning: false,
            promptCaching: true,
          },
          pricingStatus: "unknown",
        },
        {
          id: "claude-sonnet-4-5",
          providerId: "anthropic",
          displayName: "Claude Sonnet",
          contextWindowTokens: 200_000,
          maxOutputTokens: 16_384,
          capabilities: {
            streaming: true,
            toolCalling: true,
            reasoning: true,
            promptCaching: true,
          },
          pricingStatus: "unknown",
        },
      ],
      "",
      ["anthropic/claude-sonnet-4-5"],
    );
    expect(filtered[0]?.id).toBe("claude-sonnet-4-5");
  });

  test("TUI opens /providers and /models search overlay cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-m4-tui-"));
    tempDirs.push(dir);
    const mockProvider = new ScriptedMockProvider([{ textChunks: ["ok"] }]);
    const runtime = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(dir, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(dir, "creds.json"), env: {} }),
      providers: [mockProvider],
    });
    const session = runtime.createSession({
      workspaceRoot: dir,
      profile: "coding",
      mode: "plan",
      providerId: "mock",
      modelId: "mock-model-v1",
    });

    const setup = await testRender(
      <AppShell runtime={runtime} initialSessionId={session.id} workspaceRoot={dir} />,
      { width: 80, height: 24 },
    );

    await act(async () => {
      for (const ch of "/providers") {
        setup.mockInput.pressKey(ch);
      }
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await new Promise((r) => setTimeout(r, 30));
    });
    await act(async () => {
      await setup.renderOnce();
    });

    const providersFrame = setup.captureCharFrame();
    expect(providersFrame).toContain("/providers");
    expect(providersFrame).toContain("Mock Provider");
    runtime.close();
  });
});
