/**
 * Lightweight JSON-RPC 2.0 Language Server Protocol (LSP) Manager.
 * - Starts local workspace or PATH language servers lazily (TypeScript/JS, Python).
 * - Never auto-installs unapproved binaries.
 * - Gracefully falls back to ripgrep / source inspection when LSP binary is unavailable,
 *   always disclosing whether data came from LSP or fallback search.
 */

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { buildRestrictedEnv, runSubprocess } from "../../infrastructure/process/runner.ts";
import { HarnessError } from "../../shared/errors.ts";

export interface LspLocation {
  path: string;
  line: number;
  character: number;
  preview?: string;
}

export interface LspDiagnosticItem {
  path: string;
  line: number;
  character: number;
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  source?: string;
}

interface PendingRpc {
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface LspServerSession {
  key: string;
  language: string;
  command: string;
  proc: ChildProcessWithoutNullStreams;
  nextId: number;
  buffer: Buffer;
  pending: Map<number, PendingRpc>;
  diagnosticsByUri: Map<string, LspDiagnosticItem[]>;
  openedVersions: Map<string, number>;
}

function detectLanguage(filePath: string): "typescript" | "python" | undefined {
  const ext = extname(filePath).toLowerCase();
  if ([".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"].includes(ext)) {
    return "typescript";
  }
  if (ext === ".py") {
    return "python";
  }
  return undefined;
}

function findServerBinary(
  language: "typescript" | "python",
  workspaceRoot: string,
): { command: string; args: string[] } | undefined {
  if (language === "typescript") {
    const localTs = join(workspaceRoot, "node_modules", ".bin", "typescript-language-server");
    if (existsSync(localTs)) return { command: localTs, args: ["--stdio"] };
    const globalTs = Bun.which("typescript-language-server");
    if (globalTs) return { command: globalTs, args: ["--stdio"] };
    return undefined;
  }

  const localPyright = join(workspaceRoot, ".venv", "bin", "pyright-langserver");
  if (existsSync(localPyright)) return { command: localPyright, args: ["--stdio"] };
  const globalPyright = Bun.which("pyright-langserver");
  if (globalPyright) return { command: globalPyright, args: ["--stdio"] };
  const pylsp = Bun.which("pylsp");
  if (pylsp) return { command: pylsp, args: [] };
  return undefined;
}

function mapSeverity(code?: number): LspDiagnosticItem["severity"] {
  switch (code) {
    case 1:
      return "error";
    case 2:
      return "warning";
    case 3:
      return "info";
    default:
      return "hint";
  }
}

export class LspManager {
  private readonly sessions = new Map<string, LspServerSession>();
  private readonly starting = new Map<string, Promise<LspServerSession | undefined>>();

  constructor(private readonly options?: { enabled?: boolean; startupTimeoutMs?: number }) {}

  listActiveServers(): Array<{ key: string; language: string; command: string; pid?: number }> {
    return Array.from(this.sessions.values()).map((s) => ({
      key: s.key,
      language: s.language,
      command: s.command,
      pid: s.proc.pid,
    }));
  }

  private encodeMessage(payload: Record<string, unknown>): Buffer {
    const json = JSON.stringify(payload);
    const body = Buffer.from(json, "utf8");
    const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
    return Buffer.concat([header, body]);
  }

  private handleStdoutData(session: LspServerSession, chunk: Buffer): void {
    session.buffer = Buffer.concat([session.buffer, chunk]);
    while (true) {
      const headerEnd = session.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;
      const headerText = session.buffer.slice(0, headerEnd).toString("ascii");
      const lenMatch = /Content-Length:\s*(\d+)/i.exec(headerText);
      if (!lenMatch) {
        session.buffer = session.buffer.slice(headerEnd + 4);
        continue;
      }
      const contentLen = Number(lenMatch[1]);
      const frameEnd = headerEnd + 4 + contentLen;
      if (session.buffer.length < frameEnd) break;

      const bodyText = session.buffer.slice(headerEnd + 4, frameEnd).toString("utf8");
      session.buffer = session.buffer.slice(frameEnd);

      try {
        const msg = JSON.parse(bodyText) as {
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
          result?: unknown;
          error?: { message?: string };
        };
        if (typeof msg.id === "number" && session.pending.has(msg.id)) {
          const req = session.pending.get(msg.id);
          if (req) {
            clearTimeout(req.timer);
            session.pending.delete(msg.id);
            if (msg.error) {
              req.reject(new Error(msg.error.message ?? "LSP error"));
            } else {
              req.resolve(msg.result);
            }
          }
        } else if (msg.method === "textDocument/publishDiagnostics" && msg.params) {
          const uri = String(msg.params.uri ?? "");
          const rawDiags = Array.isArray(msg.params.diagnostics) ? msg.params.diagnostics : [];
          let filePath = uri;
          try {
            if (uri.startsWith("file://")) filePath = fileURLToPath(uri);
          } catch {
            // keep uri
          }
          const parsed: LspDiagnosticItem[] = rawDiags.map((d) => {
            const item = d as {
              range?: { start?: { line?: number; character?: number } };
              severity?: number;
              message?: string;
              source?: string;
            };
            return {
              path: filePath,
              line: (item.range?.start?.line ?? 0) + 1,
              character: (item.range?.start?.character ?? 0) + 1,
              severity: mapSeverity(item.severity),
              message: String(item.message ?? ""),
              source: item.source,
            };
          });
          session.diagnosticsByUri.set(uri, parsed);
        }
      } catch {
        // Ignore malformed server frames cleanly
      }
    }
  }

  private sendNotification(
    session: LspServerSession,
    method: string,
    params: Record<string, unknown>,
  ): void {
    try {
      session.proc.stdin.write(this.encodeMessage({ jsonrpc: "2.0", method, params }));
    } catch {
      // Ignore write failures on exiting process
    }
  }

  private sendRequest(
    session: LspServerSession,
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 8000,
  ): Promise<unknown> {
    const id = session.nextId++;
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        session.pending.delete(id);
        rejectPromise(new HarnessError("TIMEOUT", `LSP ${method} timed out`));
      }, timeoutMs);
      session.pending.set(id, { resolve: resolvePromise, reject: rejectPromise, timer });
      try {
        session.proc.stdin.write(this.encodeMessage({ jsonrpc: "2.0", id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        session.pending.delete(id);
        rejectPromise(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private async ensureSession(
    filePath: string,
    workspaceRoot: string,
  ): Promise<LspServerSession | undefined> {
    if (this.options?.enabled === false) return undefined;
    const lang = detectLanguage(filePath);
    if (!lang) return undefined;

    const key = `${resolve(workspaceRoot)}::${lang}`;
    const existing = this.sessions.get(key);
    if (existing && !existing.proc.killed && existing.proc.exitCode === null) {
      return existing;
    }

    const inflight = this.starting.get(key);
    if (inflight) return inflight;

    const starter = (async (): Promise<LspServerSession | undefined> => {
      const bin = findServerBinary(lang, workspaceRoot);
      if (!bin) return undefined;

      const proc = spawn(bin.command, bin.args, {
        cwd: workspaceRoot,
        env: buildRestrictedEnv(),
        stdio: ["pipe", "pipe", "pipe"],
      });

      const session: LspServerSession = {
        key,
        language: lang,
        command: bin.command,
        proc,
        nextId: 1,
        buffer: Buffer.alloc(0),
        pending: new Map(),
        diagnosticsByUri: new Map(),
        openedVersions: new Map(),
      };

      proc.stdout.on("data", (chunk: Buffer) => this.handleStdoutData(session, chunk));
      proc.on("exit", () => {
        for (const p of session.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error("LSP server exited"));
        }
        session.pending.clear();
        if (this.sessions.get(key) === session) {
          this.sessions.delete(key);
        }
      });

      try {
        await this.sendRequest(
          session,
          "initialize",
          {
            processId: process.pid,
            rootUri: pathToFileURL(resolve(workspaceRoot)).toString(),
            capabilities: {
              textDocument: {
                publishDiagnostics: {},
                hover: {},
                definition: {},
                references: {},
                documentSymbol: {},
                rename: {},
              },
            },
          },
          this.options?.startupTimeoutMs ?? 5000,
        );
        this.sendNotification(session, "initialized", {});
        this.sessions.set(key, session);
        return session;
      } catch {
        try {
          proc.kill("SIGTERM");
        } catch {
          // ignore
        }
        return undefined;
      }
    })().finally(() => {
      this.starting.delete(key);
    });

    this.starting.set(key, starter);
    return starter;
  }

  private syncDocument(session: LspServerSession, canonicalPath: string): string {
    const uri = pathToFileURL(canonicalPath).toString();
    const text = readFileSync(canonicalPath, "utf8");
    const prevVersion = session.openedVersions.get(uri);
    if (prevVersion === undefined) {
      session.openedVersions.set(uri, 1);
      this.sendNotification(session, "textDocument/didOpen", {
        textDocument: {
          uri,
          languageId: session.language,
          version: 1,
          text,
        },
      });
    } else {
      const next = prevVersion + 1;
      session.openedVersions.set(uri, next);
      this.sendNotification(session, "textDocument/didChange", {
        textDocument: { uri, version: next },
        contentChanges: [{ text }],
      });
    }
    return uri;
  }

  async diagnostics(
    canonicalPath: string,
    workspaceRoot: string,
    signal?: AbortSignal,
  ): Promise<{
    source: "lsp" | "tsc-fallback" | "unavailable";
    items: LspDiagnosticItem[];
    note?: string;
  }> {
    const resolvedSignal = signal ?? new AbortController().signal;
    const session = await this.ensureSession(canonicalPath, workspaceRoot);
    if (session) {
      const uri = this.syncDocument(session, canonicalPath);
      await new Promise((r) => setTimeout(r, 250));
      return { source: "lsp", items: session.diagnosticsByUri.get(uri) ?? [] };
    }

    // Fallback: run tsc --noEmit if TypeScript file & tsc/tsconfig present
    if (detectLanguage(canonicalPath) === "typescript" && Bun.which("tsc")) {
      const tscRes = await runSubprocess({
        argv: ["tsc", "--noEmit", "--pretty", "false"],
        cwd: workspaceRoot,
        timeoutMs: 15_000,
        signal: resolvedSignal,
      });
      const items: LspDiagnosticItem[] = [];
      for (const line of tscRes.combinedOutput.split(/\r?\n/)) {
        const m = /^(.+?)\((\d+),(\d+)\):\s*(error|warning)\s+TS\d+:\s*(.+)$/.exec(line.trim());
        if (m) {
          items.push({
            path: resolve(workspaceRoot, m[1] ?? ""),
            line: Number(m[2]),
            character: Number(m[3]),
            severity: m[4] === "warning" ? "warning" : "error",
            message: m[5] ?? "",
            source: "tsc",
          });
        }
      }
      return {
        source: "tsc-fallback",
        items,
        note: "Language server not installed; used `tsc --noEmit` fallback.",
      };
    }

    return {
      source: "unavailable",
      items: [],
      note: "No compatible language server installed for this file type.",
    };
  }

  async definition(
    canonicalPath: string,
    workspaceRoot: string,
    line1Based: number,
    character1Based: number,
    signal?: AbortSignal,
  ): Promise<{ source: "lsp" | "search-fallback"; locations: LspLocation[] }> {
    const resolvedSignal = signal ?? new AbortController().signal;
    const session = await this.ensureSession(canonicalPath, workspaceRoot);
    if (session) {
      const uri = this.syncDocument(session, canonicalPath);
      const raw = await this.sendRequest(session, "textDocument/definition", {
        textDocument: { uri },
        position: {
          line: Math.max(0, line1Based - 1),
          character: Math.max(0, character1Based - 1),
        },
      });
      const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
      const locations: LspLocation[] = [];
      for (const entry of arr) {
        const loc = entry as {
          uri?: string;
          targetUri?: string;
          range?: { start?: { line?: number; character?: number } };
          targetSelectionRange?: { start?: { line?: number; character?: number } };
        };
        const targetUri = loc.uri ?? loc.targetUri;
        const range = loc.range ?? loc.targetSelectionRange;
        if (targetUri) {
          locations.push({
            path: targetUri.startsWith("file://") ? fileURLToPath(targetUri) : targetUri,
            line: (range?.start?.line ?? 0) + 1,
            character: (range?.start?.character ?? 0) + 1,
          });
        }
      }
      return { source: "lsp", locations };
    }

    // Search fallback: extract identifier at position and find definitions via rg
    const symbol = extractWordAtPosition(canonicalPath, line1Based, character1Based);
    if (!symbol) return { source: "search-fallback", locations: [] };
    const locations = await grepDefinitionLocations(workspaceRoot, symbol, resolvedSignal);
    return { source: "search-fallback", locations };
  }

  async references(
    canonicalPath: string,
    workspaceRoot: string,
    line1Based: number,
    character1Based: number,
    signal?: AbortSignal,
  ): Promise<{ source: "lsp" | "search-fallback"; locations: LspLocation[] }> {
    const resolvedSignal = signal ?? new AbortController().signal;
    const session = await this.ensureSession(canonicalPath, workspaceRoot);
    if (session) {
      const uri = this.syncDocument(session, canonicalPath);
      const raw = await this.sendRequest(session, "textDocument/references", {
        textDocument: { uri },
        position: {
          line: Math.max(0, line1Based - 1),
          character: Math.max(0, character1Based - 1),
        },
        context: { includeDeclaration: true },
      });
      const arr = Array.isArray(raw) ? raw : [];
      const locations = arr
        .map((entry) => {
          const loc = entry as {
            uri?: string;
            range?: { start?: { line?: number; character?: number } };
          };
          if (!loc.uri) return undefined;
          return {
            path: loc.uri.startsWith("file://") ? fileURLToPath(loc.uri) : loc.uri,
            line: (loc.range?.start?.line ?? 0) + 1,
            character: (loc.range?.start?.character ?? 0) + 1,
          };
        })
        .filter((x): x is LspLocation => Boolean(x));
      return { source: "lsp", locations };
    }

    const symbol = extractWordAtPosition(canonicalPath, line1Based, character1Based);
    if (!symbol) return { source: "search-fallback", locations: [] };
    const locations = await grepSymbolLocations(workspaceRoot, symbol, resolvedSignal);
    return { source: "search-fallback", locations };
  }

  async hover(
    canonicalPath: string,
    workspaceRoot: string,
    line1Based: number,
    character1Based: number,
  ): Promise<{ source: "lsp" | "source-fallback"; text: string }> {
    const session = await this.ensureSession(canonicalPath, workspaceRoot);
    if (session) {
      const uri = this.syncDocument(session, canonicalPath);
      const raw = (await this.sendRequest(session, "textDocument/hover", {
        textDocument: { uri },
        position: {
          line: Math.max(0, line1Based - 1),
          character: Math.max(0, character1Based - 1),
        },
      })) as { contents?: unknown } | null;
      const contents = raw?.contents;
      const text =
        typeof contents === "string"
          ? contents
          : typeof contents === "object" && contents !== null && "value" in contents
            ? String((contents as { value: unknown }).value)
            : JSON.stringify(contents ?? "");
      return { source: "lsp", text: text || "(no hover info)" };
    }

    const lines = readFileSync(canonicalPath, "utf8").split(/\r?\n/);
    const lineText = lines[Math.max(0, line1Based - 1)] ?? "";
    return {
      source: "source-fallback",
      text: `LSP unavailable; line ${line1Based}: ${lineText.trim()}`,
    };
  }

  async symbols(
    canonicalPath: string,
    workspaceRoot: string,
    query?: string,
  ): Promise<{
    source: "lsp" | "parse-fallback";
    symbols: Array<{ name: string; line: number; path: string }>;
  }> {
    const session = await this.ensureSession(canonicalPath, workspaceRoot);
    if (session) {
      const uri = this.syncDocument(session, canonicalPath);
      const method = query ? "workspace/symbol" : "textDocument/documentSymbol";
      const params = query ? { query } : { textDocument: { uri } };
      const raw = await this.sendRequest(session, method, params);
      const arr = Array.isArray(raw) ? raw : [];
      const mapped = arr.map((item) => {
        const s = item as {
          name?: string;
          range?: { start?: { line?: number } };
          location?: { uri?: string; range?: { start?: { line?: number } } };
        };
        const locUri = s.location?.uri;
        return {
          name: String(s.name ?? ""),
          line: (s.range?.start?.line ?? s.location?.range?.start?.line ?? 0) + 1,
          path: locUri?.startsWith("file://") ? fileURLToPath(locUri) : canonicalPath,
        };
      });
      return { source: "lsp", symbols: mapped };
    }

    const lines = readFileSync(canonicalPath, "utf8").split(/\r?\n/);
    const found: Array<{ name: string; line: number; path: string }> = [];
    const declRe =
      /^(?:export\s+)?(?:async\s+)?(?:function|class|interface|type|const|enum|def)\s+([A-Za-z0-9_$]+)/;
    for (let i = 0; i < lines.length; i += 1) {
      const m = declRe.exec((lines[i] ?? "").trim());
      if (m?.[1] && (!query || m[1].toLowerCase().includes(query.toLowerCase()))) {
        found.push({ name: m[1], line: i + 1, path: canonicalPath });
      }
    }
    return { source: "parse-fallback", symbols: found };
  }

  async rename(
    canonicalPath: string,
    workspaceRoot: string,
    line1Based: number,
    character1Based: number,
    newName: string,
  ): Promise<{ source: "lsp" | "unavailable"; edits: Array<{ path: string; count: number }> }> {
    const session = await this.ensureSession(canonicalPath, workspaceRoot);
    if (!session) {
      return { source: "unavailable", edits: [] };
    }
    const uri = this.syncDocument(session, canonicalPath);
    const raw = (await this.sendRequest(session, "textDocument/rename", {
      textDocument: { uri },
      position: { line: Math.max(0, line1Based - 1), character: Math.max(0, character1Based - 1) },
      newName,
    })) as { changes?: Record<string, Array<{ range: unknown; newText: string }>> } | null;

    const changes = raw?.changes ?? {};
    const summary: Array<{ path: string; count: number }> = [];
    for (const [editUri, list] of Object.entries(changes)) {
      summary.push({
        path: editUri.startsWith("file://") ? fileURLToPath(editUri) : editUri,
        count: Array.isArray(list) ? list.length : 0,
      });
    }
    return { source: "lsp", edits: summary };
  }

  async shutdownAll(): Promise<void> {
    for (const session of this.sessions.values()) {
      try {
        await this.sendRequest(session, "shutdown", {}, 1500);
        this.sendNotification(session, "exit", {});
      } catch {
        // force terminate below
      }
      try {
        session.proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    this.sessions.clear();
  }
}

function extractWordAtPosition(filePath: string, line1: number, col1: number): string | undefined {
  try {
    const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
    const line = lines[Math.max(0, line1 - 1)] ?? "";
    const idx = Math.max(0, Math.min(line.length - 1, col1 - 1));
    let start = idx;
    let end = idx;
    while (start > 0 && /[A-Za-z0-9_$]/.test(line[start - 1] ?? "")) start -= 1;
    while (end < line.length && /[A-Za-z0-9_$]/.test(line[end] ?? "")) end += 1;
    const word = line.slice(start, end);
    return word.length >= 2 ? word : undefined;
  } catch {
    return undefined;
  }
}

async function grepDefinitionLocations(
  workspaceRoot: string,
  symbol: string,
  signal: AbortSignal,
): Promise<LspLocation[]> {
  const rg = Bun.which("rg");
  if (!rg) return [];
  const pattern = `(function|class|interface|type|const|let|def)\\s+${symbol}\\b`;
  const res = await runSubprocess({
    argv: [rg, "-n", "--column", "--max-count", "20", pattern, "."],
    cwd: workspaceRoot,
    timeoutMs: 8000,
    signal,
  });
  return parseRgOutput(res.stdout, workspaceRoot);
}

async function grepSymbolLocations(
  workspaceRoot: string,
  symbol: string,
  signal: AbortSignal,
): Promise<LspLocation[]> {
  const rg = Bun.which("rg");
  if (!rg) return [];
  const res = await runSubprocess({
    argv: [rg, "-n", "--column", "--word-regexp", "--max-count", "40", symbol, "."],
    cwd: workspaceRoot,
    timeoutMs: 8000,
    signal,
  });
  return parseRgOutput(res.stdout, workspaceRoot);
}

function parseRgOutput(stdout: string, workspaceRoot: string): LspLocation[] {
  const locs: LspLocation[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^([^:]+):(\d+):(\d+):(.*)$/.exec(line);
    if (m) {
      locs.push({
        path: resolve(workspaceRoot, m[1] ?? ""),
        line: Number(m[2]),
        character: Number(m[3]),
        preview: (m[4] ?? "").trim(),
      });
    }
  }
  return locs;
}
