# Changelog

## Unreleased

### Phase 2 — Safe Coding Tools (v0.2 coding alpha)
- Added `glob`, `read`, `grep` (ripgrep + TypeScript fallback), atomic `write`, exact-match `edit`, and multi-file `apply_patch` with rollback.
- Added `shell` subprocess adapter with restricted secret-stripped environment, command risk classification, timeout, cancellation, and POSIX process-group tree cleanup.
- Added `git_status`, `git_diff`, `todo`, `ask_user`, and `read_artifact` backed by `LocalArtifactStore`.
- Enforced Coding vs Personal profile tool isolation, multi-path patch boundary validation, and secret redaction on tool targets.
- Added adversarial security suite (`SEC01–SEC06`) and real TypeScript/Git coding E2E suite (`COD01–COD04`, `CTX03`).

### Phase 1 — Core Runtime (v0.1 candidate)
- Added typed `RuntimeEventDispatcher`, `RunStateController`, `UsageTracker`, and `HarnessRuntime` public facade.
- Added `ScriptedMockProvider` and `DeepSeekProvider`.
- Added `HarnessDatabase` (`bun:sqlite` WAL + FTS5) and headless `alhacker run` / `alhacker doctor`.

### Phase 0 — Foundation and Compatibility
- Initialized strict TypeScript + Bun 1.4.5 project, Biome 2.6.10, CI workflow, `AGENTS.md`, ADRs, and development skills.
