# Implementation status

Updated: 2026-12-06T01:18:10+05:00
Branch / commit: main (Phase 3 checkpoint)
Target: Phase 3 — Sessions, context and skills (v0.3 coding beta) -> Phase 4 — Core Ink & Ember TUI
Current task: Advancing to Phase 4

## Verified
| Task ID | Behavior | Evidence (test / command / artifact) | Commit |
| --- | --- | --- | --- |
| P0.1–P0.8 | Foundation, compatibility spikes, skills, ADRs, CI | `tests/unit/foundation.test.ts` (5 pass) | `971e671` |
| P1.1–P1.8 | Core runtime, DeepSeek/mock providers, SQLite, headless CLI | `tests/unit/runtime.test.ts`, `tests/integration/sqlite-session.test.ts` | `8d94ccf` |
| P2.1–P2.8 | Safe coding tools, subprocess runner, artifacts, security/E2E tests | `tests/security/security.test.ts`, `tests/e2e/coding-workflow.test.ts` | `8cb893c` |
| P3.1–P3.8 | Scoped `AGENTS.md` discovery, `ContextAssembler`, safe compaction preserving tool pairs, `SkillEngine` + 8 runtime skills, FTS5 `MemoryManager`, safe FTS query sanitization, session/skill CLI | `tests/unit/context-skills-memory.test.ts` (4 pass), `bun test` (28 pass, 1 skip) | pending |

## In progress
- Starting Phase 4 (`P4.1–P4.8`): Ink & Ember OpenTUI + React terminal UI (`src/tui/`), centralized tokens/glyphs, event projection store, all canonical views & overlays (`UI01–UI18`), keyboard handling, narrow/no-color/ASCII/reduced-motion support, and TUI tests.

## Blocked / deferred
- P0.2 HTML design files (`terminal-screens.html`, `execution-states.html`): not supplied in workspace; `docs/design/DESIGN.md` serves as authoritative spec.
- `PR01` live DeepSeek API smoke: skipped (`DEEPSEEK_API_KEY` and `ALHACKER_LIVE_TESTS=1` not set).
- Windows / macOS testing: verified on Linux x64 only.

## Verification
- `bun run format:check && bun run lint && bun run typecheck`: exit 0
- `bun test`: 28 pass, 1 skipped (live DeepSeek), 0 fail (112 assertions)
- `bun run build`: exit 0 (`dist/index.js`, 1.36 MB)
- `bun run src/cli/index.ts skills list --json`: exit 0 (8 runtime skills)
- Live provider checks: not run (no `DEEPSEEK_API_KEY`)
- Platform checks: Linux x64 (`Bun 1.4.5`, `rg 14.1.0`, `git`)
- Security limitations: Host-user process execution (no OS kernel sandbox wrapper).

## Next tasks (ordered)
1. Phase 4 (`P4.1–P4.8`): Implement `src/tui/` (theme tokens, glyphs, runtime event projection reducer, AppShell, Welcome, Conversation stream, Tool rows, DiffView, inline PermissionBlock, Overlays for `/connect`, `/models`, `/agents`, `/sessions`, `/skills`, `/tools`, `/stats`, `/context`, `/permissions`, `/memory`, `/help`, `/doctor`, plus interactive `alhacker` default launch).
2. Add comprehensive OpenTUI `testRender` + state/keymap/narrow-width/NO_COLOR/ASCII tests.
