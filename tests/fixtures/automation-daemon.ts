import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { ScriptedMockProvider } from "../../src/core/providers/mock.ts";
import { startDaemon } from "../../src/service/daemon.ts";

const running = startDaemon({
  dataDir: process.env.ALHACKER_DATA_DIR,
  port: 0,
  runtime: {
    config: HarnessConfigSchema.parse({
      provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
    }),
    providers: [
      new ScriptedMockProvider(
        Array.from({ length: 20 }, () => ({
          textChunks: ["Automation fixture finished."],
          finishReason: "stop" as const,
          assertRequest(request) {
            if (JSON.stringify(request.messages).includes("UNTRUSTED_WEBHOOK_PAYLOAD"))
              throw new Error("Webhook content reached inference");
          },
        })),
      ),
    ],
  },
});

process.once("SIGTERM", () => void running.close());
