import type React from "react";
import { HARNESS_VERSION } from "../../shared/version.ts";
import type { TuiState } from "../state/projection.ts";
import type { GlyphSet } from "../theme/glyphs.ts";
import type { SemanticTheme } from "../theme/tokens.ts";

export interface WelcomeViewProps {
  state: TuiState;
  gitBranch?: string;
  theme: SemanticTheme;
  glyphs: GlyphSet;
  width: number;
  height: number;
}

export function WelcomeView({
  state,
  gitBranch,
  theme,
  glyphs,
  width,
  height,
}: WelcomeViewProps): React.ReactNode {
  const shortTerminal = height < 20;
  const narrow = width < 60;
  const modeLabel =
    state.profile === "coding" || state.profile === "unified" ? `${state.mode} mode` : "assistant";
  const branchSuffix = gitBranch ? ` · ${gitBranch}` : "";

  return (
    <box style={{ flexDirection: "column", marginBottom: 1 }}>
      <text>
        <span style={{ fg: theme.brand.accent }}>{glyphs.assistant} </span>
        <strong style={{ fg: theme.text.primary }}>ALHACKER</strong>
      </text>
      {!shortTerminal && (
        <text style={{ fg: theme.text.secondary }}>
          {`  terminal agent harness · v${HARNESS_VERSION}`}
        </text>
      )}
      <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
        {`${state.profile} agent · ${state.providerId}/${state.modelId} · ${modeLabel}`}
      </text>
      <text style={{ fg: theme.text.code }}>{`${state.workspaceRoot}${branchSuffix}`}</text>

      {!state.providerConfigured ? (
        <text style={{ fg: theme.status.warning, marginTop: 1 }}>
          {`${glyphs.approval} No provider API key configured. Run /connect to configure DeepSeek.`}
        </text>
      ) : (
        <text style={{ fg: theme.text.primary, marginTop: 1 }}>
          What would you like to work on?
        </text>
      )}

      {!shortTerminal && !narrow && (
        <text style={{ fg: theme.text.secondary, marginTop: 1 }}>
          /connect add a model @ reference a file Tab completion Shift+Tab mode /help commands
        </text>
      )}
    </box>
  );
}
