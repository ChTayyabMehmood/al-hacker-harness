# Coding Benchmark Report (`benchmarks/tasks.json`)

## Scope
- **Suite Size:** 100 tasks across 10 engineering categories (10 tasks each): `bug_fixing`, `feature_implementation`, `refactoring`, `application_creation`, `automated_tests`, `repository_analysis`, `documentation`, `dependency_config`, `file_understanding`, `code_navigation`.
- **Harness Binary / Version:** `alhacker` `0.1.0`

## Deterministic Verification (`bun run benchmarks/runner.ts`)
- **Pass Rate:** **100 / 100 (100%)** (`failed: 0`)
- **Total Steps:** `321`
- **Total Mock Tokens:** `22,470` (`cachedInputTokens: 0`)
- **Total Elapsed Time:** `847 ms` (also verified inside `tests/e2e/self-development.test.ts`)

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

## Live Token Optimization & OpenCode (`v2.1.4`) Side-by-Side Comparison (`deepseek-flash`)

Both harnesses executed identically structured prompts in clean `git init`-initialized `/tmp` workspaces (`ALHACKER`: `coding`/`build` with `progressiveTools.enabled: true`, `thinkingEnabled: false`, explicit `allow_once` approval; `OpenCode v2.1.4`: `opencode run --standalone --auto --format json -m deepseek/deepseek-flash`, isolated `XDG_DATA_HOME`/`XDG_CONFIG_HOME`, `PWD` set to task workspace, exact usage read from SQLite `session_message` rows).

| Task | Baseline ALHACKER | Optimized ALHACKER (`deepseek-flash`) | ALHACKER Change | OpenCode `v2.1.4` (`deepseek-flash`) | ALHACKER vs OpenCode Total Tokens |
| --- | --- | --- | --- | --- | --- |
| **1. Markdown Response** (`Readonly<T>`) | `6,538` tok | **`2,401` tok** (`2,237` uncached in, `0` cached in, `164` out; `1` step, `0` tools) | **−63.3%** | **`22,715` tok** (`3,608` uncached in, `18,944` cached in, `163` out, `34` reasoning; `1` step) | **−89.4%** (`−38.0%` uncached input) |
| **2. External Directory Creation** (`mkdir`) | `20,006` tok | **`4,631` tok** (`2,381` uncached in, `2,176` cached in, `74` out; `2` steps, `[mkdir]`) | **−76.9%** | **`45,349` tok** (`3,768` uncached in, `41,472` cached in, `109` out, `46` reasoning; `2` steps, `[shell]`) | **−89.8%** (`−36.8%` uncached input) |
| **3. Small TS Bug Fix** (`src/math.ts` + `bun test`) | `27,292` tok | **`9,798` tok** (`2,792` uncached in, `6,784` cached in, `222` out; `4` steps, `[read, edit, shell]`) | **−64.1%** | **`115,968` tok** (`4,556` uncached in, `110,976` cached in, `436` out, `19` reasoning; `5` steps, `[read, shell, shell, edit, shell]`) | **−91.6%** (`−38.7%` uncached input; `4` vs `5` steps) |

### Per-Request Breakdown (Optimized ALHACKER, Step 1 Clean Workspace vs Repo Context)
- **Clean Workspace (`coding/build`, 10 core tools):** `systemPromptTokens: 149`, `agentsMdTokens: 0`, `skillsTokens: 0`, `memoryTokens: 0`, `toolDefinitionsTokens: 1541` (`5,854` schema chars), `historyMessagesTokens: 0`, `toolResultsTokens: 0`, `userPromptTokens: 17–25`, estimated prompt total ~`1,708–1,715`, provider-reported Step 1 input `2,236–2,237`, Step 2+ DeepSeek prefix cache read `2,176–2,432`.
- **Clean Workspace (`coding/plan`, 6 read-only core tools):** `3,667` JSON schema chars (~`917` estTokens).
- **ALHACKER Repo Context (`AGENTS.md` + `.agents/skills/`):** `agentsMdTokens: 633`, `skillsTokens: 181`, assembled context total `3,307` chars (~`827` estTokens).
- **Full 100-Task Live Suite (`--live`):** Deferred to conserve API budget.
