# Unified ALHACKER Agent

Updated 2026-12-08. This document describes the unified default agent, its runtime contracts, the local trust policy, OpenCode delegation, terminal visibility and the verified demonstration path.

## 1. Default experience

```sh
cd ~/Desktop/alhacker-harness
bun run dev
```

A new interactive session starts with:

- profile `unified`
- mode `build`
- the configured provider/model (for example `deepseek/deepseek-flash`)

The unified profile is a real runtime superset, not a renamed prompt:

- `ToolRegistry.list("unified")` includes every registered tool category.
- `ToolExecutor` accepts tools whose specialized `profiles` list was `coding` or `personal` when the active profile is `unified`.
- Plan mode restricts unified sessions to read-only tools exactly like Coding plan mode.
- Progressive discovery still controls the initial schema set; tools are unlocked per session with `discover_tools`.
- Memory context merges project-scoped facts for the active workspace with user-scoped preferences.
- `AGENTS.md`, skills, MCP servers, subagents, schedules, automations and OpenCode delegation are all reachable from the same conversation.

`coding` and `personal` remain available for compatibility:

```text
/agents        switch profile
/unified       switch this session to unified (history preserved)
/coding        specialized coding profile
/personal      specialized personal profile
/plan /build   mode changes (unified/coding stay in their profile)
```

Existing sessions are never rewritten automatically. A supported migration command updates their stored profile without touching history:

```sh
bun run src/cli/index.ts sessions set-profile <sessionId> --to unified
bun run src/cli/index.ts sessions set-profile --all --to unified
bun run src/cli/index.ts config set-default-profile unified
```

## 2. Production system prompt

The production instructions are assembled in:

- `src/core/agent/system-prompt.ts` — execution-first contract, objective understanding, capability discovery, computer interaction, software engineering, delegation policy, memory/tasks/automation, error diagnosis, tool-output trust, efficiency, communication, Plan/Build mode rules.
- `src/core/agent/profiles.ts` — applies those instructions to the unified profile and retains the specialized Coding/Personal prompts.
- `src/core/context/assembler.ts` — appends workspace path, scoped `AGENTS.md`, skill metadata, the extended-tool hint and relevant memory.
- `src/core/agent/loop.ts` — sends the assembled system prompt with each provider request.

The prompt explicitly requires discovery before refusal:

```text
A capability missing from the initial schemas is not necessarily unavailable.
Use discover_tools / skills / configured MCP integrations / subagents / OpenCode
before concluding an action is impossible.
```

## 3. Capability matrix (implemented)

| Category | Tools | Unified core | Progressive | Permission notes |
| --- | --- | --- | --- | --- |
| Files & search | `ls`, `glob`, `read`, `grep`, `write`, `edit`, `apply_patch`, `mkdir`, `move`, `copy`, `delete`, `batch_move`, `metadata` | most | patch/move/delete extras | Workspace writes gated by policy; delete never session-blanket |
| Terminal | `shell`, `bg_start`, `bg_logs`, `bg_stop`, `bg_list` | `shell` | background | Commands classified; destructive/privilege denied |
| System/desktop | `system_info`, `datetime`, `launch_app`, `open_url`, `media_control`, `process_list`, `process_kill` | system/launch/open/media | others | Desktop actions can be explicitly trusted |
| Browser / MCP | `mcp_<server>_*`, `mcp_list_resources`, `mcp_read_resource`, `mcp_list_prompts`, `mcp_get_prompt` | no | yes (`discover_tools("browser")`) | Trusted servers only; every call through central dispatcher |
| Web | `web_fetch`, `web_search`, `weather` | `web_fetch` | search/weather | Private/local hosts blocked in fetch |
| Memory | `memory_search`, `memory_save` | yes | no | Project/user scope; secret-like content refused |
| Documents | `doc_create`, `doc_inspect` | no | yes | Workspace-bounded safe writes |
| Schedules | `schedule_task`, `schedule_manage` | no | yes | Real `scheduled_tasks` records; daemon executes |
| Background tasks | `background_task_submit`, `_status`, `_result`, `_cancel`, `_list`, `_continue` | no | yes | Existing daemon queue; workspace-lock conflicts defer and retry |
| Automations | `automation_create`, `automation_manage` | no | yes | Calls the existing daemon control socket |
| Coding intelligence | `git_*`, `lsp_*`, `todo`, `skill`, `task` | no | yes | Subagents bounded; Git operations risk-classified |
| Delegation | `delegate_opencode` | no | yes | Workspace-scoped, approval, timeout, cancellation |

`defaults`: unified build exposes 18 core tools (~11k schema chars). Coding build/plan and Personal retain their previous compact sets. All other categories remain discoverable and are named in the extended catalog hint.

## 4. Local trust policy

Ordinary operations asked for confirmation on every call. The operator can now opt into an explicit local policy:

```sh
bun run src/cli/index.ts config trust-local
bun run src/cli/index.ts config trust-local --disable
```

Config (`~/.alhacker/config.jsonc`):

```jsonc
{
  "permissions": {
    "trustedWorkspaceWrites": true,
    "trustedWorkspaceCommands": true,
    "trustedMcpServers": true,
    "trustedDesktopActions": true,
    "trustedWebTools": true
  }
}
```

What it does:

- allows non-destructive writes whose canonical target is inside the active workspace;
- allows `shell` commands classified as ordinary workspace execution, excluding external absolute paths, home references, redirection, `rm`/`mv`/`chmod`/similar mutations, `git clean/reset --hard/checkout --`, network/package commands and sensitive credential/harness-private references;
- allows calls to already-trusted local MCP servers (for example Playwright);
- allows `launch_app`, `open_url`, `media_control`;
- allows read-only built-in web tools (`web_fetch`, `web_search`, `weather`) when enabled.

What it never does:

- bypass Plan mode;
- allow deletes, sensitive credential paths, traversal/symlink escapes, external workspace targets, privilege escalation, destructive commands, package installs or `git push`;
- apply to the managed daemon/MCP execution path or remote clients.

Project `.alhacker/config.jsonc` cannot enable this policy.

## 5. OpenCode native delegation

One shared adapter: `src/core/delegation/opencode.ts`.

- Native tool: `delegate_opencode` (unlock with `discover_tools("opencode")`).
- Studio wrapper: `studio/backend/adapters/opencode.ts` uses the same adapter for process spawn, JSON streaming, environment/permissions, timeout and cancellation.
- Explicit CLI override: `bun run src/cli/index.ts opencode "<objective>" --cwd <dir> [--read-only] [--model ...] [--json]`.
- Config preference: `bun run src/cli/index.ts config set-delegation auto|native|opencode`.

Invocation contract:

```text
opencode run --standalone --archived --format json [--auto] [--model ...] [--session ...] "<objective>"
```

- structured argv only; no shell string concatenation;
- `OPENCODE_PERMISSION` denies `external_directory`/`doom_loop`; read-only mode additionally denies edit/write/bash;
- harness credential/ALHACKER env vars and AWS keys are removed;
- SIGTERM then SIGKILL escalation; AbortSignal cancellation; hard timeout;
- actual JSON tool/text/step events are surfaced; tokens and cost are returned;
- output is redacted and bounded through the normal tool dispatcher.

`delegate_opencode` inputs: objective, workspace (inside the active workspace), `allowWrites`, optional model, timeout, optional continue session. It returns status, engine, OpenCode session id, tools, changed files, usage, error and exit status. The model is instructed to use it only for complex engineering and to verify results itself.

## 6. Terminal visibility

The Ink & Ember layout is unchanged. Execution visibility additions:

- actual tool target (shell command, file path, URL, MCP arguments) in the tool row;
- bounded output preview stored on `tool.completed` / `tool.failed` events;
- shell and MCP output previews shown inline (last 5 lines), expandable via `Ctrl+E`;
- exit code and duration from the real result;
- `delegation.progress` events render actual OpenCode activity:
  - started engine/workspace/mode
  - each real tool invocation
  - step token counts
  - completed/failed/cancelled state
- all previews and progress lines are ANSI-sanitized and secret-redacted; full output remains available through artifacts (`Ctrl+O`).

## 7. Persistent compatibility

- Schedules use the existing `scheduled_tasks` table and daemon `--schedules` queue. Background tasks use the existing `external_tasks` queue and worker.
- A daemon task that meets a workspace lock held by another local run is deferred and retried for up to five minutes instead of being marked failed; the task stays visible as queued with the wait reason.
- Automations use the existing daemon `ExecutionService`, `AutomationScheduler`, projects, approvals and notifications via the local control socket. The agent never creates a second queue.
- Schedule/automation creation ensures the active workspace is registered with a matching profile/mode project when the daemon is running.
- SQLite WAL, busy timeout, immediate read-then-write transactions, run leases and interrupted-run reconciliation are unchanged.
- No new database was introduced; schema version remains compatible.

## 8. Verification evidence (Linux x64, 2026-12-08)

Automated:

- `bun run format:check` — pass
- `bun run lint` — pass
- `bun run typecheck` — pass
- `bun test` — 136 pass, 1 opt-in skip, 0 fail (39 files)
- `bun run test:security` — 8 pass, 0 fail
- `bun run test:e2e` — 13 pass, 0 fail
- `bun run build` — 480 modules bundled
- `bun run doctor` — pass
- Studio: `bun run typecheck`, `bun test tests` — 11 pass
- New regression suite `tests/unit/unified-agent.test.ts` — 13 pass (unified visibility, plan isolation, trust policy, credential-command blocking, trusted web tools, memory, schedules, output preview, automation/background gateways, OpenCode fake-process parsing/cancellation)
- `tests/integration/external-task-worker.test.ts` — 4 pass, including workspace-lock defer/retry
- Studio API verification: travel research completed with source-backed fares; computer inspection completed; `mkdir` approval approved and the folder verified on disk.

Live unified sessions (`deepseek-flash`):

| Check | Observed result |
| --- | --- |
| Browser | `discover_tools("browser")` unlocked 25 Playwright tools; navigated YouTube, clicked a video, verified `{paused:false, currentTime:14.80, advanced:4.01}` |
| App launch | `launch_app code`; verified `/usr/share/code/code` PID `481272` alive with Wayland fd |
| System info | TUI unified session executed system_info and completed with `✓ done · 00:03`; actual Ubuntu/AMD Ryzen 5 7430U/7329 MB RAM/network values rendered |
| Files | `ALHACKER-Demo/notes.md` created and read back |
| Native programming | Python calculator + 13 unittest tests passed |
| Debugging | failing test observed → `edit` fix → tests passed |
| Document | `doc_create` markdown document, 2957 bytes verified |
| Memory | saved `mem_26eca6af-...`, retrieved exactly in a later session |
| Schedule | `schedule_task every:5m` registered; `schedule run-now` completed and history recorded; a daemon-fired `every:1m` schedule queued and completed with `lastOutcome=completed`; temporary tasks deleted |
| MCP | Playwright invocation and verification through the central dispatcher |
| OpenCode | real delegation (21 tool calls, 9 files); independent `bun test` 20 pass |
| Mixed objective | Python app created/tested/opened in VS Code/location remembered in one unified session |
| Cancellation | `sleep 60` interrupted; run `cancelled`; no marker process remained |
| Recovery | missing file error diagnosed, created, read back |

Automation daemon:

- application-event automation created and emitted; daemon executed the managed task; history `completed` and notification recorded; temporary automation cancelled.
- unified agent created a schedule/automation through the real tools, verified by `automation_manage` and direct SQLite read.

## 9. Studio compatibility

Studio now:
- filters deleted demo workspaces from the project picker and recreates missing Studio-managed workspaces when selected;
- validates the selected harness project instead of keeping a stale id;
- routes web/browser research and general questions to the local ALHACKER Personal runtime (`web_fetch` first, Playwright for interactive pages) rather than forcing them through OpenCode or the workspace-only daemon queue;
- keeps coding tasks on ALHACKER Native or OpenCode, with a visible warning when a non-coding task is explicitly selected for OpenCode;
- shows actual local/daemon/OpenCode statuses and results in the existing Studio pages.

See [studio/DEMO.md](../studio/DEMO.md) for the teacher demonstration flow.

## 10. Known limitations

- Linux x64 verified; native Windows/macOS runtime remains untested.
- `bwrap` is unavailable on the verification host (kernel uid-map denial), so host execution uses path + approval guardrails and honest unsandboxed disclosure.
- OpenCode must be installed and authenticated separately; delegation uses its configured model. It is not a sandbox for untrusted code.
- The daemon must be running for background schedule/automation execution; registration alone does not execute while the host/daemon is off. Managed background runs have no interactive approval channel, so planned monitor/report steps should be read-only; a mutating step pauses for operator approval instead of bypassing policy.
- Managed daemon/MCP tasks intentionally do not receive host desktop, third-party MCP, or delegation privileges.
- Document creation supports Markdown, JSON, CSV and plain text; PDF/binary office formats are not promised.
- Live cloud benchmarking of a large task suite remains opt-in to conserve API credits.

## 11. Demonstration script

```sh
cd ~/Desktop/alhacker-harness
bun run dev
```

Suggested single-session prompts:

1. `Open YouTube and play a music video. Verify paused=false and currentTime > 0 before reporting.`
2. `Tell me about my computer, then create ALHACKER-Demo in this workspace and write a summary in it.`
3. `Create a small Python calculator with tests, run the tests, open the project in VS Code, and remember where it is.`
4. `Schedule a task to inspect this project every 5 minutes. Show me the real task ID and next run, then delete it.`
5. `Build a complete task manager web app. Delegate the implementation to the OpenCode specialist, then inspect the files and run the tests yourself.`
