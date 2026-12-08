import { pairInterruptedToolCalls } from "./sanitize.ts";
import type { HarnessDatabase } from "../../infrastructure/database/sqlite.ts";
import { HarnessError } from "../../shared/errors.ts";
import type { RuntimeEventDispatcher } from "../events/dispatcher.ts";
import type { ModelProvider, NormalizedMessage } from "../providers/types.ts";
import { estimateTokenCount } from "../telemetry/usage.ts";

export interface CompactionResult {
  compacted: boolean;
  summarizedCount: number;
  beforeTokens: number;
  afterTokens: number;
  summaryId?: string;
  reason?: string;
}

function hasToolCalls(msg: NormalizedMessage): boolean {
  if (msg.role !== "assistant" || !Array.isArray(msg.content)) return false;
  return msg.content.some((p) => p.type === "tool-call");
}

/**
 * Find the largest prefix of messages [0 .. cutIdx-1] that can be safely summarized
 * while keeping at least `keepRecentCount` messages AND never splitting an assistant
 * tool-call message from its paired tool result message.
 */
export function findSafeCompactionCutoff(
  messages: Array<{ seq: number; message: NormalizedMessage }>,
  keepRecentCount = 4,
): number {
  if (messages.length <= keepRecentCount + 1) {
    return 0;
  }

  let cutIdx = messages.length - keepRecentCount;
  while (cutIdx > 0) {
    const prev = messages[cutIdx - 1]?.message;
    const next = messages[cutIdx]?.message;
    // Never cut right after an assistant tool-call or right before/inside a tool message.
    if (prev && hasToolCalls(prev)) {
      cutIdx -= 1;
      continue;
    }
    if (next && next.role === "tool") {
      cutIdx -= 1;
      continue;
    }
    break;
  }
  return cutIdx;
}

export async function compactSessionContext(params: {
  sessionId: string;
  runId?: string;
  db: HarnessDatabase;
  events: RuntimeEventDispatcher;
  provider?: ModelProvider;
  modelId?: string;
  signal: AbortSignal;
  keepRecentCount?: number;
}): Promise<CompactionResult> {
  const active = params.db.getActiveMessages(params.sessionId);
  const beforeTokens = active.reduce(
    (sum, item) => sum + estimateTokenCount(JSON.stringify(item.message.content)),
    0,
  );

  const cutIdx = findSafeCompactionCutoff(active, params.keepRecentCount ?? 4);
  if (cutIdx < 2) {
    return {
      compacted: false,
      summarizedCount: 0,
      beforeTokens,
      afterTokens: beforeTokens,
      reason: "Not enough completed turns to compact safely",
    };
  }

  const segment = active.slice(0, cutIdx);
  const fromSeq = segment[0]?.seq ?? 0;
  const toSeq = segment[segment.length - 1]?.seq ?? 0;

  const transcriptLines = pairInterruptedToolCalls(segment.map((item) => item.message)).map(
    (message) => {
      const contentStr =
        typeof message.content === "string"
          ? message.content
          : message.content
              .map((p) => {
                if (p.type === "text") return p.text;
                if (p.type === "tool-call")
                  return `[tool-call ${p.toolName} ${JSON.stringify(p.input)}]`;
                if (p.type === "tool-result")
                  return `[tool-result ${p.toolName}: ${p.outputText.slice(0, 400)}]`;
                return "";
              })
              .filter(Boolean)
              .join(" ");
      return `${message.role.toUpperCase()}: ${contentStr.slice(0, 1200)}`;
    },
  );

  let summaryText = "";

  if (params.provider && params.modelId) {
    try {
      let generated = "";
      for await (const ev of params.provider.stream(
        {
          modelId: params.modelId,
          systemPrompt:
            "Summarize this completed conversation segment concisely. Preserve: active goal, user constraints, key decisions, exact changed file paths, unresolved errors, and remaining next steps.",
          messages: [{ role: "user", content: transcriptLines.join("\n") }],
          tools: [],
          thinkingEnabled: false,
        },
        params.signal,
      )) {
        if (ev.type === "text-delta") generated += ev.delta;
      }
      summaryText = generated.trim();
    } catch (err) {
      // Preserve valid original context on summary failure; never corrupt history.
      return {
        compacted: false,
        summarizedCount: 0,
        beforeTokens,
        afterTokens: beforeTokens,
        reason:
          err instanceof HarnessError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Compaction summary failed",
      };
    }
  }

  if (!summaryText) {
    // Deterministic local compaction fallback when invoked offline/manually without a model call.
    summaryText = `Compacted ${segment.length} messages (seq ${fromSeq}-${toSeq}):\n${transcriptLines
      .slice(-6)
      .join("\n")}`;
  }

  const record = params.db.saveContextSummary(params.sessionId, fromSeq, toSeq, summaryText);
  const remaining = params.db.getActiveMessages(params.sessionId);
  const afterTokens =
    estimateTokenCount(summaryText) +
    remaining.reduce(
      (sum, item) => sum + estimateTokenCount(JSON.stringify(item.message.content)),
      0,
    );

  params.events.emit(
    "context.compacted",
    params.sessionId,
    {
      summarizedCount: segment.length,
      beforeTokens,
      afterTokens,
      summaryId: record.id,
    },
    params.runId,
  );

  return {
    compacted: true,
    summarizedCount: segment.length,
    beforeTokens,
    afterTokens,
    summaryId: record.id,
  };
}
