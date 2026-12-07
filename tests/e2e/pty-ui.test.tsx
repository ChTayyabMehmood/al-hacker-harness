import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import {
  HarnessConfigSchema,
  HarnessRuntime,
  sanitizeTerminalText,
  ScriptedMockProvider,
} from "../../src/index.ts";
import { LocalCredentialStore } from "../../src/infrastructure/credentials/store.ts";
import { AppShell } from "../../src/tui/app.tsx";
import { MarkdownText } from "../../src/tui/components/MarkdownText.tsx";
import { resolveSemanticTheme } from "../../src/tui/theme/tokens.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function runPtySession(options: {
  cols: number;
  rows: number;
  args?: string[];
  env?: Record<string, string>;
  resizeSteps?: Array<{ cols: number; rows: number }>;
}): { exitCode: number; output: string } {
  const repoRoot = resolve(import.meta.dir, "../..");
  const dataDir = mkdtempSync(join(tmpdir(), "alhacker-pty-data-"));
  tempDirs.push(dataDir);

  const script = `
import fcntl, os, pty, select, signal, struct, termios, time, sys, json

cols = int(sys.argv[1])
rows = int(sys.argv[2])
cli_args = json.loads(sys.argv[3])
resize_steps = json.loads(sys.argv[4])

master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

pid = os.fork()
if pid == 0:
    os.setsid()
    os.dup2(slave, 0)
    os.dup2(slave, 1)
    os.dup2(slave, 2)
    os.close(master)
    os.close(slave)
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)
    os.execvp("bun", ["bun", "run", "src/cli/index.ts"] + cli_args)

os.close(slave)
output = bytearray()

def read_for(secs):
    deadline = time.time() + secs
    while time.time() < deadline:
        r, _, _ = select.select([master], [], [], 0.05)
        if master in r:
            try:
                chunk = os.read(master, 65536)
                if not chunk:
                    break
                output.extend(chunk)
            except OSError:
                break

read_for(0.2)
start_wait = time.time()
while b"ALHACKER" not in output and time.time() - start_wait < 4.0:
    read_for(0.1)
read_for(0.25)

for step in resize_steps:
    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", step["rows"], step["cols"], 0, 0))
    os.kill(pid, signal.SIGWINCH)
    read_for(0.15)

os.write(master, b"/help\\r")
read_for(0.35)
os.write(master, b"\\x1b")
read_for(0.15)
os.write(master, b"/connect\\r")
read_for(0.35)
os.write(master, b"\\x1b")
read_for(0.15)
os.write(master, b"\\x03")

status = 0
for _ in range(40):
    wpid, st = os.waitpid(pid, os.WNOHANG)
    if wpid != 0:
        status = os.waitstatus_to_exitcode(st)
        break
    read_for(0.05)
else:
    os.kill(pid, signal.SIGKILL)
    _, st = os.waitpid(pid, 0)
    status = 124

read_for(0.1)
os.close(master)
sys.stdout.buffer.write(json.dumps({"exitCode": status, "output": output.decode("utf-8", "replace")}).encode("utf-8"))
`;

  const proc = Bun.spawnSync(
    [
      "python3",
      "-c",
      script,
      String(options.cols),
      String(options.rows),
      JSON.stringify(options.args ?? []),
      JSON.stringify(options.resizeSteps ?? []),
    ],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        PATH: `${process.env.HOME ?? ""}/.bun/bin:${process.env.PATH ?? ""}`,
        TERM: "xterm-256color",
        ALHACKER_DATA_DIR: dataDir,
        ...(options.env ?? {}),
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );

  if (proc.exitCode !== 0) {
    throw new Error(`PTY runner failed (${proc.exitCode}): ${proc.stderr.toString("utf8")}`);
  }
  return JSON.parse(proc.stdout.toString("utf8")) as { exitCode: number; output: string };
}

describe("Milestone 6 & 7: Real PTY UI, Resize, Accessibility & Markdown", () => {
  test("renders TUI in real Linux PTY at 80x24, resizes cleanly across 60x20/100x30/120x40/160x50, handles /help /connect Esc Ctrl+C", () => {
    const res = runPtySession({
      cols: 80,
      rows: 24,
      resizeSteps: [
        { cols: 60, rows: 20 },
        { cols: 100, rows: 30 },
        { cols: 120, rows: 40 },
        { cols: 160, rows: 50 },
      ],
    });
    expect(res.exitCode).toBe(0);
    expect(res.output).not.toContain("Encountered two children with the same key");
    expect(res.output).not.toContain("console-overlay");
    const plain = sanitizeTerminalText(res.output);
    expect(plain).toContain("ALHACKER");
    expect(plain).toContain("/help");
    expect(plain).toContain("/connect");
  });

  test("renders cleanly at narrow 40x15 and under NO_COLOR=1 + --no-unicode + --reduced-motion", () => {
    const res = runPtySession({
      cols: 40,
      rows: 15,
      args: ["--no-unicode", "--reduced-motion"],
      env: { NO_COLOR: "1" },
    });
    expect(res.exitCode).toBe(0);
    // Clean alternate-screen restoration & cursor restore on exit
    expect(res.output).toContain("\x1b[?1049l");
    // NO_COLOR suppresses Ink & Ember RGB palette tokens (e.g. Ember #EB6B2C -> 38;2;235;107;44)
    expect(res.output).not.toContain("38;2;235;107;44");
    const plain = sanitizeTerminalText(res.output);
    expect(plain).toContain("ALHACKER");
    expect(plain).toContain("* ALHACKER");
    expect(plain).toContain("> ");
  });

  test("MarkdownText renders headings, lists, inline code, and fenced code blocks cleanly", async () => {
    const theme = resolveSemanticTheme({ colorMode: "truecolor" });
    const sample = [
      "# Heading One",
      "- Item with `inlineCode` and **bold**",
      "```ts",
      "const x = 42;",
      "```",
    ].join("\n");

    const setup = await testRender(<MarkdownText text={sample} theme={theme} />, {
      width: 60,
      height: 20,
    });
    await act(async () => {
      await setup.renderOnce();
    });
    const frame = setup.captureCharFrame();
    expect(frame).toContain("Heading One");
    expect(frame).toContain("• Item with inlineCode and bold");
    expect(frame).toContain("ts");
    expect(frame).toContain("const x = 42;");
  });

  test("AppShell renders cleanly across extreme 40x15 and 160x50 viewports without crashing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alhacker-viewport-"));
    tempDirs.push(dir);
    const runtime = new HarnessRuntime({
      dbPath: ":memory:",
      configPath: join(dir, "config.jsonc"),
      credentials: new LocalCredentialStore({ filePath: join(dir, "creds.json"), env: {} }),
      providers: [new ScriptedMockProvider([{ textChunks: ["ok"] }])],
    });
    const session = runtime.createSession({
      workspaceRoot: dir,
      profile: "coding",
      mode: "plan",
      providerId: "mock",
      modelId: "mock-model-v1",
    });

    for (const [w, h] of [
      [40, 15],
      [160, 50],
    ] as const) {
      const setup = await testRender(
        <AppShell runtime={runtime} initialSessionId={session.id} workspaceRoot={dir} />,
        { width: w, height: h },
      );
      await act(async () => {
        await setup.renderOnce();
      });
      const frame = setup.captureCharFrame();
      expect(frame).toContain("ALHACKER");
    }
    runtime.close();
  });

  test("Problem B regression: MarkdownText with adjacent inline code/bold/tables/quotes emits zero React duplicate-key errors", async () => {
    const errorSpy = spyOn(console, "error");
    try {
      const theme = resolveSemanticTheme({ colorMode: "truecolor" });
      const sample = [
        "`leadingCode` on line 1",
        "",
        "`line3Start` **bold** `adjacent`**tight** *italic* [link](https://example.com)",
        "",
        "> quoted `snippet` line",
        "",
        "| Name | Value |",
        "| --- | --- |",
        "| `foo` | **bar** |",
      ].join("\n");

      const setup = await testRender(
        <MarkdownText idPrefix="p0_turn" text={sample} theme={theme} />,
        { width: 80, height: 24 },
      );
      await act(async () => {
        await setup.renderOnce();
      });

      const frame = setup.captureCharFrame();
      expect(frame).toContain("leadingCode on line 1");
      expect(frame).toContain("line3Start bold adjacenttight italic");
      expect(frame).toContain("quoted snippet line");
      expect(frame).toContain("foo");
      const dupWarnings = errorSpy.mock.calls.filter((args) =>
        args.join(" ").includes("Encountered two children with the same key"),
      );
      expect(dupWarnings).toHaveLength(0);
      setup.renderer.destroy();
    } finally {
      errorSpy.mockRestore();
    }
  });

  test("Problem C regression: typing into prompt while streaming fragmented Markdown preserves exact keystrokes with zero duplicate-key warnings", async () => {
    const errorSpy = spyOn(console, "error");
    const dir = mkdtempSync(join(tmpdir(), "alhacker-stream-type-"));
    tempDirs.push(dir);

    try {
      const provider = new ScriptedMockProvider([
        {
          textChunks: [
            "`first` ",
            "line\n\n`line_3` ",
            "and **bold**",
            "`tight` ",
            "streaming ",
            "response text.",
          ],
          finishReason: "stop",
        },
      ]);
      const runtime = new HarnessRuntime({
        dbPath: ":memory:",
        configPath: join(dir, "config.jsonc"),
        credentials: new LocalCredentialStore({ filePath: join(dir, "creds.json"), env: {} }),
        providers: [provider],
        config: HarnessConfigSchema.parse({
          provider: { defaultProvider: "mock", defaultModel: "mock-model-v1" },
        }),
      });
      const session = runtime.createSession({ workspaceRoot: dir });
      const setup = await testRender(
        <AppShell
          runtime={runtime}
          initialSessionId={session.id}
          workspaceRoot={dir}
          reducedMotion={true}
        />,
        { width: 80, height: 24 },
      );

      await act(async () => {
        await setup.renderOnce();
      });

      const runPromise = runtime.submitTask({
        sessionId: session.id,
        prompt: "stream markdown",
      });

      // Type rapidly while stream updates arrive; uncontrolled textarea must keep exact order cleanly.
      await act(async () => {
        for (const ch of "hello world 123") {
          setup.mockInput.pressKey(ch);
        }
        await new Promise((r) => setTimeout(r, 30));
      });
      await runPromise;
      await act(async () => {
        await setup.renderOnce();
      });

      const frame = setup.captureCharFrame();
      expect(frame).toContain("hello world 123");
      expect(frame).toContain("streaming response text.");
      const dupWarnings = errorSpy.mock.calls.filter((args) =>
        args.join(" ").includes("Encountered two children with the same key"),
      );
      expect(dupWarnings).toHaveLength(0);

      setup.renderer.destroy();
      runtime.close();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
