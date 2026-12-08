# ALHACKER Studio — Implementation & Verification Status

Updated: 2026-12-08  
Scope: `studio/` (isolated web UI, Hono API, adapters, router, SQLite store, tests, docs) plus user-authorized minimal SQLite concurrency fix in the existing harness (`src/`).

## Implemented & Verified Capabilities

| Area | Status | Evidence |
| --- | --- | --- |
| Package & Build (`studio/`) | **Verified** | `bun install` (`275` packages), `tsc --noEmit` (`0` errors), `vite build` (`1,889` modules -> `studio/dist/public/`) |
| Backend Security & Isolation | **Verified** | `tests/backend.test.ts` — loopback Host check (`403`), cross-site Origin block (`403`), `HttpOnly` session + `X-Studio-CSRF` enforcement, secret redaction, strict `harnessRoot` block for OpenCode delegation |
| Deterministic Task Router | **Verified** | `tests/backend.test.ts` & live routing preview — Personal hardware -> `alhacker-local`, automations/simple coding -> `alhacker-mcp`, multi-file app build -> `opencode` |
| Harness Daemon MCP Adapter | **Verified** | `tests/integration-daemon.test.ts` — connects to live daemon over Streamable HTTP (`16` MCP tools discovered), `projects`, `remember`/`recall`, `automation_create`/`edit`/`pause`/`resume`/`cancel` |
| OpenCode Specialist Adapter | **Verified** | `tests/backend.test.ts` + live `opencode v2.4.6` — NDJSON event parsing, token breakdown, `OPENCODE_PERMISSION` workspace confinement, cancellation, crash `interrupted` reconciliation on restart |
| Ink & Ember React Web UI (12 Views) | **Verified in Browser** | Opened `http://127.0.0.1:7420/` in Chromium (`browser` subagent) across desktop (`1280x800`) and mobile (`390x844`): `#token=` hash stripping, reload cookie persistence, all 12 tabs, live host telemetry run, `Automation` preview, backdrop dismiss + desktop resize (`0` console errors) |
| Native Xiaozhi WebSocket MCP Bridge | **Verified** | `tests/xiaozhi.test.ts` (`5 pass, 0 fail` against real isolated daemon & WS fixture), browser UI verified in MCP tab (`ready` + `16` tools + masked URL + grant/disconnect, `0` console errors), and live `wss://api.xiaozhi.me/mcp/` handshake verified (`mcp_initialized`, `ready`, `16` tools) |
| Studio / Daemon / TUI Unified SQLite Concurrency | **Verified** | Removed temporary `personal-runtime` DB/symlink workaround in `LocalOperatorAdapter` and `PRAGMA synchronous = NORMAL` in `StudioDatabase` so all clients share unified `~/.alhacker/alhacker.sqlite` with default `FULL` durability alongside the root `HarnessDatabase` `.immediate()` / `busy_timeout` / `skipReconcile` / lease fixes. `tests/concurrency.test.ts` + live simultaneous run (`Tell me about my computer.` `run_84208d80-3c0` `5,735` tokens, daemon `demo` task `task_5b6085f2-8985-43fe-b593-b2c8b9987405` `3,920` tokens, condition automation `auto_705496ed-a9fa-4c01-966f-e5440f941dac`, OpenCode `oc_22189b17-97d` `76,405` tokens, Xiaozhi `alhacker mcp serve` `16` tools, and parallel read-only CLI commands alongside live TUI & Daemon) |
| Live Demonstrations (Demos 1–9) | **Verified End-to-End** | Live DeepSeek + daemon `--port 7410 --schedules` + OpenCode `v2.4.6`: all 9 demo flows executed and verified |

## Observed Verification Details
- **Unit & Integration Suite (`cd studio && bun test tests`):** `11 pass, 0 fail` (`152` `expect()` calls across `tests/backend.test.ts`, `tests/xiaozhi.test.ts`, `tests/concurrency.test.ts`, and `tests/integration-daemon.test.ts`).
- **Live Browser Checks (`http://127.0.0.1:7420/`):**
  - `0` console errors / uncaught page errors across initial load, reload persistence, all 12 navigation tabs, task inspection, and responsive drawer interactions (`390x844` -> `1280x800`).
  - Browser Demo 1 (`Tell me about my computer.` -> `locrun_a92101a0-5`): returned `completed` (`5,787` tokens) displaying real CPU (`AMD Ryzen 5 7430U`), RAM, disk, OS (`Ubuntu 24.04.5 LTS`), network (`wlp1s0`), and uptime.
- **Live Scripted Qualification (`Demos 2–9` against live daemon + OpenCode):**
  - **Demo 2 (`ALHACKER-Demo` folder):** `task_71c178e8-ad43-40b2-b056-a3aa93cf327a` -> prompted human approval `appr_fb056a94-750:mkdir` -> confirmed -> directory created (`3,697` tokens).
  - **Demo 3 (Native Python bug fix):** `task_7ad4949d-9385-45d2-9599-b9f2553c4960` -> human approval `appr_b892c741-a31:edit` -> fixed `buggy.py` (`a + b` -> `a * b`) -> `python3 buggy.py` exited `0` (`ALL_PASS`).
  - **Demo 4 (OpenCode Specialist isolated app):** `oc_16393347-f33` (`routedEngine: "opencode"`) -> built `tasks.ts` + `tasks.test.ts` inside isolated `~/.alhacker-studio/workspaces/demo-task-app-...`, `bun test` exited `0`.
  - **Demo 5 (Persistent execution & reload persistence):** `task_845989d3-cb02-47fa-afa7-5f384f980e22` completed cleanly on daemon; browser reload retained authenticated session and conversation history.
  - **Demo 6 (Memory):** Stored `"Demo Decision"` and recalled via `/api/memory?q=studio.sqlite` (`1` match).
  - **Demo 7 (Scheduled 1-minute automation):** `auto_5b81688d-ac55-4034-b3ca-70d9912c6f00` (`every:1m`) fired task `task_baf104fd-843b-4dd0-b571-2f8e0d88be2d` (`completed`), created `1` persistent harness notification, and was cancelled afterward.
  - **Demo 8 (Condition trigger):** `auto_2d376298-6d65-4946-aeab-07e2ff19b448` (`When file "trigger.flag" exists`) fired once (`runCount: 1`, `task_dee35171-eb07-4def-af46-735a821f8ebb` `completed`), did not duplicate when untouched, and was cancelled afterward.
  - **Demo 9 (Routing):** Verified deterministic selection (`ALHACKER` vs `OpenCode`).

## Honest Limitations & Boundaries
- **Daemon `shell`:** Host kernel denies unprivileged `bwrap` (`bwrap: setting up uid map: Permission denied`), so managed daemon tasks cannot run arbitrary `shell` commands (`Demo 3` edited `buggy.py` via native `edit`, while script execution ran outside managed MCP tools). `LocalOperatorAdapter` invokes `bun run src/cli/index.ts` directly in source checkouts and `bun run build` has also updated `dist/alhacker` to the `16`-tool / SQLite-hardened build.
- **Automation boundaries:** Persistent daemon automations run on `alhacker` (not delegated to OpenCode). Cancelling an automation moves it to `cancelled` (hard deletion is not exposed by the harness MCP protocol).
- **SSE reconnect note:** During forced browser reloads, Chromium HUD logs a normal aborted `GET /api/events` transport teardown before the new `EventSource` opens cleanly.
