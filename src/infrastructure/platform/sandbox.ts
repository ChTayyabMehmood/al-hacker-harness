import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, relative, sep } from "node:path";
import { HarnessError } from "../../shared/errors.ts";

export interface SandboxCapability {
  available: boolean;
  mode: "bwrap" | "none";
  binaryPath?: string;
  reason?: string;
}

let cachedCapability: SandboxCapability | undefined;

/**
 * Probes Linux bubblewrap (`bwrap`) availability once per process.
 * Never assumes user namespaces work inside restricted containers without testing.
 */
export function detectSandboxCapability(forceRefresh = false): SandboxCapability {
  if (cachedCapability && !forceRefresh) {
    return cachedCapability;
  }

  if (process.platform !== "linux") {
    cachedCapability = {
      available: false,
      mode: "none",
      reason: `bubblewrap OS sandbox is Linux-only (current: ${process.platform})`,
    };
    return cachedCapability;
  }

  const binaryPath = Bun.which("bwrap") ?? undefined;
  if (!binaryPath) {
    cachedCapability = {
      available: false,
      mode: "none",
      reason: "bubblewrap (bwrap) binary not found on PATH",
    };
    return cachedCapability;
  }

  const probe = spawnSync(binaryPath, ["--ro-bind", "/", "/", "--unshare-pid", "--", "true"], {
    encoding: "utf8",
    timeout: 3000,
  });
  if (probe.status === 0) {
    cachedCapability = {
      available: true,
      mode: "bwrap",
      binaryPath,
    };
  } else {
    const errText = (probe.stderr || probe.error?.message || "user namespaces unavailable").trim();
    cachedCapability = {
      available: false,
      mode: "none",
      binaryPath,
      reason: errText.split(/\r?\n/)[0] || "bwrap probe failed",
    };
  }
  return cachedCapability;
}

export function buildSandboxedArgv(
  argv: string[],
  options: {
    workspaceRoot: string;
    mode?: "auto" | "bwrap" | "none";
    allowNetwork?: boolean;
    capabilityOverride?: SandboxCapability;
  },
): { argv: string[]; sandboxed: boolean } {
  const mode = options.mode ?? "auto";
  if (mode === "none") {
    return { argv, sandboxed: false };
  }

  const cap = options.capabilityOverride ?? detectSandboxCapability();
  if (!cap.available || !cap.binaryPath) {
    if (mode === "bwrap") {
      throw new HarnessError(
        "PERMISSION_DENIED",
        `Strict OS sandbox mode "bwrap" requested, but bubblewrap is unavailable: ${cap.reason ?? "unknown error"}`,
      );
    }
    return { argv, sandboxed: false };
  }

  const bwrapArgs: string[] = [cap.binaryPath, "--die-with-parent", "--unshare-pid"];
  if (options.allowNetwork === false) {
    bwrapArgs.push("--unshare-net");
  }

  const roPaths = ["/usr", "/bin", "/lib", "/lib64", "/etc/ssl", "/etc/resolv.conf"];
  for (const p of roPaths) {
    if (existsSync(p)) {
      bwrapArgs.push("--ro-bind", p, p);
    }
  }

  bwrapArgs.push(
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
    "--bind",
    options.workspaceRoot,
    options.workspaceRoot,
  );

  const isWithin = (root: string, path: string) => {
    const rel = relative(root, path);
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  };

  // Shell commands need the runtime's Bun executable even when it is installed
  // under the user's home. Mount only that executable, not its parent directory.
  if (argv[0] && basename(argv[0]) === "sh" && argv[1] === "-c") {
    const bunPath = Bun.which("bun");
    if (bunPath && isAbsolute(bunPath) && existsSync(bunPath)) {
      const executable = realpathSync(bunPath);
      if (
        !roPaths.some((root) => isWithin(root, bunPath)) &&
        !isWithin(options.workspaceRoot, bunPath) &&
        statSync(executable).isFile()
      ) {
        accessSync(executable, constants.X_OK);
        bwrapArgs.push("--ro-bind", executable, bunPath);
      }
    }
  }

  // The approved executable may live outside the standard system mounts (for
  // example ~/.bun/bin/bun). Expose that file alone, never its parent directory.
  const command = argv[0];
  if (command && isAbsolute(command) && existsSync(command)) {
    const executable = realpathSync(command);
    if (
      !roPaths.some((root) => isWithin(root, executable)) &&
      !isWithin(options.workspaceRoot, executable)
    ) {
      if (statSync(executable).isFile()) {
        accessSync(executable, constants.X_OK);
        bwrapArgs.push("--ro-bind", executable, executable);
        argv = [executable, ...argv.slice(1)];
      }
    }
  }

  bwrapArgs.push("--chdir", options.workspaceRoot, "--", ...argv);

  return { argv: bwrapArgs, sandboxed: true };
}
