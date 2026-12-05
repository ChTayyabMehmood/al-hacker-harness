export interface GlyphSet {
  assistant: string;
  prompt: string;
  completed: string;
  runningFrames: readonly string[];
  runningStatic: string;
  pending: string;
  failed: string;
  approval: string;
  stopped: string;
  focusedStep: string;
  thinking: string;
  barFilled: string;
  barEmpty: string;
  cursor: string;
}

export const UNICODE_GLYPHS: GlyphSet = {
  assistant: "✻",
  prompt: "❯",
  completed: "✓",
  runningFrames: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
  runningStatic: "⠹",
  pending: "·",
  failed: "✗",
  approval: "⚠",
  stopped: "⊘",
  focusedStep: "▸",
  thinking: "◌",
  barFilled: "▓",
  barEmpty: "░",
  cursor: "▍",
};

export const ASCII_GLYPHS: GlyphSet = {
  assistant: "*",
  prompt: ">",
  completed: "[ok]",
  runningFrames: ["|", "/", "-", "\\"],
  runningStatic: "[*]",
  pending: ".",
  failed: "[x]",
  approval: "[!]",
  stopped: "[stop]",
  focusedStep: ">",
  thinking: "...",
  barFilled: "#",
  barEmpty: "-",
  cursor: "_",
};

export function getGlyphs(unicode: boolean): GlyphSet {
  return unicode ? UNICODE_GLYPHS : ASCII_GLYPHS;
}
