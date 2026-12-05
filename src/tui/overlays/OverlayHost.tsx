import type React from "react";
import type { AgentProfileId } from "../../config/schema.ts";
import type { ContextInspection } from "../../core/context/assembler.ts";
import type { SessionRule } from "../../core/permissions/engine.ts";
import type { ProviderCatalogEntry } from "../../core/providers/registry.ts";
import type { ModelInfo } from "../../core/providers/types.ts";
import type { SkillEntry } from "../../core/skills/engine.ts";
import type { ToolDefinition } from "../../core/tools/types.ts";
import type { MemoryRow, SessionRecord } from "../../infrastructure/database/sqlite.ts";
import { SLASH_COMMANDS } from "../input/commands.ts";
import type { TuiState } from "../state/projection.ts";
import type { GlyphSet } from "../theme/glyphs.ts";
import type { SemanticTheme } from "../theme/tokens.ts";

export type OverlayKind =
  | { kind: "none" }
  | { kind: "connect_provider"; selectedIdx: number }
  | {
      kind: "connect_credentials";
      providerId: string;
      apiKeyInput: string;
      statusMessage?: string;
      testing: boolean;
      models: ModelInfo[];
      selectedModelIdx: number;
    }
  | { kind: "models"; models: ModelInfo[]; selectedIdx: number }
  | { kind: "agents"; selectedIdx: number }
  | {
      kind: "sessions";
      sessions: SessionRecord[];
      query: string;
      selectedIdx: number;
      confirmDeleteId?: string;
    }
  | { kind: "skills"; skills: SkillEntry[]; selectedIdx: number; inspectedId?: string }
  | { kind: "tools"; tools: ToolDefinition<unknown>[]; selectedIdx: number }
  | { kind: "diff"; target: string; diffPreview: string; applied: boolean; scrollOffset: number }
  | { kind: "tool_detail"; title: string; body: string; scrollOffset: number }
  | { kind: "stats" }
  | { kind: "context"; inspection: ContextInspection }
  | { kind: "permissions"; rules: SessionRule[]; selectedIdx: number }
  | { kind: "memory"; memories: MemoryRow[]; selectedIdx: number }
  | { kind: "doctor"; report: Record<string, unknown> }
  | {
      kind: "mcp";
      servers: Array<{ name: string; command: string; trusted: boolean; connected: boolean }>;
    }
  | { kind: "palette"; query: string; selectedIdx: number }
  | { kind: "help" };

export interface OverlayHostProps {
  overlay: OverlayKind;
  state: TuiState;
  providerCatalog: ProviderCatalogEntry[];
  theme: SemanticTheme;
  glyphs: GlyphSet;
  width: number;
  onApiKeyInput?: (value: string) => void;
  onApiKeySubmit?: (value: string) => void;
}

export function OverlayHost({
  overlay,
  state,
  providerCatalog,
  theme,
  glyphs,
  width,
  onApiKeyInput,
  onApiKeySubmit,
}: OverlayHostProps): React.ReactNode {
  if (overlay.kind === "none") return null;
  const overlayWidth = width < 72 ? width : 70;

  return (
    <box
      style={{
        flexDirection: "column",
        flexShrink: 0,
        width: overlayWidth,
        border: true,
        borderColor: theme.bg.border,
        backgroundColor: theme.bg.surface,
        padding: 1,
        marginBottom: 1,
      }}
    >
      {overlay.kind === "connect_provider" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/connect › provider</text>
          <text style={{ fg: theme.text.primary, marginTop: 1 }}>Connect a model provider</text>
          {providerCatalog.map((p, idx) => {
            const focused = idx === overlay.selectedIdx;
            return (
              <text key={p.id}>
                <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                  {focused ? `${glyphs.prompt} ` : "  "}
                </span>
                <span style={{ fg: p.supported ? theme.text.primary : theme.text.muted }}>
                  {p.displayName.padEnd(18)}
                </span>
                <span style={{ fg: p.supported ? theme.status.success : theme.text.muted }}>
                  {p.supported ? "available" : (p.reason ?? "unavailable")}
                </span>
              </text>
            );
          })}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            ↑↓ select · Enter continue · Esc close
          </text>
        </box>
      )}

      {overlay.kind === "connect_credentials" && (
        <box style={{ flexDirection: "column" }}>
          <text
            style={{ fg: theme.text.secondary }}
          >{`/connect › ${overlay.providerId} › credentials`}</text>
          <text style={{ fg: theme.text.primary, marginTop: 1 }}>
            Paste or type your API key (or press Enter if env var is set):
          </text>
          <box style={{ flexDirection: "row", width: "100%", height: 1 }}>
            <text style={{ fg: theme.brand.accent }}>{`${glyphs.prompt} `}</text>
            <input
              value={overlay.apiKeyInput}
              focused={!overlay.testing && overlay.models.length === 0}
              placeholder="sk-..."
              onInput={(v) => onApiKeyInput?.(v)}
              onSubmit={(v) => onApiKeySubmit?.(v)}
              style={{
                flexGrow: 1,
                backgroundColor: theme.bg.surface,
                textColor: theme.text.primary,
              }}
            />
          </box>
          <text style={{ fg: theme.text.secondary }}>
            Note: local-first execution sends relevant prompt/tool context to the online provider
            API.
          </text>
          {overlay.testing && <text style={{ fg: theme.status.warning }}>Testing connection…</text>}
          {overlay.statusMessage && (
            <text
              style={{ fg: overlay.models.length > 0 ? theme.status.success : theme.status.error }}
            >
              {overlay.statusMessage}
            </text>
          )}
          {overlay.models.length > 0 && (
            <box style={{ flexDirection: "column", marginTop: 1 }}>
              <text style={{ fg: theme.text.primary }}>Select default model:</text>
              {overlay.models.map((m, i) => (
                <text key={m.id}>
                  <span
                    style={{
                      fg: i === overlay.selectedModelIdx ? theme.brand.accent : theme.text.muted,
                    }}
                  >
                    {i === overlay.selectedModelIdx ? `${glyphs.prompt} ` : "  "}
                  </span>
                  <span style={{ fg: theme.text.primary }}>{m.id}</span>
                </text>
              ))}
            </box>
          )}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            Enter verify/save · Esc back
          </text>
        </box>
      )}

      {overlay.kind === "models" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/models</text>
          <text style={{ fg: theme.text.primary, marginTop: 1 }}>Select model</text>
          {overlay.models.length === 0 ? (
            <text style={{ fg: theme.text.secondary }}>No models discovered.</text>
          ) : (
            overlay.models.map((m, idx) => (
              <text key={m.id}>
                <span
                  style={{
                    fg: idx === overlay.selectedIdx ? theme.brand.accent : theme.text.muted,
                  }}
                >
                  {idx === overlay.selectedIdx ? `${glyphs.prompt} ` : "  "}
                </span>
                <span style={{ fg: theme.text.primary }}>{m.id.padEnd(22)}</span>
                <span style={{ fg: theme.text.secondary }}>
                  {m.capabilities.reasoning ? "reasoning · tools" : "chat · tools"}
                </span>
              </text>
            ))
          )}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            ↑↓ select · Enter apply · Esc close
          </text>
        </box>
      )}

      {overlay.kind === "agents" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>switch agent</text>
          {(["coding", "personal"] as AgentProfileId[]).map((id, idx) => {
            const focused = idx === overlay.selectedIdx;
            const desc =
              id === "coding" ? "software development" : "files, information, automation";
            return (
              <text key={id}>
                <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                  {focused ? `${glyphs.prompt} ` : "  "}
                </span>
                <span style={{ fg: theme.text.primary }}>{id.padEnd(10)}</span>
                <span style={{ fg: theme.text.secondary }}>{desc}</span>
              </text>
            );
          })}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            ↑↓ select · Enter confirm · Esc close
          </text>
        </box>
      )}

      {overlay.kind === "sessions" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/sessions · Resume a session</text>
          <text
            style={{ fg: theme.brand.accent }}
          >{`${glyphs.prompt} ${overlay.query}${glyphs.cursor}`}</text>
          {overlay.sessions.length === 0 ? (
            <text style={{ fg: theme.text.secondary }}>No matching sessions.</text>
          ) : (
            overlay.sessions.slice(0, 10).map((s, idx) => (
              <text key={s.id}>
                <span
                  style={{
                    fg: idx === overlay.selectedIdx ? theme.brand.accent : theme.text.muted,
                  }}
                >
                  {idx === overlay.selectedIdx ? `${glyphs.prompt} ` : "  "}
                </span>
                <span style={{ fg: theme.text.primary }}>{s.title.slice(0, 32).padEnd(34)}</span>
                <span style={{ fg: theme.text.secondary }}>{`${s.profile}/${s.mode}`}</span>
              </text>
            ))
          )}
          {overlay.confirmDeleteId && (
            <text style={{ fg: theme.status.error, marginTop: 1 }}>
              {`Press Shift+D again to confirm deleting ${overlay.confirmDeleteId}`}
            </text>
          )}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            ↑↓ select · Enter resume · Shift+D delete · Esc close
          </text>
        </box>
      )}

      {overlay.kind === "skills" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/skills · loaded on demand</text>
          {overlay.skills.length === 0 ? (
            <text style={{ fg: theme.text.secondary }}>No skills discovered.</text>
          ) : (
            overlay.skills.slice(0, 12).map((sk, idx) => (
              <text key={sk.id}>
                <span
                  style={{
                    fg: idx === overlay.selectedIdx ? theme.brand.accent : theme.text.muted,
                  }}
                >
                  {idx === overlay.selectedIdx ? `${glyphs.prompt} ` : "  "}
                </span>
                <span style={{ fg: theme.text.primary }}>{sk.id.padEnd(24)}</span>
                <span
                  style={{
                    fg:
                      sk.status === "active"
                        ? theme.status.success
                        : sk.status === "invalid"
                          ? theme.status.error
                          : theme.text.secondary,
                  }}
                >
                  {sk.status}
                </span>
              </text>
            ))
          )}
          {overlay.inspectedId && (
            <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
              {overlay.skills.find((s) => s.id === overlay.inspectedId)?.description ?? ""}
            </text>
          )}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            ↑↓ select · Enter inspect · Space toggle · Esc close
          </text>
        </box>
      )}

      {overlay.kind === "diff" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>
            {`Diff (${overlay.applied ? "applied" : "preview"}): ${overlay.target}`}
          </text>
          {overlay.diffPreview
            .split("\n")
            .slice(overlay.scrollOffset, overlay.scrollOffset + 16)
            .map((line, idx) => {
              const lineNo = overlay.scrollOffset + idx + 1;
              const color = line.startsWith("+")
                ? theme.status.success
                : line.startsWith("-")
                  ? theme.status.error
                  : line.startsWith("@@")
                    ? theme.text.code
                    : theme.text.primary;
              return (
                <text key={`df_${lineNo}_${line.slice(0, 12)}`} style={{ fg: color }}>
                  {`${String(lineNo).padStart(4)} ${line}`}
                </text>
              );
            })}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>↑↓ scroll · Esc close</text>
        </box>
      )}

      {overlay.kind === "tool_detail" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>{overlay.title}</text>
          <text style={{ fg: theme.text.primary }}>
            {overlay.body
              .split("\n")
              .slice(overlay.scrollOffset, overlay.scrollOffset + 16)
              .join("\n")}
          </text>
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>↑↓ scroll · Esc close</text>
        </box>
      )}

      {overlay.kind === "stats" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/stats</text>
          <text style={{ fg: theme.text.primary }}>{`session    ${state.sessionTitle}`}</text>
          <text
            style={{ fg: theme.text.primary }}
          >{`model      ${state.providerId}/${state.modelId}`}</text>
          <text style={{ fg: theme.text.primary }}>
            {`context    ${state.usage.contextUsedTokens} / ${state.usage.contextWindowTokens ?? "unknown"}`}
          </text>
          <text
            style={{ fg: theme.text.primary }}
          >{`input      ${state.usage.inputTokens} tokens (cumulative)`}</text>
          <text
            style={{ fg: theme.text.primary }}
          >{`output     ${state.usage.outputTokens} tokens (cumulative)`}</text>
          <text style={{ fg: theme.text.primary }}>
            {`cached     ${state.usage.cachedInputTokens} / ${state.usage.inputTokens} cumulative input`}
          </text>
          <text style={{ fg: theme.text.primary }}>{`compacted  ${state.compactions} times`}</text>
          <text style={{ fg: theme.text.primary }}>
            {`cost       ${state.usage.estimatedCostUsd !== null ? `$${state.usage.estimatedCostUsd} USD` : "unavailable (model pricing unknown)"}`}
          </text>
          <text style={{ fg: theme.text.primary }}>
            {`tools      ${state.toolStats.total} calls · ${state.toolStats.ok} ok · ${state.toolStats.failed} failed`}
          </text>
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            /context inspect · /compact reclaim context · Esc close
          </text>
        </box>
      )}

      {overlay.kind === "context" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/context</text>
          <text
            style={{ fg: theme.text.primary }}
          >{`system     ${overlay.inspection.systemPromptTokens} est. tokens`}</text>
          <text style={{ fg: theme.text.primary }}>
            {`AGENTS.md  ${overlay.inspection.agentsMdTokens} est. tokens (${overlay.inspection.agentsMdFiles.join(", ") || "none"})`}
          </text>
          <text
            style={{ fg: theme.text.primary }}
          >{`skills     ${overlay.inspection.skillsMetadataTokens} est. tokens (metadata only)`}</text>
          <text
            style={{ fg: theme.text.primary }}
          >{`memory     ${overlay.inspection.memoryTokens} est. tokens`}</text>
          <text
            style={{ fg: theme.text.primary }}
          >{`summaries  ${overlay.inspection.summaryTokens} est. tokens`}</text>
          <text
            style={{ fg: theme.text.primary }}
          >{`history    ${overlay.inspection.activeHistoryTokens} est. tokens`}</text>
          <text
            style={{ fg: theme.text.primary }}
          >{`reserve    ${overlay.inspection.outputReserveTokens} tokens`}</text>
          <text
            style={{ fg: theme.brand.accent }}
          >{`total      ${overlay.inspection.totalEstimatedTokens} est. tokens`}</text>
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>Esc close</text>
        </box>
      )}

      {overlay.kind === "tools" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>{`/tools (${state.profile})`}</text>
          {overlay.tools.map((t, i) => (
            <text key={t.name}>
              <span
                style={{ fg: i === overlay.selectedIdx ? theme.brand.accent : theme.text.muted }}
              >
                {i === overlay.selectedIdx ? `${glyphs.prompt} ` : "  "}
              </span>
              <span style={{ fg: theme.text.code }}>{t.name.padEnd(16)}</span>
              <span style={{ fg: theme.text.secondary }}>{`${t.category} · ${t.risk}`}</span>
            </text>
          ))}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>Esc close</text>
        </box>
      )}

      {overlay.kind === "permissions" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/permissions · Active session rules</text>
          {overlay.rules.length === 0 ? (
            <text style={{ fg: theme.text.secondary }}>
              No session-scoped approval rules granted.
            </text>
          ) : (
            overlay.rules.map((r, i) => (
              <text key={r.ruleKey}>
                <span
                  style={{ fg: i === overlay.selectedIdx ? theme.brand.accent : theme.text.muted }}
                >
                  {i === overlay.selectedIdx ? `${glyphs.prompt} ` : "  "}
                </span>
                <span style={{ fg: theme.text.primary }}>{r.ruleKey}</span>
              </text>
            ))
          )}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            Backspace revoke · Esc close
          </text>
        </box>
      )}

      {overlay.kind === "memory" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/memory</text>
          {overlay.memories.length === 0 ? (
            <text style={{ fg: theme.text.secondary }}>No saved memories in scope.</text>
          ) : (
            overlay.memories.slice(0, 10).map((m, i) => (
              <text key={m.id}>
                <span
                  style={{ fg: i === overlay.selectedIdx ? theme.brand.accent : theme.text.muted }}
                >
                  {i === overlay.selectedIdx ? `${glyphs.prompt} ` : "  "}
                </span>
                <span style={{ fg: theme.text.code }}>{`[${m.scope}] `}</span>
                <span style={{ fg: theme.text.primary }}>{m.title}</span>
              </text>
            ))
          )}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            Backspace delete · Esc close
          </text>
        </box>
      )}

      {overlay.kind === "doctor" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/doctor</text>
          {Object.entries(overlay.report).map(([k, v]) => (
            <text key={k} style={{ fg: theme.text.primary }}>
              {`${k.padEnd(18)} ${typeof v === "object" ? JSON.stringify(v) : String(v)}`}
            </text>
          ))}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>Esc close</text>
        </box>
      )}

      {overlay.kind === "mcp" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/mcp</text>
          {overlay.servers.length === 0 ? (
            <text style={{ fg: theme.text.secondary }}>
              No MCP servers configured. Add entries under mcpServers in config.jsonc.
            </text>
          ) : (
            overlay.servers.map((s) => (
              <text key={s.name} style={{ fg: theme.text.primary }}>
                {`${s.name.padEnd(16)} ${s.connected ? "connected" : "idle"} (${s.trusted ? "trusted" : "untrusted"})`}
              </text>
            ))
          )}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>Esc close</text>
        </box>
      )}

      {overlay.kind === "palette" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>Command palette</text>
          <text
            style={{ fg: theme.brand.accent }}
          >{`${glyphs.prompt} ${overlay.query}${glyphs.cursor}`}</text>
          {SLASH_COMMANDS.filter((c) => c.command.includes(overlay.query.toLowerCase()))
            .slice(0, 10)
            .map((c, i) => (
              <text key={c.command}>
                <span
                  style={{ fg: i === overlay.selectedIdx ? theme.brand.accent : theme.text.muted }}
                >
                  {i === overlay.selectedIdx ? `${glyphs.prompt} ` : "  "}
                </span>
                <span style={{ fg: theme.text.primary }}>{c.command.padEnd(14)}</span>
                <span style={{ fg: theme.text.secondary }}>{c.description}</span>
              </text>
            ))}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            ↑↓ select · Enter run · Esc close
          </text>
        </box>
      )}

      {overlay.kind === "help" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/help · Commands & Keymap</text>
          <text style={{ fg: theme.text.primary }}>
            Enter submit · Ctrl+J newline · Esc cancel/close · Ctrl+C exit
          </text>
          <text style={{ fg: theme.text.primary }}>
            Tab switch agent · Shift+Tab plan/build · Ctrl+P palette · @ file picker
          </text>
          <text style={{ fg: theme.text.primary }}>
            Ctrl+T thinking · Ctrl+E tool detail · Ctrl+D diff · Ctrl+R sessions
          </text>
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            Commands: /connect /models /agents /plan /build /new /sessions /skills /tools /mcp
            /context /compact /memory /permissions /stats /doctor /help /exit
          </text>
        </box>
      )}
    </box>
  );
}
