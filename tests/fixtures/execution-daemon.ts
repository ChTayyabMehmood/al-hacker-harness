import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { ScriptedMockProvider } from "../../src/core/providers/mock.ts";
import { startDaemon } from "../../src/service/daemon.ts";

const service = startDaemon({
  dataDir: process.env.ALHACKER_DATA_DIR,
  port: 0,
  runtime: {
    config: HarnessConfigSchema.parse({
      provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
    }),
    providers: [
      new ScriptedMockProvider(
        process.argv[2] === "recovered"
          ? [
              { textChunks: ["Queued work survived restart."] },
              {
                textChunks: ["Recovered conversation without replaying the old write."],
                assertRequest(request) {
                  const expected = request.messages
                    .flatMap((message) =>
                      typeof message.content === "string" ? [] : message.content,
                    )
                    .find(
                      (part) =>
                        part.type === "tool-result" && part.toolCallId === "write-interrupted",
                    );
                  if (
                    expected?.type !== "tool-result" ||
                    !expected.isError ||
                    !expected.outputText.includes("result was confirmed")
                  )
                    throw new Error("Invalid recovered tool history");
                },
              },
            ]
          : [
              {
                delayMs: 150,
                toolCalls: [
                  { toolCallId: "read-file", toolName: "read", input: { path: "source.txt" } },
                ],
              },
              {
                toolCalls: [
                  {
                    toolCallId: "write-report",
                    toolName: "write",
                    input: { path: "report.txt", content: "Fixture report" },
                  },
                ],
              },
              {
                textChunks: ["Read the source and wrote the report."],
                assertRequest(request) {
                  if (!JSON.stringify(request.messages).includes("Fixture report"))
                    throw new Error("Missing tool output");
                },
              },
              {
                textChunks: ["Continued existing session."],
                assertRequest(request) {
                  if (
                    !JSON.stringify(request.messages).includes(
                      "Read the source and wrote the report.",
                    )
                  )
                    throw new Error("Missing conversation");
                },
              },
              { delayMs: 60_000, textChunks: ["Unexpected completion"] },
              {
                toolCalls: [
                  {
                    toolCallId: "write-interrupted",
                    toolName: "write",
                    input: { path: "interrupted.txt", content: "Must not be written" },
                  },
                ],
              },
            ],
      ),
    ],
  },
});
process.once("SIGTERM", () => {
  void service.close();
});
