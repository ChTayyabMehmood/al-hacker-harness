# Coding Benchmark Report (`benchmarks/tasks.json`)

## Scope
- **Suite Size:** 100 tasks across 10 engineering categories (10 tasks each): `bug_fixing`, `feature_implementation`, `refactoring`, `application_creation`, `automated_tests`, `repository_analysis`, `documentation`, `dependency_config`, `file_understanding`, `code_navigation`.
- **Harness Binary / Version:** `alhacker` `0.1.0`

## Deterministic Verification (`bun run benchmarks/runner.ts`)
- **Pass Rate:** **100 / 100 (100%)** (`failed: 0`)
- **Total Steps:** `321`
- **Total Mock Tokens:** `22,470` (`cachedInputTokens: 0`)
- **Total Elapsed Time:** `1,277 ms` (runner execution `tests/e2e/self-development.test.ts` verified `100/100`)

All 10 categories passed `10/10`:
- `bug_fixing`: 10/10 (100%)
- `feature_implementation`: 10/10 (100%)
- `refactoring`: 10/10 (100%)
- `application_creation`: 10/10 (100%)
- `automated_tests`: 10/10 (100%)
- `repository_analysis`: 10/10 (100%)
- `documentation`: 10/10 (100%)
- `dependency_config`: 10/10 (100%)
- `file_understanding`: 10/10 (100%)
- `code_navigation`: 10/10 (100%)

## Live Targeted Smoke Results (`deepseek-chat`)
To avoid high API expenditure while confirming live behavior with real LLM responses:
- **Provider Validation (`deepseek`):** `discovery_verified` (`2` models discovered)
- **Live Markdown Streaming + Key Stability:** `completed` (`6,538` tokens, `15` text chunks, `0` duplicate React key warnings)
- **Live Bug Fix (`src/math.ts` + `bun test`):** `completed` (`4` steps, `27,292` tokens, `changedFiles: ["src/math.ts"]`, verified `a + b`)
- **Live External Directory Creation (`mkdir` outside workspace):** `completed` (`20,006` tokens, prompted `outside-workspace:...`, created directory on approval)
- **Live Same-Session Mode Switch (`plan` -> `build`):** `plan` refused `mkdir` cleanly without side effects; switching to `build` on the same session created `plan_check_dir` (`completed`).
- **Full 100-Task Live Suite (`--live`):** Deferred to conserve API budget.
