import { accessSync, constants, existsSync, mkdirSync } from "node:fs";
import { loadConfig } from "../../config/schema.ts";
import { HarnessRuntime } from "../../core/runtime.ts";
import { getDefaultDataDir } from "../../infrastructure/credentials/store.ts";
import { detectSandboxCapability } from "../../infrastructure/platform/sandbox.ts";
import { HARNESS_CLI_NAME, HARNESS_VERSION } from "../../shared/version.ts";

function checkBinary(name: string): { available: boolean; path?: string } {
  const path = Bun.which(name);
  return path ? { available: true, path } : { available: false };
}

function checkDataDirWritable(dataDir: string): { writable: boolean; reason?: string } {
  try {
    if (!existsSync(dataDir)) {
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    }
    accessSync(dataDir, constants.W_OK);
    return { writable: true };
  } catch (err) {
    return { writable: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

export async function runDoctorCommand(options: { json?: boolean }): Promise<number> {
  const dataDir = getDefaultDataDir();
  const dirCheck = checkDataDirWritable(dataDir);
  const runtime = new HarnessRuntime({
    dbPath: dirCheck.writable ? undefined : ":memory:",
    config: loadConfig(),
    skipReconcile: true,
  });
  try {
    const diagnostics = runtime.getDiagnostics();
    const report = {
      name: HARNESS_CLI_NAME,
      version: HARNESS_VERSION,
      runtime: `bun ${Bun.version}`,
      platform: `${process.platform}-${process.arch}`,
      ripgrep: checkBinary("rg"),
      git: checkBinary("git"),
      sandbox: detectSandboxCapability(),
      tty: Boolean(process.stdin.isTTY && process.stdout.isTTY),
      dataDirWritable: dirCheck.writable,
      dataDirError: dirCheck.reason,
      ...diagnostics,
      supportedProviders: runtime.listProviderCatalog(),
    };

    if (options.json) {
      process.stdout.write(`${JSON.stringify(report)}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    }
    return 0;
  } finally {
    runtime.close();
  }
}
