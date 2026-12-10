import { randomUUID } from "node:crypto";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { HarnessError } from "../../shared/errors.ts";

export function detectLineEnding(text: string): "\r\n" | "\n" {
  const crlf = text.indexOf("\r\n");
  if (crlf !== -1) return "\r\n";
  return "\n";
}

export function normalizeLineEndings(text: string, eol: "\r\n" | "\n"): string {
  const lf = text.replace(/\r\n/g, "\n");
  return eol === "\r\n" ? lf.replace(/\n/g, "\r\n") : lf;
}

export function isProbablyBinary(buf: Uint8Array): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = buf[i] ?? 0;
    if (b === 0) return true;
    if (b < 0x09 || (b > 0x0d && b < 0x20)) {
      suspicious += 1;
    }
  }
  return sampleLen > 0 && suspicious / sampleLen > 0.2;
}

export function atomicWriteFile(
  filePath: string,
  content: string,
  options?: { createOnly?: boolean; expectedContent?: string },
): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  let existingMode: number | undefined;
  try {
    existingMode = statSync(filePath).mode & 0o777;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const tmpPath = join(dir, `.alhacker-tmp-${randomUUID().slice(0, 8)}`);
  try {
    writeFileSync(tmpPath, content, { encoding: "utf8", flag: "wx", mode: existingMode ?? 0o666 });
    if (existingMode !== undefined) chmodSync(tmpPath, existingMode);
    if (options?.expectedContent !== undefined) {
      let current: string;
      try {
        current = readFileSync(filePath, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        throw new HarnessError(
          "CONFLICT",
          `File changed or disappeared before replacement: ${filePath}`,
        );
      }
      if (current !== options.expectedContent) {
        throw new HarnessError("CONFLICT", `File changed before replacement: ${filePath}`);
      }
    }
    if (options?.createOnly) {
      // Linking fails atomically if another process created the target.
      linkSync(tmpPath, filePath);
      unlinkSync(tmpPath);
    } else {
      renameSync(tmpPath, filePath);
    }
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure if temp file was not created.
    }
    throw err;
  }
}

export function computeSimpleDiff(
  relPath: string,
  beforeText: string,
  afterText: string,
): { unified: string; added: number; removed: number } {
  const oldLines = beforeText === "" ? [] : beforeText.replace(/\r\n/g, "\n").split("\n");
  const newLines = afterText === "" ? [] : afterText.replace(/\r\n/g, "\n").split("\n");

  // Trim shared prefix and suffix for a concise readable diff hunk.
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }

  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= prefix && newEnd >= prefix && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const removedLines = oldLines.slice(prefix, oldEnd + 1);
  const addedLines = newLines.slice(prefix, newEnd + 1);
  const removed = removedLines.length;
  const added = addedLines.length;

  const ctxBeforeStart = Math.max(0, prefix - 3);
  const ctxBefore = oldLines.slice(ctxBeforeStart, prefix);
  const ctxAfter = oldLines.slice(oldEnd + 1, Math.min(oldLines.length, oldEnd + 4));

  const oldStartLine = ctxBeforeStart + 1;
  const newStartLine = ctxBeforeStart + 1;
  const oldCount = ctxBefore.length + removed + ctxAfter.length;
  const newCount = ctxBefore.length + added + ctxAfter.length;

  const lines: string[] = [
    `--- a/${relPath}`,
    `+++ b/${relPath}`,
    `@@ -${oldStartLine},${oldCount} +${newStartLine},${newCount} @@`,
  ];
  for (const l of ctxBefore) lines.push(` ${l}`);
  for (const l of removedLines) lines.push(`-${l}`);
  for (const l of addedLines) lines.push(`+${l}`);
  for (const l of ctxAfter) lines.push(` ${l}`);

  return {
    unified: lines.join("\n"),
    added,
    removed,
  };
}
