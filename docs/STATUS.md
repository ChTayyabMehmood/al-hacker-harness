# Implementation status

Updated: 2026-12-06T01:01:00+05:00
Branch / commit: main (Phase 1 checkpoint)
Target: Phase 1 — Core runtime (v0.1 runtime candidate) -> Phase 2 — Safe coding tools
Current task: Advancing to Phase 2

## Verified
| Task ID | Behavior | Evidence (test / command / artifact) | Commit |
| --- | --- | --- | --- |
| P0.1–P0.8 | Foundation, compatibility spikes, skills, ADRs, CI | `tests/unit/foundation.test.ts` (5 pass) | `971e671` |
| P1.1 | `ModelProvider` contract & deterministic `ScriptedMockProvider` | `tests/unit/runtime.test.ts` | pending |
| P1.2 | `DeepSeekProvider` streaming, split tool chunks, `reasoning_content`, errors | `tests/unit/deepseek-adapter.test.ts` (3 pass, 1 live skipped) | pending |
| P1.3 | Run state machine, typed `RuntimeEventDispatcher`, single-run ownership | `tests/unit/runtime.test.ts` | pending |
| P1.4–P1.6 | Tool registry/executor, `echo`/`ls`, bounded loop, retries, budgets, cancel, parallel reads | `tests/unit/runtime.test.ts` (RT01–RT07 pass) | pending |
| P1.7 | `bun:sqlite` WAL/FTS5 migrations, transactions, interrupted-run reconciliation | `tests/integration/sqlite-session.test.ts` (DB01–DB02 pass) | pending |
| P1.8 | `HarnessRuntime` facade, `alhacker run --json`, exit codes, `alhacker doctor` | `tests/e2e/headless-cli.test.ts`, `bun run doctor --json` | pending |

## In progress
- Starting Phase 2 (`P2.1–P2.8`): Safe coding tools, canonical permissions, subprocess isolation/cleanup, Git tools, security & E2E suites.

## Blocked / deferred
- P0.2 HTML design files (`terminal-screens.html`, `execution-states.html`): not supplied in workspace; `docs/design/DESIGN.md` used.
- `PR01` live DeepSeek API smoke: skipped (`DEEPSEEK_API_KEY` and `ALHACKER_LIVE_TESTS=1` not set).
- Windows / macOS testing: verified on Linux x64 only.

## Verification
- `bun run format:check && bun run lint && bun run typecheck`: exit 0
- `bun test`: 17 pass, 1 skipped (live DeepSeek), 0 fail (55 assertions)
- `bun run build`: exit 0 (`dist/index.js`)
- `bun run doctor --json`: exit 0
- Live provider checks: not run (no `DEEPSEEK_API_KEY`)
- Platform checks: Linux x64 (`Bun 1.4.5`, `rg 14.1.0`, `git`)
- Security limitations: Host-user process execution (no OS kernel sandbox wrapper).

## Next tasks (ordered)
1. Implement Phase 2 (`P2.1–P2.8`): `glob`, `read`, `grep`, `write`, `edit`, `apply_patch`, `shell`, `git_status`, `git_diff`, `todo`, `ask_user`, `skill`, `read_artifact`.
2. Add `tests/security/` (`SEC01–SEC06`) and `tests/e2e/coding-workflow.test.ts` (`COD01–COD04`).
