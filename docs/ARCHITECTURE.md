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
  ├── agent/        run loop, state machine, unified/coding/personal profiles, guards
  ├── delegation/   shared structured OpenCode specialist adapter
  ├── providers/    ModelProvider adapter, DeepSeek, mock provider
  ├── tools/        tool registry, Zod validation, central dispatcher
  ├── permissions/  deterministic allow/ask/deny, canonical paths & opt-in local trust
  ├── context/      context builder, AGENTS.md loader, compaction
  ├── sessions/     session lifecycle & crash recovery
  ├── memory/       FTS5 memory store & retrieval
  ├── skills/       SKILL.md discovery & progressive loading
  ├── events/       typed versioned event bus
  ├── telemetry/    usage, tokens, cost & artifact tracking
  ├── mcp/          stdio/HTTP MCP client adapter
  └── scheduler/    persistent recurring tasks, automations & leases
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
5. The unified profile is a genuine runtime superset: the registry exposes every authorized category, while the permission engine still gates each normalized action. It is not a renamed prompt or status label.
6. OpenCode delegation runs through one framework-independent adapter used by both the native harness and Studio; it does not bypass the permission engine, workspace boundary, timeout or cancellation.
7. Automation tools call the existing daemon control socket; they do not introduce a second scheduler or task queue.
