# ALHACKER HARNESS

Standalone, local-first, provider-independent AI agent harness (`alhacker`) built with strict TypeScript on Bun, OpenTUI + React (Ink & Ember design), and SQLite/FTS5.

## Features Implemented
- **Core Agent Runtime (`src/core/`)**: UI-independent bounded tool-calling execution loop, explicit state controller (`IDLE` through `COMPLETED`/`CANCELLED`/`FAILED`), transient retry backoff, step/time/token/cost budgets, repeated-failure detection, `AbortController` cancellation, and typed versioned runtime events.
- **Providers (`src/core/providers/`)**: Normalized `ModelProvider` contract across native and compatible protocols (`DeepSeekProvider`, `OpenAICompatibleProvider`, `OpenAIResponsesProvider`, `AnthropicProvider`, `GeminiProvider`), 20 built-in presets (Core, OpenAI-compatible cloud presets, Ollama / LM Studio / llama.cpp / vLLM local servers), custom endpoint wizard + `config.jsonc` `providers` map, granular verification states, and `ScriptedMockProvider`.
- **Deterministic Permissions (`src/core/permissions/`)**: Canonical path resolution (`realpathSync` + symlink escape detection), sensitive file protection (`.env`, `.git/config`, `~/.ssh`, etc.), `plan` (read-only) vs `build` enforcement, command risk classification, session-scoped approval rules, and headless fail-closed (`approval_required`) behavior.
- **Coding & Personal Tools (`src/core/tools/builtin/`)**:
  - Coding: `ls`, `glob`, `read`, `grep` (ripgrep + TypeScript fallback), atomic `write`, `edit` (normalized line fallback + nearby-context mismatch hints), multi-file `apply_patch`, `shell` (restricted secret-stripped env + process-group cleanup), `git_status`, `git_diff`, `todo`, `ask_user`, `skill`, `read_artifact`, `task` (bounded `Explore`/`Review` subagents).
  - Personal: `mkdir`, `move`, `copy`, `delete`, `batch_move` (preview + collision-safe rename), `metadata`, `system_info`, `datetime`, `web_fetch` (SSRF private/local host blocking), `weather` (real Open-Meteo API when enabled), `web_search` (configured endpoint), `process_list`, `process_kill`, `launch_app`, `memory_search`, `memory_save`.
- **Context, Skills, Memory & Persistence**: Scoped `AGENTS.md` discovery, prefix-stable context assembly, tool-pair-safe compaction, cross-provider switching sanitization (`sanitizeMessagesForProvider`), `LocalArtifactStore`, Agent Skills `SKILL.md` engine + 8 runtime skills (`skills/`), `bun:sqlite` WAL + FTS5 persistence with crash/interrupted-run reconciliation.
- **Extensibility & Automation**: `@modelcontextprotocol/sdk` stdio MCP adapter (`trusted` gate + namespaced tools) and persistent `TaskScheduler` (`every:Ns|m|h|d`, duplicate prevention, headless safety).
- **Ink & Ember TUI (`src/tui/`) & CLI (`src/cli/`)**: Interactive OpenTUI + React terminal interface (`UI01–UI18`), markdown & code-block rendering, scroll lock (`PageUp` / `End`), inline approvals, 20 slash commands (`/connect`, `/providers`, `/disconnect`, `/models`, `/agents`, `/sessions`, `/skills`, `/tools`, `/mcp`, `/context`, `/compact`, `/memory`, `/permissions`, `/stats`, `/doctor`, `/help`, `/exit`, plus custom provider wizard), `NO_COLOR`, `--no-unicode`, `--reduced-motion`, and headless `alhacker run --json`.

## Quick Start

```sh
bun install --frozen-lockfile
bun run format:check
bun run lint
bun run typecheck
bun test
bun run build
bun run build:exe
./dist/alhacker doctor --json
```

### Interactive & Headless Usage
```sh
# Interactive Ink & Ember terminal UI
bun run start

# Headless execution with structured JSON output
bun run src/cli/index.ts run "Inspect this workspace" --agent coding --mode plan --json

# Session & schedule management
bun run src/cli/index.ts sessions list
bun run src/cli/index.ts skills list
bun run src/cli/index.ts schedule list
```

## Persistent execution

Run `alhacker daemon start` for background execution. Register projects and grant MCP clients access using the [persistent execution guide](docs/PERSISTENT_EXECUTION.md).

## Documentation
- [PLAN.md](PLAN.md) — Authoritative implementation roadmap and scope
- [AGENTS.md](AGENTS.md) — Coding agent conventions and skills
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Dependency direction and runtime invariants
- [docs/SECURITY.md](docs/SECURITY.md) — Permission model and isolation limits
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — Toolchain, test layers, and commands
- [docs/SELF_DEVELOPMENT.md](docs/SELF_DEVELOPMENT.md) — Stable executable packaging, benchmarking, and rollback
- [docs/PROVIDERS.md](docs/PROVIDERS.md) — Supported model providers, protocols, and verification states
- [docs/CUSTOM_PROVIDERS.md](docs/CUSTOM_PROVIDERS.md) — Custom OpenAI-compatible gateways and local server setup
- [docs/PROVIDER_COMPATIBILITY.md](docs/PROVIDER_COMPATIBILITY.md) — Provider verification and protocol compatibility matrix
- [docs/UI_ACCEPTANCE_REPORT.md](docs/UI_ACCEPTANCE_REPORT.md) — Ink & Ember TUI, markdown, and real-PTY verification report
- [docs/QUALIFICATION_REPORT.md](docs/QUALIFICATION_REPORT.md) — Engineering & deterministic qualification summary
- [docs/UPSTREAM_REFERENCES.md](docs/UPSTREAM_REFERENCES.md) — Upstream OpenCode / OpenClaw study and MIT provenance ledger
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — Third-party MIT attribution notices
- [docs/STATUS.md](docs/STATUS.md) — Current verified status and active blockers
- [docs/design/DESIGN.md](docs/design/DESIGN.md) — Ink & Ember terminal interface specification
