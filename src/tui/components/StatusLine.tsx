import type React from "react";
import type { TuiState } from "../state/projection.ts";
import type { GlyphSet } from "../theme/glyphs.ts";
import type { SemanticTheme } from "../theme/tokens.ts";

export interface StatusLineProps {
  state: TuiState;
  theme: SemanticTheme;
  glyphs: GlyphSet;
  width: number;
}

function formatCompactTokens(n: number): string {
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1)}k`;
  }
  return String(n);
}

function buildContextBar(ratio: number, glyphs: GlyphSet): string {
  const cells = 9;
  const filled = Math.max(0, Math.min(cells, Math.round(ratio * cells)));
  return glyphs.barFilled.repeat(filled) + glyphs.barEmpty.repeat(cells - filled);
}

export function StatusLine({ state, theme, glyphs, width }: StatusLineProps): React.ReactNode {
  const used = state.usage.contextUsedTokens;
  const max = state.usage.contextWindowTokens;
  const ratio = max && max > 0 ? Math.min(1, used / max) : 0;
  const pct = max && max > 0 ? `${(ratio * 100).toFixed(1)}%` : "ctx ?";

  const modePart =
    state.profile === "coding" || state.profile === "unified" ? state.mode : "assistant";
  const isActive = state.runState !== "IDLE";

  let text = "";
  if (width < 40) {
    text = isActive ? `${state.profile} · ${modePart} · Esc` : `${state.profile} · ${modePart}`;
  } else if (width < 60) {
    text = isActive
      ? `${state.profile} · ${modePart} · ${pct} · Esc cancel`
      : `${state.profile} · ${modePart} · ${pct}`;
  } else if (width < 100) {
    const ctxText = max
      ? `ctx ${formatCompactTokens(used)}/${formatCompactTokens(max)} · ${pct}`
      : `ctx ${formatCompactTokens(used)}`;
    text = isActive
      ? `${state.profile} · ${state.modelId} · ${modePart} · ${ctxText} · Esc cancel`
      : `${state.profile} · ${state.modelId} · ${modePart} · ${ctxText}`;
  } else {
    const bar = max ? `${buildContextBar(ratio, glyphs)} ` : "";
    const ctxText = max
      ? `${bar}ctx ${formatCompactTokens(used)}/${formatCompactTokens(max)} · ${pct}`
      : `ctx ${formatCompactTokens(used)}`;
    text = isActive
      ? `${state.profile} · ${state.modelId} · ${modePart} · ${ctxText} · Esc interrupt`
      : `${state.profile} · ${state.modelId} · ${modePart} · ${ctxText}`;
  }

  const ctxColor =
    ratio >= 0.85
      ? theme.status.error
      : ratio >= 0.65
        ? theme.status.warning
        : theme.text.secondary;

  const barWidth = Math.max(10, width - (width >= 50 ? 4 : 0));
  return (
    <box style={{ flexDirection: "column", flexShrink: 0, width: "100%" }}>
      <text wrapMode="none" style={{ fg: theme.bg.border }}>
        {"─".repeat(barWidth)}
      </text>
      <text wrapMode="none" style={{ fg: isActive ? theme.status.warning : ctxColor }}>
        {text.slice(0, barWidth)}
      </text>
    </box>
  );
}
