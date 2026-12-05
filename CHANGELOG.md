# Changelog

## Unreleased

### Phase 4 — Core Ink & Ember TUI (v0.4 self-development candidate)
- Implemented OpenTUI + React Ink & Ember terminal interface (`src/tui/`): centralized palette tokens, Unicode/ASCII fallback glyphs, reduced-motion support, and `NO_COLOR` compliance.
- Implemented idempotent `applyRuntimeEvent` projection (`UI01–UI18`), `WelcomeView`, `ConversationView` (inline approval, collapsed/expanded thinking, live plan steps, tool rows, stopped/partial outcomes), `StatusLine`, and `OverlayHost` (`/connect`, `/models`, `/agents`, `/sessions`, `/skills`, `/tools`, `/mcp`, `/context`, `/memory`, `/permissions`, `/stats`, `/doctor`, `/help`, diff viewer, tool log detail, command palette).
- Added interactive bare `alhacker` CLI entrypoint with `--no-unicode`, `--reduced-motion`, `--no-color`, `--session`, and `--cwd`.
- Added `scripts/build.ts` to bundle OpenTUI native assets cleanly for host platform.

### Phase 3 — Sessions, Context, and Skills (v0.3 coding beta)
- Added `ContextAssembler`, safe compaction, `SkillEngine` with 8 runtime skills, FTS5 `MemoryManager`, and session/skill CLI commands.

### Phase 2 — Safe Coding Tools (v0.2 coding alpha)
- Added `glob`, `read`, `grep`, `write`, `edit`, `apply_patch`, `shell`, `git_status`, `git_diff`, `todo`, `ask_user`, and `read_artifact`.

### Phase 1 — Core Runtime (v0.1 candidate)
- Added typed runtime event dispatcher, run state controller, `ScriptedMockProvider`, `DeepSeekProvider`, SQLite persistence, and headless CLI.

### Phase 0 — Foundation and Compatibility
- Initialized strict TypeScript + Bun 1.4.5 project, Biome 2.6.10, CI workflow, `AGENTS.md`, ADRs, and development skills.
