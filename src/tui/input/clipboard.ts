/**
 * Cross-platform clipboard helpers for OSC 52 and native Linux/macOS clipboards.
 */

export function readSystemClipboard(): string {
  const candidates: string[][] = [
    ["wl-paste", "--no-newline"],
    ["xclip", "-o", "-selection", "clipboard"],
    ["xsel", "-ob"],
    ["pbpaste"],
  ];

  for (const cmd of candidates) {
    const bin = cmd[0];
    if (!bin || !Bun.which(bin)) continue;
    try {
      const res = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
      if (res.exitCode === 0) {
        return res.stdout.toString("utf8").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      }
    } catch {
      // Try next clipboard utility.
    }
  }
  return "";
}

export function writeSystemClipboard(
  text: string,
  renderer?: { copyToClipboardOSC52?: (text: string) => boolean },
): boolean {
  if (!text) return false;
  let copied = false;
  try {
    if (renderer?.copyToClipboardOSC52?.(text)) {
      copied = true;
    }
  } catch {
    // Ignore OSC 52 failures in unsupported terminals.
  }

  const candidates: string[][] = [
    ["wl-copy"],
    ["xclip", "-selection", "clipboard"],
    ["xsel", "--clipboard", "--input"],
    ["pbcopy"],
  ];

  for (const cmd of candidates) {
    const bin = cmd[0];
    if (!bin || !Bun.which(bin)) continue;
    try {
      const res = Bun.spawnSync(cmd, {
        stdin: Buffer.from(text, "utf8"),
        stdout: "ignore",
        stderr: "ignore",
      });
      if (res.exitCode === 0) {
        return true;
      }
    } catch {
      // Try next clipboard utility.
    }
  }

  return copied;
}
