---
name: harness-architecture
description: Module boundaries, contracts, dependency direction, and ADR rules for ALHACKER HARNESS.
---

# Harness Architecture

## Dependency Direction
`CLI / TUI / future API` → `Application/Runtime Facade (src/index.ts)` → `Core (src/core/)` → `Infrastructure interfaces (src/infrastructure/)`.

- `src/core/` MUST NOT import `src/tui/`, `src/cli/`, `@opentui/*`, `react`, or `commander`.
- `src/tui/` consumes typed snapshots and `RuntimeEvent` streams only; it never executes tools, calls providers, or writes SQLite directly.
- `src/infrastructure/` implements narrow adapters (SQLite, filesystem, process, credentials, logging) injected into core or wired at startup.

## Single Source of Truth
- One run state controller (`src/core/agent/`).
- One central tool registry and executor (`src/core/tools/`).
- One deterministic permission engine (`src/core/permissions/`).
- One provider adapter contract (`src/core/providers/`).
- One typed versioned event dispatcher (`src/core/events/`).

## ADR Policy
Create a numbered ADR in `docs/decisions/NNNN-short-title.md` whenever changing stack choices, dependency fallbacks (e.g., direct Fetch vs AI SDK, TUI renderer choices), persistence schema strategy, or security boundaries.

## Verification
- Check imports with `rg "from ['\"].*(tui|opentui|react|commander)" src/core` (must return zero matches).
- Run `bun run typecheck && bun test`.
