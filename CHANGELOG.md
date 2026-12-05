# Changelog

## Unreleased

### Phase 3 — Sessions, Context, and Skills (v0.3 coding beta)
- Added `ContextAssembler` with scoped `AGENTS.md` discovery, deterministic prefix ordering, and `/context` inspection.
- Added safe `compactSessionContext` and `findSafeCompactionCutoff` preserving tool-call/result pairs, original transcript rows, and safe failure fallback.
- Added `SkillEngine` and `skill` tool with progressive `SKILL.md` loading, path-contained `references/`, and 8 initial runtime skills under `skills/`.
- Added `MemoryManager` backed by SQLite FTS5 with project/user scope isolation, secret rejection, and safe FTS query tokenization.
- Added `alhacker sessions search|rename|delete` and `alhacker skills list`.

### Phase 2 — Safe Coding Tools (v0.2 coding alpha)
- Added `glob`, `read`, `grep`, `write`, `edit`, `apply_patch`, `shell`, `git_status`, `git_diff`, `todo`, `ask_user`, and `read_artifact`.
- Added security (`SEC01–SEC06`) and coding workflow E2E (`COD01–COD04`, `CTX03`) test suites.

### Phase 1 — Core Runtime (v0.1 candidate)
- Added typed runtime event dispatcher, run state controller, `ScriptedMockProvider`, `DeepSeekProvider`, SQLite persistence, and headless CLI.

### Phase 0 — Foundation and Compatibility
- Initialized strict TypeScript + Bun 1.4.5 project, Biome 2.6.10, CI workflow, `AGENTS.md`, ADRs, and development skills.
