# Qualification Report — Usability, Token Efficiency, Desktop/MCP & Live Verification

## Summary Verdict
- **Deterministic Engineering Suite:** **PASS** (`126` files formatted/linted, `tsc --noEmit` clean, `98` pass / `1` env-gated skip / `0` fail across `27` test files, `7` security pass, `13` E2E/PTY pass, `100/100` mock coding benchmark in `847 ms`, `447`-module bundle `dist/index.js` & standalone executable `dist/alhacker`, `doctor` clean with `schemaVersion: 4`).
- **ALHACKER vs OpenCode (`v2.1.4`, `deepseek-flash`):** **PASS** — ALHACKER reduced token usage by **63.3%–76.9%** vs its own pre-optimization baseline and used **89.4%–91.6% fewer total tokens** (**36.8%–38.7% fewer uncached input tokens**) than OpenCode across identical Markdown, external directory creation, and TS bug-fix tasks (`4` steps vs `5` on bug fix).
- **10-Check Live Qualification Suite (`deepseek-flash`):** **10 / 10 PASS** (`99,090` total tokens across all 10 live scenarios in one end-to-end run).

## 10-Check Live Qualification Results (`deepseek-flash`)

| Check | Outcome | Observed Tools / Mechanism | Verified Evidence & Tokens |
| --- | --- | --- | --- |
| 1. Create folder (`mkdir` outside workspace) | **PASS** | `mkdir`, `ls` with explicit `allow_once` approval | External directory created on disk (`7,184` tok, `2.84 s`) |
| 2. Create & edit file | **PASS** | `write`, `edit`, `read` | Created `src/greeter.ts` and edited `"hi"` -> `"hello, world"` (`9,929` tok, `3.47 s`) |
| 3. Open an application (`personal`) | **PASS** | `launch_app` (`xclock`) | OS PID `284292` verified live via `pgrep -x xclock` and cleanly terminated (`5,282` tok, `2.66 s`) |
| 4. Open YouTube & verify playback (Playwright MCP) | **PASS** | `discover_tools("mcp:playwright")`, `mcp_playwright_browser_navigate`, `mcp_playwright_browser_evaluate`, `mcp_playwright_browser_close` | Desktop Chrome loaded `https://www.youtube.com/watch?v=aqz-KE-bpKQ` (`Big Buck Bunny 60fps 4K`); verified `<video>` `paused: false`, `currentTime: 3.053939`, `readyState: 4` (`39,599` tok, `14.08 s`) |
| 5. Fix a software bug | **PASS** | `read`, `ls`, `edit`, `shell` | Fixed `multiply` in `src/calc.ts` from `a + b` to `a * b` (`10,564` tok, `4.47 s`) |
| 6. Run automated tests | **PASS** | `shell` (`bun test`) | Executed `bun test` (`test/calc.test.ts`), reported `1 pass, 0 fail` (`6,238` tok, `2.42 s`) |
| 7. Invoke an MCP tool | **PASS** | `discover_tools("mcp:echo_calc")`, `mcp_echo_calc_add_numbers` | Lazy-connected trusted stdio MCP server, unlocked tool, computed `19 + 23 = 42` (`7,353` tok, `3.09 s`) |
| 8. Delegate a task | **PASS** | `discover_tools("task")`, `task(subagent="explore")` | Spawned `1` persistent read-only `explore` subagent row (`taskCount: 1`), extracted `APP_CODENAME = "EMBER-904"` (`8,393` tok, `6.36 s`) |
| 9. Resume a conversation | **PASS** | SQLite session persistence across `HarnessRuntime` restart | Turn 1 stored `FALCON-791` (`2,259` tok); new `HarnessRuntime` on same DB recalled `FALCON-791` on Turn 2 (`2,289` tok, `2.27 s`) |
| 10. Cancel a running operation | **PASS** | `runtime.cancelTask(runId)` on first `message.delta` | Live streaming run `run_b23d8c6f-eb1` transitioned cleanly to `outcome: "cancelled"` (`0.88 s`, `0` leaked errors) |

## Key Fixes & Root Causes Resolved
1. **Token Bloat Root Cause & Fix:** `progressiveTools.enabled` previously defaulted to `false` (sending `42` tools / `21,484` JSON Schema chars ~`5,371` tokens on every request) alongside verbose system/tool instructions. Enabling progressive discovery by default, trimming core tools to `10` (`coding/build`), `6` (`coding/plan`), and `16` (`personal/build`), tightening prompt & schema text, adding per-request SQLite telemetry (`model_requests`), and pruning stale `tool-result` history cut token usage by ~**63–77%**.
2. **`mcp:<server>` Discovery & Playwright Group Limit:** `formatExtendedCatalogHint` advertised `mcp:<name>`, whereas registered tool names use `mcp_<name>_*`, causing `searchCatalog` and `connectMatchingTrustedServers` to return 0 matches on `mcp:<name>` queries; furthermore, `discover_tools` `limit: 15` truncated 25-tool Playwright servers. Both lookups now normalize `mcp:<name>`/`mcp_<name>` and default `limit` was raised to `30` (`max: 60`).
3. **Personal Desktop & Browser Automation:** Added `open_url` (`http`/`https` OS opener), `media_control` (`playerctl`/MPRIS2 `dbus-send`/`pactl`/`amixer`), `.desktop` app resolution in `launch_app`, enriched `system_info`, HTML tag stripping in `web_fetch`, and `alhacker mcp preset playwright [--headless] [--trusted]`.
