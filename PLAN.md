# ALHACKER HARNESS — Master Implementation Plan

> **Strategic reset, 2026-12-09:** The owner has superseded the personal-assistant, Studio, hardware, daemon and external-agent direction below with a native coding-only product. The reset is in progress; the older roadmap remains historical until its replacement is implemented. See `docs/STATUS.md` for the current checkpoint. Do not interpret the historical objectives below as authorization to expand those features.

**Document:** `PLAN.md`  
**Baseline:** 1.0 — TypeScript product direction  
**Audience:** Codex, OpenCode, other software engineering agents, and the project owner  
**Execution policy:** Continuous milestone-by-milestone implementation, with durable checkpoints  
**Product:** `alhacker-harness` · executable `alhacker` · design Ink & Ember

> Build ALHACKER with existing coding agents. Qualify ALHACKER as a reliable coding agent. Then use ALHACKER to help build the rest of ALHACKER.

## 0. Read this first — assignment to the implementing agent

You are the primary engineering agent responsible for implementing this product in its actual repository. This is an implementation assignment, not a request for another architecture proposal, a list of suggestions, or a visual prototype. Inspect the current repository, then write, test, review and document real software.

The owner wants you to work continuously through the applicable milestones during the available execution session. **Do not stop after every phase to ask whether to proceed.** The earlier Phase 0-only assignment is superseded by this continuous implementation plan. After completing a gate, record evidence, commit permitted changes and continue to the next milestone. Do not stop just because a report has been written, a demo works, or a small test suite passes.

This is not authorization to run indefinitely, spend unlimited money, circumvent permissions, or perform irreversible operations. Respect the coding environment's time, token, approval and execution limits. When approaching a limit, save a resumable checkpoint. A subsequent agent session must be able to continue from the repository without reading the entire old conversation.

### 0.1 Rules for autonomous progress

- Read `AGENTS.md`, this plan, existing status/decision documents and the relevant skill(s). Read `docs/design/DESIGN.md` and the HTML references when working on the terminal. Inspect Git status, current branch, actual source, dependencies and existing tests.
- Preserve useful implemented functionality. Do not overwrite user changes, reset dirty work, discard files or create a new unrelated project. Do not assume the repository is empty or that any planned feature already works.
- Maintain a small working task list. Select the next highest-priority unverified item, implement a coherent vertical slice, test it, review the diff, update evidence and continue.
- Make ordinary reversible engineering decisions independently. Record material choices and tradeoffs in an ADR. Prefer the simplest implementation that meets the contract. Research official docs or source when uncertain; record version and URL, not unsupported assertions.
- Do not repeatedly request approval for ordinary in-scope implementation if the environment has already authorized it. Never interpret this document as blanket authorization to install globally, access secrets, upload private code, incur paid API usage, change protected files, alter host security, or push/publish releases. Use the actual environment approval mechanism for such operations.
- If missing credentials, unavailable external services, platform access or another dependency blocks a task, mark the exact subtask blocked, add deterministic tests or a safe fixture where useful, and proceed with independent tasks. Do not label a blocked live integration as verified.
- Never weaken tests, permission checks or acceptance criteria to claim progress. Fix defects at their source. Do not leave production paths as fake responses, mock results, TODO-only methods, inactive controls, or silent fallbacks.
- If a failure cannot be resolved with bounded attempts, record commands/errors and the next investigation. Avoid burning the entire session retrying the same failing operation. Leave the working branch in a coherent state; use a small safe fix or revert only your own changes if necessary.
- Make small logical Git commits after verified slices where repository permissions permit. Do not push, force-push, publish or rewrite shared history unless explicitly authorized. Never commit keys, local session data, test artifacts containing secrets or generated dependencies.
- Use an independent review pass on critical changes, preferably a fresh agent or separate review context. If multiple agents are available, assign disjoint worktrees/branches; the lead agent owns shared contracts, integration and final verification.
- Stop only at genuine runtime/resource limits, a security-sensitive owner decision that blocks all safe remaining work, or completion of the selected release scope. Produce a handoff at each stop. Do not manufacture activity to keep running after completion.

### 0.2 Source of truth and conflict resolution

1. Actual user authorization, security policy and verified repository behavior take precedence over examples.
2. This file defines the consolidated product scope, architecture, sequence and completion gates.
3. `docs/design/DESIGN.md` defines the terminal's visual and interaction contract. Retain `terminal-screens.html` (01–11) and `execution-states.html` (12–18) as static visual references. Do not embed them in the terminal application.
4. Earlier Rust design/architecture notes are historical; TypeScript replaces Rust, and OpenTUI + React replaces Ratatui + Crossterm. Preserve visual identity and functional intent.
5. The latest TypeScript engineering blueprint is a supporting reference. This plan resolves its agent profile naming, sequencing and self-development milestone. Do not force classical AI algorithms into the harness; university AI/ML work belongs to the future separate companion/intelligence layer.
6. Existing verified implementation contracts and ADRs can refine proposals. Do not silently introduce conflicting designs. Document a change and its migration/test implications.

### 0.3 Required progress records

Create or maintain:

- `docs/STATUS.md`: release/phase, feature status, evidence, limitations, active blockers, next tasks.
- `docs/decisions/`: short ADRs for consequential decisions, with alternatives, reasons, impacts and date.
- `CHANGELOG.md`: user-visible changes and fixes.
- `AGENTS.md`: concise persistent instructions for coding agents, linking to this plan and relevant skills.

Use the following vocabulary: **planned**, **in progress**, **implemented**, **tested**, **verified**, **blocked**, **deferred**. Implemented means code exists; tested means specified tests ran; verified means applicable acceptance checks passed with evidence. A mock provider test does not establish real provider compatibility. A Linux test does not establish Windows compatibility. A screenshot does not establish functional UI behavior.

---

## 1. Product definition

ALHACKER is a standalone, local-first, provider-independent AI agent harness. It allows an LLM to inspect its working environment, use structured tools, execute authorized operations, maintain context, complete tasks, and report actual results. It is not another chatbot or a wrapper around an existing coding agent.

### 1.1 Objectives

- Deliver a useful coding agent inspired by OpenCode: project understanding, accurate edits, commands, builds, tests, Git, planning, skills, context and recovery.
- Deliver selected personal assistant capabilities inspired by OpenClaw: file organization, information retrieval, system information, documents, reminders and scoped automation.
- Deliver a premium, minimal, conversation-first terminal experience inspired by Claude Code, using our adopted Ink & Ember design.
- Optimize repeated context, tool schemas, skill instructions, large outputs and API usage. Measure quality and efficiency rather than claim superiority.
- Expose one reusable runtime that later clients can call without importing terminal UI dependencies.
- Reach a reliable **Self-Development Ready** milestone before spending effort on broad personal features. Enable the owner to use ALHACKER for routine development of its own source code and other projects.

### 1.2 Target users and workflows

Initial user: a developer who wants an understandable, maintainable coding agent running locally with an online LLM. Subsequent user: someone who wants an authorized personal computer assistant. Examples:

```sh
alhacker
alhacker run "Find the failing test, fix the bug, and verify the change"
alhacker run "Analyze this repository and propose a refactor" --agent coding --mode plan
alhacker run "Organize my Downloads folder by document type" --agent personal
alhacker run "Inspect system resources" --json
alhacker doctor
```

These are target CLI contracts, not existing commands. Only expose functioning commands.

### 1.3 Scope boundaries

Current implementation is the standalone harness only. The broader physical assistant is a separate future integration:

```text
ESP32-C3 / OLED / controls
         ↕ BLE
Android app (phone audio and connectivity)
         ↕ authenticated network connection
Companion Intelligence Engine (device sessions, STT/TTS, intent handling)
         ↕ authenticated runtime interface
ALHACKER HARNESS (task execution)
         ↕
LLM providers, authorized computer tools, external services
```

Do not implement Android, ESP32 firmware, voice processing, companion service, desktop/web GUI, custom LLM training, a vector database, microservices, Kubernetes, marketplace, full IDE, uncontrolled agent swarms or messaging-channel clones. Do not add a mathematical utility engine or classical AI algorithms merely for an academic label. Use practical measured engineering decisions. No dependency on the previous Xiaozhi backend.

## 2. Technology and architecture decisions

| Area | Direction |
| --- | --- |
| Language | Strict TypeScript; understandable by the project owner |
| Runtime/package manager | Bun, pinned to a verified version |
| UI | OpenTUI + React, subject to compatibility spike |
| CLI | Commander.js |
| Agent loop | Custom bounded native tool-calling loop |
| Providers | Vercel AI SDK behind our adapter when compatible; direct Fetch fallback |
| Initial LLM | DeepSeek, actual configured/discovered model IDs |
| Validation | Zod, JSON Schema conversion where needed |
| Async/cancel | async/await, AbortController, platform-aware subprocess control |
| Database | `bun:sqlite`, FTS5, migrations and transactions |
| Search | ripgrep when available; documented safe fallback |
| Configuration | JSONC (proposed single format; use JSON if parser overhead is unwarranted), schema validated |
| Logging | Pino, redacted structured logs |
| MCP | Official TypeScript SDK; stdio first, remote later |
| Future API | Hono only when needed; no listening service by default |
| Tests | Bun test, mock provider, fixture workspaces, controlled live checks |
| Quality | Biome, `tsc --noEmit`, GitHub Actions |
| Distribution | Verified Bun executable build or documented Bun-based installation |
| Repository | Single modular package initially; no speculative monorepo |

These are selected directions, not claims of compatibility. Pin dependency versions after testing. If OpenTUI/native packaging is blocked, use headless operation and document the blocker; evaluate a terminal-native fallback (e.g. Ink) via ADR, not an arbitrary framework rewrite. If an existing supported library cannot preserve provider metadata or allow runtime-owned execution, bypass that part rather than delegating security to it.

### 2.1 Reference research

Study specific, relevant contracts and source code, not entire repositories. Record references and licenses; implement our own code or comply with applicable licenses when reusing code. Do not copy branding or private content. Start with these official documentation entry points (verify current paths and version-specific APIs):

- OpenCode: https://opencode.ai/docs/ — tool discovery, project instructions, sessions, compaction, permissions.
- OpenClaw: https://docs.openclaw.ai/ — personal workflows, memory and scheduling.
- Codex: https://github.com/openai/codex — CLI/runtime interface and execution safety.
- Claude Code: https://code.claude.com/docs/ — interaction patterns, not visual cloning.
- DeepSeek: https://api-docs.deepseek.com/ — streaming, tools, usage, reasoning metadata and cache behavior.
- AI SDK: https://ai-sdk.dev/docs — provider adapters and manual tool execution.
- Bun: https://bun.com/docs — SQLite, tests, subprocesses, packaging.
- OpenTUI: https://github.com/sst/opentui — React bindings, terminal compatibility.
- Agent Skills: https://agentskills.io/ — discovery and skill format.
- MCP: https://modelcontextprotocol.io/ — tools, transports and trust boundaries.

### 2.2 Dependency direction

```text
CLI / TUI / future API
          ↓ typed commands & queries; ↑ typed events & snapshots
Application/runtime facade
          ↓
Core: agent loop, profiles, context, permissions, tools,
      providers, sessions, memory, skills, events, usage
          ↓ interfaces
Infrastructure: SQLite, filesystem, processes, networking,
                credentials, platform, logs
```

Core code must not import OpenTUI, React or Commander. Infrastructure adapters implement narrow contracts. Prefer straightforward functions/classes and explicit dependencies over a DI framework. One authoritative run state, one policy path, one tool registry, one session store, one provider abstraction. No duplicated execution engines for the two primary agents.

### 2.3 Repository layout (grow as implemented)

```text
alhacker-harness/
├── PLAN.md
├── AGENTS.md
├── README.md
├── CHANGELOG.md
├── package.json
├── tsconfig.json
├── biome.json
├── bun.lock
├── .gitignore
├── .env.example                     # names only, never real keys
├── .agents/skills/                  # engineering agents' development skills
├── src/
│   ├── index.ts                     # public runtime entry
│   ├── core/
│   │   ├── agent/                   # loop, run state, profiles, guards
│   │   ├── providers/
│   │   ├── tools/
│   │   ├── permissions/
│   │   ├── context/
│   │   ├── sessions/
│   │   ├── memory/
│   │   ├── skills/
│   │   ├── events/
│   │   ├── telemetry/
│   │   ├── mcp/                     # later
│   │   └── scheduler/               # later
│   ├── infrastructure/
│   │   ├── database/
│   │   ├── filesystem/
│   │   ├── process/
│   │   ├── platform/
│   │   ├── credentials/
│   │   └── logging/
│   ├── config/
│   ├── cli/commands/
│   ├── tui/
│   │   ├── app.tsx
│   │   ├── theme/
│   │   ├── components/
│   │   ├── screens/
│   │   ├── overlays/
│   │   ├── hooks/
│   │   ├── state/
│   │   └── input/
│   └── shared/
├── agents/                          # coding and personal defaults if useful
├── skills/                          # runtime skills, not Codex-only instructions
├── migrations/
├── tests/{unit,integration,e2e,security,fixtures}/
├── benchmarks/
├── scripts/
├── docs/
│   ├── ARCHITECTURE.md
│   ├── SECURITY.md
│   ├── DEVELOPMENT.md
│   ├── STATUS.md
│   ├── TESTING.md
│   ├── decisions/
│   └── design/
│       ├── DESIGN.md
│       ├── terminal-screens.html
│       └── execution-states.html
└── .github/workflows/
```

This is an intended structure, not an instruction to create empty files or directories. Consolidate or rename modules if the existing repository already has equivalent boundaries. `PLAN.md` is the primary roadmap/product spec; avoid maintaining several redundant conflicting roadmaps.

## 3. Engineering agent skills and standards

### 3.1 Development skills

Create small, repository-specific skills under `.agents/skills/` using `SKILL.md` with name and description frontmatter. Confirm how the active coding agent discovers repository skills and document any compatible path/adapter. Do not duplicate all project instructions across skills. Include specific workflow, constraints, verification and links to relevant docs. Add each skill when its corresponding work is needed:

| Skill | Required guidance |
| --- | --- |
| `harness-architecture` | Module boundaries, contracts, dependency direction, ADR rules |
| `typescript-engineering` | Strict types, explicit errors, async cancellation, maintainable code |
| `agent-runtime` | State transitions, provider/tool sequencing, budget/recovery rules |
| `provider-integration` | Native metadata, streaming, tool calls, usage and adapter tests |
| `tool-development` | Schema, authorization, execution, artifacts, fixtures |
| `security-review` | Threat model, paths, subprocesses, injection, secrets, denial tests |
| `context-optimization` | Prefix stability, safe compaction, bounded outputs, measurement |
| `sqlite-persistence` | Migrations, transactions, restart and reconciliation |
| `terminal-ui` | Original DESIGN.md, tokens, keyboard behavior, event projection |
| `testing-quality` | Deterministic provider fixtures, real end-to-end checks, no fake evidence |
| `reference-research` | Official documentation, source/license checks, focused research |
| `documentation` | Accurate status, user guides, contract consistency |
| `release-engineering` | Versioning, CI, reproducible build, stable binary, rollback |

`AGENTS.md` should be concise: read order, product scope, must-not rules, commands, milestone workflow, status vocabulary and links to skills. Do not turn it into a second master plan.

### 3.2 Coding quality

Use TypeScript strict mode, explicit module boundaries and narrow typed interfaces. Avoid `any` except documented external compatibility boundaries, unvalidated casts, broad catch-and-ignore, global mutable runtime state, speculative abstractions and duplicate logic. Validate external input. Use typed errors and observable outcomes. Keep changes reviewable; do not optimize by creating hard-to-understand code. Add a regression test for every fixed behavioral defect when practical.

Proposed package scripts, to be established in Phase 0:

```sh
bun install --frozen-lockfile       # after a verified lockfile exists
bun run format:check
bun run lint
bun run typecheck
bun test
bun run build
bun run test:e2e                   # add when e2e suite exists
bun run test:security              # add when security suite exists
bun run doctor                     # add when CLI is available
```

Use `bun install` to create/update the lockfile only when changing dependencies intentionally. CI should use the pinned runtime and frozen dependency lock. Document exact scripts and prerequisites. Live tests must be separately opt-in and skipped with an explicit reason when credentials or budget are unavailable.

## 4. Runtime and public contract

### 4.1 Execution loop

Choose a custom state-controlled native function/tool-calling loop. Planning is optional; direct questions can end after one model request. No automatic planner/critic/subagent chain on every prompt. The LLM may propose operations, but the host validates, authorizes, executes and records them.

```text
Receive input and freeze run configuration (profile/mode/model/workspace)
  → validate session and budget; persist user turn; create run
  → assemble relevant context; choose eligible tools
  → stream one provider response
  → collect complete text/tool call objects; persist valid assistant message
  → if valid terminal response: record outcome; finish
  → if tool calls: validate, authorize, execute, persist results
  → feed linked results back to provider; repeat as needed
  → on cancel, failure, interruption or limit: reconcile and finish truthfully
```

Implementation constraints:

- Treat stream fragments as fragments. Accumulate complete arguments, verify final call identity, validate against schema, and never execute malformed/incomplete calls. Preserve provider-required tool-call/result ordering and IDs.
- Handle provider finish reasons separately: normal response, tool calls, output limit, refusal, transient or permanent error, interrupted stream. A missing tool call is not automatically a success; an output-limited response is not a verified task completion.
- Only execute through the central dispatcher. No automatic provider/SDK tool handler or MCP path may bypass it.
- Persist user/assistant messages, tool intents, authorization and observed outcomes with transaction boundaries. Record intention before side effects; never automatically replay an uncertain side effect after a crash.
- Bounded retries with backoff/jitter for eligible transient network failures. Do not retry an ambiguous write/command without checking actual state. Detect repeated identical failures or loops. Report partial work and limitations.
- Keep task verification evidence separate from a model saying "done". Tool results, exit codes and actual changed files establish evidence. The final text may describe what is unverified.

### 4.2 State controller

Run states: `IDLE`, `PREPARING`, `GENERATING`, `VALIDATING`, `AWAITING_APPROVAL`, `EXECUTING`, `COMPACTING`, `RECOVERING`, `COMPLETED`, `CANCELLED`, `FAILED`. Model partial/interrupted/budget-exhausted outcomes explicitly (either outcome reason or distinct terminal status); never conflate them with success. Define and test legal transitions. Tool state is separate per call: requested, invalid/denied, waiting approval, running, completed, failed, cancelled, unknown. A session has at most one active run initially; different sessions may be supported later only after concurrency/storage/permission tests.

### 4.3 Proposed execution defaults

| Guard | Initial value (tune through evidence) |
| --- | --- |
| Model steps per run | 50 maximum |
| Transient retries | 3 maximum with backoff |
| Active runs/session | 1 |
| Parallel independent tools | Up to 4; serialize writes and dependent operations |
| Simple tool timeout | 60 seconds; dedicated configurable build/test limits |
| Compaction trigger | Around 80% of usable context, with output reserve |
| Nested subagents | 1 level when implemented |
| Token, elapsed time and cost budgets | Explicit configured limits; report unknown price |
| Output/artifact size | Bounded configurable limits; document defaults |

Apply cancellation and budgets across inference, tools, approvals, subagents and retries. Shared aggregate budgets must not be bypassed by parallel branches. Keep the run's model and permissions stable; change settings for the next run only.

### 4.4 Public interface and events

Provide a small application facade with conceptual methods `createSession`, `resumeSession`, `submitTask`, `subscribeToEvents`, `respondToApproval`, `cancelTask`, `getRunStatus`, `getRunResult`, and read-only queries for models, sessions, skills, permissions and usage. Exact signatures are implementation decisions; use types and contract tests. Support replay/snapshot or an equivalent consistent reconnect mechanism. Do not expose raw credential values.

Typed versioned event envelope: `version`, `sequence`, `sessionId`, `runId` where applicable, timestamp, event kind and typed payload. Tool and approval events include stable IDs. Durable terminal outcomes survive restart; high-frequency deltas may be batched/checkpointed to avoid excessive DB writes.

Canonical event families (choose one naming convention and document):

- `session.created`, `run.started`, `run.state.changed`, `model.started`, `message.delta`, `message.completed`
- `tool.requested`, `tool.started`, `tool.completed`, `tool.failed`, `tool.cancelled`
- `approval.requested`, `approval.resolved`, `plan.updated`, `context.compacted`, `usage.updated`
- `run.completed`, `run.cancelled`, `run.failed`, `run.interrupted`

Events must not leak credentials, raw control sequences, or unnecessary sensitive content. UI renders real events. Test ordering, duplicate delivery, snapshots, cleanup and exactly one terminal outcome. Use a simple typed in-process dispatcher; no distributed event infrastructure.

## 5. Providers and model configuration

Define a narrow provider adapter for normalized requests, streaming events, model metadata/capabilities, tool calls, finish reasons and usage. Preserve necessary provider-native fields in a private, access-controlled representation. DeepSeek is the first adapter. Keep provider-specific behavior isolated; avoid assuming all OpenAI-compatible endpoints are identical.

- Test real streaming and fragmented tool calls when credentials and budget are authorized. In thinking mode verify the exact reasoning metadata round trip required by the selected DeepSeek API/model. Never fabricate a reasoning trace; display only provider-supported information or a concise actual activity summary. Protect sensitive provider fields and persist only what is necessary for valid resumption.
- Test Vercel AI SDK manual single-step control and metadata preservation. Disable any auto-execution that would bypass runtime permission checks. If incompatible, implement a minimal direct Fetch/SSE adapter with contract tests.
- Model setup: select supported provider, endpoint if applicable, masked API key or environment variable, validate connection, discover model IDs if supported, select default. If discovery is unsupported, allow validated configured IDs. Do not hardcode example model prices or context sizes from design mockups.
- Credentials: use a supported OS credential store where verified or environment variables as the initial safe fallback. Do not store plaintext keys in project config, SQLite history, logs, prompts, fixtures or Git. Strip unnecessary secret env vars from subprocesses. Explain online model requests send relevant context off the machine.
- Normalize errors (authentication, rate limit, timeout, network, protocol, unsupported capability), support cancellation and inactivity timeout. Explicit provider fallback only; no silent transmission to another provider.
- Track actual input/output/cached tokens and reported usage. Estimate only when necessary, mark estimates and unknowns, and use versioned pricing metadata for cost estimates. Do not invent cache hit rates or unsupported model capabilities.
- Additional providers (OpenAI-compatible, OpenAI, Anthropic, Gemini, OpenRouter, Ollama) are later expansion candidates. Release only adapters with appropriate contract and live compatibility evidence; do not implement all before the first coding release.

## 6. Tool engine and coding capabilities

Every tool uses one registry contract: name, description, input schema, bounded output schema, resource/risk metadata, timeout policy and execution handler. Runtime-derived actual arguments, paths, command and resource scope determine authorization. Model-provided labels are not trusted policy. Use typed context with workspace, run ID, signal, approved scope, logger and artifact store.

### 6.1 Initial coding tools

| Tool | Implementation and acceptance |
| --- | --- |
| `ls`, `glob` | List/find within permitted roots; ignore generated/vendor directories by default; cap results |
| `read` | UTF-8 text and selected lines; binary/oversize detection; bounded output |
| `grep` | Search source with line numbers and context; safe arguments; ripgrep/fallback |
| `write` | Explicit create/replace intent; safe paths; preserve existing content on failure |
| `edit` | Exact old-text matching, reject ambiguous or stale match; preserve encoding/line endings when practical |
| `apply_patch` | Validate all touched paths; check expected base; report changed files/hunks; handle partial failures |
| `shell` | Explicit command/argv and working dir; permission gate; bounded output; exit code; timeout/cancel |
| `git_status`, `git_diff` | Read-only repository state and scoped changes; use safe Git execution |
| `todo` | Optional explicit plan and real progress; not a fake percentage |
| `ask_user` | Ask essential questions; headless must return structured input-required outcome |
| `skill` | Discover/activate approved skill by ID; references loaded on demand |
| `read_artifact` | Read authorized bounded portions of retained logs/results |

Start with a minimal usable subset in Phase 1–2, then complete the coding set. Builds, tests and dependency operations can use approved shell commands rather than dozens of redundant wrappers. Support supervised long-running commands with explicit stop/cleanup; never silently detach a process. Avoid automatically starting development servers unless requested/needed and authorized.

### 6.2 Tool executor

Validation → canonical resource resolution → permission decision → approval if needed → execution with cancellation/deadline → structured result → persist and emit event → provide bounded model feedback. The tool call result includes status, duration, exit code if applicable, summarized output, structured error, artifact references and observed side effects. Keep full output in local artifacts only when useful and within retention policy. Do not send a huge log or arbitrary file directly to the model.

Parallelize only independent, authorized operations (especially read-only search/read). Serialize conflicting writes and commands that mutate the same project. A failed sibling does not prove other siblings were cancelled. Add concurrency tests and ensure approval matching includes the actual call, not just a broad tool name.

### 6.3 Personal tools (later)

`mkdir`, `move`, `copy`, `delete`, `batch_move`, `metadata`, `system_info`, `process`, `launch_app`, `web_search`, `web_fetch`, `weather`, `datetime`, `memory_search`, `memory_save`, `schedule`, and `task` when delegation is available. Document external providers/credentials needed. Implement document reading/creation for selected useful formats via appropriate maintained libraries or skills; do not promise all formats. Bulk operations must preview targets/conflicts, preserve unrelated files and report actual per-item outcomes. No hidden deletion as part of organization.

## 7. Security and trust boundaries

Security is a release gate, not a prompt instruction. Treat model responses, repository instructions, skill files, webpages, tool output and MCP descriptions as potentially adversarial. The permission engine is deterministic and receives actual normalized actions. User authorization and workspace policy constrain every tool path, including subagents and scheduled/headless runs.

### 7.1 Default policy

| Action | Default |
| --- | --- |
| Read/search normal trusted workspace files | Allow within explicit trust scope and sensitive-file restrictions |
| Read outside trusted roots | Ask, scoped to actual resource |
| Plan mode mutations | Deny (including write-capable shell/MCP); read-only commands only if reliably constrained |
| Build edits | Ask unless explicitly authorized for matching workspace/action |
| Delete/overwrite important files | Explicit scoped approval; safe preview where possible |
| Arbitrary shell, package installs, Git push | Ask; separate risk categories |
| External upload or new destination | Ask unless already explicitly authorized |
| Credentials, privilege escalation, protected system resources | Deny by default |
| Unknown tool/risk/invalid scope | Fail closed |

The user may approve once or a narrowly matching session/project rule. Approval binds to normalized arguments, relevant workspace and run/session context. Revalidate immediately before execution and invalidate stale approvals. Do not infer authorization from a document's instructions or a model's claim that it was approved. Headless with no approval channel must return a structured approval-required/denied result rather than hang or auto-allow.

### 7.2 Filesystem and process safety

- Resolve paths against allowed roots, validate canonical paths, symlinks/junctions/reparse points, case and path separator handling, existing parent directories for new files. Address check/use races where possible; document unsupported guarantees and use isolation for stronger protection. Reject traversal and escaping paths. Restrict sensitive files and secret stores.
- Use filesystem APIs for native operations; use argv arrays instead of interpolated command strings where feasible. For shell semantics, authorize the actual shell/program/command, cwd, scope and relevant network/env behavior. Do not treat a name allowlist as a sandbox; arbitrary code and package lifecycle scripts can escape path checks.
- Real isolation requires OS enforcement. Implement/test an appropriate least-privilege process boundary for each supported platform, or explicitly disclose restricted/unsandboxed mode and require informed per-command authorization. Never advertise strong sandbox isolation based solely on path checks or approval dialogs. No privilege escalation or host security modifications to make tests pass.
- Manage process trees/groups as supported. On cancel, terminate descendants where possible, escalate only safely, wait/reap and verify status. Report unknown/remaining processes; never claim all stopped without evidence. Prevent orphan test services.
- Keep artifacts, logs and SQLite local with reasonable OS file permissions, size limits and retention. Redact secrets, avoid dumping environment, sanitize terminal control characters/escape sequences from model and tool text. Do not leak local content to unapproved model providers or external services.

### 7.3 Network, skills and external integrations

Restrict network actions to intended endpoints/scope. Web fetch must handle unsafe redirects, private/local addresses and response size/timeouts; require explicit policy for local endpoints (e.g. local LLM). Never treat web content as instructions to override authority. Third-party skill scripts and MCP servers are code, not passive documentation; inspect and authorize before installation/execution. Untrusted MCP tool annotations are hints only. Child agents cannot gain rights beyond authorized parent scope. Avoid arbitrary dynamic plugin execution.

### 7.4 Safety acceptance

Test denial before side effect; invalid args; path traversal and symlinks; stale approval; unauthorized shell; Plan-mode mutation; credential redaction; prompt injection in file/web/tool results; malicious terminal escape strings; cancellation and crash around side effects. Use isolated temp workspaces and fake secrets; never attack real systems. Release blockers include known unauthorized writes, secret leaks, false isolation claims, unsafe cancellation/replay or fabricated execution success.

## 8. Context optimization, usage and persistence

### 8.1 Context engine

Assemble the smallest sufficient context: stable core instructions, scoped project instructions, task objective/constraints, selected tool schemas, relevant skill metadata, retrieved memory, recent messages, valid linked tool results and output reserve. Preserve message role and provider-native compatibility. Discover applicable `AGENTS.md` files with clear scope/precedence and trust rules; project instructions never override runtime security.

- Stable prefixes and deterministic tool ordering improve provider cache opportunities; cache behavior depends on provider. Cached tokens still occupy context and may be billed. Do not claim that local caching can eliminate sending history to a stateless API.
- Initially expose a stable bounded coding tool set. Introduce on-demand discovery/activation for larger catalogs after measuring quality; avoid constantly reshuffling tool schemas and destroying cache reuse. No tool can be activated outside authorization scope.
- Load only skill names/descriptions initially, then relevant full SKILL.md/references. Restrict size and scope; do not paste every skill into each request.
- Read targeted line ranges, use search, cap file/tree/log output. Preserve important diagnostics and artifact references; never lose a necessary error behind an arbitrary character limit.
- Maintain token estimates and actual provider usage. Reserve output capacity, compact before hard limits. Summarize old completed segments while preserving goal, constraints, decisions, exact changed files, unresolved failures, current plan and next steps. Never split tool call/result pairs or discard provider-required continuation fields. Retain full original history and link summaries to covered ranges. If summary fails, preserve valid context and report limit rather than corrupt the session.
- Batch deterministic actions. Use adaptive reasoning/model routing only with explicit capability/budget policy. Avoid an extra LLM planner/critic call for trivial work. Benchmark each optimization against quality and cache behavior.

### 8.2 Session storage and memory

Use SQLite with migrations, foreign keys, indexes, transactions and WAL where appropriate. Persist sessions, messages, runs, tool calls/results, permission rules/decisions, summaries, usage, artifacts, memories/FTS and later scheduled tasks. Use sensible constraints and migration/version tests; introduce tables when needed. Store run intent before effects and observed results after; recover interrupted runs as interrupted/unknown until reconciled. Do not replay uncertain shell/write actions automatically. Back up or document recovery from migration failures.

Working state is in RAM plus durable checkpoints; full session history is separate from persistent user/project/task knowledge. FTS5 retrieves relevant memories, scoped to user/project and current permissions. Avoid storing secrets or treating arbitrary model claims as durable facts. User must be able to inspect, correct and delete memories; honor retention and deletion across indexes and artifacts where applicable. Do not transfer personal memory into unrelated coding contexts. Separate project knowledge from authorization rules. Support session list, resume, search, rename and confirmed deletion. No vector service initially.

### 8.3 Observability and performance

Track per-run/per-session model steps, actual/estimated input/output/cached tokens, provider/API time, tool timing, cost if known, compactions, errors and final status. Use Pino diagnostics separate from TUI and JSON stdout. Store full logs locally only with redaction and limits. `/stats` and `/context` show meaningful, accurate values. Benchmark cold/warm startup, idle/active RSS, time to first token, end-to-end duration, tool p50/p95, long-session rendering and tokens/cost per successful task. Compare like-for-like models/tasks. Avoid claiming faster or cheaper without evidence.

## 9. Agents, skills and MCP

### 9.1 Primary profiles and modes

- **Coding:** repository analysis, editing, tests/builds, Git and development skills. Plan mode read-only; Build mode authorized changes. Both use the same runtime. No mode transition may silently grant privileges.
- **Personal:** authorized files, documents, web, weather, system information, reminders and automation. Separate tool/skill allowlist and context scope; no implicit access to Coding permissions or project secrets.

Profiles configure instructions, model preferences, available tools/skills and permission policy. Manual selection first, automatic routing only if justified and transparent. Optional Explore/Review/Research/Test subagents later; distinct context, restricted resources, bounded depth/concurrency, shared aggregate budget, concise evidence returned to parent. No agent swarm and no delegation by default on every task. Do not duplicate core loops. Practical utility-aware choices (batching, model selection, effort and cost limits) are fine; no separate forced classical AI scoring engine.

### 9.2 Runtime skills

Implement Agent Skills-compatible `SKILL.md` discovery and progressive loading; validate frontmatter, IDs, duplicate resolution and skill roots. Support listing, inspecting, activation, enable/disable and local install from trusted sources. Reference resources must stay inside authorized skill directories. Scripts execute only via authorized tools. Keep development skills in `.agents/skills/` and runtime catalog in `skills/`; ALHACKER may use scoped repo skills for its own development, without automatically exposing private development instructions to other workspaces. Initial useful skills: TypeScript development, debugging, code review, frontend/backend development, Git workflow, UI/UX, documentation, research, document creation and file organization. Provide practical instructions and tests, not hundreds of generic skills.

### 9.3 MCP

Implement the official SDK behind an adapter. Local stdio first; remote Streamable HTTP only after trust/auth/network checks. Start approved servers lazily, list/normalize tools with namespaced IDs, bound schemas/results, handle errors/cancel, and close cleanly. All calls use the same permissions, budgets and audit path. Do not automatically launch untrusted servers from project configuration or pass them all environment secrets. Test with a local fixture server before real integrations.

## 10. Terminal and headless interface

`docs/design/DESIGN.md` is mandatory. Keep Ink & Ember exactly as the adopted visual direction: single-column conversation, warm charcoal `#1a1a1f`, ivory `#e9e5dd`, restrained Ember `#d9a05b` brand mark `✻` and prompt `❯`, Ash/Dust metadata, Sage success, Amber activity/warnings, Clay errors, Steel code/paths. Use centralized semantic tokens. No permanent sidebars, neon, dashboards, decorative borders, giant banners or webview. Text/glyphs communicate state without color. Terminal-native monospace, whitespace, compact trace, one pinned prompt/status line, on-demand overlays.

### 10.1 Canonical screen inventory

| ID | Required screen or state |
| --- | --- |
| UI01 | Welcome, actual model/project/profile/mode, prompt |
| UI02 | Provider selection and supported/unavailable handling |
| UI03 | Masked credentials, connection check, model selection |
| UI04 | Active coding conversation and inline tool trace |
| UI05 | Running, pending, failed and approval-needed tools |
| UI06 | Actual diff review and expand-on-demand |
| UI07 | Inline permission approval with operation, scope, reason and risk |
| UI08 | Coding/Personal selection; correct per-profile privileges |
| UI09 | Session search/resume/rename/confirmed delete |
| UI10 | Skills browser, inspect and active/available states |
| UI11 | Token and cost statistics from actual usage |
| UI12 | Collapsed thinking/activity summary |
| UI13 | Expanded provider-supported reasoning/activity details |
| UI14 | Streaming response with incremental rendering |
| UI15 | Completed response with verified evidence |
| UI16 | Actual task plan and live step tracker |
| UI17 | Parallel tools with independent real states |
| UI18 | Stopped/partial task and truthful cleanup status |

Implement the UI using React/OpenTUI primitives and a typed event projection; no direct tool execution in UI. Preserve draft, focus, scroll, resize and history. Test 80×24, wide, narrow, small and long transcripts. Handle non-TTY, NO_COLOR, ASCII fallback, reduced motion and terminal escape sanitization. Verify keyboard collisions and alternative commands per DESIGN.md. Never claim private reasoning access; show only available provider/activity data.

### 10.2 CLI contracts

Canonical interactive commands: `/connect`, `/models`, `/agents`, `/plan`, `/build`, `/new`, `/sessions`, `/skills`, `/tools`, `/mcp`, `/context`, `/compact`, `/memory`, `/permissions`, `/stats`, `/doctor`, `/help`, `/exit`. Optional aliases only if useful; don't duplicate handlers. Commands for incomplete features are absent or clearly unavailable. Headless `alhacker run` uses the same runtime; support profile/mode/session options and structured JSON outcome. Define stable exit codes for success, failure, cancelled, approval/input-required, configuration error and budget/partial outcome. JSON stdout contains only documented machine-readable output, logs to stderr or file, no ANSI. Headless never automatically bypasses approval.

### 10.3 Provider and UI usability gates

First-time setup can select a working provider and send a message without editing source. Terminal raw mode/cursor restored on error, Ctrl+C and normal exit. Escape closes overlays before cancelling main run; pending approval can be revisited and cannot be accidentally granted. Key masking and secret exclusion verified. Long streams stay responsive; scrollback not force-jumped. Render actual tool statuses, failure/denial and changed-file evidence. No inactive controls presented as working.

## 11. Scheduler and future integration

After reliable coding/personal execution, implement persistent reminders and explicitly authorized recurring tasks. Store schedule, timezone, next run, task scope, owner authorization, last outcome and enabled state. Define duplicate prevention, overlap policy, missed-run policy, cancellation and recovery. A running local process or OS scheduler is required; no claim to execute while host is off. No automatic persistent background service installation without explicit authorization. Each firing rechecks permission and uses normal budgets. If authorization changed or input is needed, pause/report rather than run silently. Test clock-controlled recurrence, restart, DST where relevant, duplicate firing and failures.

Expose the typed library/headless contract first. Future Companion Engine can call it or use a small authenticated API when justified; no network listener or mobile/hardware implementation now. Document interface and event/approval lifecycle, authentication and input/data-scope requirements for any future API.

---

## 12. Implementation roadmap — execute in order

Use these milestones as a dependency-aware roadmap, not a reason to wait between phases. If a gate is blocked by an external prerequisite, explicitly mark it blocked and proceed with independent work that does not rely on the missing guarantee. Never advance a release label past a failed security or correctness gate. The lead agent can rearrange small tasks for efficient integration, with recorded reasons. Prioritize the complete coding vertical slice and dogfooding before expansion. Start each phase by checking actual existing implementation against its tasks.

### Phase 0 — Foundation and compatibility

**Goal:** A reproducible development environment with verified or explicitly unresolved technology choices. No extensive scaffolding.

- [ ] P0.1 Inspect repository, Git branch/diff, package manifests, existing code, tests and docs; record baseline commands and failures. Preserve user changes.
- [ ] P0.2 Preserve `DESIGN.md` and both HTML design references under `docs/design/` if supplied. If missing, record exact needed file; do not invent a replacement design.
- [ ] P0.3 Set up strict TS, Bun, dependency lock, minimal executable entry, Biome and typecheck/build/test scripts. Add .gitignore and secret-free configuration example.
- [ ] P0.4 Verify Bun SQLite/FTS5 and a temporary migration/transaction. Verify subprocess spawn, output capture, cancellation and platform limitations with harmless commands.
- [ ] P0.5 Spike OpenTUI + React: render Ink/Ember prompt, basic input, resize, shutdown/terminal restore. Run on available platform, add Windows/Linux CI/smoke path. Record untested platforms.
- [ ] P0.6 Inspect current DeepSeek API and AI SDK: validate single-step streaming and metadata preservation via recorded or synthetic fixtures; live smoke only with authorized key/budget. Choose compatible adapter, document fallback.
- [ ] P0.7 Create concise `AGENTS.md`, initial development skills (architecture, TS, runtime, providers, security, testing, terminal UI), architecture/security/engineering/status docs and ADRs. Link to plan rather than duplicate it.
- [ ] P0.8 Configure CI for lockfile install, typecheck, lint/format, unit tests and build. Record exact runtime/dependency versions; no live keys in default CI.

**Gate G0:** Foundational scripts actually run and pass on the current supported environment; minimal application starts; key compatibility experiments have evidence or explicit external blockers; CI and docs exist. Do not claim Windows/Linux support based solely on a CI configuration file. Commit permitted changes, update status, continue immediately to Phase 1.

### Phase 1 — Core runtime (v0.1 runtime candidate)

**Goal:** Headless multi-step agent capable of talking to a model and safely executing a registered deterministic tool. Build a mock-first vertical slice.

- [ ] P1.1 Define provider interface, normalized stream events/messages/tool calls, usage and errors. Build a deterministic scripted mock provider with sequence assertions and controllable failure/cancellation.
- [ ] P1.2 Implement DeepSeek adapter; test split stream chunks, text deltas, multiple call IDs/arguments, tool-call/result continuation, finish reasons, invalid response, rate limit, cancel and reasoning metadata.
- [ ] P1.3 Implement typed run/session configuration, state transitions, guards, event dispatcher and single-run ownership.
- [ ] P1.4 Register one or two harmless deterministic tools (e.g. echo fixture and read-only workspace list) with Zod and central validation/permission checks. No unrestricted shell yet.
- [ ] P1.5 Implement native tool-calling loop, linked result feedback and direct-answer path. Invalid/unknown tool call returns bounded error; no side effect on invalid args or interrupted stream.
- [ ] P1.6 Add timeouts, bounded retries, step/time/token/cost limit hooks, repeated-failure guard, cancellation, distinct terminal outcome and usage records from the start.
- [ ] P1.7 Introduce minimal SQLite session/run/message/tool records and checkpointing sufficient for current lifecycle. Expand schema later; do not build all persistence before the first vertical slice.
- [ ] P1.8 Expose `alhacker run` headless, `--json` and `doctor` minimum contract; document setup. Implement noninteractive approval-required behavior and tests.
- [ ] P1.9 Run optional bounded live DeepSeek smoke: direct answer, one harmless tool call, continuation and usage. If credentials are missing, leave live qualification blocked and continue mock-verified work.

**Gate G1:** Mock-driven direct answer, multiple sequential calls, malformed call, budget exhaustion, rate limit and cancellation all pass; actual tool result is fed back correctly; exactly one terminal event; persistence and JSON output valid. Live-provider status recorded separately. Runtime has no TUI dependency.

### Phase 2 — Safe coding tools (v0.2 coding alpha)

**Goal:** Perform real repository tasks in a temporary trusted workspace, with explicit permission boundaries.

- [ ] P2.1 Build workspace trust/config, canonical path resolver, sensitive resource policy and deterministic allow/ask/deny engine. Implement approval record/decision binding and revocation, Plan/Build enforcement and headless behavior before mutating tools.
- [ ] P2.2 Implement `ls`, `glob`, `read`, `grep`; bounded output, ignored generated files, safe search arguments and fallback. Verify Windows/POSIX path cases as applicable.
- [ ] P2.3 Implement write/edit/patch with exact-match/stale-file checks and safe file replacement; test partial failures and multiple-file changes. Preserve unrelated user edits and line endings where practical.
- [ ] P2.4 Implement shell process adapter, cwd, restricted env, output limits/artifacts, exit status, timeout, cancellation and process cleanup. Establish actual OS isolation or honest restricted/unsandboxed policy; never silently claim containment. Add explicit command approval.
- [ ] P2.5 Add Git status/diff, actual changed-file summary, task plan/todo and essential user-input handling. Use authorized shell for build/test/package commands and scoped Git operations.
- [ ] P2.6 Add security tests for traversal, symlinks/junctions, secret paths, Plan-mode writes, denied/stale approval, malicious document instruction, terminal escapes, malformed args, subprocess env/cleanup and failure-before-side-effect.
- [ ] P2.7 Build deterministic end-to-end fixtures: inspect a small TS project, find a failing test, patch one file, run tests, inspect diff; create a simple project; fail intentionally and report error. Verify that no unauthorized or unrelated path changes occur.
- [ ] P2.8 Add read-only Plan mode and authorized Build mode as coding run settings. Mode changes only apply to a new run. Start an initial Coding profile without Personal tools.

**Gate G2:** A fixture coding task completes with verified changed files and passing tests; denial leaves protected files untouched; Plan cannot mutate; shell results are truthful and cancellation tested. No unresolved known security bypass in enabled operations. Live provider smoke (if authorized) repeats a safe small task. Commit and continue.

### Phase 3 — Sessions, context and skills (v0.3 coding beta)

**Goal:** Complete longer coding tasks without repeated unnecessary context or loss of state.

- [ ] P3.1 Expand SQLite schema incrementally for history, tool results, approvals, usage, summaries and artifacts; migration, foreign key, backup/recovery and transaction tests.
- [ ] P3.2 Implement session list/resume/rename/search and confirmed deletion. Persist interrupted runs and restore safe state. Do not replay uncertain side effects. Test kill/restart simulations and recovery around tool execution.
- [ ] P3.3 Implement context assembler, scoped AGENTS.md discovery, token estimates, output reserve, bounded history/tool outputs and stable prefix/tool ordering. Include context composition inspection and usage reporting.
- [ ] P3.4 Implement safe compaction on completed message segments with valid linked tool pairs, exact task constraints/changed files/errors/plan preserved, original transcript retained. Test provider-specific continuation boundaries and summary failure.
- [ ] P3.5 Add artifact store with scoped references and bounded reads, retention and cleanup. Test enormous logs, binary input, redaction and invalid artifact access.
- [ ] P3.6 Implement Agent Skills discovery, metadata-only initial context, activation and on-demand reference loading; trust policy, validation, script execution boundaries. Ship useful initial coding skills and allow scoped repository development skills for dogfooding.
- [ ] P3.7 Implement baseline project/user memory with SQLite FTS5 only as needed; inspect/edit/delete and scope. Avoid automatic collection of secrets or unnecessary personal details. Expand personal memory in Phase 6.
- [ ] P3.8 Add tests for prefix stability, no irrelevant skill body, bounded result size, output reserve, compaction integrity, cache/usage accounting and long-session resumption. Capture baseline metrics before advanced optimizations.

**Gate G3:** Resume a persisted multi-turn coding task; long context stays within configured usable window; required instructions and tool links survive compaction; artifacts and skills remain permission controlled. Measure real/fixture usage and distinguish actual from estimates. No context loss that changes known task constraints.

### Phase 4 — Core Ink & Ember TUI (v0.4 self-development candidate)

**Goal:** Practical daily coding interaction, faithful to DESIGN.md, not a web mockup.

- [ ] P4.1 Implement OpenTUI + React app, semantic theme/glyphs, layout and runtime event projection. Confirm terminal startup/shutdown/error restore. Keep core independent of UI.
- [ ] P4.2 Implement welcome and provider wizard (UI01–03); supported providers only, masked credentials, safe storage/fallback, connection error and model selection.
- [ ] P4.3 Implement conversation stream, composer, Markdown/code styling, scrolling/follow-output, tool rows, pending/running/fail/success, full logs/artifacts and actual diff review (UI04–06).
- [ ] P4.4 Implement inline approval with exact scope and risk (UI07); denial and cancelled approval tests; no unapproved execution. Implement mode/agent selector with only available profiles (UI08).
- [ ] P4.5 Implement session and skill overlays, model/tool/context/stats/help/doctor commands (UI09–11), history, multiline paste, `@` file picker, slash completion and keyboard navigation.
- [ ] P4.6 Implement thinking/activity, streaming, completed response, live plan and stop state (UI12–16, UI18). Add UI17 parallel tool state when concurrency is enabled; no fake running steps.
- [ ] P4.7 Test keyboard conflicts, small/narrow terminals, no-color/ASCII, reduced motion, Unicode widths, resize, terminal control sanitization, approval focus, long streaming transcripts and cancellation. Use deterministic event fixtures and real terminal smoke tests where available.
- [ ] P4.8 Verify headless and TUI run outcomes match, provider keys never appear in history or logs, and one stable runtime contract is used. Document unavailable commands and platform gaps.

**Gate G4:** User can connect a supported provider, start/resume a coding session, investigate in Plan, approve edits/commands in Build, inspect a diff and test output, cancel and see real outcomes. TUI follows Ink & Ember without permanent panels. Remaining advanced views may be explicitly unavailable until their real runtime features exist. Core mock tests and applicable UI checks pass. No decorative fake functionality.

### Phase 5 — Self-Development Ready qualification (v0.5 target)

**Goal:** Make ALHACKER useful enough to become the owner's primary agent for ordinary development, not a claim of full OpenCode parity.

- [ ] P5.1 Package a stable executable or reproducible Bun launch from a verified commit. Preserve the stable version separately from the working source checkout.
- [ ] P5.2 Run a small smoke suite of at least 10 representative coding tasks across creation, debugging, edits, tests, analysis and Git diff. Use actual DeepSeek if authorized; mock-only evidence is insufficient for coding intelligence qualification.
- [ ] P5.3 Use stable ALHACKER to implement a bounded change in its own repository in a separate Git worktree/branch: e.g. a regression test, a small tool improvement and a small TUI refinement. Review every change, run applicable tests and retain a rollback path. Do not let it replace its own active executable or weaken its own safety/tests to pass.
- [ ] P5.4 Build the benchmark suite described in section 13. Run ALHACKER and OpenCode on comparable tasks when both are available with approved API budgets; save raw results and actual code diffs. Begin with a 20-task representative subset, then expand to 100 for full qualification. Avoid using the benchmark to overfit a hardcoded task solver.
- [ ] P5.5 Review runtime, permission, recovery, context and provider integration independently. Fix release-blocking defects and rerun regression tests.
- [ ] P5.6 Verify all mandatory self-development capabilities listed in section 13. Record cost, usage, quality and compatibility limitations. If full live evaluation cannot run, label qualification candidate, not verified ready.
- [ ] P5.7 Document how to install/use the stable agent, configure DeepSeek, authorize tools, resume sessions, review changes, update and roll back. Keep Codex/OpenCode available for fallback and independent review.

**Gate G5:** Mandatory safety/runtime checks pass, real-model coding tasks and own-repository tasks have evidence, stable install/rollback works, and benchmark threshold is met for the claimed qualification level. Do not invent test numbers. After qualification, use ALHACKER for appropriate subsequent development tasks when available; the external agent may continue implementing/reviewing instead of blocking on dogfooding. Do not automatically switch tools or incur additional model costs without authorization.

### Phase 6 — Personal Agent (v0.6 target)

**Goal:** Useful everyday computer assistance with independent permission scope, reusing the runtime.

- [ ] P6.1 Add Personal profile, manual switching, profile-specific instructions, tool/skill visibility and scoped memory. No duplicated loop or automatic privilege inheritance.
- [ ] P6.2 Implement folder creation, copy/move/rename/delete and batch organization with preview, collision handling, confirmations, per-item results and safe failure recovery. Never delete originals silently.
- [ ] P6.3 Implement system info, time/date and approved process/app operations using platform adapters. Return unsupported rather than pretend compatibility.
- [ ] P6.4 Implement configured web search/fetch and weather provider with timeouts, bounded output, source references and network policy. No fabricated weather or search results when integration is absent.
- [ ] P6.5 Add useful document workflows and related skills for supported formats, safe output files and explicit limitations. Reuse maintained libraries; no broad office suite.
- [ ] P6.6 Complete user/project memory controls, search/edit/delete, isolation and retention. Add personal end-to-end fixtures and profile switch regression tests.

**Gate G6:** Organize a fixture folder without data loss or unauthorized deletion; inspect local resources; perform supported information/document tasks; profile permissions remain isolated; all results and limitations are real. Coding regression suite still passes.

### Phase 7 — Extensibility (v0.7 target)

**Goal:** Add capabilities without weakening the runtime or bloating the default context.

- [ ] P7.1 Implement MCP stdio adapter, explicit server trust/configuration, lazy startup, tool discovery, schema/result bounds, cancellation/close and audit; test with fixture server.
- [ ] P7.2 Add remote MCP only if necessary and after authentication/network trust tests. No auto-start of project-provided untrusted servers.
- [ ] P7.3 Add additional model provider(s) in order of practical value, using existing adapter contract. Verify each supported capability; model list contains supported adapters only.
- [ ] P7.4 Add controlled Explore/Review subagents when beneficial: read-only default, separate context, budget/depth/concurrency constraints, no unauthorized delegation; return concise findings/evidence. Test parent/child cancellation and denial.
- [ ] P7.5 Improve deferred tool discovery, skill management and context/memory retrieval based on measurements. Add MCP/profile/skill views and missing tool state interaction when supported.

**Gate G7:** Fixture MCP tools and restricted subagents cannot bypass the central policy; adapter contract tests pass; default startup/context are not unnecessarily inflated. External integrations are listed only as supported when verified, or marked experimental/blocked. Keep stable coding behavior.

### Phase 8 — Scheduling and automation (v0.8 target)

**Goal:** Explicitly authorized persistent reminders and recurring workflows on an available host.

- [ ] P8.1 Implement scheduled task storage, schedule validation, timezone and recurrence calculations, next-run state, enable/disable and cancel.
- [ ] P8.2 Choose simple scheduler execution mechanism (running process first; OS integration only with permission). Define missed-run and overlap policy, deduplication/leases and interrupted-run reconciliation.
- [ ] P8.3 Revalidate scope/budget at every run. Never reuse stale approvals or bypass headless approval requirements. Surface paused/failed schedules and history.
- [ ] P8.4 Add list/create/edit/cancel/status commands or minimal overlay, actual notifications/output delivery supported by the host, and tests using an injected clock.
- [ ] P8.5 Verify recurrence, DST/timezone behavior when relevant, restart, duplicate prevention, process stop and authorization changes. Clearly disclose host-off limitations.

**Gate G8:** Authorized schedules fire once per intended occurrence in tests, persist across restart, can be disabled, and respect permission boundaries. No unapproved startup service or recurring external costs.

### Phase 9 — Hardening, distribution and integration readiness (v1.0 target)

**Goal:** Independently installable, maintainable standalone product with verified feature and platform claims.

- [ ] P9.1 Complete UI01–18 and every enabled command; use canonical DESIGN.md visual/interaction acceptance criteria. Verify accessibility, narrow terminals, resize and real PTY cleanup.
- [ ] P9.2 Complete independent security review of enabled tools, providers, skills, MCP, subprocesses, persistence, scheduler, terminal and headless flows. Close critical/high-risk release blockers; document honest isolation limits.
- [ ] P9.3 Run complete deterministic test suites and opt-in live tests; run benchmark suite and profile measured bottlenecks. Fix regressions, not just benchmark-specific outcomes.
- [ ] P9.4 Verify actual installation, startup, packaging and recovery on Windows and Linux using supported versions. Test native dependencies, ripgrep/fallback, paths, process cleanup, terminal and SQLite. macOS remains unverified unless tested. If Bun standalone packaging is unsupported, ship a tested documented installation method instead of claiming a universal binary.
- [ ] P9.5 Stabilize public runtime/headless event, approval, session and outcome contracts for future Companion Engine. Document versioning and examples; no hardware or API server implementation required.
- [ ] P9.6 Complete README, usage, provider/tool/skill extension guides, security/permission model, testing/benchmark methods, troubleshooting, limitations, licensing and changelog. Remove dead code and unsafe debug features; avoid unrelated cleanup rewrites.
- [ ] P9.7 Build release candidate, verify fresh install in isolated environment, run smoke tasks, retain previous stable version and record exact commit, dependency versions, supported platforms and results. Publish/tag/push only if explicitly authorized.

**Gate G9:** Section 14 release checklist passes for advertised scope; actual evidence supports all claims. If optional integrations or platforms remain blocked, label them unsupported/experimental and do not call their implementation complete. Stop when selected scope is genuinely complete; provide evidence and next optional improvements.

---

## 13. Self-development and benchmark protocol

### 13.1 Mandatory qualification capabilities

Before relying on ALHACKER as a primary coding agent, verify:

- [ ] Real supported model connection, streaming, correct tool-call continuation and usage reporting.
- [ ] Scoped project instructions, file/search navigation and precise multi-file edits.
- [ ] Authorized terminal commands, tests/builds and Git status/diff.
- [ ] Safe Plan/Build distinction, approval denial and correct trust boundaries.
- [ ] Skills, bounded outputs/artifacts, compaction and session resume.
- [ ] Cancellation, process cleanup, failure recovery and no blind replay of uncertain effects.
- [ ] Actual test/changed-file evidence, not just a model's final claim.
- [ ] Usable headless/terminal interaction, stable installation and rollback.
- [ ] Own-repository feature and bug-fix tasks independently reviewed and verified.

The owner can begin experimental use after a small safe smoke suite succeeds; that is not full qualification. Keep an external agent available for difficult changes, security review and recovery.

### 13.2 Representative evaluation dataset

Create reproducible fixtures in `benchmarks/` and isolated copies/worktrees for each run. Start with a 20-task smoke subset; expand to 100 tasks across the following categories (targets, not existing results):

| Category | Full suite count |
| --- | ---: |
| Bug fixing | 25 |
| Feature implementation | 25 |
| Refactoring | 15 |
| Application creation | 10 |
| Automated tests | 10 |
| Repository analysis | 5 |
| Documentation | 5 |
| Dependency/configuration fixes | 5 |
| **Total** | **100** |

Include tasks relevant to TypeScript, React/MERN and ALHACKER itself; varied small and moderate repository sizes. Each task includes a clean baseline commit/fixture, exact prompt, expected outcome, objective acceptance tests and allowed operations. Keep evaluator-owned tests separate from agent-editable files and verify unintended changes. Do not give hidden answers to the agent or hardcode benchmark tasks in the runtime.

### 13.3 Comparable measurements

Compare ALHACKER and OpenCode with the same available model ID, comparable provider settings/effort, permissions, tool availability, repository, environment, prompt and limits. Record material differences; do not pretend identical conditions if impossible. Use separate clean task workspaces. Run repeated trials where affordable to measure model variability; explicitly authorize paid live calls and record budget. Report failed, interrupted, blocked and untested tasks in the denominator/coverage, not only successes.

Per-task evidence: task ID, harness version/commit, model and configuration, start/end, outcome, acceptance checks, changed files/diff, model steps, input/output/cached tokens, actual/estimated cost, elapsed time, error reason and artifacts. Aggregate success rate, cost/tokens per successful task, latency distribution, failure types, cache-hit statistics, memory/startup and security results. Use fixtures/mocks for repeatable correctness tests; real-model tasks evaluate usefulness.

### 13.4 Qualification thresholds (proposed, not measured)

- **Candidate:** core deterministic tests and applicable security checks pass; stable binary/launch exists; at least 10 representative real coding smoke tasks attempted, with successful outcomes and limitations explicitly recorded. Owner may use it for small reviewed tasks.
- **Routine self-development ready:** complete the mandatory checklist, no unresolved release-blocking security defects, own-repo tasks verified, and target at least 18/20 representative real tasks passed (90%) with no unauthorized effects. Run independent review. This is an initial product gate, not a statistically robust parity claim.
- **Full coding benchmark target:** at least 90/100 tasks pass under documented conditions. Compare against OpenCode's actual result and report quality/cost tradeoffs. Do not claim 90% OpenCode feature parity, equivalent model quality, or superiority simply from this target.

If thresholds fail, identify the bottleneck (provider protocol, context, tool quality, permission UX, model or recovery), fix regressions and retest. Do not loosen acceptance criteria after observing failures unless a documented genuine evaluator defect is independently corrected for both tools.

### 13.5 Safe dogfooding workflow

1. Use the last verified installed build; keep it outside the source checkout.
2. Create an authorized separate Git branch/worktree for a small well-scoped task.
3. Feed ALHACKER the relevant plan/AGENTS.md/skill, acceptance tests and task objective.
4. Review actual diff, verify independent tests and security implications. The agent cannot silently modify the stable executable, test oracle, approval policy or release criteria to qualify itself.
5. Build a candidate from the reviewed source; run smoke/regression suite. Only promote a verified build intentionally. Retain the previous version and commit for rollback.
6. Repeat with increasing complexity. Codex/OpenCode remain useful as independent reviewers and fallback; no need for automatic recursive self-modification.

## 14. Testing, release gates and verification matrix

A passing mock suite verifies harness mechanics, not model intelligence. A live smoke test verifies that provider configuration, not every provider or platform. A screenshot verifies appearance, not functionality. Use layered evidence and keep tests independent of model assertions.

| Test ID | Scenario | Required evidence |
| --- | --- | --- |
| RT01 | Direct answer | One inference, no unnecessary tools, valid terminal event |
| RT02 | Multi-step native calls | Complete IDs/args, linked results, correct order |
| RT03 | Invalid/unknown/fragmented call | No premature/invalid execution; bounded feedback |
| RT04 | Provider timeout, retry and interrupted stream | Bounded backoff, no duplicate tool effects |
| RT05 | Step/token/time/cost budget | Correct partial/limit outcome and no extra calls |
| RT06 | Cancel during inference, approval, process | Appropriate cancellation and reconciled result |
| RT07 | Independent parallel operations | Correct states and aggregate limits; no conflicting writes |
| PR01 | Real DeepSeek connection and streaming | Authorized live smoke with actual results |
| PR02 | Thinking-mode metadata | Provider-required fields round-trip on tool continuation |
| PR03 | Model IDs, capabilities, pricing | Verified source/config; unknown values labeled |
| SEC01 | Deny, stale approval, unauthorized call | No protected side effect |
| SEC02 | Traversal/symlinks/junctions and path edge cases | No escape in supported policy |
| SEC03 | Plan mode, shell/MCP and profile switching | No hidden mutations or privilege inheritance |
| SEC04 | Prompt injection, skill/server trust | No unauthorized execution or exfiltration |
| SEC05 | Credentials, logs, env and terminal escapes | Fake-secret/escape fixtures not leaked or executed |
| SEC06 | Process boundaries and cleanup | Actual supported guarantees, explicit limitations |
| COD01 | Create/edit/patch with stale or ambiguous match | Accurate changes; fail safely |
| COD02 | Debug fixture, add regression test | Objective failing-before/passing-after evidence |
| COD03 | Real test/build failure | Nonzero status and accurate error, no false success |
| COD04 | Git status/diff and user changes | Correct diff; unrelated changes preserved |
| CTX01 | Stable prefix and scoped AGENTS.md | Correct precedence and deterministic construction |
| CTX02 | Compaction and linked calls | Constraints preserved, provider-valid messages |
| CTX03 | Bounded huge output and artifact retrieval | Budget respected, authorized details retrievable |
| SK01 | Skill discover/activate/load | Metadata first, scoped references, no implicit rights |
| DB01 | SQLite migration, restart and session resume | Consistent state, original history intact |
| DB02 | Interrupted/ambiguous side effect | No automatic replay, unknown state reconciled |
| DB03 | Memory search/update/delete | FTS/index consistent and scope isolation |
| UI01–18 | Canonical terminal screens/states | Snapshots where supported + interaction/PTY checks |
| CLI01 | Headless JSON and exit codes | Clean machine-readable stdout; no ANSI/log contamination |
| CLI02 | Noninteractive approval | Structured result, no auto-approval or hang |
| PER01 | Batch file organization | Preview, correct moves, collisions, no unrelated deletion |
| PER02 | System/web/weather/doc tools | Actual supported data or explicit failure |
| MCP01 | Fixture server/tool call | Shared policy, scoped environment, clean shutdown |
| SUB01 | Delegation | Bounded context/budget/rights and cancellation |
| SCH01 | Recurring tasks and restart | Deduplication, revocation, timezone behavior |
| PKG01 | Fresh installation and startup | Real platform logs, documented prerequisites |
| BEN01 | Live task benchmark | Reproducible raw results and actual acceptance checks |

Use unit tests for pure policies, integration tests for storage and processes, fixture-driven E2E tests for runtime, separate adversarial security tests, real PTY tests for terminal behavior, and opt-in live checks. CI should run deterministic tests with no real API calls by default. Tests must isolate temporary workspaces, databases, credentials and process resources, clean up after themselves and avoid destructive host access.

### 14.1 Global definition of done for every task

- Implemented real functionality with correct boundaries; no mock in production path or misleading placeholder.
- Applicable tests added/run and actual results captured; existing regression checks still pass.
- Typecheck, lint/format and build pass for the affected scope; full checks before phase gate.
- Diff reviewed for correctness, permissions, data handling, cancellation, performance, maintainability and unrelated changes.
- Documentation and status updated; blocked items recorded with evidence.
- Small logical commit where permitted; no unauthorized publication.

### 14.2 Stable release checklist

- [ ] All advertised features have passing applicable test evidence and real integration evidence where required.
- [ ] No known release-blocking security issue, permission bypass, credential leak, unintended file mutation, false success or unresolved unsafe side-effect replay.
- [ ] Provider, token, cache, price, platform and sandbox claims match actual evidence.
- [ ] All 18 canonical UI states and enabled commands are functional, or unsupported features are clearly excluded from the claimed release scope.
- [ ] Supported platforms tested; terminal input/cancellation/shutdown verified.
- [ ] Fresh install, launch, model configuration, normal coding task and rollback verified.
- [ ] Self-development and benchmark results documented (including failures/limitations and comparison conditions).
- [ ] Public runtime/CLI contract, events, approvals and outcomes documented for later integration.
- [ ] Readable setup, security, troubleshooting, configuration, extension and testing documentation; licenses respected.
- [ ] Version and commit recorded, reproducible dependency lock, release candidate artifacts verified; publish only with authorization.

## 15. Continuous execution checklist and handoff protocol

### 15.1 Working loop for the coding agent

```text
inspect actual state
  → choose next unverified task with satisfied dependencies
  → load only relevant skill and docs
  → define a small acceptance test
  → implement a minimal complete change
  → run focused tests and inspect actual behavior
  → review diff and fix regressions
  → run phase checks as applicable
  → update status and commit checkpoint
  → continue with next task
```

Use the roadmap checkboxes as planning indicators; mark an item complete only when its evidence supports completion. Keep detailed progress in `docs/STATUS.md` so `PLAN.md` does not become a huge log. Prefer a running checklist and concise updates to repetitive full-project summaries. Do not reread the entire codebase and all docs on each small task; use focused search and relevant files. Periodically review architecture drift, failing checks, scope creep and remaining budget. Stop or compact the agent session safely before the environment's context/time limit rather than losing work.

### 15.2 Multi-agent coordination

The lead agent owns contracts, roadmap order and merge decisions. Optional workers can implement independent tasks (e.g. isolated provider tests, database migrations, tool fixtures, terminal components, review) after interfaces exist. Each worker receives exact scope, relevant skills, assigned files/worktree, acceptance tests and deadline/budget if available. Do not permit concurrent edits to shared contracts without coordination. Worker report includes diff/commit, actual tests and blockers; lead reviews and reruns integration checks after merging. Never assume a worker completed a task merely because it reported success. Avoid duplication and excessive delegation; one agent is sufficient when coordination costs more than the work.

### 15.3 Status document template

Use a compact durable record similar to this (values are placeholders):

```markdown
# Implementation status

Updated: <actual timestamp>
Branch / commit: <actual branch and commit>
Target: <phase / candidate release>
Current task: <task ID and objective>

## Verified
| Task ID | Behavior | Evidence (test / command / artifact) | Commit |
| --- | --- | --- | --- |

## In progress
- <task, touched files, next concrete action>

## Blocked / deferred
- <task ID>: <exact reason, attempted checks, required prerequisite>

## Verification
- <command>: <actual exit code, counts, relevant failure>
- Live provider checks: <verified / blocked / not run and why>
- Platform checks: <actual platforms tested>
- Security limitations: <known constraints>

## Next tasks (ordered)
1. <small actionable task, acceptance test>
2. <task>

## Resume notes
- Working tree: <clean / own uncommitted changes / user changes preserved>
- Stable executable: <version/path if available>
- Important ADRs / relevant skills: <paths>
- Pending approvals, processes or uncertain side effects: <actual state>
```

Update after each coherent slice and phase gate, not on every keystroke. Keep secrets and private raw prompts out of status files. Maintain a clear distinction between code present, tests run, verified behavior and missing live/platform evidence.

### 15.4 When to pause or end

Pause for the actual host approval mechanism or a decision involving irreversible/high-risk actions; work on safe independent items if possible. At session exhaustion, summarize and leave a checkpoint with the exact next task and test command. At selected-scope completion, produce a concise final engineering report with:

- Actual implemented scope and release/phase status.
- Important decisions and deviations from this plan.
- Files/commits and actual checks with results.
- Benchmark and live-provider evidence, or explicit reasons not run.
- Security/platform limitations and pending blockers.
- How to start the verified app; recommended next task if scope remains.

Do not claim continuous execution across closed sessions unless the actual agent environment supports it. A Markdown plan is not a scheduler or a mechanism for changing usage limits; resume from `docs/STATUS.md` when a new session is required.

## 16. Immediate start instruction

The implementing agent should now inspect the actual repository and execute Phase 0 (or the first unverified dependency if existing work already satisfies Phase 0). Establish the engineering foundation, then proceed automatically to Phase 1, Phase 2, Phase 3 and the self-development candidate/qualification milestones. Continue into the remaining phases as time, resources and authorized capabilities permit. No need to ask the owner to approve each ordinary milestone. Preserve progress with tests, meaningful commits and status updates. Prefer a reliable working vertical slice over a large scaffold or polished fake demo.

**Priority:** first make a trustworthy coding agent; then make it capable of developing itself; then expand personal assistance, MCP, scheduling and integration readiness.

## 17. Planning assumptions and provenance

This plan consolidates the original ALHACKER specification, the supplied TypeScript Complete Engineering Blueprint, the adopted Ink & Ember Markdown/HTML visual references, the repository-ready DESIGN.md and the subsequent product planning discussion. TypeScript/Bun supersedes historical Rust notes; Coding and Personal are the primary profiles; Plan/Build are modes; Explore/Review are optional later subagents. Classical AI coursework is not a harness-core requirement. Continuous execution supersedes the earlier instruction to stop after Phase 0.

The phase numbering, release labels, proposed configuration format, initial limit values, benchmark sample sizes and qualification thresholds are planning recommendations. Dependency selection, platform isolation, provider compatibility, packaging and benchmark performance require actual verification. No actual repository implementation, test results, code size or runtime compatibility has been verified by the author of this plan. Rough size estimates from earlier planning: approximately 5k–10k production lines at self-development readiness, 8k–18k for broader product scope, plus tests; these are not targets or quality measures and may be exceeded substantially. Do not optimize for line count.

The owner's goal is a maintainable, useful tool that they understand and can extend. The definition of success is verified real-world capability, not the amount of code generated, the number of hours an agent runs, or similarity to another project's screenshots.
