import type React from "react";
import type { SemanticTheme } from "../theme/tokens.ts";

interface LineEntry {
  id: string;
  text: string;
}

interface TableRowEntry {
  id: string;
  isHeader: boolean;
  cells: string[];
}

type BlockSegment =
  | { id: string; kind: "code"; language?: string; lines: LineEntry[] }
  | { id: string; kind: "table"; rows: TableRowEntry[] }
  | { id: string; kind: "text"; lines: LineEntry[] };

function isTableDivider(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function splitMarkdownBlocks(raw: string, scopeId: string): BlockSegment[] {
  const lines = raw.split(/\r?\n/);
  const segments: BlockSegment[] = [];
  let inCode = false;
  let codeLang = "";
  let textBuffer: LineEntry[] = [];
  let codeBuffer: LineEntry[] = [];
  let blockSeq = 0;

  const flushText = () => {
    if (textBuffer.length > 0) {
      blockSeq += 1;
      segments.push({ id: `${scopeId}_txt_${blockSeq}`, kind: "text", lines: textBuffer });
      textBuffer = [];
    }
  };

  const flushCode = () => {
    blockSeq += 1;
    segments.push({
      id: `${scopeId}_code_${blockSeq}`,
      kind: "code",
      language: codeLang,
      lines: codeBuffer,
    });
    codeBuffer = [];
  };

  let idx = 0;
  while (idx < lines.length) {
    const line = lines[idx] ?? "";
    const fenceMatch = /^```([a-zA-Z0-9_.-]*)\s*$/.exec(line);
    if (fenceMatch) {
      if (!inCode) {
        flushText();
        inCode = true;
        codeLang = fenceMatch[1] ?? "";
      } else {
        flushCode();
        inCode = false;
        codeLang = "";
      }
      idx += 1;
      continue;
    }

    if (inCode) {
      codeBuffer.push({ id: `${scopeId}_cl_${idx}`, text: line });
      idx += 1;
      continue;
    }

    // Detect simple GitHub-flavored Markdown tables cleanly.
    const nextLine = lines[idx + 1];
    if (line.includes("|") && nextLine !== undefined && isTableDivider(nextLine)) {
      flushText();
      blockSeq += 1;
      const tblId = `${scopeId}_tbl_${blockSeq}`;
      const rows: TableRowEntry[] = [
        { id: `${tblId}_r${idx}`, isHeader: true, cells: splitTableRow(line) },
      ];
      idx += 2;
      while (idx < lines.length) {
        const rowLine = lines[idx] ?? "";
        if (!rowLine.includes("|") || rowLine.trim() === "") break;
        rows.push({ id: `${tblId}_r${idx}`, isHeader: false, cells: splitTableRow(rowLine) });
        idx += 1;
      }
      segments.push({ id: tblId, kind: "table", rows });
      continue;
    }

    textBuffer.push({ id: `${scopeId}_ln_${idx}`, text: line });
    idx += 1;
  }

  if (inCode && codeBuffer.length > 0) {
    flushCode();
  }
  flushText();
  return segments;
}

const INLINE_TOKEN_RE = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;

function renderInlineSpans(
  line: string,
  theme: SemanticTheme,
  keyPrefix: string,
  baseColor?: string,
): React.ReactNode {
  if (!line) {
    return (
      <span key={`${keyPrefix}_empty`} style={{ fg: baseColor }}>
        {" "}
      </span>
    );
  }

  const parts = line.split(INLINE_TOKEN_RE);
  const nodes: React.ReactNode[] = [];
  for (let idx = 0; idx < parts.length; idx += 1) {
    const part = parts[idx];
    if (!part) continue; // Skip empty split artifacts so adjacent tokens never share offset/keys.
    const key = `${keyPrefix}_s${idx}`;

    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      nodes.push(
        <span key={key} style={{ fg: theme.text.code }}>
          {part.slice(1, -1)}
        </span>,
      );
    } else if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      nodes.push(
        <strong key={key} style={{ fg: theme.text.primary }}>
          {part.slice(2, -2)}
        </strong>,
      );
    } else if (part.startsWith("*") && part.endsWith("*") && part.length >= 3) {
      nodes.push(
        <em key={key} style={{ fg: baseColor ?? theme.text.primary }}>
          {part.slice(1, -1)}
        </em>,
      );
    } else if (part.startsWith("[") && part.includes("](") && part.endsWith(")")) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
      if (m) {
        nodes.push(
          <span key={key} style={{ fg: theme.brand.accent }}>
            {`${m[1]} (${m[2]})`}
          </span>,
        );
      } else {
        nodes.push(
          <span key={key} style={{ fg: baseColor }}>
            {part}
          </span>,
        );
      }
    } else {
      nodes.push(
        <span key={key} style={{ fg: baseColor }}>
          {part}
        </span>,
      );
    }
  }

  if (nodes.length === 0) {
    return (
      <span key={`${keyPrefix}_blank`} style={{ fg: baseColor }}>
        {" "}
      </span>
    );
  }
  return nodes;
}

export function MarkdownText({
  idPrefix = "md",
  text,
  cursorSuffix = "",
  theme,
}: {
  idPrefix?: string;
  text: string;
  cursorSuffix?: string;
  theme: SemanticTheme;
}): React.ReactNode {
  const segments = splitMarkdownBlocks(`${text}${cursorSuffix}`, idPrefix);

  return (
    <box style={{ flexDirection: "column", flexShrink: 0, marginTop: 1 }}>
      {segments.map((seg) => {
        if (seg.kind === "code") {
          return (
            <box
              key={seg.id}
              style={{
                flexDirection: "column",
                flexShrink: 0,
                backgroundColor: theme.bg.surface,
                border: true,
                borderColor: theme.bg.border,
                paddingLeft: 1,
                paddingRight: 1,
                marginTop: 1,
                marginBottom: 1,
              }}
            >
              {seg.language && <text style={{ fg: theme.text.secondary }}>{seg.language}</text>}
              {seg.lines.map((line) => (
                <text key={line.id} style={{ fg: theme.text.code }}>
                  {line.text || " "}
                </text>
              ))}
            </box>
          );
        }

        if (seg.kind === "table") {
          const colCount = Math.max(...seg.rows.map((r) => r.cells.length), 1);
          const colWidths: number[] = Array.from({ length: colCount }, (_, cIdx) =>
            Math.min(36, Math.max(3, ...seg.rows.map((r) => (r.cells[cIdx] ?? "").length))),
          );
          return (
            <box
              key={seg.id}
              style={{
                flexDirection: "column",
                flexShrink: 0,
                marginTop: 1,
                marginBottom: 1,
              }}
            >
              {seg.rows.map((row) => {
                const lineText = colWidths
                  .map((w, cIdx) => (row.cells[cIdx] ?? "").slice(0, w).padEnd(w))
                  .join(" │ ");
                return (
                  <text
                    key={row.id}
                    style={{ fg: row.isHeader ? theme.brand.accent : theme.text.primary }}
                  >
                    {lineText}
                  </text>
                );
              })}
            </box>
          );
        }

        return (
          <box key={seg.id} style={{ flexDirection: "column", flexShrink: 0 }}>
            {seg.lines.map((line) => {
              if (/^(\s*[-*_]{3,}\s*)$/.test(line.text)) {
                return (
                  <text key={line.id} style={{ fg: theme.bg.border }}>
                    {"────────────────────────"}
                  </text>
                );
              }
              const heading = /^(#{1,4})\s+(.+)$/.exec(line.text);
              if (heading) {
                const level = heading[1]?.length ?? 1;
                return (
                  <text
                    key={line.id}
                    style={{ fg: level <= 2 ? theme.brand.accent : theme.text.primary }}
                  >
                    <strong>{heading[2]}</strong>
                  </text>
                );
              }
              const quote = /^\s*>\s?(.*)$/.exec(line.text);
              if (quote) {
                return (
                  <text key={line.id}>
                    <span style={{ fg: theme.bg.border }}>│ </span>
                    {renderInlineSpans(quote[1] ?? "", theme, line.id, theme.text.secondary)}
                  </text>
                );
              }
              const ordered = /^(\s*\d+\.\s+)(.+)$/.exec(line.text);
              if (ordered) {
                return (
                  <text key={line.id}>
                    <span style={{ fg: theme.brand.accent }}>{ordered[1]}</span>
                    {renderInlineSpans(ordered[2] ?? "", theme, line.id, theme.text.primary)}
                  </text>
                );
              }
              const bullet = /^(\s*[-*]\s+)(.+)$/.exec(line.text);
              if (bullet) {
                const indent = bullet[1]?.match(/^\s*/)?.[0] ?? "";
                return (
                  <text key={line.id}>
                    <span style={{ fg: theme.brand.accent }}>{`${indent}• `}</span>
                    {renderInlineSpans(bullet[2] ?? "", theme, line.id, theme.text.primary)}
                  </text>
                );
              }
              return (
                <text key={line.id}>
                  {renderInlineSpans(line.text || " ", theme, line.id, theme.text.primary)}
                </text>
              );
            })}
          </box>
        );
      })}
    </box>
  );
}
