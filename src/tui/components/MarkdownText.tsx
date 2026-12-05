import type React from "react";
import type { SemanticTheme } from "../theme/tokens.ts";

interface LineEntry {
  id: string;
  text: string;
}

interface BlockSegment {
  id: string;
  kind: "code" | "text";
  language?: string;
  lines: LineEntry[];
}

function splitMarkdownBlocks(raw: string): BlockSegment[] {
  const lines = raw.split("\n");
  const segments: BlockSegment[] = [];
  let inCode = false;
  let codeLang = "";
  let buffer: LineEntry[] = [];
  let blockSeq = 0;

  const flush = (kind: "code" | "text", language?: string) => {
    if (buffer.length > 0) {
      blockSeq += 1;
      segments.push({ id: `${kind}_${blockSeq}`, kind, language, lines: buffer });
      buffer = [];
    }
  };

  for (const [offset, line] of lines.entries()) {
    const fenceMatch = /^```([a-zA-Z0-9_-]*)\s*$/.exec(line);
    if (fenceMatch) {
      if (!inCode) {
        flush("text");
        inCode = true;
        codeLang = fenceMatch[1] ?? "";
      } else {
        flush("code", codeLang);
        inCode = false;
        codeLang = "";
      }
      continue;
    }
    buffer.push({ id: `line_${offset}`, text: line });
  }

  flush(inCode ? "code" : "text", inCode ? codeLang : undefined);
  return segments;
}

function renderInlineSpans(
  line: string,
  theme: SemanticTheme,
  keyPrefix: string,
  baseColor?: string,
): React.ReactNode {
  const parts = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  let charOffset = 0;
  return parts.map((part) => {
    const key = `${keyPrefix}_span_${charOffset}`;
    charOffset += part.length;
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <span key={key} style={{ fg: theme.text.code }}>
          {part.slice(1, -1)}
        </span>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return (
        <strong key={key} style={{ fg: theme.text.primary }}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    return (
      <span key={key} style={{ fg: baseColor }}>
        {part}
      </span>
    );
  });
}

export function MarkdownText({
  text,
  cursorSuffix = "",
  theme,
}: {
  text: string;
  cursorSuffix?: string;
  theme: SemanticTheme;
}): React.ReactNode {
  const segments = splitMarkdownBlocks(`${text}${cursorSuffix}`);

  return (
    <box style={{ flexDirection: "column", marginTop: 1 }}>
      {segments.map((seg) => {
        if (seg.kind === "code") {
          return (
            <box
              key={seg.id}
              style={{
                flexDirection: "column",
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

        return (
          <box key={seg.id} style={{ flexDirection: "column" }}>
            {seg.lines.map((line) => {
              const heading = /^(#{1,3})\s+(.+)$/.exec(line.text);
              if (heading) {
                const level = heading[1]?.length ?? 1;
                return (
                  <text
                    key={line.id}
                    style={{ fg: level === 1 ? theme.brand.accent : theme.text.primary }}
                  >
                    <strong>{heading[2]}</strong>
                  </text>
                );
              }
              const bullet = /^(\s*[-*]\s+)(.+)$/.exec(line.text);
              if (bullet) {
                return (
                  <text key={line.id}>
                    <span style={{ fg: theme.brand.accent }}> • </span>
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
