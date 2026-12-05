# ALHACKER HARNESS — Engineering & Testing Guide

## Prerequisites
- **Bun:** `1.4.5` (installed at `~/.bun/bin/bun`)
- **Ripgrep (`rg`):** `14.1.0` (with safe TypeScript fallback when absent)
- **Git:** for repository tools and diff/status inspection

## Development Commands
```sh
bun install --frozen-lockfile
bun run format:check
bun run lint
bun run typecheck
bun test
bun run build
bun run doctor
```

## Testing Layers
- **Unit (`tests/unit/`):** pure policy, path containment, provider chunk parsing, token estimation, state transitions.
- **Integration (`tests/integration/`):** SQLite migrations/FTS5, process spawn/cancellation, artifact storage, MCP stdio fixture.
- **Security (`tests/security/`):** path traversal, symlink escape, plan-mode mutation denial, secret redaction, terminal escape sanitization, stale approvals.
- **E2E (`tests/e2e/`):** deterministic `ScriptedMockProvider` coding/personal workflows and CLI JSON output.
- **Live Provider Checks (opt-in only):** require `ALHACKER_LIVE_TESTS=1` and `DEEPSEEK_API_KEY`. Never run in default CI.
