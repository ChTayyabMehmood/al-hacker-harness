# ALHACKER HARNESS

ALHACKER is a local-first terminal coding agent built with Bun, strict TypeScript, OpenTUI, React and SQLite. It uses its own native execution loop and a configured model provider. The coding-only reset is in progress; see [status and evidence](docs/STATUS.md) before relying on it for important work.

From the repository, install the locked dependencies with `bun install --frozen-lockfile`, then start the interactive terminal with `bun run dev`. A TTY is required. Use `/connect` to configure a provider, `/models` to choose a model, and `/help` for terminal controls. Shift+Tab changes between read-only Plan and authorized Build mode. A headless invocation is available with `bun run dev -- run "Inspect this repository" --mode plan --json`.

The native runtime includes repository tools, an approval gate, coding subprocesses, Git and LSP tools, progressive discovery, skills, scoped `AGENTS.md`, SQLite sessions, context compaction, and bounded native subagents. MCP clients are optional. OpenCode, Studio and a daemon are not required for the terminal. Old implementations are available on the local `archive/pre-coding-reset-2026-12-09` branch. To continue a historical managed-service session locally, use `bun run dev -- sessions fork <sessionId>` and resume the new session; the original stays intact.

Run `bun run format:check`, `bun run lint`, `bun run typecheck`, `bun test`, `bun run build`, and `bun run doctor` for local checks. Headless runs do not automatically approve operations that require approval. Path checks and application permissions are not a complete OS sandbox; see [security](docs/SECURITY.md). Live model results are reported separately from deterministic tests.
