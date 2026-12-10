# Changelog

## Unreleased

- Preserve existing file permission bits during atomic edits, writes and patches; reject stale replacement snapshots and require explicit overwrite; preserve compacted conversation context when forking sessions.

- Enforced read-only Plan mode in the permission engine and dispatcher for legacy profiles and hidden mutating MCP tool calls.
- Make the Bun executable available read-only to sandboxed shell commands without exposing its parent directory.

- Retired the Studio, scheduler, daemon and external coding adapter from the active tree, retaining their Git history and historical database data; removed the cron dependency.

- Refuse tool execution when a model stream terminates abnormally or lacks a finish event, preventing side effects from partial responses.
- Removed obsolete assistant prompts and OpenCode configuration from the active coding profile and package surface; legacy profile values resolve to coding.

- Removed external coding delegation from the native runtime and CLI, disconnected ordinary CLI startup from the automation daemon, and removed daemon-related CLI and terminal commands. The wider coding-only migration remains in progress.
- Fixed SIGINT cancellation for headless runs that create a new session.
- New and resumed sessions execute as the coding agent, while historical profile values remain in the database. Personal and scheduled tools are no longer registered in the default runtime.

- Began the native coding reset: the coding profile now receives execution-first software engineering instructions without a recommendation to delegate complex work to an external coding agent. Other profiles and external delegation are not yet removed.

- **Unified ALHACKER agent (`unified`)**: added a genuine runtime superset profile and made it the default for new interactive/headless sessions; `coding` and `personal` remain supported specialized profiles. Unified sessions receive all tool categories, merge project/user memory, include `AGENTS.md`/skills, retain Plan read-only isolation, and expose 18 compact core tools with progressive discovery for the rest. Added `/unified`, three-profile `/agents`, `sessions set-profile`, `config set-default-profile`, and preserved existing session history.
- **Production execution-first system prompt**: added `src/core/agent/system-prompt.ts` and wired it through `profiles.ts` → `context/assembler.ts` → `agent/loop.ts`. Explicit objective understanding, capability discovery before refusal, autonomous execution/verification, computer interaction, delegation policy, memory/tasks/automation, trust boundaries and error diagnosis.
- **Native OpenCode delegation + Studio sharing**: `src/core/delegation/opencode.ts` owns structured argv, workspace-scoped `OPENCODE_PERMISSION`, restricted env, JSON event streaming, timeout and SIGTERM/SIGKILL cancellation. Added `delegate_opencode` and `alhacker opencode`; refactored Studio's adapter to wrap the same engine.
- **Automation and schedule tools**: `schedule_task`/`schedule_manage` create and manage real persistent scheduled tasks; `automation_create`/`automation_manage` call the existing daemon automation engine through the local control socket (no second queue). Active workspaces are registered with matching profile/mode projects for daemon execution. `background_task_submit/status/result/cancel/list/continue` bridge the existing daemon task queue; workspace-lock conflicts defer and retry instead of failing the task, and completed schedule runs are reconciled into schedule history.
- **Terminal execution visibility**: tool events now carry a bounded, redacted output preview; shell/MCP output is visible inline (expandable with `Ctrl+E`); new `delegation.progress` events render actual OpenCode tools, steps and completion status while preserving Ink & Ember.
- **Studio repair and local research routing**: deleted Studio demo workspaces are filtered/recreated, stale harness project ids are validated, and general/web research now routes to the local unified/Personal runtime (`web_fetch` first, Playwright for interactive pages) instead of being forced through OpenCode or the workspace-only daemon queue. OpenCode explicitly selected for non-coding work shows a warning and is rerouted. Verified Studio travel research against `pkbuses.com` (Waraich Express Gold Class, Rs. 930) plus computer inspection and the human approval/mkdir flow.
- **Opt-in local trust policy**: `permissions.trustedWorkspaceWrites`, `trustedWorkspaceCommands`, `trustedMcpServers`, `trustedDesktopActions`, `trustedWebTools` (default off; `alhacker config trust-local`). It reduces routine confirmation for authorized local work while keeping Plan mode, deletes, sensitive paths, external targets, privilege escalation, package installs, Git push and managed/remote execution gated.
- Added regression coverage (`tests/unit/unified-agent.test.ts`) and updated TUI/slash/default-profile tests.

- Fixed multi-process SQLite concurrency (`SQLITE_BUSY_SNAPSHOT` / `"database is locked"`) in `HarnessDatabase` (`src/infrastructure/database/sqlite.ts`), `HarnessRuntime` (`src/core/runtime.ts`), `src/cli/commands/doctor.ts`, and read-only `src/cli/index.ts` subcommands: configured `PRAGMA busy_timeout = 5000` prior to read-only `journal_mode` check, eliminated redundant schema migration write locks when up-to-date, converted read-then-write transactions (`appendMessage`, `upsertMemory`, etc.) to `tx.immediate()`, added `skipReconcile: true` for read-only CLI commands, and added per-run SQLite lock leases (`local-run-locks/{runId}.sqlite`) protecting active multi-process runs during `reconcileInterruptedRuns`.
- Isolated `tests/unit/tui.test.tsx` (`ALHACKER_HOME` / `ALHACKER_DATA_DIR`) from live host daemons and added cross-process SQLite concurrency regression coverage in `tests/integration/sqlite-concurrency.test.ts`.
- Added a persistent daemon with registered workspaces, restart recovery, scheduling, client credentials, and local approval management.
- Added MCP stdio and Streamable HTTP server transports with twelve tools for submitting and managing persistent work, selecting projects, inspecting approvals, and using client-scoped memory.
- Added persistent task, project, and approval controls to the CLI and Ink & Ember TUI.
- Repaired provider history on continuation when a previous run stopped before confirming a tool result.

- Added worker shutdown that waits for active runs to terminate and persist their outcomes.

- Fixed sandbox execution of approved binaries installed outside standard system paths by mounting only the executable read-only.
- Added an internal asynchronous queue worker using the existing runtime, with event-based progress, cancellation and authorization revalidation. It is not yet exposed as a daemon or MCP service.

- Added an internal SQLite-backed external task queue foundation with owner-scoped lookup, idempotent submission, atomic workspace-aware claiming and explicit interruption recovery. This is not yet connected to an execution service or public interface.

### Token Optimization, Per-Request Telemetry, Personal Desktop/Media & MCP Verification
- **Token Optimization & Telemetry (`src/config/schema.ts`, `src/core/tools/registry.ts`, `src/core/agent/loop.ts`, `src/core/agent/profiles.ts`, `src/core/context/assembler.ts`, `src/core/skills/engine.ts`, `src/core/telemetry/usage.ts`, `src/infrastructure/database/sqlite.ts`):** Enabled `progressiveTools.enabled = true` by default (`10` Coding Build / `6` Coding Plan / `16` Personal Build core tools), tightened profile prompts and core tool descriptions (`read`, `grep`, `shell`, `edit`, `write`, `glob`, `ls`), compacted skill metadata and `AGENTS.md` context (4k char cap), added stale `tool-result` model-input pruning, and added SQLite Migration v4 (`model_requests`) plus per-request component breakdowns across `RunResult`, `UsageSnapshot`, and `/stats`. Achieved **63.3%–76.9%** token reduction vs ALHACKER baseline and **89.4%–91.6%** fewer total tokens than OpenCode `v2.1.4` (`deepseek-flash`) across 3 identical tasks.
- **Same-Session Switching & Personal Capabilities (`src/tui/`, `src/core/tools/builtin/personal-ops.ts`, `personal-info.ts`):** Added `/coding` and `/personal` slash commands (`26` canonical commands), `Shift+Tab` / same-session transitions across `coding`, `personal`, `plan`, and `build`, added `open_url` and `media_control` (`playerctl` / MPRIS2 D-Bus / `pactl` / `amixer`), `.desktop` lookup in `launch_app`, rich `system_info`, and HTML-stripped `web_fetch`.
- **MCP Hardening, Playwright Preset & 10/10 Live Qualification (`src/core/mcp/client.ts`, `src/cli/index.ts`, `src/core/tools/builtin/discover-tools.ts`):** Prevented unhandled `AbortError` on mid-call timeout/cancellation, added `reconnectServer`, normalized `mcp:<name>` matching in `connectMatchingTrustedServers` and `ToolRegistry.searchCatalog`, raised `discover_tools` default limit to `30`, added `alhacker mcp preset playwright [--headless] [--trusted]`, and verified local stdio, Streamable HTTP (`@playwright/mcp --port` and HTTPS `mcp.deepwiki.com`), legacy SSE + Bearer auth + recovery, and 10/10 live `deepseek-flash` qualification checks (`99,090` tokens).

### P0 Stabilization & OpenCode Behavioral Parity
- Fixed React duplicate key bug (`line_3_span_0`) in `MarkdownText` (`src/tui/components/MarkdownText.tsx`) and added Markdown table, blockquote, and italic rendering with collision-free element keys.
- Stabilized OpenTUI rendering (`src/tui/app.tsx`): enabled `openConsoleOnError: false`, `consoleMode: "disabled"`, `autoFocus: false`, `useMouse: true`, active-TUI `console.*` redirection to `logs/tui.log`, `TuiErrorBoundary`, `minHeight: 0` + `layoutMode: "list"` `<scrollbox>`, `StatusLine` wrapping guard, drag-select/OSC52/`Ctrl+Y` copy, and uncontrolled multiline `<textarea>` composer with `Ctrl+V` clipboard paste.
- Switched default `coding` mode to `build` (`src/config/schema.ts`), expanded `~`/`~/` in `resolveCanonicalTarget`, added `mkdir` to `coding`, fixed `CheckpointManager` directory `EISDIR` crash (`src/core/sessions/checkpoints.ts`), permitted session grants on approved external read/write targets (`delete` and sensitive credentials remain strictly protected), and updated `CODING_PROFILE`/`PERSONAL_PROFILE` prompts (`src/core/agent/profiles.ts`).
- Added OpenCode behavioral parity upgrades: paginated directory reads + `offset`/`limit` aliases (`read`), `include` glob filter (`grep`), OpenCode `opencode.json` MCP importer (`src/core/mcp/importer.ts`, `alhacker mcp import <file>` enforcing `trusted=false` default), and attribution updates in `THIRD_PARTY_NOTICES.md` & `docs/UPSTREAM_REFERENCES.md`.
- Expanded benchmark qualification to 100 tasks (`100/100` mock pass) and verified targeted live `deepseek-chat` runs (`src/math.ts` fix, external `mkdir`, Plan->Build transition, streamed Markdown).

### Multi-Provider Expansion, CLI Refinement & Hardening (Milestones 1–7)
- Added multi-provider protocol adapters (`src/core/providers/`): `OpenAICompatibleProvider`, `OpenAIResponsesProvider`, `AnthropicProvider`, `GeminiProvider`, plus local server adapters (`OllamaProvider` with `/api/tags` + `/api/show`, `LmStudioProvider`, `LlamaCppProvider`, `VllmProvider`) and 20 built-in presets (`PROVIDER_PRESETS`).
- Extended `HarnessConfigSchema` (`src/config/schema.ts`) and `LocalCredentialStore` (`src/infrastructure/credentials/store.ts`) for custom `providers`, multi-env API keys, custom headers, `recentModels`, and `tools.webSearch`/`tools.weather` config.
- Upgraded provider/model TUI workflows (`src/tui/overlays/`, `src/tui/app.tsx`): searchable `/connect` with `+ Add Custom OpenAI-Compatible Provider` wizard, `/providers` live check/verify/disconnect, `/disconnect`, searchable `/models` with capability badges & manual model ID fallback, and granular verification states (`discovery_verified`, `inference_verified`, `insufficient_credits`, `auth_failed`, `rate_limited`, `unreachable`).
- Added cross-provider history sanitization (`src/core/context/sanitize.ts`) stripping foreign reasoning blocks when switching models mid-session, plus API request count / failed count / uncached input / elapsed duration telemetry in `UsageTracker` & `/stats`.
- Hardened `edit` (`src/core/tools/builtin/edit.ts`) with normalized line matching and line-numbered nearby-context mismatch hints, and completed Personal tools (`process_list`, `process_kill`, `launch_app`, `weather`, `web_search`).
- Added Ink & Ember `MarkdownText` code-block/heading/list rendering, scroll-position pause/follow indicator (`PageUp` / `End`), and real Linux PTY test coverage (`tests/e2e/pty-ui.test.tsx`) across `40x15`..`160x50`, `NO_COLOR`, `--no-unicode`, and `--reduced-motion`.
- Documented OpenCode (`b1134be8`, MIT) and OpenClaw (`52248514`, MIT) upstream research in `docs/UPSTREAM_REFERENCES.md` and `THIRD_PARTY_NOTICES.md`, plus `docs/PROVIDERS.md`, `docs/CUSTOM_PROVIDERS.md`, `docs/PROVIDER_COMPATIBILITY.md`, `docs/UI_ACCEPTANCE_REPORT.md`, and `docs/QUALIFICATION_REPORT.md`.

### Phases 6–8 — Personal Agent, MCP Extensibility, and Scheduler
- Fixed `/connect` credentials input to use a native OpenTUI `<input>` with bracketed paste (`Ctrl+Shift+V` / terminal paste) and `Ctrl+V` clipboard support.
- Fixed `/` slash completion list compression (`flexShrink: 0`), added an 8-item scrollable window (`1–8 of 18 · ↑↓ scroll`) with immediate single-arrow navigation, and enabled pressing Enter on a slash prefix (e.g. `/doct` -> `/doctor`) to execute the selected/unique match directly.
- Added Personal profile tools: `mkdir`, `move`, `copy`, `delete`, `batch_move` (preview & collision-safe), `metadata`, `system_info`, `datetime`, `web_fetch` (SSRF private/local host blocking), `memory_search`, and `memory_save`.
- Added `McpManager` (`@modelcontextprotocol/sdk` stdio client) with explicit `trusted` gating, restricted env, namespaced tools, and clean shutdown.
- Added bounded read-only `task` subagent (`explore` / `review`, max depth 1, parent abort propagation).
- Added persistent `TaskScheduler` (`every:Ns|m|h|d`, timezone validation, duplicate prevention, automatic pause on unapproved headless mutations) and `alhacker schedule` CLI commands.

### Phase 5 — Self-Development Candidate
- Added `bun run build:exe` compiling standalone host binary `dist/alhacker`.
- Added 20-task coding benchmark suite (`benchmarks/tasks.json`, `benchmarks/runner.ts`) covering all 8 engineering categories (`20/20` mock pass).
- Added own-repository dogfooding E2E test (`tests/e2e/self-development.test.ts`), `docs/SELF_DEVELOPMENT.md`, and `documentation`, `release-engineering`, and `reference-research` dev skills.

### Phase 4 — Core Ink & Ember TUI (v0.4 self-development candidate)
- Implemented OpenTUI + React Ink & Ember terminal interface (`src/tui/`) covering `UI01–UI18`.

### Phase 3 — Sessions, Context, and Skills (v0.3 coding beta)
- Added `ContextAssembler`, safe compaction, `SkillEngine` with 8 runtime skills, FTS5 `MemoryManager`, and session/skill CLI commands.

### Phase 2 — Safe Coding Tools (v0.2 coding alpha)
- Added `glob`, `read`, `grep`, `write`, `edit`, `apply_patch`, `shell`, `git_status`, `git_diff`, `todo`, `ask_user`, and `read_artifact`.

### Phase 1 — Core Runtime (v0.1 candidate)
- Added typed runtime event dispatcher, run state controller, `ScriptedMockProvider`, `DeepSeekProvider`, SQLite persistence, and headless CLI.

### Phase 0 — Foundation and Compatibility
- Initialized strict TypeScript + Bun 1.4.5 project, Biome 2.6.10, CI workflow, `AGENTS.md`, ADRs, and development skills.
