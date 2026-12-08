# Implementation status

Updated: 2026-12-08T14:52:00+05:00
Branch / commit: main (usability improvements, token optimization, Personal capabilities, MCP & 10/10 live qualification complete)
Target: Standalone Coding & Personal Agent Harness — Token Efficiency, Behavioral Parity, Desktop/Playwright Execution & Verification
Current task: All code, test, build, MCP, OpenCode comparison, and 10-check live qualification slices verified cleanly.

## Persistent execution — in progress

- The coding workflow failed at parent commit `2b4cdf9` as well as `ddeecb0`: runtime events showed bubblewrap could not find the approved Bun executable under the home directory. The sandbox now mounts the resolved executable file read-only, without mounting its parent directory. The coding workflow and a focused sandbox regression pass.
- The internal external task worker claims persistent tasks, revalidates authorization through an injected callback and checks frozen session settings, executes through `HarnessRuntime`, projects runtime events, persists results and propagates cancellation. Tests exercise asynchronous execution, cancellation and rejected authorization with a mock provider. Runtime budgets and the central permission engine remain in use; a headless approval-required outcome is paused, not auto-approved.
- Worker shutdown can now await active runtime termination and persisted cancellation before closing the database. The shutdown regression passes.
- This worker is **not wired to a daemon or external MCP server**. Exclusive service ownership, startup recovery orchestration, registered workspaces, client authentication and authorization, durable interactive approvals, cross-interface workspace coordination, CLI/TUI integration, full MCP tools and transport remain unimplemented. The authorization callback is a service integration point, not a finished policy system. No external execution service is enabled.
- `bun test` passed 103 tests with one live test skipped, including the authorization and shutdown regressions; the security suite, format, lint and typecheck passed. Build and executable compilation passed but do not yet include a service entry point. No paid live model test was run.

## Baseline & Work Completed (`cbc8a8c` -> current)
1. **Workstreams 1–8 (`cbc8a8c`), P0 Stabilization (`8211b9b`), OpenCode Parity (`69fe1ad`):** Complete core runtime, 20 provider presets + custom OpenAI-compatible/Anthropic/Gemini/local adapters, hardened OpenTUI Ink & Ember TUI with uncontrolled multiline `<textarea>` and key-collision-free `MarkdownText`, `build` default mode (`coding`), `read` pagination/`offset`/`limit`, `grep` `include` globs, `apply_patch`, `LspManager`, Turn Checkpoints (`/undo`, `/fork`), `opencode.json` MCP importer, and 100-task benchmark.
2. **Token Optimization & Per-Request Telemetry (`f5954ce` + follow-up):**
   - Enabled progressive tool discovery by default (`HarnessConfigSchema`: `progressiveTools.enabled = true`), trimming default exposed tools to **10** (`5,854` schema chars / ~`1,464` estTok, reported as `1,541` `toolDefinitionsTokens` by `UsageTracker.measureToolDefinitionsTokens`) in `coding/build`, **6** (`3,667` chars / ~`917` estTok) in `coding/plan`, and **16** (`7,255` chars / ~`1,814` estTok) in `personal/build`.
   - Tightened `CODING_PROFILE` / `PERSONAL_PROFILE` prompts (`src/core/agent/profiles.ts`), compacted core tool descriptions (`read`, `grep`, `shell`, `edit`, `write`, `glob`, `ls`), shortened `SkillEngine.formatMetadataSummary`, lowered `MAX_AGENTS_MD_CHARS = 4000`, added `buildSystemContextWithMetrics` & `formatExtendedCatalogHint` (`src/core/context/assembler.ts`, `src/core/tools/registry.ts`), and added stale `tool-result` output pruning (>600 chars older than last 6 messages) inside model requests without mutating SQLite (`src/core/agent/loop.ts`).
   - Added SQLite Migration v4 (`model_requests` table), `RequestComponentTokens`, `ModelRequestUsageRecord`, `runtime.listModelRequests()`, and `/stats` per-request `breakdown` line (`src/core/events/types.ts`, `src/core/telemetry/usage.ts`, `src/infrastructure/database/sqlite.ts`).
3. **Same-Session Switching & Personal Desktop/Browser Capabilities:**
   - Added canonical `/coding` and `/personal` slash commands (`SLASH_COMMANDS` now `26` commands), shared `switchSessionProfileMode`, updated `Shift+Tab` (`coding` plan<->build, `personal` -> `coding build`), and verified in-session `/personal` -> `/plan` -> `/build` -> `/coding` transitions (`tests/unit/usability-telemetry.test.ts`).
   - Implemented `open_url` (`http`/`https` via OS opener with GUI check), `media_control` (`playerctl`, Linux MPRIS2 D-Bus, `pactl`, `amixer`; `read` permission on `status`), `.desktop` resolution in `launch_app` (`findDesktopEntry`, `gtk-launch` / `Exec`), rich `system_info` (`statfsSync`, non-internal interfaces, GUI check), and HTML-stripped `web_fetch`.
4. **MCP Hardening & Playwright Preset:**
   - Fixed `withTimeout` abort handling (`callPromise.catch(() => {})` preventing unhandled `AbortError`), added `reconnectServer`, `listTrustedConfiguredUnconnectedNames`, normalized `mcp:<server>` query matching across `connectMatchingTrustedServers` (`src/core/mcp/client.ts`) and `ToolRegistry.searchCatalog` (`src/core/tools/registry.ts`), raised `discover_tools` default `limit` to `30` (`max: 60`) so 25-tool Playwright sets unlock in one call, and added `alhacker mcp preset playwright [--headless] [--trusted]`.

## Verified
| Scope | Evidence | Result |
| --- | --- | --- |
| Format & Lint | `bun run format:check`, `bun run lint` (`126` files) | Pass (`0` errors, `0` warnings) |
| TypeScript Strict Check | `bun run typecheck` (`tsc --noEmit`) | Pass |
| Full Automated Test Suite | `bun test` (`27` files) | `98` pass, `1` skip (`PR01` env-gated live smoke), `0` fail |
| Security Boundary Suite | `bun run test:security` (`1` file) | `7` pass, `0` fail (`26` expect() calls) |
| End-to-End & Real Linux PTY | `bun run test:e2e` (`5` files) | `13` pass, `0` fail (`61` expect() calls) |
| Deterministic Benchmarks | `bun run benchmarks/runner.ts` | `100/100` (`100%`, `321` steps, `22,470` mock tokens, `847 ms`) |
| Standalone Bundle & Binary | `bun run build`, `bun run build:exe`, `bun run doctor` | `447` modules -> `dist/index.js` & `dist/alhacker`; `schemaVersion: 4`, `defaultModel: deepseek-flash` |
| Core-to-UI Architectural Invariant | `rg` across `src/core/` (`@opentui`, `react`, `commander`, `src/tui`) | `0` imports (`CORE_INVARIANT_CLEAN`) |
| Token Optimization & OpenCode Comparison (`deepseek-flash`) | Isolated apples-to-apples 3-task run (`benchmark_compare.ts`) | Markdown: `2,401` (`-63.3%` vs `6,538`; OpenCode `22,715`); External `mkdir`: `4,631` (`-76.9%` vs `20,006`; OpenCode `45,349`); TS bug fix: `9,798` (`-64.1%` vs `27,292`; OpenCode `115,968`) |
| Real MCP Transport & Recovery Checks | Live `@playwright/mcp@latest` (stdio `25` tools & `--port` Streamable HTTP `25` tools + DeepSeek 25-schema `SCHEMA_OK`), public HTTPS `https://mcp.deepwiki.com/mcp` (`3` tools), local SSE Bearer + drop + `reconnectServer`, mid-call abort (`CANCELLED`) | All verified clean (`0` errors / clean cancellation) |
| 10-Check Live Qualification (`deepseek-flash`) | `live_qualify_10.ts` (`10/10` pass in single end-to-end run, `99,090` total tokens) | Folder `mkdir`, `write`+`edit`, `launch_app` (`xclock` PID `284292`), Playwright Chrome YouTube playback (`paused: false`, `currentTime: 3.053939`, `readyState: 4`), bug fix, `bun test` (`1 pass`), MCP `add_numbers` (`42`), subagent `explore` (`EMBER-904`), resume across restart (`FALCON-791`), live mid-stream cancel (`cancelled`) — **10/10 PASS** |

## Known Limitations / Deferred
- Host kernel denies unprivileged `bwrap` user-namespace mapping (`bwrap: setting up uid map: Permission denied`), so Linux host execution uses path + approval guardrails while strict `bwrap` fails closed as designed.
- `playerctl` is not installed on the verification host, so Linux `media_control` uses MPRIS2 `dbus-send` / `pactl` / `amixer` backends when active players are present.
- Remote OAuth 2.0 PKCE was verified against a local test callback server rather than a third-party OAuth SaaS login; HTTPS Streamable HTTP was verified live against public read-only `https://mcp.deepwiki.com/mcp`.
- Full 100-task live cloud benchmark (`benchmarks/runner.ts --live`) remains deferred to conserve API credits; verification used targeted 3-task OpenCode comparison + 10-check live qualification suite instead.
- Verified on Linux x64 only; native Windows and macOS live runs remain untested.
