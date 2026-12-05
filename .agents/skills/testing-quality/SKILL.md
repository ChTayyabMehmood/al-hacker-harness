---
name: testing-quality
description: Deterministic mock-first test strategy, fixture isolation, PTY tests, and truthful evidence reporting.
---

# Testing Quality

## Standards
- Use `bun:test` with isolated temp directories (`mkdtempSync`) and in-memory or temp-file SQLite databases cleaned up in `afterEach`/`afterAll`.
- Use `ScriptedMockProvider` for deterministic RT01–RT07, COD01–COD04, and SEC01–SEC06 suites.
- Every bug fix gets a regression test failing before and passing after.
- Never weaken assertions, skip failing tests silently, or report mock passes as live provider verification.

## Verification
```sh
bun test
bun run test:security
bun run test:e2e
```
