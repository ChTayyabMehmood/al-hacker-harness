export type ColorMode = "auto" | "truecolor" | "256" | "16" | "none";

export interface SemanticTheme {
  colorEnabled: boolean;
  bg: {
    canvas: string | undefined;
    surface: string | undefined;
    border: string | undefined;
  };
  text: {
    primary: string | undefined;
    secondary: string | undefined;
    muted: string | undefined;
    code: string | undefined;
  };
  brand: {
    accent: string | undefined;
    accentDim: string | undefined;
  };
  status: {
    success: string | undefined;
    warning: string | undefined;
    error: string | undefined;
    info: string | undefined;
  };
}

export const INK_AND_EMBER_HEX = {
  ink: "#1a1a1f",
  surface: "#202027",
  border: "#2b2b33",
  ivory: "#e9e5dd",
  ash: "#94908a",
  dust: "#625f5a",
  ember: "#d9a05b",
  emberDim: "#8a6b42",
  sage: "#8fbf9f",
  amber: "#d9b26a",
  clay: "#d97a7a",
  steel: "#7d9bb5",
} as const;

export function resolveSemanticTheme(options?: {
  colorMode?: ColorMode;
  noColorEnv?: string | undefined;
  useDefaultBackground?: boolean;
}): SemanticTheme {
  const noColor =
    options?.colorMode === "none" || Boolean(options?.noColorEnv ?? process.env.NO_COLOR);
  if (noColor) {
    return {
      colorEnabled: false,
      bg: { canvas: undefined, surface: undefined, border: undefined },
      text: { primary: undefined, secondary: undefined, muted: undefined, code: undefined },
      brand: { accent: undefined, accentDim: undefined },
      status: { success: undefined, warning: undefined, error: undefined, info: undefined },
    };
  }

  // Note: OpenTUI supports hex colors and automatically degrades in 256/16 color terminals.
  // Allow default terminal background when requested via config.
  const canvas = options?.useDefaultBackground ? undefined : INK_AND_EMBER_HEX.ink;

  return {
    colorEnabled: true,
    bg: {
      canvas,
      surface: INK_AND_EMBER_HEX.surface,
      border: INK_AND_EMBER_HEX.border,
    },
    text: {
      primary: INK_AND_EMBER_HEX.ivory,
      secondary: INK_AND_EMBER_HEX.ash,
      muted: INK_AND_EMBER_HEX.dust,
      code: INK_AND_EMBER_HEX.steel,
    },
    brand: {
      accent: INK_AND_EMBER_HEX.ember,
      accentDim: INK_AND_EMBER_HEX.emberDim,
    },
    status: {
      success: INK_AND_EMBER_HEX.sage,
      warning: INK_AND_EMBER_HEX.amber,
      error: INK_AND_EMBER_HEX.clay,
      info: INK_AND_EMBER_HEX.steel,
    },
  };
}
