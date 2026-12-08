import type { InputRenderable } from "@opentui/core";
import type React from "react";
import type { AgentProfileId, ProviderProtocolConfig } from "../../config/schema.ts";
import type { ContextInspection } from "../../core/context/assembler.ts";
import type { SessionRule } from "../../core/permissions/engine.ts";
import type { ProviderCatalogEntry } from "../../core/providers/registry.ts";
import type { ConnectionVerificationState, ModelInfo } from "../../core/providers/types.ts";
import type { SkillEntry } from "../../core/skills/engine.ts";
import type { ToolDefinition } from "../../core/tools/types.ts";
import type { MemoryRow, SessionRecord } from "../../infrastructure/database/sqlite.ts";
import { SLASH_COMMANDS } from "../input/commands.ts";
import type { TuiState } from "../state/projection.ts";
import type { GlyphSet } from "../theme/glyphs.ts";
import type { SemanticTheme } from "../theme/tokens.ts";
import {
  buildConnectItems,
  filterModels,
  formatModelCapabilities,
  windowSlice,
} from "./provider-utils.ts";

export interface CustomProviderDraft {
  id: string;
  displayName: string;
  baseUrl: string;
  protocol: ProviderProtocolConfig;
  authType: "api-key" | "keyless";
  apiKey: string;
  modelsCsv: string;
}

export type OverlayKind =
  | { kind: "none" }
  | { kind: "connect_provider"; query?: string; selectedIdx: number }
  | {
      kind: "connect_credentials";
      providerId: string;
      apiKeyInput: string;
      statusMessage?: string;
      verificationStatus?: ConnectionVerificationState;
      testing: boolean;
      models: ModelInfo[];
      selectedModelIdx: number;
    }
  | {
      kind: "connect_custom";
      draft: CustomProviderDraft;
      activeField: number;
      statusMessage?: string;
      testing: boolean;
    }
  | {
      kind: "providers";
      query: string;
      selectedIdx: number;
      statuses: Record<string, { configured: boolean; label: string; state?: string }>;
      message?: string;
    }
  | {
      kind: "disconnect_provider";
      selectedIdx: number;
      items: Array<{ id: string; displayName: string; source: string; isCustom: boolean }>;
      message?: string;
    }
  | {
      kind: "models";
      models: ModelInfo[];
      query?: string;
      recentKeys?: string[];
      selectedIdx: number;
    }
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
  | {
      kind: "tasks";
      tasks: Array<{
        id: string;
        subagent: string;
        objective: string;
        status: string;
        progress: string;
        tokensUsed: number;
      }>;
      selectedIdx: number;
    }
  | { kind: "doctor"; report: Record<string, unknown> }
  | {
      kind: "mcp";
      servers: Array<{
        name: string;
        transport: string;
        target: string;
        trusted: boolean;
        enabled: boolean;
        connected: boolean;
        state: string;
        tools: string[];
        lastError?: string;
      }>;
      selectedIdx: number;
      message?: string;
    }
  | { kind: "palette"; query: string; selectedIdx: number }
  | { kind: "help" };

export interface OverlayHostProps {
  overlay: OverlayKind;
  state: TuiState;
  providerCatalog: ProviderCatalogEntry[];
  configuredProviders?: Record<string, { configured: boolean; source: string }>;
  theme: SemanticTheme;
  glyphs: GlyphSet;
  width: number;
  apiKeyInputRef?: React.RefObject<InputRenderable | null>;
  onApiKeyInput?: (value: string) => void;
  onApiKeySubmit?: (value: string) => void;
}

export function OverlayHost({
  overlay,
  state,
  providerCatalog,
  configuredProviders,
  theme,
  glyphs,
  width,
  apiKeyInputRef,
  onApiKeyInput,
  onApiKeySubmit,
}: OverlayHostProps): React.ReactNode {
  if (overlay.kind === "none") return null;
  const overlayWidth = width < 76 ? width : 74;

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
      {overlay.kind === "connect_provider" &&
        (() => {
          const items = buildConnectItems(providerCatalog, overlay.query ?? "");
          const safeIdx = Math.min(Math.max(0, overlay.selectedIdx), Math.max(0, items.length - 1));
          const sliced = windowSlice(items, safeIdx, 9);
          return (
            <box style={{ flexDirection: "column" }}>
              <text style={{ fg: theme.text.secondary }}>/connect › provider</text>
              <text style={{ fg: theme.brand.accent }}>
                {`${glyphs.prompt} ${overlay.query ?? ""}${glyphs.cursor}`}
              </text>
              {sliced.items.map((p, i) => {
                const absIdx = sliced.start + i;
                const focused = absIdx === safeIdx;
                const cred = configuredProviders?.[p.id];
                const badge =
                  p.kind === "custom_wizard"
                    ? "wizard"
                    : !p.supported
                      ? (p.reason ?? "unavailable")
                      : cred?.configured
                        ? `connected (${cred.source})`
                        : p.isLocal
                          ? "local (keyless)"
                          : `${p.category}`;
                return (
                  <text key={p.id}>
                    <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                      {focused ? `${glyphs.prompt} ` : "  "}
                    </span>
                    <span style={{ fg: p.supported ? theme.text.primary : theme.text.muted }}>
                      {p.displayName.slice(0, 28).padEnd(28)}
                    </span>
                    <span
                      style={{
                        fg: cred?.configured
                          ? theme.status.success
                          : p.supported
                            ? theme.text.secondary
                            : theme.text.muted,
                      }}
                    >
                      {badge}
                    </span>
                  </text>
                );
              })}
              <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
                Type to filter · ↑↓ select · Enter continue · Esc close
              </text>
            </box>
          );
        })()}

      {overlay.kind === "connect_credentials" &&
        (() => {
          const entry = providerCatalog.find((p) => p.id === overlay.providerId);
          const slicedModels = windowSlice(overlay.models, overlay.selectedModelIdx, 7);
          const statusColor =
            overlay.verificationStatus === "discovery_verified" ||
            overlay.verificationStatus === "inference_verified"
              ? theme.status.success
              : overlay.verificationStatus === "configured_unverified" ||
                  overlay.verificationStatus === "rate_limited"
                ? theme.status.warning
                : overlay.models.length > 0
                  ? theme.status.success
                  : theme.status.error;
          return (
            <box style={{ flexDirection: "column" }}>
              <text style={{ fg: theme.text.secondary }}>
                {`/connect › ${overlay.providerId} › credentials (${entry?.protocol ?? "openai-compatible"})`}
              </text>
              {entry?.baseUrl && (
                <text style={{ fg: theme.text.muted }}>{`Endpoint: ${entry.baseUrl}`}</text>
              )}
              <text style={{ fg: theme.text.primary, marginTop: 1 }}>
                {entry?.isLocal
                  ? "Local server (optional API key — press Enter to test connection):"
                  : `Paste or type API key (or Enter if ${entry?.envVars?.join(" / ") ?? "env var"} is set):`}
              </text>
              <box style={{ flexDirection: "row", width: "100%", height: 1 }}>
                <text style={{ fg: theme.brand.accent }}>{`${glyphs.prompt} `}</text>
                <input
                  key={`apikey_${overlay.providerId}`}
                  ref={apiKeyInputRef}
                  maxLength={4096}
                  focused={!overlay.testing && overlay.models.length === 0}
                  placeholder={entry?.isLocal ? "(optional for local server)" : "sk-..."}
                  onInput={(v) => onApiKeyInput?.(v)}
                  onSubmit={(v) => onApiKeySubmit?.(v)}
                  style={{
                    flexGrow: 1,
                    backgroundColor: theme.bg.surface,
                    textColor: theme.text.primary,
                  }}
                />
              </box>
              {overlay.testing && (
                <text style={{ fg: theme.status.warning }}>Testing connection…</text>
              )}
              {overlay.statusMessage && (
                <text style={{ fg: statusColor }}>{overlay.statusMessage}</text>
              )}
              {overlay.models.length > 0 && (
                <box style={{ flexDirection: "column", marginTop: 1 }}>
                  <text style={{ fg: theme.text.primary }}>
                    {`Select default model (${overlay.models.length} total):`}
                  </text>
                  {slicedModels.items.map((m, i) => {
                    const absIdx = slicedModels.start + i;
                    const focused = absIdx === overlay.selectedModelIdx;
                    return (
                      <text key={`${overlay.providerId}/${m.id}#${absIdx}`}>
                        <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                          {focused ? `${glyphs.prompt} ` : "  "}
                        </span>
                        <span style={{ fg: theme.text.primary }}>
                          {m.id.slice(0, 34).padEnd(34)}
                        </span>
                        <span style={{ fg: theme.text.secondary }}>
                          {formatModelCapabilities(m)}
                        </span>
                      </text>
                    );
                  })}
                </box>
              )}
              <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
                {overlay.models.length > 0
                  ? "↑↓ select model · Enter activate · t test 1-token prompt · Esc back"
                  : "Enter verify & discover models · Esc back"}
              </text>
            </box>
          );
        })()}

      {overlay.kind === "connect_custom" &&
        (() => {
          const fields: Array<{ label: string; value: string; hint: string }> = [
            { label: "Provider ID", value: overlay.draft.id, hint: "slug e.g. my-vllm" },
            { label: "Display Name", value: overlay.draft.displayName, hint: "e.g. Lab vLLM" },
            {
              label: "Base URL",
              value: overlay.draft.baseUrl,
              hint: "https://... or http://127.0.0.1:8000/v1",
            },
            { label: "Protocol", value: overlay.draft.protocol, hint: "←/→ cycle protocol" },
            { label: "Auth Type", value: overlay.draft.authType, hint: "←/→ api-key | keyless" },
            {
              label: "API Key",
              value: overlay.draft.apiKey ? "••••••••" : "",
              hint: "optional if keyless",
            },
            {
              label: "Model IDs",
              value: overlay.draft.modelsCsv,
              hint: "comma-separated (optional)",
            },
          ];
          return (
            <box style={{ flexDirection: "column" }}>
              <text style={{ fg: theme.text.secondary }}>/connect › custom provider wizard</text>
              {fields.map((f, idx) => {
                const active = idx === overlay.activeField;
                return (
                  <text key={f.label}>
                    <span style={{ fg: active ? theme.brand.accent : theme.text.muted }}>
                      {active ? `${glyphs.prompt} ` : "  "}
                    </span>
                    <span style={{ fg: theme.text.primary }}>{f.label.padEnd(14)}</span>
                    <span style={{ fg: active ? theme.brand.accent : theme.text.code }}>
                      {(f.value || f.hint) +
                        (active && idx !== 3 && idx !== 4 ? glyphs.cursor : "")}
                    </span>
                  </text>
                );
              })}
              {overlay.testing && (
                <text style={{ fg: theme.status.warning }}>
                  Validating & saving custom provider…
                </text>
              )}
              {overlay.statusMessage && (
                <text style={{ fg: theme.status.error }}>{overlay.statusMessage}</text>
              )}
              <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
                Tab/↑↓ field · ←/→ cycle mode · Enter save & verify · Esc cancel
              </text>
            </box>
          );
        })()}

      {overlay.kind === "providers" &&
        (() => {
          const q = overlay.query.trim().toLowerCase();
          const filtered = q
            ? providerCatalog.filter(
                (p) =>
                  p.id.toLowerCase().includes(q) ||
                  p.displayName.toLowerCase().includes(q) ||
                  (p.category ?? "").toLowerCase().includes(q),
              )
            : providerCatalog;
          const safeIdx = Math.min(
            Math.max(0, overlay.selectedIdx),
            Math.max(0, filtered.length - 1),
          );
          const sliced = windowSlice(filtered, safeIdx, 9);
          return (
            <box style={{ flexDirection: "column" }}>
              <text style={{ fg: theme.text.secondary }}>/providers</text>
              <text style={{ fg: theme.brand.accent }}>
                {`${glyphs.prompt} ${overlay.query}${glyphs.cursor}`}
              </text>
              {sliced.items.map((p, i) => {
                const absIdx = sliced.start + i;
                const focused = absIdx === safeIdx;
                const st = overlay.statuses[p.id];
                const stateLabel = !p.supported
                  ? (p.reason ?? "unavailable")
                  : (st?.state ?? st?.label ?? (p.isLocal ? "local (keyless)" : "not set"));
                return (
                  <text key={p.id}>
                    <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                      {focused ? `${glyphs.prompt} ` : "  "}
                    </span>
                    <span style={{ fg: p.supported ? theme.text.primary : theme.text.muted }}>
                      {p.displayName.slice(0, 24).padEnd(24)}
                    </span>
                    <span
                      style={{
                        fg: st?.configured ? theme.status.success : theme.text.secondary,
                      }}
                    >
                      {`${(p.protocol ?? "openai-compat").slice(0, 14).padEnd(15)} ${stateLabel}`}
                    </span>
                  </text>
                );
              })}
              {overlay.message && (
                <text style={{ fg: theme.brand.accent, marginTop: 1 }}>{overlay.message}</text>
              )}
              <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
                ↑↓ select · Enter configure · v verify · d disconnect · Esc close
              </text>
            </box>
          );
        })()}

      {overlay.kind === "disconnect_provider" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/disconnect</text>
          {overlay.items.length === 0 ? (
            <text style={{ fg: theme.text.secondary }}>
              No stored API keys or custom provider configs found in local credentials store.
            </text>
          ) : (
            overlay.items.map((item, idx) => {
              const focused = idx === overlay.selectedIdx;
              return (
                <text key={item.id}>
                  <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                    {focused ? `${glyphs.prompt} ` : "  "}
                  </span>
                  <span style={{ fg: theme.text.primary }}>{item.displayName.padEnd(24)}</span>
                  <span style={{ fg: theme.text.secondary }}>
                    {`${item.source}${item.isCustom ? " · custom" : ""}`}
                  </span>
                </text>
              );
            })
          )}
          {overlay.message && <text style={{ fg: theme.status.warning }}>{overlay.message}</text>}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            ↑↓ select · Enter remove credentials/custom entry · Esc close
          </text>
        </box>
      )}

      {overlay.kind === "models" &&
        (() => {
          const filtered = filterModels(
            overlay.models,
            overlay.query ?? "",
            overlay.recentKeys ?? [],
          );
          const safeIdx = Math.min(
            Math.max(0, overlay.selectedIdx),
            Math.max(0, filtered.length - 1),
          );
          const sliced = windowSlice(filtered, safeIdx, 9);
          const recentSet = new Set(overlay.recentKeys ?? []);
          return (
            <box style={{ flexDirection: "column" }}>
              <text style={{ fg: theme.text.secondary }}>
                {`/models (${filtered.length}/${overlay.models.length})`}
              </text>
              <text style={{ fg: theme.brand.accent }}>
                {`${glyphs.prompt} ${overlay.query ?? ""}${glyphs.cursor}`}
              </text>
              {filtered.length === 0 ? (
                <text style={{ fg: theme.status.warning }}>
                  {overlay.query?.trim()
                    ? `No match. Press Enter to use manual model ID "${overlay.query.trim()}" on ${state.providerId}.`
                    : "No models discovered."}
                </text>
              ) : (
                sliced.items.map((m, i) => {
                  const absIdx = sliced.start + i;
                  const focused = absIdx === safeIdx;
                  const recentTag = recentSet.has(`${m.providerId}/${m.id}`) ? "★ " : "";
                  return (
                    <text key={`${m.providerId}/${m.id}#${absIdx}`}>
                      <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                        {focused ? `${glyphs.prompt} ` : "  "}
                      </span>
                      <span style={{ fg: theme.text.code }}>{`${m.providerId}/`.padEnd(13)}</span>
                      <span style={{ fg: theme.text.primary }}>
                        {`${recentTag}${m.id}`.slice(0, 26).padEnd(26)}
                      </span>
                      <span style={{ fg: theme.text.secondary }}>{formatModelCapabilities(m)}</span>
                    </text>
                  );
                })
              )}
              <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
                Type to search · ↑↓ select · Enter apply (or use typed ID) · Esc close
              </text>
            </box>
          );
        })()}

      {overlay.kind === "agents" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>switch agent</text>
          {(["unified", "coding", "personal"] as AgentProfileId[]).map((id, idx) => {
            const focused = idx === overlay.selectedIdx;
            const desc =
              id === "unified"
                ? "coding, computer, apps, browser, memory, automation"
                : id === "coding"
                  ? "software development"
                  : "files, information, automation";
            const label = id === "unified" ? "ALHACKER" : id;
            return (
              <text key={id}>
                <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                  {focused ? `${glyphs.prompt} ` : "  "}
                </span>
                <span style={{ fg: theme.text.primary }}>{label.padEnd(10)}</span>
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
          >{`input      ${state.usage.inputTokens} tokens (${state.usage.uncachedInputTokens ?? Math.max(0, state.usage.inputTokens - state.usage.cachedInputTokens)} uncached)`}</text>
          <text
            style={{ fg: theme.text.primary }}
          >{`output     ${state.usage.outputTokens} tokens (cumulative)`}</text>
          <text style={{ fg: theme.text.primary }}>
            {`cached     ${state.usage.cachedInputTokens} / ${state.usage.inputTokens} cumulative input`}
          </text>
          <text style={{ fg: theme.text.primary }}>
            {`requests   ${state.usage.apiRequestsTotal ?? 0} total · ${state.usage.apiRequestsFailed ?? 0} failed${state.usage.elapsedMs ? ` · ${Math.round(state.usage.elapsedMs / 1000)}s` : ""}`}
          </text>
          {state.usage.lastRequestBreakdown && (
            <text style={{ fg: theme.text.secondary }}>
              {`breakdown  sys=${state.usage.lastRequestBreakdown.systemPromptTokens} agents=${state.usage.lastRequestBreakdown.agentsMdTokens} skills=${state.usage.lastRequestBreakdown.skillsTokens} tools(${state.usage.lastRequestBreakdown.toolCount})=${state.usage.lastRequestBreakdown.toolDefinitionsTokens} hist=${state.usage.lastRequestBreakdown.historyMessagesTokens} res=${state.usage.lastRequestBreakdown.toolResultsTokens}`}
            </text>
          )}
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

      {overlay.kind === "tasks" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/tasks</text>
          {overlay.tasks.length === 0 ? (
            <text style={{ fg: theme.text.secondary }}>
              No delegated subagent tasks in session.
            </text>
          ) : (
            overlay.tasks.slice(0, 10).map((t, idx) => {
              const focused = idx === overlay.selectedIdx;
              return (
                <text key={t.id}>
                  <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                    {focused ? `${glyphs.prompt} ` : "  "}
                  </span>
                  <span style={{ fg: theme.text.primary }}>{t.subagent.padEnd(10)}</span>
                  <span style={{ fg: theme.status.warning }}>{t.status.padEnd(12)}</span>
                  <span style={{ fg: theme.text.secondary }}>
                    {`${t.objective.slice(0, 32)} (${t.tokensUsed}t)`}
                  </span>
                </text>
              );
            })
          )}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>↑↓ select · Esc close</text>
        </box>
      )}

      {overlay.kind === "mcp" && (
        <box style={{ flexDirection: "column" }}>
          <text style={{ fg: theme.text.secondary }}>/mcp</text>
          {overlay.servers.length === 0 ? (
            <text style={{ fg: theme.text.secondary }}>
              No MCP servers configured. Add entries via `alhacker mcp add` or config.jsonc.
            </text>
          ) : (
            overlay.servers.map((s, idx) => {
              const focused = idx === overlay.selectedIdx;
              const stateColor =
                s.state === "connected"
                  ? theme.status.success
                  : s.state === "failed" || s.state === "auth_required"
                    ? theme.status.error
                    : theme.status.warning;
              return (
                <box key={s.name} style={{ flexDirection: "column" }}>
                  <text>
                    <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                      {focused ? `${glyphs.prompt} ` : "  "}
                    </span>
                    <span style={{ fg: theme.text.primary }}>{s.name.padEnd(16)}</span>
                    <span style={{ fg: stateColor }}>{s.state.padEnd(14)}</span>
                    <span style={{ fg: theme.text.secondary }}>
                      {`${s.transport} · ${s.trusted ? "trusted" : "untrusted"} · ${s.tools.length} tools`}
                    </span>
                  </text>
                  {focused && s.lastError && (
                    <text
                      style={{ fg: theme.status.error }}
                    >{`    ${s.lastError.slice(0, 68)}`}</text>
                  )}
                </box>
              );
            })
          )}
          {overlay.message && (
            <text style={{ fg: theme.brand.accent, marginTop: 1 }}>{overlay.message}</text>
          )}
          <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
            ↑↓ select · c/Enter connect · d disconnect · r refresh · e toggle enable · Esc close
          </text>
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
            Commands: /connect /providers /disconnect /models /agents /unified /coding /personal
            /plan /build /new /sessions /undo /fork /tasks /skills /commands /tools /mcp /context
            /compact /memory /permissions /stats /doctor /help /exit
          </text>
        </box>
      )}
    </box>
  );
}
