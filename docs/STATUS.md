# Implementation status

Updated 2026-12-10. **Native coding reset: in progress.** Do not treat the historical university demonstration or deterministic tests as proof of live reliability.

## Checklist

- [x] Preserve the pre-reset committed tree as `archive/pre-coding-reset-2026-12-09`; preserve unrelated uncommitted files and local database/Studio data.
- [x] Select the current native runtime over a wholesale rollback to `2b4cdf9`; retain the later SQLite locking, run leases and interrupted-tool pairing. The earlier commit remains a useful reference, but neither checkpoint proves the cause of the demonstration failures. See [ADR 0005](decisions/0005-native-coding-reset.md).
- [x] Remove the tracked Studio, daemon, scheduler, external task service and OpenCode adapter and their retired feature-specific tests from the active tree; they remain in archival Git history. Remove `croner`. Preserve database migrations and historical records.
- [x] New and resumed local sessions execute as coding; legacy profile values remain stored. Retain native Plan/Build, skills, MCP, subagents, Git, LSP and coding background processes.
- [ ] Complete removal of legacy profile/configuration branches and managed-execution remnants. Historical managed-service sessions remain preserved; a deterministic test verifies explicit forking into a local coding session while leaving the source unchanged. Direct continuation remains restricted.
- [ ] Audit native execution, tool editing, provider protocols, compaction, cancellation and token efficiency with additional failure and race tests. Known open issue: several provider adapters currently map a missing or unrecognized finish reason to `stop`, which may defeat the loop's incomplete-stream guard. Fix and regression-test the adapters before claiming reliable provider execution.
- [ ] Complete independent deterministic and live coding qualification, including a long task through compaction, interrupted-session continuation, a multi-bug Python project, frontend work, build repair and real interactive model use.

## Verified defects and checks

- Headless SIGINT previously failed to cancel newly created sessions. A regression test now verifies cancellation.
- The execution loop previously executed emitted writes even if the provider stream ended at the output limit. It now blocks calls after abnormal or missing finishes; regression tests cover `length`, `error`, `cancelled`, `other` and a missing finish.
- Plan mode previously permitted a trusted write when a legacy `personal` profile was supplied directly to the permission engine, and a model could call a hidden mutating MCP tool despite Plan catalog filtering. Plan now denies mutations regardless of stored profile and the dispatcher blocks write-capable MCP calls even when directly requested. Regression tests cover both cases.
- In a live TypeScript fixture the sandbox could not see the host Bun executable, causing repeated investigation and local dependency installs. Sandboxed shells now receive a read-only mount of the Bun executable alone; a real bubblewrap `bun --version` check and focused regression tests passed on this host.
- Editing an existing file previously replaced its permission bits, breaking executable scripts and potentially broadening private file permissions. Atomic writes now preserve existing permission bits; executable and private-file regressions pass. Creation defaults to no overwrite and uses an atomic create-only link; replacements check the previously read contents immediately before rename. The replacement check is not a kernel-level compare-and-swap and cannot eliminate every concurrent race.
- A real TUI run with the configured provider created a marker and the database recorded completion, but the PTY driver did not observe completion before its deadline and the marker included a newline. Two follow-ups reached a real shell-approval prompt; the test driver did not approve the command and the runs were cancelled at the deadline. This is limited evidence, not a passed end-to-end responsiveness check.
- A historical managed-service session can be explicitly forked to a local coding session, preserving its source record and history; direct execution remains restricted.
- Forking a compacted session previously dropped the compacted messages and summaries. Forks now retain the source history and complete summaries; partial forks keep the included original messages without leaking a summary covering later turns. A focused integration test covers both cases.
- After retiring feature-specific tests alongside their removed implementations, `bun test` passed 114 tests with one opt-in live smoke skipped. Native permission, security, visibility, PTY and coding workflow tests remain. Formatting, lint, typecheck, build and doctor passed at that checkpoint. TUI tests emit React `act(...)` warnings.

## Controlled live evidence

- Configured `deepseek-flash`, isolated workspace and SQLite database: fixed a Python average calculation in seven steps; independent `python3 -m unittest` passed. Reported total: 20,580 tokens.
- Created a Python standard-library HTTP API from an empty workspace in six steps; ten independently rerun tests passed, and separate HTTP checks confirmed the health endpoint and a 404. Reported total: 30,192 tokens.
- A TypeScript fixture had an incorrect expectation authored by the evaluator. The run reached the 18-step limit; 86,735 tokens. This attempt is inconclusive and is not a pass.
- A fresh corrected TypeScript fixture produced an implementation that passed two independent tests and a CLI check, but the run ended `partial_limit` after ten steps and 34,094 tokens. A second run also reached a 15-step limit (58,651 tokens), with passing independent tests; its transcript exposed the missing Bun executable in the sandbox. Neither run is a completed live task.
- A multi-bug Python fixture completed in eight steps using 26,627 reported tokens. Four independent tests passed and the test file remained unchanged.
- After the sandbox fix, a new TypeScript fixture completed in 12 steps using 40,110 reported tokens. Its original tests were unchanged and passed; independent CLI checks covered case-insensitive matching, a different query and no matches. This is a small controlled task, not the full live qualification.

The university demonstration failure's cause is not established. These observations do not establish reliable completion of substantial tasks or full OpenCode parity. See `PLAN.md` for remaining gates and the archive branch for earlier implementations and historical reports.
