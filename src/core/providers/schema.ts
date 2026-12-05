import { z } from "zod";
import type { ProviderToolSpec } from "./types.ts";

/**
 * Convert a ProviderToolSpec or Zod schema into a clean JSON Schema object
 * suitable for LLM tool definitions, preserving explicit raw JSON Schema when present.
 */
export function resolveToolParameters(spec: ProviderToolSpec): Record<string, unknown> {
  if (spec.jsonSchema) {
    const cleaned: Record<string, unknown> = { ...spec.jsonSchema };
    delete cleaned.$schema;
    if (!cleaned.type) cleaned.type = "object";
    return cleaned;
  }
  return zodToToolParameters(spec.inputSchema);
}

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
