import type React from "react";
import type {
  AssistantTurnView,
  ConversationEntry,
  PendingApprovalView,
  ToolRowView,
} from "../state/projection.ts";
import type { GlyphSet } from "../theme/glyphs.ts";
import type { SemanticTheme } from "../theme/tokens.ts";
import { MarkdownText } from "./MarkdownText.tsx";

export interface ConversationViewProps {
  entries: ConversationEntry[];
  pendingApproval?: PendingApprovalView;
  expandedThinking: boolean;
  expandedToolId?: string;
  spinnerFrame: number;
  reducedMotion: boolean;
  theme: SemanticTheme;
  glyphs: GlyphSet;
  width: number;
}

function formatElapsed(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function ToolRow({
  tool,
  expanded,
  spinnerGlyph,
  theme,
  glyphs,
}: {
  tool: ToolRowView;
  expanded: boolean;
  spinnerGlyph: string;
  theme: SemanticTheme;
  glyphs: GlyphSet;
}): React.ReactNode {
  let glyph = glyphs.pending;
  let glyphColor = theme.text.muted;
  let rightText = "pending";

  if (tool.status === "running") {
    glyph = spinnerGlyph;
    glyphColor = theme.status.warning;
    rightText = "running";
  } else if (tool.status === "completed") {
    glyph = glyphs.completed;
    glyphColor = theme.status.success;
    rightText =
      tool.summary ??
      (tool.durationMs !== undefined ? `${(tool.durationMs / 1000).toFixed(1)}s` : "ok");
  } else if (tool.status === "failed" || tool.status === "denied") {
    glyph = glyphs.failed;
    glyphColor = theme.status.error;
    rightText = tool.status === "denied" ? "denied" : "failed";
  } else if (tool.status === "needs_approval") {
    glyph = glyphs.approval;
    glyphColor = theme.status.warning;
    rightText = "needs approval";
  } else if (tool.status === "cancelled") {
    glyph = glyphs.stopped;
    glyphColor = theme.status.error;
    rightText = "stopped";
  }

  return (
    <box style={{ flexDirection: "column" }}>
      <text>
        <span style={{ fg: glyphColor }}>{glyph} </span>
        <span style={{ fg: theme.text.secondary }}>{tool.verb.padEnd(7)} </span>
        <span style={{ fg: theme.text.code }}>{tool.target} </span>
        <span
          style={{
            fg:
              tool.status === "failed" || tool.status === "denied"
                ? theme.status.error
                : theme.text.secondary,
          }}
        >
          {rightText}
        </span>
      </text>
      {(tool.status === "failed" || tool.status === "denied") && tool.errorMessage && (
        <text style={{ fg: theme.status.error }}>{`  ${tool.errorMessage.slice(0, 140)}`}</text>
      )}
      {expanded && (tool.summary || tool.errorMessage || tool.artifactId) && (
        <box style={{ flexDirection: "column", marginLeft: 2 }}>
          {tool.summary && <text style={{ fg: theme.text.secondary }}>{tool.summary}</text>}
          {tool.artifactId && (
            <text style={{ fg: theme.status.info ?? theme.text.code }}>
              {`artifact: ${tool.artifactId} (Ctrl+O full log)`}
            </text>
          )}
        </box>
      )}
      {tool.outputPreview &&
        (expanded || tool.toolName === "shell" || tool.toolName.startsWith("mcp_")) &&
        (() => {
          const lines = tool.outputPreview
            .split("\n")
            .filter((line) => line.trim().length > 0)
            .slice(expanded ? -14 : -5);
          const seen = new Map<string, number>();
          return (
            <box style={{ flexDirection: "column", marginLeft: 2 }}>
              {lines.map((line) => {
                const occurrence = (seen.get(line) ?? 0) + 1;
                seen.set(line, occurrence);
                return (
                  <text key={`${line}|${occurrence}`} style={{ fg: theme.text.code }}>
                    {`│ ${line.slice(0, 180)}`}
                  </text>
                );
              })}
            </box>
          );
        })()}
    </box>
  );
}

function AssistantTurnBlock({
  turn,
  expandedThinking,
  expandedToolId,
  spinnerGlyph,
  theme,
  glyphs,
}: {
  turn: AssistantTurnView;
  expandedThinking: boolean;
  expandedToolId?: string;
  spinnerGlyph: string;
  theme: SemanticTheme;
  glyphs: GlyphSet;
}): React.ReactNode {
  const isRunning = !["COMPLETED", "CANCELLED", "FAILED", "IDLE"].includes(turn.state);
  const activeCount = turn.tools.filter((t) => t.status === "running").length;

  let statusLabel = "working";
  let statusColor = theme.status.warning;
  if (turn.state === "PREPARING") statusLabel = "preparing";
  else if (turn.state === "GENERATING") statusLabel = turn.text ? "responding" : "thinking";
  else if (turn.state === "VALIDATING") statusLabel = "checking";
  else if (turn.state === "AWAITING_APPROVAL") statusLabel = "permission required";
  else if (turn.state === "COMPACTING") statusLabel = "compacting";
  else if (turn.state === "RECOVERING") statusLabel = "recovering";
  else if (turn.state === "COMPLETED") {
    statusLabel = `${glyphs.completed} done`;
    statusColor = theme.status.success;
  } else if (turn.state === "CANCELLED") {
    statusLabel = `${glyphs.stopped} stopped`;
    statusColor = theme.status.error;
  } else if (turn.state === "FAILED") {
    statusLabel = `${glyphs.failed} ${turn.outcomeLabel ?? "failed"}`;
    statusColor = theme.status.error;
  }

  const activeStepIdx = turn.planSteps.findIndex((s) => s.status === "in_progress");
  const planHeaderSuffix =
    turn.planSteps.length > 0 && activeStepIdx >= 0
      ? ` · step ${activeStepIdx + 1} of ${turn.planSteps.length}`
      : activeCount > 1
        ? ` · ${activeCount} tools active`
        : "";

  return (
    <box style={{ flexDirection: "column", flexShrink: 0, marginBottom: 1 }}>
      <text>
        <span style={{ fg: theme.brand.accent }}>{glyphs.assistant} </span>
        <strong style={{ fg: theme.text.primary }}>ALHACKER</strong>
        <span
          style={{ fg: statusColor }}
        >{`  ${isRunning ? spinnerGlyph : ""} ${statusLabel}${planHeaderSuffix} · ${formatElapsed(turn.elapsedMs)}`}</span>
      </text>

      {turn.thinkingText.length > 0 && (
        <box style={{ flexDirection: "column", marginTop: 1 }}>
          {!expandedThinking ? (
            <text style={{ fg: theme.text.secondary }}>
              {`${glyphs.thinking} ${turn.thinkingText.split("\n")[0]?.slice(0, 72) || "Thinking…"}  (Ctrl+T details)`}
            </text>
          ) : (
            <box style={{ flexDirection: "column" }}>
              <text style={{ fg: theme.text.secondary }}>
                {"▾ Activity / reasoning summary  (Ctrl+T close)"}
              </text>
              <text style={{ fg: theme.text.secondary }}>
                {turn.thinkingText
                  .split("\n")
                  .slice(0, 12)
                  .map((line) => `│ ${line}`)
                  .join("\n")}
              </text>
            </box>
          )}
        </box>
      )}

      {turn.planSteps.length > 0 && (
        <box style={{ flexDirection: "column", marginTop: 1 }}>
          <text style={{ fg: theme.text.secondary }}>Plan</text>
          {turn.planSteps.map((step) => {
            const g =
              step.status === "completed"
                ? glyphs.completed
                : step.status === "in_progress"
                  ? glyphs.focusedStep
                  : step.status === "failed"
                    ? glyphs.failed
                    : glyphs.pending;
            const c =
              step.status === "completed"
                ? theme.status.success
                : step.status === "in_progress"
                  ? theme.brand.accent
                  : step.status === "failed"
                    ? theme.status.error
                    : theme.text.muted;
            return (
              <text key={step.id}>
                <span style={{ fg: c }}>{g} </span>
                <span style={{ fg: theme.text.primary }}>{step.title}</span>
                {step.status === "in_progress" && (
                  <span style={{ fg: theme.status.warning }}> in progress</span>
                )}
              </text>
            );
          })}
        </box>
      )}

      {turn.tools.length > 0 && (
        <box style={{ flexDirection: "column", marginTop: 1 }}>
          {turn.tools.map((t) => (
            <ToolRow
              key={t.toolCallId}
              tool={t}
              expanded={expandedToolId === t.toolCallId}
              spinnerGlyph={spinnerGlyph}
              theme={theme}
              glyphs={glyphs}
            />
          ))}
        </box>
      )}

      {turn.delegation && (
        <box style={{ flexDirection: "column", marginTop: 1 }}>
          <text style={{ fg: theme.brand.accent }}>
            {`${glyphs.assistant} Specialist · OpenCode · ${turn.delegation.status}`}
          </text>
          {turn.delegation.lines.slice(-10).map((line) => (
            <text key={line} style={{ fg: theme.text.secondary }}>
              {`  [OpenCode] ${line.slice(0, 180)}`}
            </text>
          ))}
        </box>
      )}

      {turn.text.length > 0 && (
        <MarkdownText
          idPrefix={turn.id}
          text={turn.text}
          cursorSuffix={isRunning ? glyphs.cursor : ""}
          theme={theme}
        />
      )}

      {turn.outcomeKind === "completed" && turn.changedFiles.length > 0 && (
        <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
          {`─ ${turn.changedFiles.length} file(s) changed (${turn.changedFiles.join(", ")})`}
        </text>
      )}

      {turn.outcomeKind === "cancelled" && (
        <box style={{ flexDirection: "column", marginTop: 1 }}>
          <text style={{ fg: theme.status.error }}>
            {turn.outcomeSummary ?? "Task cancelled by user."}
          </text>
          <text style={{ fg: theme.text.secondary }}>
            {turn.changedFiles.length === 0
              ? turn.activeProcessesStopped
                ? "No files were modified. Active commands terminated."
                : "No files were modified. Process termination unconfirmed."
              : `Modified before stop: ${turn.changedFiles.join(", ")}.`}
          </text>
        </box>
      )}

      {(turn.outcomeKind === "failed" ||
        turn.outcomeKind === "partial_limit" ||
        turn.outcomeKind === "interrupted") &&
        turn.outcomeSummary && (
          <text style={{ fg: theme.status.error, marginTop: 1 }}>{turn.outcomeSummary}</text>
        )}
    </box>
  );
}

export function ConversationView({
  entries,
  pendingApproval,
  expandedThinking,
  expandedToolId,
  spinnerFrame,
  reducedMotion,
  theme,
  glyphs,
}: ConversationViewProps): React.ReactNode {
  const spinnerGlyph = reducedMotion
    ? glyphs.runningStatic
    : (glyphs.runningFrames[spinnerFrame % glyphs.runningFrames.length] ?? glyphs.runningStatic);

  return (
    <box style={{ flexDirection: "column", width: "100%", flexShrink: 0 }}>
      {entries.map((entry) => {
        if (entry.kind === "user") {
          return (
            <box key={entry.id} style={{ flexDirection: "column", flexShrink: 0, marginBottom: 1 }}>
              <text style={{ fg: theme.text.secondary }}>You</text>
              <text style={{ fg: theme.text.primary }}>{entry.text}</text>
            </box>
          );
        }
        if (entry.kind === "system") {
          const color =
            entry.tone === "error"
              ? theme.status.error
              : entry.tone === "warning"
                ? theme.status.warning
                : theme.text.secondary;
          return (
            <text key={entry.id} style={{ fg: color, flexShrink: 0, marginBottom: 1 }}>
              {entry.text}
            </text>
          );
        }
        return (
          <AssistantTurnBlock
            key={entry.turn.id}
            turn={entry.turn}
            expandedThinking={expandedThinking}
            expandedToolId={expandedToolId}
            spinnerGlyph={spinnerGlyph}
            theme={theme}
            glyphs={glyphs}
          />
        );
      })}

      {pendingApproval && (
        <box
          style={{
            flexDirection: "column",
            flexShrink: 0,
            border: true,
            borderColor: theme.status.warning,
            backgroundColor: theme.bg.surface,
            padding: 1,
            marginBottom: 1,
          }}
        >
          <text style={{ fg: theme.status.warning }}>
            {`${glyphs.approval} Permission required`}
          </text>
          <text style={{ fg: theme.text.primary, marginTop: 1 }}>The agent wants to run:</text>
          <text style={{ fg: theme.text.code }}>{`  ${pendingApproval.operation}`}</text>
          <text
            style={{ fg: theme.text.secondary, marginTop: 1 }}
          >{`  Why    ${pendingApproval.reason}`}</text>
          <text style={{ fg: theme.text.secondary }}>{`  Where  ${pendingApproval.cwd}`}</text>
          <text style={{ fg: theme.text.secondary }}>{`  Scope  ${pendingApproval.scope}`}</text>
          <text style={{ fg: theme.text.secondary }}>{`  Risk   ${pendingApproval.risk}`}</text>
          <text style={{ fg: theme.text.primary, marginTop: 1 }}>
            {`  [a] allow once${pendingApproval.canApproveSession ? "   [s] allow for session" : ""}   [d] deny   [esc] deny safely`}
          </text>
        </box>
      )}
    </box>
  );
}
