import { z } from "zod";
import { HarnessError } from "../../../shared/errors.ts";
import type { LocalArtifactStore } from "../../telemetry/artifacts.ts";
import type { ToolDefinition } from "../types.ts";

const ReadArtifactInputSchema = z.object({
  artifactId: z.string().min(1),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(20_000).default(8_000),
});

export function createReadArtifactTool(
  store: LocalArtifactStore,
): ToolDefinition<z.infer<typeof ReadArtifactInputSchema>> {
  return {
    name: "read_artifact",
    verb: "Read",
    description:
      "Read a bounded slice of a stored local tool output artifact for the active session.",
    category: "read",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    inputSchema: ReadArtifactInputSchema,
    describeTarget(input) {
      return `${input.artifactId}@${input.offset}`;
    },
    async execute(input, ctx) {
      const slice = store.readArtifactSlice({
        artifactId: input.artifactId,
        sessionId: ctx.sessionId,
        offset: input.offset,
        limit: input.limit,
      });
      if (!slice) {
        throw new HarnessError("NOT_FOUND", `Artifact not found: ${input.artifactId}`);
      }
      return {
        summary: `${slice.artifactId} (${slice.content.length}/${slice.totalBytes} B)`,
        outputText: `${slice.content}${slice.hasMore ? `\n... [more available at offset=${input.offset + slice.content.length}]` : ""}`,
      };
    },
  };
}
