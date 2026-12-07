import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import {
  atomicWriteFile,
  computeSimpleDiff,
  detectLineEnding,
  normalizeLineEndings,
} from "../../../infrastructure/filesystem/safe-io.ts";
import { HarnessError } from "../../../shared/errors.ts";
import { formatTargetPath, resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const EditInputSchema = z.object({
  path: z.string().min(1).describe("Path to the file to modify"),
  oldText: z.string().min(1).describe("Exact text block to find and replace"),
  newText: z.string().describe("Replacement text (must differ from oldText)"),
  replaceAll: z
    .boolean()
    .default(false)
    .describe("Replace every occurrence of oldText instead of requiring a unique match"),
});

/**
 * Normalize typographic punctuation and non-breaking spaces for fallback line matching.
 * Adapted from OpenCode (`packages/core/src/tool/plugin/edit.ts`, commit b1134be8, MIT).
 */
function normalizeForMatch(value: string): string {
  return value
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");
}

function findNormalizedLineRanges(
  contentLf: string,
  searchLf: string,
): Array<{ start: number; end: number }> {
  const trailingNewline = searchLf.endsWith("\n");
  const expected = searchLf.split("\n");
  if (trailingNewline) expected.pop();
  if (expected.length === 0) return [];

  const lineMatches = [...contentLf.matchAll(/[^\n]*(?:\n|$)/g)]
    .filter((m) => m[0] !== "")
    .map((m) => {
      const hasNewline = m[0].endsWith("\n");
      const text = hasNewline ? m[0].slice(0, -1) : m[0];
      return {
        start: m.index,
        end: m.index + m[0].length,
        contentEnd: m.index + text.length,
        hasNewline,
        text,
      };
    });

  const ranges: Array<{ start: number; end: number }> = [];
  for (let i = 0; i <= lineMatches.length - expected.length; i += 1) {
    const slice = lineMatches.slice(i, i + expected.length);
    const allMatch = slice.every(
      (actual, idx) =>
        normalizeForMatch(actual.text.trimEnd()) ===
        normalizeForMatch((expected[idx] ?? "").trimEnd()),
    );
    if (!allMatch) continue;
    const first = slice[0];
    const last = slice.at(-1);
    if (!first || !last) continue;
    if (trailingNewline && !last.hasNewline) continue;
    const candidateStart = first.start;
    const candidateEnd = trailingNewline ? last.end : last.contentEnd;
    if (!ranges.some((r) => r.end > candidateStart && r.start < candidateEnd)) {
      ranges.push({ start: candidateStart, end: candidateEnd });
    }
  }
  return ranges;
}

function buildMismatchHint(contentLf: string, searchLf: string): string {
  const anchor = searchLf
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length >= 4);
  if (!anchor) return "";
  const needle = anchor.slice(0, 40).toLowerCase();
  const lines = contentLf.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    if ((lines[i] ?? "").toLowerCase().includes(needle)) {
      const from = Math.max(0, i - 1);
      const to = Math.min(lines.length, i + 3);
      const snippet = lines
        .slice(from, to)
        .map((l, idx) => `${from + idx + 1}: ${l}`)
        .join("\n");
      return `\nNearest matching context:\n${snippet}`;
    }
  }
  return "";
}

export const editTool: ToolDefinition<z.infer<typeof EditInputSchema>> = {
  name: "edit",
  verb: "Edit",
  description:
    "Replace exact text in an existing file (tolerates trailing whitespace/typographic differences safely; fails if missing or ambiguous unless replaceAll=true).",
  category: "write",
  risk: "medium",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["coding"],
  inputSchema: EditInputSchema,
  describeTarget(input) {
    return input.path;
  },
  resolvePath(input) {
    return input.path;
  },
  describeReason(input) {
    return `Edit ${input.path}`;
  },
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
    if (!existsSync(resolved.canonicalPath)) {
      throw new HarnessError("NOT_FOUND", `File not found: ${input.path}`);
    }
    const beforeRaw = readFileSync(resolved.canonicalPath, "utf8");
    const eol = detectLineEnding(beforeRaw);
    const beforeLf = beforeRaw.replace(/\r\n/g, "\n");
    const oldLf = input.oldText.replace(/\r\n/g, "\n");
    const newLf = input.newText.replace(/\r\n/g, "\n");

    if (oldLf === newLf) {
      throw new HarnessError("VALIDATION_ERROR", `No-op edit rejected: oldText equals newText`);
    }

    const parts = beforeLf.split(oldLf);
    const occurrences = parts.length - 1;
    let afterLf: string;

    if (occurrences === 0) {
      const fallbackRanges = findNormalizedLineRanges(beforeLf, oldLf);
      if (fallbackRanges.length === 0) {
        const hint = buildMismatchHint(beforeLf, oldLf);
        throw new HarnessError(
          "CONFLICT",
          `oldText not found in ${input.path}; file may be stale or match is inaccurate${hint}`,
        );
      }
      if (fallbackRanges.length > 1 && !input.replaceAll) {
        throw new HarnessError(
          "CONFLICT",
          `Ambiguous edit: oldText matched ${fallbackRanges.length} normalized regions in ${input.path}. Provide more context or set replaceAll=true`,
        );
      }
      let cursor = 0;
      let rebuilt = "";
      const targets = input.replaceAll ? fallbackRanges : fallbackRanges.slice(0, 1);
      for (const r of targets) {
        rebuilt += beforeLf.slice(cursor, r.start) + newLf;
        cursor = r.end;
      }
      rebuilt += beforeLf.slice(cursor);
      afterLf = rebuilt;
    } else if (occurrences > 1 && !input.replaceAll) {
      throw new HarnessError(
        "CONFLICT",
        `Ambiguous edit: oldText matched ${occurrences} times in ${input.path}. Provide more context or set replaceAll=true`,
      );
    } else {
      afterLf = input.replaceAll ? parts.join(newLf) : beforeLf.replace(oldLf, () => newLf);
    }

    const afterFinal = normalizeLineEndings(afterLf, eol);

    atomicWriteFile(resolved.canonicalPath, afterFinal);
    const rel = formatTargetPath(resolved, ctx.workspaceRoot, input.path);
    const diff = computeSimpleDiff(rel, beforeRaw, afterFinal);

    return {
      summary: `${rel} (+${diff.added} −${diff.removed})`,
      outputText: `Edited ${rel} (+${diff.added} −${diff.removed})`,
      changedFiles: [rel],
      diffPreview: diff.unified,
    };
  },
};
