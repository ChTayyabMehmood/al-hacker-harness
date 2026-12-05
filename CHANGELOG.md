# Changelog

## Unreleased

### Phase 1 — Core Runtime (v0.1 candidate)
- Added typed `RuntimeEventDispatcher`, `RunStateController`, `UsageTracker`, and `HarnessRuntime` public facade.
- Added `ScriptedMockProvider` and `DeepSeekProvider` (`@ai-sdk/deepseek` single-step streaming, `reasoning_content` preservation, error normalization, connection validation).
- Added `PermissionEngine` with canonical path checks, Plan-mode read-only enforcement, sensitive-file denial, and session approval scoping.
- Added `ToolRegistry`, `ToolExecutor`, `echo`, and `ls` tools, plus bounded execution loop (`RT01–RT07`).
- Added `HarnessDatabase` (`bun:sqlite` WAL + FTS5) with migrations, transactions, and interrupted-run reconciliation.
- Added headless `alhacker run` (`--json`, `--agent`, `--mode`, `--session`, stable exit codes) and `alhacker doctor`.

### Phase 0 — Foundation and Compatibility
- Initialized strict TypeScript + Bun 1.4.5 project with Biome 2.6.10 and CI workflow.
- Verified compatibility spikes: `bun:sqlite` FTS5, `Bun.spawn`, `@opentui/react` (`testRender`), and `@ai-sdk/deepseek` `reasoning_content` round-trip.
- Preserved `docs/design/DESIGN.md` and established `AGENTS.md`, ADRs, core docs, and repository development skills.
