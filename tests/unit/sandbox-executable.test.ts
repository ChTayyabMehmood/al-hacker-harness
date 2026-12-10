import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildSandboxedArgv,
  detectSandboxCapability,
} from "../../src/infrastructure/platform/sandbox.ts";
import { runSubprocess } from "../../src/infrastructure/process/runner.ts";

test("sandbox mounts only the resolved approved executable after tmpfs, without exposing its directory", () => {
  const root = mkdtempSync(join(tmpdir(), "sandbox-executable-"));
  try {
    const binary = join(root, "tool");
    const alias = join(root, "alias");
    writeFileSync(binary, "#!/bin/sh\nexit 0\n");
    chmodSync(binary, 0o755);
    symlinkSync(binary, alias);
    const args = buildSandboxedArgv([alias, "arg"], {
      workspaceRoot: "/workspace",
      capabilityOverride: { available: true, mode: "bwrap", binaryPath: "/usr/bin/bwrap" },
    }).argv;
    const resolved = realpathSync(binary);
    const mount = args.lastIndexOf("--ro-bind");
    expect(args.slice(mount, mount + 3)).toEqual(["--ro-bind", resolved, resolved]);
    expect(mount).toBeGreaterThan(args.indexOf("--tmpfs"));
    expect(args.slice(-2)).toEqual([resolved, "arg"]);
    expect(args).not.toContain(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("sandboxed shell can reach the harness Bun executable without exposing its parent", () => {
  const executable = Bun.which("bun");
  expect(executable).toBeTruthy();
  if (!executable) return;
  const resolved = realpathSync(executable);
  const args = buildSandboxedArgv(["sh", "-c", "bun --version"], {
    workspaceRoot: "/workspace",
    capabilityOverride: { available: true, mode: "bwrap", binaryPath: "/usr/bin/bwrap" },
  }).argv;
  if (!resolved.startsWith("/usr/") && !resolved.startsWith("/bin/")) {
    const mount = args.lastIndexOf("--ro-bind");
    expect(args.slice(mount, mount + 3)).toEqual(["--ro-bind", resolved, executable]);
  }
});

test.if(detectSandboxCapability().available)(
  "Bun runs inside the actual shell sandbox",
  async () => {
    const workspace = mkdtempSync(join(tmpdir(), "sandbox-bun-"));
    try {
      const result = await runSubprocess({
        argv: ["sh", "-c", "bun --version"],
        cwd: workspace,
        timeoutMs: 10_000,
        signal: new AbortController().signal,
        sandbox: { mode: "bwrap" },
      });
      expect(result.sandboxed).toBe(true);
      expect(result.exitCode).toBe(0);
      expect(result.combinedOutput).toContain(Bun.version);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  },
);
