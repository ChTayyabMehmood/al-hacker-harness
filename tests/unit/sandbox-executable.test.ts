import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSandboxedArgv } from "../../src/infrastructure/platform/sandbox.ts";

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
