# Changelog

## Unreleased

### Phases 6–8 — Personal Agent, MCP Extensibility, and Scheduler
- Added Personal profile tools: `mkdir`, `move`, `copy`, `delete`, `batch_move` (preview & collision-safe), `metadata`, `system_info`, `datetime`, `web_fetch` (SSRF private/local host blocking), `memory_search`, and `memory_save`.
- Added `McpManager` (`@modelcontextprotocol/sdk` stdio client) with explicit `trusted` gating, restricted env, namespaced tools, and clean shutdown.
- Added bounded read-only `task` subagent (`explore` / `review`, max depth 1, parent abort propagation).
- Added persistent `TaskScheduler` (`every:Ns|m|h|d`, timezone validation, duplicate prevention, automatic pause on unapproved headless mutations) and `alhacker schedule` CLI commands.

### Phase 5 — Self-Development Candidate
- Added `bun run build:exe` compiling standalone host binary `dist/alhacker`.
- Added 20-task coding benchmark suite (`benchmarks/tasks.json`, `benchmarks/runner.ts`) covering all 8 engineering categories (`20/20` mock pass).
- Added own-repository dogfooding E2E test (`tests/e2e/self-development.test.ts`), `docs/SELF_DEVELOPMENT.md`, and `documentation`, `release-engineering`, and `reference-research` dev skills.

### Phase 4 — Core Ink & Ember TUI (v0.4 self-development candidate)
- Implemented OpenTUI + React Ink & Ember terminal interface (`src/tui/`) covering `UI01–UI18`.

### Phase 3 — Sessions, Context, and Skills (v0.3 coding beta)
- Added `ContextAssembler`, safe compaction, `SkillEngine` with 8 runtime skills, FTS5 `MemoryManager`, and session/skill CLI commands.

### Phase 2 — Safe Coding Tools (v0.2 coding alpha)
- Added `glob`, `read`, `grep`, `write`, `edit`, `apply_patch`, `shell`, `git_status`, `git_diff`, `todo`, `ask_user`, and `read_artifact`.

### Phase 1 — Core Runtime (v0.1 candidate)
- Added typed runtime event dispatcher, run state controller, `ScriptedMockProvider`, `DeepSeekProvider`, SQLite persistence, and headless CLI.

### Phase 0 — Foundation and Compatibility
- Initialized strict TypeScript + Bun 1.4.5 project, Biome 2.6.10, CI workflow, `AGENTS.md`, ADRs, and development skills.
