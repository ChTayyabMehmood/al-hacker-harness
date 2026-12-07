import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessConfigSchema, HarnessRuntime, ScriptedMockProvider } from "../../src/index.ts";
import {
  loadImportedMcpConfigsFromFile,
  parseImportedMcpConfigs,
} from "../../src/core/mcp/importer.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";

describe("OpenCode behavioral parity enhancements", () => {
  const dirs: string[] = [];
  const runtimes: HarnessRuntime[] = [];

  afterEach(() => {
    while (runtimes.length > 0) runtimes.pop()?.close();
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  test("read tool reads directories cleanly with pagination (offset/limit aliases)", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-oc-read-"));
    dirs.push(ws);
    mkdirSync(join(ws, "src"), { recursive: true });
    writeFileSync(join(ws, "a.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(ws, "b.ts"), "export const b = 2;\n", "utf8");
    writeFileSync(join(ws, "c.ts"), "line1\nline2\nline3\nline4\n", "utf8");

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          { toolCallId: "r_dir", toolName: "read", input: { path: ".", offset: 1, limit: 2 } },
        ],
      },
      {
        toolCalls: [
          { toolCallId: "r_file", toolName: "read", input: { path: "c.ts", offset: 2, limit: 2 } },
        ],
      },
      { textChunks: ["Done."], finishReason: "stop" },
    ]);
    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(ws, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(ws, "creds.json"), env: {} }),
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);
    const s = rt.createSession({ workspaceRoot: ws });
    await rt.submitTask({ sessionId: s.id, prompt: "Read dir and file slice" });

    const msgs = rt.db.getActiveMessages(s.id);
    const toolTexts = msgs
      .filter((m) => m.message.role === "tool")
      .map((m) => JSON.stringify(m.message.content))
      .join("\n");
    expect(toolTexts).toContain("a.ts");
    expect(toolTexts).toContain("... (2 more entries)");
    expect(toolTexts).toContain("2: line2");
    expect(toolTexts).toContain("3: line3");
  });

  test("grep tool supports include glob filter cleanly", async () => {
    const ws = mkdtempSync(join(tmpdir(), "alhacker-oc-grep-"));
    dirs.push(ws);
    writeFileSync(join(ws, "keep.ts"), "const FIND_ME_TARGET = true;\n", "utf8");
    writeFileSync(join(ws, "skip.md"), "FIND_ME_TARGET in markdown\n", "utf8");

    const provider = new ScriptedMockProvider([
      {
        toolCalls: [
          {
            toolCallId: "g1",
            toolName: "grep",
            input: { pattern: "FIND_ME_TARGET", include: "*.ts" },
          },
        ],
      },
      { textChunks: ["Filtered."], finishReason: "stop" },
    ]);
    const rt = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(ws, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(ws, "creds.json"), env: {} }),
      providers: [provider],
      config: HarnessConfigSchema.parse({
        provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
      }),
    });
    runtimes.push(rt);
    const s = rt.createSession({ workspaceRoot: ws });
    await rt.submitTask({ sessionId: s.id, prompt: "Grep only .ts" });

    const msgs = rt.db.getActiveMessages(s.id);
    const toolText = JSON.stringify(msgs.filter((m) => m.message.role === "tool"));
    expect(toolText).toContain("keep.ts");
    expect(toolText).not.toContain("skip.md");
  });

  test("parseImportedMcpConfigs imports OpenCode opencode.json local & remote MCP entries with trusted=false default", () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-oc-mcp-"));
    dirs.push(dir);
    const opencodeFile = join(dir, "opencode.json");
    writeFileSync(
      opencodeFile,
      JSON.stringify({
        mcp: {
          localfs: {
            type: "local",
            command: ["npx", "-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
            environment: { NODE_ENV: "production" },
            enabled: true,
          },
          context7: {
            type: "remote",
            url: "https://mcp.context7.com/mcp",
            headers: { "X-Test": "1" },
            oauth: false,
            enabled: true,
          },
        },
      }),
      "utf8",
    );

    const parsed = loadImportedMcpConfigsFromFile(opencodeFile);
    expect(parsed).toHaveLength(2);
    const local = parsed.find((p) => p.name === "localfs");
    expect(local?.format).toBe("opencode");
    expect(local?.config.transport).toBe("stdio");
    expect(local?.config.command).toBe("npx");
    expect(local?.config.args).toEqual(["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]);
    expect(local?.config.env).toEqual({ NODE_ENV: "production" });
    expect(local?.config.trusted).toBe(false);

    const remote = parsed.find((p) => p.name === "context7");
    expect(remote?.format).toBe("opencode");
    expect(remote?.config.transport).toBe("streamable-http");
    expect(remote?.config.url).toBe("https://mcp.context7.com/mcp");
    expect(remote?.config.trusted).toBe(false);

    const claudeParsed = parseImportedMcpConfigs(
      JSON.stringify({
        mcpServers: {
          git: { command: "uvx", args: ["mcp-server-git"], trusted: true },
        },
      }),
    );
    // Even if source says trusted:true, importer enforces untrusted until user opts in explicitly.
    expect(claudeParsed[0]?.config.trusted).toBe(false);
  });
});
