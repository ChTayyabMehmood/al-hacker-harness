# ALHACKER HARNESS — Architecture

See [PLAN.md](../PLAN.md) for the authoritative roadmap and product scope.

## Dependency Direction

```text
CLI / OpenTUI React UI / Future Headless Clients
        │ typed commands & queries; ↑ typed events & snapshots
        ▼
Application Facade (src/index.ts)
        │
        ▼
Core Runtime (src/core/)
  ├── agent/        run loop, state machine, profiles, guards
  ├── providers/    ModelProvider adapter, DeepSeek, mock provider
  ├── tools/        tool registry, Zod validation, central dispatcher
  ├── permissions/  deterministic allow/ask/deny & canonical paths
  ├── context/      context builder, AGENTS.md loader, compaction
  ├── sessions/     session lifecycle & crash recovery
  ├── memory/       FTS5 memory store & retrieval
  ├── skills/       SKILL.md discovery & progressive loading
  ├── events/       typed versioned event bus
  ├── telemetry/    usage, tokens, cost & artifact tracking
  ├── mcp/          stdio MCP client adapter
  └── scheduler/    persistent recurring tasks & leases
        │ narrow infrastructure interfaces
        ▼
Infrastructure (src/infrastructure/)
  ├── database/     bun:sqlite, migrations, transactions
  ├── filesystem/   canonical path checks, safe writes, ripgrep
  ├── process/      process groups, timeout, cancellation
  ├── platform/     OS capabilities & isolation disclosure
  ├── credentials/  env & secure store abstractions
  └── logging/      Pino redacted structured logs
```

## Non-Negotiable Invariants
1. `src/core/` never imports `src/tui/`, `src/cli/`, `@opentui/*`, `react`, or `commander`.
2. Every tool call (built-in or MCP) goes through one central dispatcher and permission gate.
3. Run state is owned exclusively by the runtime state controller; UI is an idempotent projection of runtime events.
4. Intent is persisted before side effects; uncertain effects after crash are reconciled as `interrupted` / `unknown`, never replayed automatically.
