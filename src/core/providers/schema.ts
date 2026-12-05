import { z } from "zod";

/**
 * Convert a Zod schema into a clean JSON Schema object suitable for LLM tool definitions,
 * stripping top-level `$schema` metadata that strict endpoints reject.
 */
export function zodToToolParameters(schema: z.ZodType): Record<string, unknown> {
  const raw = z.toJSONSchema(schema) as Record<string, unknown>;
  const cleaned: Record<string, unknown> = { ...raw };
  delete cleaned.$schema;
  return cleaned;
}

export function safeParseToolArguments(raw: string): {
  ok: boolean;
  input: Record<string, unknown>;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, input: {} };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return { ok: true, input: parsed as Record<string, unknown> };
    }
    return { ok: false, input: {} };
  } catch {
    return { ok: false, input: {} };
  }
}
