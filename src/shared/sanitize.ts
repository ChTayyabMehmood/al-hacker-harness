/**
 * Neutralize ANSI/OSC terminal escape sequences from untrusted text and redact secret values.
 */

// biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally matching ANSI/OSC control characters
const ANSI_OSC_PATTERN = /\x1B(?:\][^\x07\x1B]*(?:\x07|\x1B\\)|\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally stripping unsafe C0 control bytes except newline/tab
const UNSAFE_CONTROL_PATTERN = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

export function sanitizeTerminalText(input: string): string {
  return input.replace(ANSI_OSC_PATTERN, "").replace(UNSAFE_CONTROL_PATTERN, "");
}

const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /(Bearer\s+)[A-Za-z0-9._-]{8,}/gi,
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /((?:api[_-]?key|token|secret|password)\s*[:=]\s*["']?)[^\s"',;]{6,}/gi,
];

export function redactSecrets(input: string, extraSecrets: readonly string[] = []): string {
  let out = input;
  for (const secret of extraSecrets) {
    if (secret.length >= 6) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  out = out.replace(SECRET_PATTERNS[0] as RegExp, "$1[REDACTED]");
  out = out.replace(SECRET_PATTERNS[1] as RegExp, "[REDACTED]");
  out = out.replace(SECRET_PATTERNS[2] as RegExp, "$1[REDACTED]");
  return out;
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) {
    return "••••••••";
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}
