const OPTIONAL_OPENTUI_EXTERNALS = [
  "@opentui/core-darwin-x64",
  "@opentui/core-darwin-arm64",
  "@opentui/core-linux-x64-musl",
  "@opentui/core-linux-arm64-musl",
  "@opentui/core-linux-arm64",
  "@opentui/core-win32-x64",
  "@opentui/core-win32-arm64",
];

const compileExe = process.argv.includes("--compile");

const args = [
  process.execPath,
  "build",
  "src/cli/index.ts",
  ...(compileExe
    ? ["--compile", "--outfile", "dist/alhacker"]
    : ["--outdir", "dist", "--target", "bun"]),
];

for (const ext of OPTIONAL_OPENTUI_EXTERNALS) {
  if (
    (process.platform === "linux" && process.arch === "x64" && ext === "@opentui/core-linux-x64") ||
    false
  ) {
    continue;
  }
  args.push("--external", ext);
}

// Keep current platform package bundled if installed; externalize only non-host optional targets.
const proc = Bun.spawnSync(args, { stdout: "inherit", stderr: "inherit" });
process.exit(proc.exitCode ?? 1);
