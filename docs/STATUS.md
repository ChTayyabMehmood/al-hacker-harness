# Implementation status

Updated 2026-12-08.

## Unified ALHACKER agent, execution-first prompt, native OpenCode delegation & automation tools — verified on Linux x64

- **Unified profile.** `AgentProfileIdSchema` now includes `unified`; new sessions default to `unified/build` (`src/config/schema.ts`). `ToolRegistry.list("unified")` exposes every registered tool category and `ToolExecutor` accepts specialized `coding`/`personal` tools for it. Unified Plan mode remains read-only. `DEFAULT_UNIFIED_CORE_TOOLS` holds 18 compact core tools; Git/LSP/background/documents/schedules/automation/MCP/browser/skills/subagents/delegation stay progressive via `discover_tools`. Memory retrieval merges project + user scope; `AGENTS.md` and skills are included. Existing sessions keep their stored profile; `/unified`, `/agents`, `sessions set-profile`, and `config set-default-profile` provide migration. TUI labels/help/Shift+Tab and the Welcome/Status lines now reflect unified.
- **Production prompt.** `src/core/agent/system-prompt.ts` implements the execution-first contract (objective understanding, discovery before refusal, autonomous execution/verification, computer/browser interaction, software engineering, OpenCode policy, memory/tasks/automation, error diagnosis, untrusted tool output, efficiency/communication, Plan/Build). It is assembled by `ContextAssembler` and sent by `executeAgentRun`.
- **OpenCode delegation.** `src/core/delegation/opencode.ts` is the single structured CLI adapter (availability, JSON events, workspace-scoped `OPENCODE_PERMISSION`, secret-stripped env, timeout, SIGTERM/SIGKILL cancellation, usage). Added native `delegate_opencode` (with `delegation.progress` events) and `alhacker opencode` override; Studio's `OpenCodeAdapter` now wraps the same adapter while retaining its DB/notification layer.
- **Automation/schedules.** Added `schedule_task`/`schedule_manage` over the existing `scheduled_tasks` store and `automation_create`/`automation_manage` over the existing daemon control socket. The local gateway auto-registers the active workspace with a profile/mode matching project for daemon execution. No second queue/scheduler/database.
- **Background tasks.** Added `background_task_submit/status/result/cancel/list/continue` over the existing daemon `external_tasks` queue. Workspace-lock conflicts now defer the task and retry for up to five minutes instead of marking it failed; `ExternalTaskStore.defer` + `claimNext(exclude)` support the retry without replaying uncertain effects. `ExecutionService.refreshScheduleRuns()` now reflects completed queued schedule runs back into `schedule_runs` and `scheduled_tasks.last_outcome`.
- **Execution visibility.** Tool events carry a bounded redacted `outputPreview`; TUI shows shell/MCP output inline and full detail with `Ctrl+E`; new `delegation.progress` events show actual OpenCode activity without changing Ink & Ember.
- **Local trust policy.** `permissions.*` switches (default off) via `alhacker config trust-local`: trusted workspace writes, ordinary workspace commands, trusted local MCP servers, and trusted desktop actions. Plan mode, deletes, sensitive paths, traversal/symlink escapes, external targets, privilege escalation, package installs, Git push, managed/remote execution remain gated.
- **Verification.** `bun run format:check`, `bun run lint`, `bun run typecheck`, `bun run build`, `bun run doctor`, `bun run test:e2e` (`13 pass`), `bun test` (`135 pass, 1 opt-in skip, 0 fail`, 39 files), new `tests/unit/unified-agent.test.ts` (`12 pass`), Studio typecheck + `bun test tests` (`11 pass`).
- **Live unified-session evidence (`deepseek-flash`, Linux x64):**
  - Playwright browser: `discover_tools("browser")` unlocked 25 tools; YouTube navigation/click; verified playback `{paused:false,currentTime:14.80,advanced:4.01}`.
  - VS Code: `launch_app code`, real PID `481272` alive with Wayland descriptor.
  - System/files: observed OS/CPU/RAM/disk/network; created and read `ALHACKER-Demo/notes.md`.
  - Real Ink & Ember TUI (PTY): a single unified session submitted a system_info request, rendered execution, and completed with `✓ done · 00:03`; final output contained actual Ubuntu/AMD Ryzen 5 7430U/7329 MB RAM/network values.
  - Native programming: Python calculator + 13 passing unittest cases. Debugging: observed failing test → `edit` → passing.
  - Document: `doc_create` produced/verified a 2,957-byte Markdown file.
  - Memory: saved `mem_26eca6af-e1e`; retrieved the exact fact in a later session.
  - Schedule: registered `sch_2a888480-378`; `schedule run-now` completed; history recorded; temporary task deleted. A daemon-fired `every:1m` schedule also queued and completed, with reconciled history/lastOutcome.
  - Background tasks: agent submitted real daemon task `task_0da738ee-...` (completed, 6 model steps/9 tools) and the queue bridge returned real task IDs. Workspace-lock conflicts defer/retry (integration test).
  - Automation: application-event automation executed by the daemon (`automation_runs` completed, notification recorded); unified agent created an automation under the active workspace project; temporary record cancelled.
  - OpenCode: real delegation (21 tool calls, 9 files); independent native `bun test` 20 pass; actual progress events visible.
  - Mixed objective: created/tested Python app, opened it in VS Code, saved location to memory in one unified session.
  - Cancellation: `sleep 60` run cancelled with no remaining marker process. Recovery: missing file diagnosed, created, read back.
- **Configuration applied on the verification host:** `defaults.profile=unified` and `permissions.*=true` in `~/.alhacker/config.jsonc`; no existing session/history or database was deleted.

See [Unified ALHACKER Agent](UNIFIED_AGENT.md) for the full contract, tool matrix, limitations and demonstration script.

## Multi-process SQLite concurrency hardening — verified on Linux x64

- Fixed `SQLITE_BUSY` / `SQLITE_BUSY_SNAPSHOT` ("database is locked") during simultaneous TUI, daemon (`service_audit` / scheduler / automations), Studio, and CLI execution against `~/.alhacker/alhacker.sqlite`:
  - `HarnessDatabase` (`src/infrastructure/database/sqlite.ts`) now sets `PRAGMA busy_timeout = 5000` before checking `PRAGMA journal_mode` (only issuing `PRAGMA journal_mode = WAL` when not already `wal`) while preserving default SQLite `FULL` durability (`PRAGMA synchronous = 2`).
  - `migrate()` checks `sqlite_master` and `schema_migrations` read-only before opening an immediate transaction when migrations are needed, avoiding unnecessary write locks on already-current DB initialization.
  - All `HarnessDatabase` read-then-write transactions (including `appendMessage`, `upsertMemory`, `reconcileInterruptedRuns`, `createSession`, `deleteSession`, `saveContextSummary`, `recordToolCallOutcome`, `claimScheduleLease`, and `recordScheduleRun`) execute with `tx.immediate()`.
  - `HarnessRuntime` (`src/core/runtime.ts`) supports `skipReconcile: true` on read-only CLI commands (`doctor`, `sessions list`, `skills list/inspect`, `commands list`, `agents list`, `schedule list/history`, `mcp list/inspect`, `tasks list`) and holds cross-process `local-run-locks/{runId}.sqlite` (`BEGIN IMMEDIATE`) leases for non-managed runs so `reconcileInterruptedRuns` never interrupts active runs owned by another live OS process while still recovering crashed/orphaned runs.
- Verified in `tests/integration/sqlite-concurrency.test.ts` (`3 pass, 0 fail`), full suite `bun test` (`122 pass, 1 skip, 0 fail`), `bun run format:check`, `bun run lint`, `bun run typecheck`, `bun run build`, `bun run doctor`, and live simultaneous execution alongside running TUI, Daemon (`--port 7410 --schedules`), Studio, OpenCode (`v2.4.6`), and Xiaozhi (`alhacker mcp serve`).

## Persistent execution and MCP — verified on Linux x64

- SQLite migration 6 adds project registration and aliases, client identities and grants, managed session ownership, persistent approvals, and local audit records. The daemon uses the existing queue, worker, runtime, scheduler, and session store. It coordinates registered workspace execution with local Build runs, claims one task at a time, and waits for active work to stop during shutdown.
- Both official SDK MCP transports expose twelve task, project, approval, system, and memory tools. Submissions return a durable ID. Progress is derived from runtime events and persisted model and tool records. Result retrieval includes partial changes and artifact references. Cancellation and explicit continuation operate on the same persistent session. Startup resumes queued tasks and marks claimed work interrupted without replaying uncertain effects.
- A separate daemon process and independent SDK clients verified authenticated Streamable HTTP and stdio discovery, immediate submission acknowledgement, idempotent retry, cross-client task and memory isolation, local-only tool approval, a real file read and write, result retrieval, session continuation, cancellation, credential rotation, duplicate daemon rejection, and recovery after a forced process exit during a pending write. Independently queued work ran after restart, and explicit continuation kept the provider tool history valid without replaying the pending write. The test opened the real TUI in a PTY, confirmed daemon status, exited the TUI, and completed the work while the daemon remained running.
- Final automated check recorded 106 passes, one opt-in live-provider skip, and zero failures from `bun test`. The eight security checks, formatting, lint, TypeScript checking, bundle build, and standalone executable compilation passed. The compiled CLI started a detached daemon, registered and selected a workspace, queried MCP state, and shut it down. No paid API test was run.
- The managed tool set is scoped to authorized workspace work. Shell requires explicit strict bubblewrap configuration and an operator approval per command. Host desktop, third-party MCP execution, subagents, and outbound web tools remain on the local runtime. Streamable HTTP binds to loopback and uses provisioned bearer credentials. Non-Linux daemon behavior and live model inference through the service remain unverified.

See [Persistent execution and MCP](PERSISTENT_EXECUTION.md) for setup and command examples. The prior qualification evidence below is historical.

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
