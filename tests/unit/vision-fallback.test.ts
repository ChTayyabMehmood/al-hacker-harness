import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { toAnthropicMessages } from "../../src/core/providers/anthropic.ts";
import {
  buildUserMessageContent,
  loadImageAttachment,
} from "../../src/core/providers/attachments.ts";
import { toGeminiContents } from "../../src/core/providers/gemini.ts";
import { toOpenAIMessages } from "../../src/core/providers/openai-compatible.ts";
import { toOpenAIResponsesInput } from "../../src/core/providers/openai-responses.ts";
import type {
  ConnectionValidationResult,
  ModelInfo,
  ModelProvider,
  ModelRequest,
  ProviderStreamEvent,
} from "../../src/core/providers/types.ts";
import { HarnessRuntime } from "../../src/core/runtime.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";
import { HarnessError } from "../../src/shared/errors.ts";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

class CapabilityProvider implements ModelProvider {
  constructor(
    public readonly id: string,
    private readonly options: {
      vision: boolean;
      failWith?: HarnessError;
      replyText?: string;
    },
  ) {}

  readonly displayName = "Capability Mock";
  lastMessagesCount = 0;
  sawImagePart = false;

  async validateConnection(): Promise<ConnectionValidationResult> {
    return { ok: true, status: "inference_verified", message: "ok" };
  }

  async listModels(): Promise<ModelInfo[]> {
    return [
      {
        id: "cap-model",
        providerId: this.id,
        displayName: "Cap Model",
        contextWindowTokens: 32_000,
        maxOutputTokens: 2_048,
        capabilities: {
          toolCalling: true,
          reasoning: false,
          streaming: true,
          vision: this.options.vision,
          promptCaching: false,
        },
        pricingStatus: "unknown",
      },
    ];
  }

  async *stream(request: ModelRequest, _signal: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    this.lastMessagesCount = request.messages.length;
    this.sawImagePart = request.messages.some(
      (m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image"),
    );

    if (this.options.failWith) {
      throw this.options.failWith;
    }

    yield {
      type: "text-delta",
      delta: this.options.replyText ?? `Vision=${this.sawImagePart}`,
    };
    yield {
      type: "step-finish",
      finishReason: "stop",
      usage: {
        inputTokens: 25,
        outputTokens: 8,
        cachedInputTokens: 0,
        reasoningTokens: 0,
        totalTokens: 33,
        source: "provider",
      },
    };
  }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Workstream 5: multimodal vision serialization, capability gating & opt-in fallback", () => {
  test("loadImageAttachment validates containment and serializes images cleanly across all 4 protocols", () => {
    const workspace = createTempDir("alhacker-ws5-img-");
    const outsideDir = createTempDir("alhacker-ws5-out-");
    writeFileSync(join(outsideDir, "secret.png"), Buffer.from([137, 80, 78, 71]));
    writeFileSync(join(workspace, "notes.txt"), "not an image", "utf8");
    const imgPath = join(workspace, "sample.png");
    writeFileSync(imgPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    expect(() => loadImageAttachment("../outside/secret.png", workspace)).toThrow();
    expect(() => loadImageAttachment("notes.txt", workspace)).toThrow("Unsupported image");

    const loaded = loadImageAttachment("sample.png", workspace);
    expect(loaded.mimeType).toBe("image/png");
    expect(loaded.filename).toBe("sample.png");

    const userMsg = {
      role: "user" as const,
      content: buildUserMessageContent("Inspect screenshot", [loaded]),
    };

    // 1. OpenAI Compatible
    const oaiMsgs = toOpenAIMessages([userMsg]);
    expect(Array.isArray(oaiMsgs[0]?.content)).toBe(true);
    const oaiParts = oaiMsgs[0]?.content as Array<Record<string, unknown>>;
    expect(oaiParts[1]?.type).toBe("image_url");

    // 2. Anthropic Messages
    const anth = toAnthropicMessages([userMsg]);
    const anthBlocks = (anth.messages[0]?.content ?? []) as Array<Record<string, unknown>>;
    expect(anthBlocks[1]?.type).toBe("image");

    // 3. Gemini
    const gem = toGeminiContents([userMsg]);
    const gemParts = (gem.contents[0]?.parts ?? []) as Array<Record<string, unknown>>;
    expect(gemParts[1]?.inlineData).toEqual({
      mimeType: "image/png",
      data: loaded.dataBase64,
    });

    // 4. OpenAI Responses
    const resp = toOpenAIResponsesInput([userMsg]);
    const respContent = (resp.input[0]?.content ?? []) as Array<Record<string, unknown>>;
    expect(respContent[1]?.type).toBe("input_image");
  });

  test("vision attachments fail loudly with UNSUPPORTED_CAPABILITY on non-vision model and pass on vision model", async () => {
    const workspace = createTempDir("alhacker-ws5-gate-");
    const dataDir = createTempDir("alhacker-ws5-gate-data-");
    writeFileSync(join(workspace, "ui.png"), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const noVision = new CapabilityProvider("no-vision", { vision: false });
    const withVision = new CapabilityProvider("has-vision", { vision: true });

    const runtime = new HarnessRuntime({
      workspaceRoot: workspace,
      userDataDir: dataDir,
      dbPath: ":memory:",
      configPath: join(dataDir, "config.json"),
      artifactDir: join(dataDir, "artifacts"),
      credentials: new LocalCredentialStore({ filePath: join(dataDir, "credentials.json") }),
      config: HarnessConfigSchema.parse({}),
      providers: [noVision, withVision],
    });

    try {
      const s1 = runtime.createSession({
        workspaceRoot: workspace,
        providerId: "no-vision",
        modelId: "cap-model",
      });
      const deniedRun = await runtime.submitTask({
        sessionId: s1.id,
        prompt: "What is in this image?",
        attachments: ["ui.png"],
      });
      expect(deniedRun.outcome).toBe("failed");
      expect(deniedRun.errorCode).toBe("UNSUPPORTED_CAPABILITY");
      expect(noVision.lastMessagesCount).toBe(0);

      const s2 = runtime.createSession({
        workspaceRoot: workspace,
        providerId: "has-vision",
        modelId: "cap-model",
      });
      const okRun = await runtime.submitTask({
        sessionId: s2.id,
        prompt: "Describe ui.png",
        attachments: ["ui.png"],
      });
      expect(okRun.outcome).toBe("completed");
      expect(withVision.sawImagePart).toBe(true);
      expect(okRun.summary).toContain("Vision=true");
    } finally {
      runtime.close();
    }
  });

  test("explicit opt-in fallback chain recovers when primary exhausts failures; unconfigured never switches silently", async () => {
    const workspace = createTempDir("alhacker-ws5-fb-");
    const dataDir = createTempDir("alhacker-ws5-fb-data-");

    const failingPrimary = new CapabilityProvider("primary", {
      vision: false,
      failWith: new HarnessError("RATE_LIMIT", "429 Too Many Requests", { retryable: false }),
    });
    const backup = new CapabilityProvider("backup", {
      vision: false,
      replyText: "Recovered from explicit fallback",
    });

    // 1. Without fallbackModels configured -> fails without switching
    const rtNoFb = new HarnessRuntime({
      workspaceRoot: workspace,
      userDataDir: dataDir,
      dbPath: ":memory:",
      configPath: join(dataDir, "config1.json"),
      artifactDir: join(dataDir, "artifacts1"),
      credentials: new LocalCredentialStore({ filePath: join(dataDir, "cred1.json") }),
      config: HarnessConfigSchema.parse({}),
      providers: [failingPrimary, backup],
    });
    try {
      const s = rtNoFb.createSession({
        workspaceRoot: workspace,
        providerId: "primary",
        modelId: "cap-model",
      });
      const res = await rtNoFb.submitTask({ sessionId: s.id, prompt: "hello" });
      expect(res.outcome).toBe("failed");
      expect(res.errorCode).toBe("RATE_LIMIT");
      expect(backup.lastMessagesCount).toBe(0);
    } finally {
      rtNoFb.close();
    }

    // 2. With fallbackModels explicitly configured -> falls back cleanly with visible notification
    const fbCfg = HarnessConfigSchema.parse({
      provider: {
        defaultProvider: "primary",
        defaultModel: "cap-model",
        fallbackModels: [{ providerId: "backup", modelId: "cap-model" }],
      },
    });
    const rtWithFb = new HarnessRuntime({
      workspaceRoot: workspace,
      userDataDir: dataDir,
      dbPath: ":memory:",
      configPath: join(dataDir, "config2.json"),
      artifactDir: join(dataDir, "artifacts2"),
      credentials: new LocalCredentialStore({ filePath: join(dataDir, "cred2.json") }),
      config: fbCfg,
      providers: [failingPrimary, backup],
    });
    try {
      const s = rtWithFb.createSession({
        workspaceRoot: workspace,
        providerId: "primary",
        modelId: "cap-model",
      });
      const deltas: string[] = [];
      rtWithFb.subscribeToEvents(
        (ev) => {
          if (ev.kind === "message.delta") {
            const payload = ev.payload as { delta: string };
            deltas.push(payload.delta);
          }
        },
        { sessionId: s.id },
      );

      const res = await rtWithFb.submitTask({ sessionId: s.id, prompt: "hello" });
      expect(res.outcome).toBe("completed");
      expect(res.summary).toContain("Recovered from explicit fallback");
      expect(
        deltas.some((d) =>
          d.includes("Fallback: switched from primary/cap-model to backup/cap-model"),
        ),
      ).toBe(true);
    } finally {
      rtWithFb.close();
    }
  });
});
