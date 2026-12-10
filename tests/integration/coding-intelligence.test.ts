import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type {
  ConnectionValidationResult,
  ModelInfo,
  ModelProvider,
  ModelRequest,
  ProviderStreamEvent,
} from "../../src/core/providers/types.ts";
import { HarnessRuntime } from "../../src/core/runtime.ts";
import { HarnessConfigSchema } from "../../src/config/schema.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";

function makeDefaultConfig() {
  return HarnessConfigSchema.parse({});
}

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

class ScriptedPatchProvider implements ModelProvider {
  readonly id = "mock";
  readonly displayName = "Scripted Coding Provider";
  readonly kind = "mock" as const;
  private turn = 0;

  isConfigured(): boolean {
    return true;
  }

  async validateConnection(): Promise<ConnectionValidationResult> {
    return {
      ok: true,
      status: "inference_verified",
      message: "ok",
    };
  }

  async listModels(): Promise<ModelInfo[]> {
    return [
      {
        id: "mock-coder",
        providerId: this.id,
        displayName: "Mock Coder",
        contextWindowTokens: 32_000,
        maxOutputTokens: 4_096,
        capabilities: {
          toolCalling: true,
          reasoning: false,
          streaming: true,
          vision: false,
          promptCaching: false,
        },
        pricingStatus: "unknown",
      },
    ];
  }

  async *stream(request: ModelRequest, _signal: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    const lastUserOrTool = request.messages.at(-1);
    const isAfterTool = lastUserOrTool?.role === "tool";
    this.turn += 1;

    if (!isAfterTool && this.turn === 1) {
      yield {
        type: "tool-call-complete",
        toolCallId: "tc_patch_1",
        toolName: "apply_patch",
        input: {
          operations: [
            {
              path: "a.txt",
              action: "modify",
              hunks: [{ oldText: "before-a", newText: "after-a" }],
            },
            {
              path: "b.txt",
              action: "create",
              content: "created-b\n",
            },
          ],
        },
      };
      yield {
        type: "step-finish",
        finishReason: "tool-calls",
        usage: {
          inputTokens: 100,
          outputTokens: 20,
          cachedInputTokens: 0,
          reasoningTokens: 0,
          totalTokens: 120,
          source: "provider",
        },
      };
      return;
    }

    yield { type: "text-delta", delta: "Applied multi-file patch to a.txt and b.txt." };
    yield {
      type: "step-finish",
      finishReason: "stop",
      usage: {
        inputTokens: 120,
        outputTokens: 12,
        cachedInputTokens: 0,
        reasoningTokens: 0,
        totalTokens: 132,
        source: "provider",
      },
    };
  }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Workstream 3: coding intelligence, git, checkpoints & background processes", () => {
  test("fork preserves compacted context without leaking later turns into a partial fork", () => {
    const workspace = createTempDir("alhacker-fork-context-");
    const runtime = new HarnessRuntime({ dbPath: ":memory:" });
    try {
      const session = runtime.createSession({ workspaceRoot: workspace });
      runtime.db.appendMessage(session.id, { role: "user", content: "original objective" });
      runtime.db.appendMessage(session.id, { role: "assistant", content: "important decision" });
      runtime.db.appendMessage(session.id, { role: "user", content: "later task" });
      runtime.db.saveContextSummary(session.id, 1, 2, "summary of objective and decision");
      const complete = runtime.forkSession(session.id);
      expect(runtime.db.getAllMessages(complete.id)).toHaveLength(3);
      expect(runtime.db.listContextSummaries(complete.id).map((s) => s.summaryText)).toEqual([
        "summary of objective and decision",
      ]);
      expect(runtime.db.getActiveMessages(complete.id).map((m) => m.message.content)).toEqual([
        "later task",
      ]);
      const partial = runtime.forkSession(session.id, { upToSeq: 1 });
      expect(runtime.db.listContextSummaries(partial.id)).toHaveLength(0);
      expect(runtime.db.getActiveMessages(partial.id).map((m) => m.message.content)).toEqual([
        "original objective",
      ]);
    } finally {
      runtime.close();
    }
  });
  test("apply_patch rejects binary/null content and emits structured rollback report on write failure", async () => {
    const workspace = createTempDir("alhacker-ws3-patch-");
    const dataDir = createTempDir("alhacker-ws3-patch-data-");
    const runtime = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(dataDir, "config.json"),
      artifactDir: join(dataDir, "artifacts"),
      credentials: new LocalCredentialStore({ filePath: join(dataDir, "credentials.json") }),
      config: makeDefaultConfig(),
    });

    try {
      const session = runtime.createSession({
        workspaceRoot: workspace,
        profile: "coding",
        mode: "build",
      });

      const binaryRes = await runtime.executor.execute({
        sessionId: session.id,
        runId: "run_patch_1",
        toolCallId: "tc_bin",
        toolName: "apply_patch",
        rawArgs: {
          operations: [{ path: "bin.dat", action: "create", content: "abc\0def" }],
        },
        profile: "coding",
        mode: "build",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 5000,
        knownSecrets: [],
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(binaryRes.ok).toBe(false);
      expect(binaryRes.errorMessage).toContain("binary");

      // Trigger Stage 2 failure cleanly: op 0 creates a regular file "conflict_dir",
      // op 1 attempts to create "conflict_dir/child.txt" (passes Stage 1 existsSync, fails Stage 2 mkdirSync).
      const rollbackRes = await runtime.executor.execute({
        sessionId: session.id,
        runId: "run_patch_2",
        toolCallId: "tc_rb",
        toolName: "apply_patch",
        rawArgs: {
          operations: [
            { path: "conflict_dir", action: "create", content: "file-content" },
            { path: "conflict_dir/child.txt", action: "create", content: "nested" },
          ],
        },
        profile: "coding",
        mode: "build",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 5000,
        knownSecrets: [],
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(rollbackRes.ok).toBe(false);
      expect(rollbackRes.errorMessage).toContain("Rollback summary: restored [conflict_dir]");
      expect(existsSync(join(workspace, "conflict_dir"))).toBe(false);
    } finally {
      runtime.close();
    }
  });

  test("LSP tools talk JSON-RPC 2.0 over stdio and fall back transparently when unavailable", async () => {
    const workspace = createTempDir("alhacker-ws3-lsp-");
    const dataDir = createTempDir("alhacker-ws3-lsp-data-");
    writeFileSync(
      join(workspace, "app.ts"),
      "export function greet(name: string) {\n  return name;\n}\n",
      "utf8",
    );

    const mockLspScript = join(workspace, "mock-lsp.ts");
    writeFileSync(
      mockLspScript,
      `
let buf = Buffer.alloc(0);
function send(msg) {
  const json = JSON.stringify(msg);
  const body = Buffer.from(json, "utf8");
  process.stdout.write("Content-Length: " + body.byteLength + "\\r\\n\\r\\n");
  process.stdout.write(body);
}
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (true) {
    const idx = buf.indexOf("\\r\\n\\r\\n");
    if (idx === -1) break;
    const header = buf.subarray(0, idx).toString("ascii");
    const m = header.match(/Content-Length:\\s*(\\d+)/i);
    if (!m) break;
    const len = Number(m[1]);
    const total = idx + 4 + len;
    if (buf.byteLength < total) break;
    const body = buf.subarray(idx + 4, total).toString("utf8");
    buf = buf.subarray(total);
    const req = JSON.parse(body);
    if (req.method === "initialize") {
      send({ jsonrpc: "2.0", id: req.id, result: { capabilities: {} } });
    } else if (req.method === "textDocument/didOpen") {
      send({
        jsonrpc: "2.0",
        method: "textDocument/publishDiagnostics",
        params: {
          uri: req.params.textDocument.uri,
          diagnostics: [{ range: { start: { line: 0, character: 16 }, end: { line: 0, character: 21 } }, severity: 2, message: "Mock warning on greet", source: "mock-ts" }],
        },
      });
    } else if (req.method === "textDocument/definition") {
      send({ jsonrpc: "2.0", id: req.id, result: { uri: req.params.textDocument.uri, range: { start: { line: 0, character: 16 }, end: { line: 0, character: 21 } } } });
    } else if (req.method === "textDocument/references") {
      send({ jsonrpc: "2.0", id: req.id, result: [{ uri: req.params.textDocument.uri, range: { start: { line: 0, character: 16 }, end: { line: 0, character: 21 } } }] });
    } else if (req.method === "textDocument/documentSymbol") {
      send({ jsonrpc: "2.0", id: req.id, result: [{ name: "greet", kind: 12, location: { uri: req.params.textDocument.uri, range: { start: { line: 0, character: 0 }, end: { line: 2, character: 1 } } } }] });
    } else if (req.method === "textDocument/hover") {
      send({ jsonrpc: "2.0", id: req.id, result: { contents: { kind: "markdown", value: "function greet(name: string): string" } } });
    } else if (req.method === "textDocument/rename") {
      send({ jsonrpc: "2.0", id: req.id, result: { changes: { [req.params.textDocument.uri]: [{ range: { start: { line: 0, character: 16 }, end: { line: 0, character: 21 } }, newText: req.params.newName }] } } });
    } else if (req.method === "shutdown") {
      send({ jsonrpc: "2.0", id: req.id, result: null });
    }
  }
});
`,
      "utf8",
    );
    const binDir = join(workspace, "node_modules", ".bin");
    mkdirSync(binDir, { recursive: true });
    const shimPath = join(binDir, "typescript-language-server");
    writeFileSync(
      shimPath,
      `#!/usr/bin/env sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(mockLspScript)}\n`,
      "utf8",
    );
    chmodSync(shimPath, 0o755);

    const runtime = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(dataDir, "config.json"),
      artifactDir: join(dataDir, "artifacts"),
      credentials: new LocalCredentialStore({ filePath: join(dataDir, "credentials.json") }),
      config: makeDefaultConfig(),
    });

    try {
      const session = runtime.createSession({
        workspaceRoot: workspace,
        profile: "coding",
        mode: "build",
      });
      const ctxBase = {
        sessionId: session.id,
        runId: "run_lsp",
        profile: "coding" as const,
        mode: "build" as const,
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 12_000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
      };

      const defRes = await runtime.executor.execute({
        ...ctxBase,
        toolCallId: "tc_def",
        toolName: "lsp_definition",
        rawArgs: { path: "app.ts", line: 1, character: 17 },
      });
      expect(defRes.ok).toBe(true);
      expect(defRes.result?.summary).toContain("(lsp)");
      expect(defRes.result?.outputText).toContain("app.ts");

      const diagRes = await runtime.executor.execute({
        ...ctxBase,
        toolCallId: "tc_diag",
        toolName: "lsp_diagnostics",
        rawArgs: { path: "app.ts" },
      });
      expect(diagRes.ok).toBe(true);
      expect(diagRes.result?.outputText).toContain("Mock warning on greet");

      const symRes = await runtime.executor.execute({
        ...ctxBase,
        toolCallId: "tc_sym",
        toolName: "lsp_symbols",
        rawArgs: { path: "app.ts" },
      });
      expect(symRes.ok).toBe(true);
      expect(symRes.result?.outputText).toContain("greet");

      const hoverRes = await runtime.executor.execute({
        ...ctxBase,
        toolCallId: "tc_hover",
        toolName: "lsp_hover",
        rawArgs: { path: "app.ts", line: 1, character: 17 },
      });
      expect(hoverRes.ok).toBe(true);
      expect(hoverRes.result?.outputText).toContain("function greet");

      const renameRes = await runtime.executor.execute({
        ...ctxBase,
        toolCallId: "tc_ren",
        toolName: "lsp_rename",
        rawArgs: { path: "app.ts", line: 1, character: 17, newName: "welcome" },
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(renameRes.ok).toBe(true);
      expect(renameRes.result?.outputText).toContain('"source": "lsp"');
      expect(renameRes.result?.outputText).toContain('"count": 1');

      // Fallback mode (Python with unavailable server -> honest fallback source)
      writeFileSync(join(workspace, "util.py"), "def helper():\n    return 1\n", "utf8");
      const fallbackRes = await runtime.lsp.definition(join(workspace, "util.py"), workspace, 1, 5);
      expect(fallbackRes.source).toBe("search-fallback");
    } finally {
      runtime.close();
    }
  });

  test("git_log, git_branch, git_commit, and git_worktree enforce permissions and perform clean git operations", async () => {
    const workspace = createTempDir("alhacker-ws3-git-");
    const dataDir = createTempDir("alhacker-ws3-git-data-");
    spawnSync("git", ["init"], { cwd: workspace });
    spawnSync("git", ["config", "user.email", "test@alhacker.local"], { cwd: workspace });
    spawnSync("git", ["config", "user.name", "ALHACKER Test"], { cwd: workspace });
    writeFileSync(join(workspace, "README.md"), "# Init\n", "utf8");
    spawnSync("git", ["add", "README.md"], { cwd: workspace });
    spawnSync("git", ["commit", "-m", "initial commit"], { cwd: workspace });

    const runtime = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(dataDir, "config.json"),
      artifactDir: join(dataDir, "artifacts"),
      credentials: new LocalCredentialStore({ filePath: join(dataDir, "credentials.json") }),
      config: makeDefaultConfig(),
    });

    try {
      const planSession = runtime.createSession({
        workspaceRoot: workspace,
        profile: "coding",
        mode: "plan",
      });
      const logPlanRes = await runtime.executor.execute({
        sessionId: planSession.id,
        runId: "run_git_1",
        toolCallId: "tc_log",
        toolName: "git_log",
        rawArgs: { limit: 5 },
        profile: "coding",
        mode: "plan",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
      });
      expect(logPlanRes.ok).toBe(true);
      expect(logPlanRes.result?.outputText).toContain("initial commit");

      const deniedBranchRes = await runtime.executor.execute({
        sessionId: planSession.id,
        runId: "run_git_2",
        toolCallId: "tc_br_deny",
        toolName: "git_branch",
        rawArgs: { action: "create", name: "feat/x" },
        profile: "coding",
        mode: "plan",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
      });
      expect(deniedBranchRes.status).toBe("denied");

      const buildSession = runtime.createSession({
        workspaceRoot: workspace,
        profile: "coding",
        mode: "build",
      });
      const createBranchRes = await runtime.executor.execute({
        sessionId: buildSession.id,
        runId: "run_git_3",
        toolCallId: "tc_br_ok",
        toolName: "git_branch",
        rawArgs: { action: "create", name: "feat/ws3" },
        profile: "coding",
        mode: "build",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(createBranchRes.ok).toBe(true);

      writeFileSync(join(workspace, "feature.txt"), "ws3\n", "utf8");
      const commitRes = await runtime.executor.execute({
        sessionId: buildSession.id,
        runId: "run_git_4",
        toolCallId: "tc_commit",
        toolName: "git_commit",
        rawArgs: { message: "feat: add feature file", files: ["feature.txt"] },
        profile: "coding",
        mode: "build",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
        approvalHandler: async (record) => {
          expect(record.canApproveSession).toBe(false);
          return { decision: "allow_once" };
        },
      });
      expect(commitRes.ok).toBe(true);

      const wtAddRes = await runtime.executor.execute({
        sessionId: buildSession.id,
        runId: "run_git_5",
        toolCallId: "tc_wt_add",
        toolName: "git_worktree",
        rawArgs: {
          action: "add",
          worktreePath: ".wt-side",
          branch: "feat/side",
          createBranch: true,
        },
        profile: "coding",
        mode: "build",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(wtAddRes.ok).toBe(true);
      expect(existsSync(join(workspace, ".wt-side", "README.md"))).toBe(true);

      const wtRmRes = await runtime.executor.execute({
        sessionId: buildSession.id,
        runId: "run_git_6",
        toolCallId: "tc_wt_rm",
        toolName: "git_worktree",
        rawArgs: { action: "remove", worktreePath: ".wt-side" },
        profile: "coding",
        mode: "build",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(wtRmRes.ok).toBe(true);
    } finally {
      runtime.close();
    }
  });

  test("turn checkpoints detect external modifications, revert safely (/undo), and fork sessions (/fork)", async () => {
    const workspace = createTempDir("alhacker-ws3-cp-");
    const dataDir = createTempDir("alhacker-ws3-cp-data-");
    writeFileSync(join(workspace, "a.txt"), "before-a\n", "utf8");

    const runtime = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(dataDir, "config.json"),
      artifactDir: join(dataDir, "artifacts"),
      credentials: new LocalCredentialStore({ filePath: join(dataDir, "credentials.json") }),
      config: makeDefaultConfig(),
      providers: [new ScriptedPatchProvider()],
    });

    try {
      const session = runtime.createSession({
        workspaceRoot: workspace,
        profile: "coding",
        mode: "build",
        providerId: "mock",
        modelId: "mock-coder",
      });

      const run = await runtime.submitTask({
        sessionId: session.id,
        prompt: "Patch a.txt and create b.txt",
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(run.outcome).toBe("completed");
      expect(readFileSync(join(workspace, "a.txt"), "utf8")).toBe("after-a\n");
      expect(readFileSync(join(workspace, "b.txt"), "utf8")).toBe("created-b\n");

      const cps = runtime.listCheckpoints(session.id);
      expect(cps.length).toBe(1);

      // Fork session before undo and verify message history is preserved.
      const forked = runtime.forkSession(session.id, { title: "experiment branch" });
      expect(forked.id).not.toBe(session.id);
      expect(runtime.db.getActiveMessages(forked.id).length).toBe(
        runtime.db.getActiveMessages(session.id).length,
      );

      // Simulate external edit on a.txt -> conflict detection refuses overwrite unless force=true.
      writeFileSync(join(workspace, "a.txt"), "external-human-edit\n", "utf8");
      const preview = runtime.previewUndo(session.id);
      expect(preview.hasConflicts).toBe(true);
      expect(() => runtime.undoTurn(session.id)).toThrow("external changes");

      // Restore post-turn state -> clean undo restores before-a and removes created b.txt.
      writeFileSync(join(workspace, "a.txt"), "after-a\n", "utf8");
      const reverted = runtime.undoTurn(session.id);
      expect(reverted.restoredFiles).toEqual(["a.txt"]);
      expect(reverted.deletedFiles).toEqual(["b.txt"]);
      expect(readFileSync(join(workspace, "a.txt"), "utf8")).toBe("before-a\n");
      expect(existsSync(join(workspace, "b.txt"))).toBe(false);
      expect(runtime.listCheckpoints(session.id).length).toBe(0);
    } finally {
      runtime.close();
    }
  });

  test("background process manager starts, streams logs, lists, and stops process groups cleanly", async () => {
    const workspace = createTempDir("alhacker-ws3-bg-");
    const dataDir = createTempDir("alhacker-ws3-bg-data-");
    const runtime = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(dataDir, "config.json"),
      artifactDir: join(dataDir, "artifacts"),
      credentials: new LocalCredentialStore({ filePath: join(dataDir, "credentials.json") }),
      config: makeDefaultConfig(),
    });

    try {
      const session = runtime.createSession({
        workspaceRoot: workspace,
        profile: "coding",
        mode: "build",
      });
      const started = await runtime.executor.execute({
        sessionId: session.id,
        runId: "run_bg_1",
        toolCallId: "tc_bg_start",
        toolName: "bg_start",
        rawArgs: {
          command: `${JSON.stringify(process.execPath)} -e "console.log('BG_READY'); setInterval(() => {}, 1000)"`,
        },
        profile: "coding",
        mode: "build",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(started.ok).toBe(true);
      const procId = String(started.result?.metadata?.processId ?? "");
      expect(procId).toStartWith("bg_");

      await new Promise((r) => setTimeout(r, 200));

      const logs = await runtime.executor.execute({
        sessionId: session.id,
        runId: "run_bg_2",
        toolCallId: "tc_bg_logs",
        toolName: "bg_logs",
        rawArgs: { id: procId, tailLines: 20 },
        profile: "coding",
        mode: "build",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
      });
      expect(logs.ok).toBe(true);
      expect(logs.result?.outputText).toContain("BG_READY");

      const listRes = await runtime.executor.execute({
        sessionId: session.id,
        runId: "run_bg_3",
        toolCallId: "tc_bg_list",
        toolName: "bg_list",
        rawArgs: { sessionOnly: true },
        profile: "coding",
        mode: "build",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
      });
      expect(listRes.ok).toBe(true);
      expect(listRes.result?.outputText).toContain("running");

      const stopRes = await runtime.executor.execute({
        sessionId: session.id,
        runId: "run_bg_4",
        toolCallId: "tc_bg_stop",
        toolName: "bg_stop",
        rawArgs: { id: procId },
        profile: "coding",
        mode: "build",
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        maxOutputChars: 8000,
        defaultTimeoutMs: 10_000,
        knownSecrets: [],
        approvalHandler: async () => ({ decision: "allow_once" }),
      });
      expect(stopRes.ok).toBe(true);
      expect(stopRes.result?.summary).toContain("killed");
    } finally {
      runtime.close();
    }
  });
});
