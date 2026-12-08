import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { StudioSecurity } from "../../security.ts";

export interface StdioTransportOptions {
  binCmd: string[];
  cwd: string;
  token: string;
  env?: Record<string, string | undefined>;
  security: StudioSecurity;
  maxMessageBytes?: number;
  maxStderrLines?: number;
  maxPendingWrites?: number;
  onMessage: (message: Record<string, unknown> | unknown[], rawJson: string) => void;
  onStderr?: (line: string) => void;
  onMalformedOutput?: (detail: string) => void;
  onOversizedMessage?: (bytes: number) => void;
  onExit?: (info: { code: number | null; signal: string | null }) => void;
}

export function resolveAlhackerCommand(harnessRoot: string, explicitBin?: string): string[] {
  if (explicitBin && explicitBin.trim()) {
    return [resolve(explicitBin.trim())];
  }
  const cliEntry = join(harnessRoot, "src", "cli", "index.ts");
  if (existsSync(cliEntry)) {
    return [process.execPath, "run", cliEntry];
  }
  const compiled = join(harnessRoot, "dist", "alhacker");
  if (existsSync(compiled)) {
    return [compiled];
  }
  return ["alhacker"];
}

export class XiaozhiStdioTransport {
  private proc: Bun.Subprocess<"pipe", "pipe", "pipe"> | null = null;
  private stopped = false;
  private writeQueue: Promise<void> = Promise.resolve();
  private pendingWrites = 0;
  private readonly maxMessageBytes: number;
  private readonly maxStderrLines: number;
  private readonly maxPendingWrites: number;
  private readonly stderrLines: string[] = [];

  constructor(private readonly opts: StdioTransportOptions) {
    this.maxMessageBytes = opts.maxMessageBytes ?? 4 * 1024 * 1024;
    this.maxStderrLines = opts.maxStderrLines ?? 40;
    this.maxPendingWrites = opts.maxPendingWrites ?? 256;
  }

  get pid(): number | null {
    return this.proc?.pid ?? null;
  }

  get isAlive(): boolean {
    return Boolean(this.proc && !this.stopped && this.proc.exitCode === null);
  }

  getCommandDisplay(): string {
    return `${this.opts.binCmd.join(" ")} mcp serve`;
  }

  getStderrTail(): string[] {
    return [...this.stderrLines];
  }

  start(): void {
    if (this.proc) return;
    this.stopped = false;
    const childEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === "string") childEnv[k] = v;
    }
    if (this.opts.env) {
      for (const [k, v] of Object.entries(this.opts.env)) {
        if (typeof v === "string") {
          childEnv[k] = v;
        } else {
          delete childEnv[k];
        }
      }
    }
    // Pass ALHACKER_MCP_TOKEN strictly via child env, never CLI args.
    childEnv.ALHACKER_MCP_TOKEN = this.opts.token;

    const proc = Bun.spawn([...this.opts.binCmd, "mcp", "serve"], {
      cwd: this.opts.cwd,
      env: childEnv,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    this.proc = proc;

    void this.readStdoutLoop(proc);
    void this.readStderrLoop(proc);
    void proc.exited.then((code) => {
      if (this.stopped) return;
      this.stopped = true;
      this.opts.onExit?.({
        code,
        signal:
          proc.signalCode !== undefined && proc.signalCode !== null
            ? String(proc.signalCode)
            : null,
      });
    });
  }

  writeMessage(payload: Record<string, unknown> | unknown[] | string): Promise<void> {
    if (!this.proc || this.stopped) {
      return Promise.reject(new Error("MCP stdio child transport is not running."));
    }
    if (this.pendingWrites >= this.maxPendingWrites) {
      return Promise.reject(
        new Error(`Stdio write backpressure limit exceeded (${this.maxPendingWrites} pending).`),
      );
    }

    const line = typeof payload === "string" ? payload : JSON.stringify(payload);
    if (!line || line.includes("\n") || line.includes("\r")) {
      return Promise.reject(new Error("Invalid JSON-RPC line for stdio framing."));
    }
    const encoded = new TextEncoder().encode(`${line}\n`);
    if (encoded.byteLength > this.maxMessageBytes) {
      return Promise.reject(
        new Error(
          `Message exceeds maximum size (${encoded.byteLength} > ${this.maxMessageBytes} bytes).`,
        ),
      );
    }

    this.pendingWrites += 1;
    const op = this.writeQueue.then(async () => {
      try {
        if (!this.proc || this.stopped) {
          throw new Error("MCP stdio child process stopped before write completed.");
        }
        await this.proc.stdin.write(encoded);
        await this.proc.stdin.flush();
      } finally {
        this.pendingWrites = Math.max(0, this.pendingWrites - 1);
      }
    });
    this.writeQueue = op.catch(() => {});
    return op;
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    const proc = this.proc;
    this.proc = null;
    if (!proc) return;

    try {
      await proc.stdin.end();
    } catch {
      // Ignore closed stdin errors.
    }

    if (proc.exitCode === null) {
      try {
        proc.kill("SIGTERM");
      } catch {
        // Process may already have exited.
      }
      const exitedGracefully = await Promise.race([
        proc.exited.then(() => true),
        new Promise<boolean>((resolveTimer) => setTimeout(() => resolveTimer(false), 1200)),
      ]);
      if (!exitedGracefully && proc.exitCode === null) {
        try {
          proc.kill("SIGKILL");
        } catch {
          // Ignore kill failure.
        }
        await proc.exited.catch(() => {});
      }
    }
  }

  private async readStdoutLoop(proc: Bun.Subprocess<"pipe", "pipe", "pipe">): Promise<void> {
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    let pending: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    let discardingOversized = false;
    let oversizedBytes = 0;

    const appendBytes = (
      a: Uint8Array<ArrayBufferLike>,
      b: Uint8Array<ArrayBufferLike>,
    ): Uint8Array<ArrayBufferLike> => {
      if (a.byteLength === 0) return b;
      const merged = new Uint8Array(a.byteLength + b.byteLength);
      merged.set(a, 0);
      merged.set(b, a.byteLength);
      return merged;
    };

    try {
      while (!this.stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        let offset = 0;
        while (offset < value.byteLength) {
          const nlIdx = value.indexOf(0x0a, offset);
          if (nlIdx === -1) {
            const slice = value.subarray(offset);
            if (discardingOversized) {
              oversizedBytes += slice.byteLength;
            } else if (pending.byteLength + slice.byteLength > this.maxMessageBytes) {
              oversizedBytes = pending.byteLength + slice.byteLength;
              pending = new Uint8Array(0);
              discardingOversized = true;
            } else {
              pending = appendBytes(pending, slice);
            }
            break;
          }

          const segment = value.subarray(offset, nlIdx);
          offset = nlIdx + 1;

          if (discardingOversized) {
            oversizedBytes += segment.byteLength;
            const reported = oversizedBytes;
            discardingOversized = false;
            oversizedBytes = 0;
            this.opts.onOversizedMessage?.(reported);
            continue;
          }

          if (pending.byteLength + segment.byteLength > this.maxMessageBytes) {
            const reported = pending.byteLength + segment.byteLength;
            pending = new Uint8Array(0);
            this.opts.onOversizedMessage?.(reported);
            continue;
          }

          const rawLineBytes = pending.byteLength > 0 ? appendBytes(pending, segment) : segment;
          pending = new Uint8Array(0);

          const trimmedLen =
            rawLineBytes.byteLength > 0 && rawLineBytes[rawLineBytes.byteLength - 1] === 0x0d
              ? rawLineBytes.byteLength - 1
              : rawLineBytes.byteLength;
          if (trimmedLen === 0) continue;

          const text = decoder.decode(rawLineBytes.subarray(0, trimmedLen)).trim();
          if (!text) continue;
          this.handleDecodedLine(text);
        }
      }

      if (!this.stopped && !discardingOversized && pending.byteLength > 0) {
        const tail = decoder.decode(pending).trim();
        if (tail) this.handleDecodedLine(tail);
      }
    } catch (err) {
      if (!this.stopped) {
        const detail = this.opts.security.redact(err instanceof Error ? err.message : String(err));
        this.pushStderr(`stdout reader error: ${detail}`);
      }
    } finally {
      reader.releaseLock();
    }
  }

  private handleDecodedLine(text: string): void {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed !== "object" || parsed === null) {
        this.opts.onMalformedOutput?.("Non-object JSON line on stdout");
        return;
      }
      this.opts.onMessage(
        parsed as Record<string, unknown> | unknown[],
        JSON.stringify(parsed),
      );
    } catch {
      const preview = this.opts.security.redact(text.slice(0, 180));
      this.opts.onMalformedOutput?.(preview);
    }
  }

  private async readStderrLoop(proc: Bun.Subprocess<"pipe", "pipe", "pipe">): Promise<void> {
    const reader = proc.stderr.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    let buffer = "";
    try {
      while (!this.stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        buffer += decoder.decode(value, { stream: true });
        let nlIdx = buffer.indexOf("\n");
        while (nlIdx !== -1) {
          const line = buffer.slice(0, nlIdx).replace(/\r$/, "").trim();
          buffer = buffer.slice(nlIdx + 1);
          if (line) {
            const redacted = this.opts.security.redact(line);
            this.pushStderr(redacted);
          }
          nlIdx = buffer.indexOf("\n");
        }
        if (buffer.length > 16_384) {
          this.pushStderr(this.opts.security.redact(buffer.slice(0, 4096)));
          buffer = "";
        }
      }
      const rem = (buffer + decoder.decode()).trim();
      if (rem) this.pushStderr(this.opts.security.redact(rem));
    } catch {
      // Ignore stream cancellation during shutdown.
    } finally {
      reader.releaseLock();
    }
  }

  private pushStderr(line: string): void {
    this.stderrLines.push(line);
    while (this.stderrLines.length > this.maxStderrLines) {
      this.stderrLines.shift();
    }
    this.opts.onStderr?.(line);
  }
}
