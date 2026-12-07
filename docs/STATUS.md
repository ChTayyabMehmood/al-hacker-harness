# Implementation status

Updated: 2026-12-07T15:00:00+05:00
Branch / commit: main (P0 stabilization & OpenCode behavioral parity complete; docs checkpoint pending commit)
Target: OpenCode Behavioral Parity, P0 Stabilization & Production Hardening
Current task: Verification complete across deterministic checks, real Linux PTY/binary checks, and targeted live DeepSeek runs.

## Baseline & Work Completed (`cbc8a8c` -> current)
1. **Workstreams 1–8 (`cbc8a8c`):** MCP lifecycle/HTTP/SSE/OAuth, shared-budget delegated `task` runner, `LspManager` + git worktree/branch/commit + Turn Checkpoints (`/undo`, `/fork`) + background processes, progressive tool discovery, custom agents/commands, vision gating + fallback chains, cron/`once:` scheduler with atomic lease claims, optional Linux `bwrap` sandbox, and 100-task benchmark expansion (`benchmarks/tasks.json`).
2. **P0 Fixes (`8211b9b`):**
   - Eliminated `MarkdownText` React duplicate keys (`line_3_span_0`) and added table/blockquote/italic parsing.
   - Hardened `createCliRenderer` (`openConsoleOnError: false`, `consoleMode: "disabled"`, `autoFocus: false`, console redirection to `logs/tui.log`, `TuiErrorBoundary`), `<scrollbox>` layout (`minHeight: 0`, `layoutMode: "list"`, `viewportOptions.paddingRight`), and `StatusLine` truncation.
   - Switched prompt composer from controlled `<input value={draft}>` to uncontrolled multiline `<textarea>` with `Ctrl+V`/`Ctrl+Y`/selection copy, eliminating prompt keystroke corruption during streaming.
   - Changed default `coding` mode to `build`, expanded `~`/`~/` in `resolveCanonicalTarget`, added `mkdir` to `coding`, fixed `CheckpointManager` directory `EISDIR` crash, allowed session grants for external read/write approvals, and updated `CODING_PROFILE`/`PERSONAL_PROFILE` prompts.
3. **OpenCode Behavioral Parity (`69fe1ad`):**
   - `read` tool supports paginated directory reads plus `offset`/`limit` parameter aliases.
   - `grep` tool adds `include` glob filtering across ripgrep and JS fallback.
   - Upgraded schema/tool descriptions (`read`, `write`, `edit`, `shell`, `glob`, `grep`, `ls`) and added `Ctrl+V` clipboard paste to custom provider wizard.
   - Added `alhacker mcp import <file>` supporting `opencode.json` (`mcp`) and `mcpServers` formats with `trusted=false` default (`src/core/mcp/importer.ts`).

## Verified
| Scope | Evidence | Result |
| --- | --- | --- |
| Format & Lint | `bun run format:check`, `bun run lint` (125 files) | Pass (`0` errors, `0` warnings) |
| TypeScript Strict Check | `bun run typecheck` (`tsc --noEmit`) | Pass |
| Full Automated Test Suite | `bun test` (26 files) | 92 pass, 0 fail, 1 env-gated live smoke skipped without `ALHACKER_LIVE_TESTS=1` (530 assertions) |
| Security Boundary Suite | `bun run test:security` | 7 pass, 0 fail (26 assertions) |
| End-to-End & Real Linux PTY | `bun run test:e2e`, compiled `./dist/alhacker` PTY test | 13 pass, 0 fail (61 assertions); `./dist/alhacker` PTY verified `0` duplicate-key warnings & clean exit |
| Coding Benchmarks (Deterministic) | `bun run benchmarks/runner.ts` | `100/100` (100%) across 10 categories (`321` steps, `22,470` mock tokens, `1,277 ms`) |
| Standalone Build & Binary | `bun run build`, `bun run build:exe`, `./dist/alhacker --version` | Bundled `447` modules -> `dist/index.js` & `dist/alhacker` (`0.1.0`) |
| Core-to-UI Architectural Invariant | `rg` across `src/core/` for `@opentui`, `react`, `src/tui`, `commander` | `0` imports (clean) |
| Targeted Live DeepSeek (`deepseek-chat`) | `validateConnection`, Markdown stream, `src/math.ts` bug fix + `bun test`, external `mkdir` approval, Plan->Build switch | All 4 live tasks `completed`; `0` duplicate React keys; external `mkdir` & code fix verified on disk |

## Known Limitations / Deferred
- Full 100-task live cloud LLM benchmark (`benchmarks/runner.ts --live`) deferred to conserve user API spend; only targeted live DeepSeek smoke tasks were run.
- Host kernel denies unprivileged `bwrap` user-namespace mapping (`bwrap: setting up uid map: Permission denied`), so Linux host runs fall back transparently to path + approval boundaries while strict `bwrap` fails closed as designed.
- Enterprise IAM providers (`aws-bedrock`, `google-vertex`, `azure-openai` Entra) remain marked unsupported directly (custom OpenAI-compatible gateway supported).
- Verified on Linux x64 only; native Windows and macOS live runs untested.
