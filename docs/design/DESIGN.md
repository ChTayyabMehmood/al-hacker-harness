# ALHACKER HARNESS — Terminal Design Specification

**Design direction:** Ink & Ember  
**Status:** Adopted visual direction; implementation specification  
**Target:** `alhacker` interactive terminal CLI/TUI  
**Stack:** TypeScript (strict), Bun, OpenTUI + React  
**Version:** 1.0

> Simple at first glance. Powerful during real work. Elegant throughout.

## 1. Purpose and authority

ALHACKER is a local-first AI agent harness for coding and personal computer assistance. The terminal is its primary interactive interface, not its intelligence engine. This document defines the visual language, layout, interaction behavior, execution-state presentation and acceptance criteria for that interface.

The adopted Ink & Ember specification and the two supplied HTML prototypes (11 interface screens and 7 execution-state screens) are the visual references. Their Rust-specific implementation notes are superseded by the selected TypeScript architecture. Their visual identity is retained. The HTML documents are static design references, not application code; do not embed them, use a browser engine or reproduce their surrounding presentation-page styling inside the terminal.

This document is intended to live at `docs/design/DESIGN.md` alongside `terminal-screens.html` and `execution-states.html`. Product scope, security policies and runtime contracts belong in their corresponding engineering specifications. If a mockup conflicts with actual runtime state or security policy, the runtime and policy take precedence. Examples throughout this document are illustrative, not measured results or current provider prices.

## 2. Design philosophy

- **Restraint is the feature.** The conversation is the product. Every visible element must earn its space.
- **Terminal-native.** Use text, a character grid, semantic colors, whitespace and keyboard navigation. Do not imitate a web dashboard.
- **Color communicates meaning.** Ember is identity and focus; Sage is success; Amber is activity and attention; Clay is failure; Steel is technical content.
- **Progressive disclosure.** Keep the normal screen quiet. Show logs, diffs, sessions, skills and statistics when requested.
- **Honesty over polish.** Display real execution events, actual results, uncertainty and errors. Never simulate progress or invent successful work.
- **Control stays with the user.** The prompt and interruption controls remain available; approvals are clear and scoped.
- **Accessibility is foundational.** The interface must remain understandable without color, Unicode or animation, and usable in a narrow terminal.

### Deliberately rejected

Permanent sidebars, file explorers, dashboard panels, large ASCII banners, neon green branding, glowing borders, gradients, glass effects, decorative animations, fake progress bars, repeated status messages and a built-in full IDE. No permanent UI element should exist solely because it looks attractive in a screenshot.

## 3. Identity and design tokens

| Element | Specification |
|---|---|
| Product name | ALHACKER HARNESS |
| Terminal wordmark | `✻ ALHACKER` |
| Executable | `alhacker` |
| Brand mark | `✻` in Ember; ASCII fallback `*` |
| Prompt | `❯` in Ember; ASCII fallback `>` |
| Version line | `terminal agent harness · v0.x.y` (actual build version) |
| Font | Terminal-native monospace; JetBrains Mono recommended, never required |
| Tagline | Simple at first glance. Powerful during real work. Elegant throughout. |

The mark is compact and repeated consistently. The wordmark uses bold Ivory, not a giant ASCII banner. Terminal emulators control the actual font, font size and much of the line spacing; do not depend on browser font loading or CSS letter spacing.

### 3.1 Color palette

| Token | Hex | Semantic role |
|---|---|---|
| Ink | `#1a1a1f` | Default background |
| Surface | `#202027` | Selected rows, subtle elevated overlay surfaces |
| Border | `#2b2b33` | Nonessential rules and overlay boundaries |
| Ivory | `#e9e5dd` | User input and primary assistant text |
| Ash | `#94908a` | Secondary text, labels, tool verbs |
| Dust | `#625f5a` | Nonessential muted details only |
| Ember | `#d9a05b` | Brand mark, prompt, active selection, focus |
| Ember Dim | `#8a6b42` | Decorative secondary accent, optional hints |
| Sage | `#8fbf9f` | Verified success, added diff lines |
| Amber | `#d9b26a` | Running, pending approval, warnings |
| Clay | `#d97a7a` | Errors, failed operations, stopped state, removed diff lines |
| Steel | `#7d9bb5` | Code, technical identifiers, file paths, Plan mode |

Rules:

1. Ember is not a success color or a general progress color. The current plan step may use Ember as a focus marker; its running status is Amber.
2. Green is not the brand. Use Sage sparingly for confirmed outcomes, not entire panels or prose.
3. Avoid full-width colored backgrounds; prefer a small glyph and normal text.
4. Every status has a textual or symbol equivalent. Color is never the sole signal.
5. Dust and Ember Dim have low contrast on Ink. Reserve them for nonessential decoration; render actionable key hints, timings needed for decisions and important metadata in Ash or Ivory. Validate contrast on actual terminal backgrounds.
6. Preserve the semantic roles in custom themes. Honor `NO_COLOR` and explicit user configuration.

### 3.2 Typography and spacing

Use one monospace family. Bold Ivory is reserved for the wordmark, user emphasis and response headings. Regular Ivory is the main reading surface. Ash provides secondary hierarchy; Dust is optional tertiary detail. Avoid relying on italics, underline or strikethrough for meaning because rendering varies by emulator.

Use one blank line between conversation turns, one blank line between distinct response blocks, and compact adjacent tool rows. Indent tool details and code consistently by two cells. Use horizontal rules sparingly: the persistent status separator and optional overlay or detail boundaries. Avoid framing each user or assistant message in a box.

## 4. Layout and navigation model

The main view is a single-column conversation stream. Input and status remain at the bottom. All secondary workflows are temporary views or overlays, except approvals, which appear inline in the conversation.

```text
┌─────────────────────────────────────────────────────────────────┐
│ Conversation stream (scrollable)                                │
│                                                                 │
│ You                                                             │
│ Fix the failing tests.                                          │
│                                                                 │
│ ✻ ALHACKER                                   ● working · 00:14 │
│ I'll inspect the failing test first.                            │
│ ✓ Read   src/session.ts                                 0.1s    │
│ ⠹ Run    bun test                                     running   │
│                                                                 │
│ ❯                                                               │
│ ─────────────────────────────────────────────────────────────── │
│ coding · deepseek · build · ctx 12.4k/128k · 9.7%                 │
└─────────────────────────────────────────────────────────────────┘
```

The outer rectangle above illustrates terminal bounds only; it is not a persistent application border. Use the terminal's available width, with modest internal padding where space allows. Avoid wasting horizontal space with permanent columns. Wrap prose; preserve code formatting and provide horizontal scrolling for long diff/log lines.

The default prompt is a plain line, not a boxed composer. A single compact status line is the only persistent contextual display. Welcome information scrolls away as work accumulates. Do not duplicate agent/model/mode information in multiple persistent locations.

### 4.1 Scroll and focus behavior

Follow the newest output only when the user is already at the bottom. When they scroll upward, preserve their reading position and provide a small new-output hint; a jump-to-bottom action resumes following. Preserve the scroll anchor on resize and when a tool expands or collapses. Input remains focused by default. Opening a secondary view saves the draft, focus and scroll position; closing it restores them. Bound input height to available space; long drafts scroll internally so the prompt and status are never pushed offscreen.

## 5. Conversation anatomy

Each turn has a small `You` label and user text, followed by the Ember mark and bold `ALHACKER` header. The assistant header may include a state label and elapsed time. Assistant prose, tool calls, plans, approvals and results appear in chronological order as typed blocks. A short outcome line closes a completed task when useful.

Do not reorder tool events behind a later response. A running operation can update its existing row without duplicating it. Keep the full transcript and tool results in the runtime's session storage; the UI shows a readable projection of that history.

### 5.1 Content rendering

Support streaming plain text and Markdown: headings, paragraphs, lists, inline code, fenced code, links, and tables with readable narrow-width fallback. Use Steel for inline code and restrained semantic highlighting in fenced blocks. Do not assume the terminal supports images or clickable links. Offer copy/open actions when supported, and plain text otherwise. Never auto-open links or execute code appearing in a response.

Incrementally render streaming chunks, maintaining stable scroll position. Incomplete Markdown fences must not break the screen. Coalesce small updates rather than reparsing and rerendering an entire long conversation for every token. Treat all model and tool text as untrusted: render it as text and neutralize terminal control sequences, including cursor manipulation, OSC clipboard commands and unexpected escape codes.

## 6. Execution state vocabulary

The UI is a projection of the typed runtime state, not an independent source of truth.

| Runtime state | Visible state | Treatment |
|---|---|---|
| IDLE | Ready | Quiet prompt |
| PREPARING | Preparing | Short, factual activity line |
| GENERATING | Thinking or responding | Collapsed activity or streamed answer |
| VALIDATING | Checking request | Brief activity when noticeable |
| AWAITING_APPROVAL | Permission required | Inline approval block, execution paused |
| EXECUTING | Working | Tool rows, optional plan and elapsed time |
| COMPACTING | Compacting context | Brief factual notification |
| RECOVERING | Recovering | Specific error and bounded retry status |
| COMPLETED | Done | Sage check and actual outcome |
| CANCELLED | Stopped | Clay/neutral stop indicator and verified partial outcome |
| FAILED | Failed | Clay marker, reason and recovery options |
| Interrupted / partial outcome | Interrupted / partial | Clearly identify unfinished work; never label it done |

The last row represents an outcome projection, including interrupted persisted runs, rather than requiring a new state-machine framework.

### 6.1 Symbols

| State | Unicode | ASCII fallback | Color |
|---|---|---|---|
| Assistant | `✻` | `*` | Ember |
| Prompt / focus | `❯` | `>` | Ember |
| Completed | `✓` | `[ok]` | Sage |
| Running | `⠹` | `[*]` or `|` | Amber |
| Pending | `·` | `.` | Ash/Dust |
| Failed | `✗` | `[x]` | Clay |
| Needs approval | `⚠` | `[!]` | Amber |
| Stopped | `⊘` | `[stop]` | Clay |
| Focused plan step | `▸` | `>` | Ember |
| Context bar | `▓` / `░` | `#` / `-` | Neutral or warning by utilization |

Animation is optional: a subtle spinner and streaming cursor are sufficient. No fake thinking shimmer is required. Honor reduced-motion configuration and show static labels when animation is disabled.

## 7. Tool execution, plans and results

Every tool invocation is one row by default: state, fixed verb, target, and actual outcome/timing. Use a predictable vocabulary (`Read`, `Search`, `Edit`, `Write`, `Run`, `Fetch`, `Move`, `Copy`, `Delete`, etc.). Model-generated descriptions must not replace the actual command or target in permission and execution displays.

```text
✓ Read    src/session.ts                       0.1s
✓ Search  "session expiry" · 8 files           0.3s
⠹ Edit    src/auth.ts                        running
· Run     bun test                           pending
✗ Run     bun run typecheck                 failed
  TS2322: Type mismatch
  … more details · Ctrl+E expand
```

Rules:

- Derive rows from unique tool-call IDs and typed lifecycle events. Keep pending, active, completed, denied, failed and cancelled distinct.
- Show duration only if known. Display exit status for commands, result counts for searches, and actual change counts for edits when available.
- Group repetitive operations into compact summaries only when individual details remain accessible. Never hide failed or denied operations in a success count.
- Bound default output to useful excerpts. `Ctrl+E` expands details; `Ctrl+O` opens full stored output if available. Indicate truncation and the existence of a local artifact. Never display secrets from logs.
- Diffs are concise by default (`+8 −3`). `Ctrl+D` opens a dedicated diff view for the selected change. Use line numbers, neutral context and Sage/Clay addition/removal markers. Do not claim that a preview has been applied.
- Long running tasks may expose a real task plan. Show completed, current and pending steps from runtime plan state. A plan is optional; no extra planning stage for trivial questions.
- For multiple independent tools, show the real active count and individual rows. Do not assume that commands are parallel-safe.
- Success summaries report verified files changed, tests run and remaining work. If no tests were run, say so. A tool succeeding is not proof that the overall objective was achieved.

## 8. Input and keyboard interactions

### 8.1 Composer

The composer uses an Ember `❯`, one space and an editable buffer. Subsequent wrapped lines align under the text. Enter submits; Shift+Enter or Ctrl+J inserts a newline. Support Unicode-aware cursor movement, deletion, paste (including multiline paste), selection/copy where supported, and local input history. Pasting multiline text must not accidentally submit it. When empty, Up/Down browse history; when text is present, they navigate lines. Preserve a draft when opening overlays or interrupting work.

`@` triggers a fuzzy workspace file picker in an appropriate token position. Insert the selected path into the draft, not the entire file content. The runtime enforces file access and context budgets when resolving references. `/` at the start of a command opens slash-command completion; ordinary slashes in paths or prose remain text.

While a task is running, allow drafting but do not silently launch another run in the same session. The user can cancel the active run or submit after completion. Pending approval captures only its own explicit controls.

### 8.2 Default keymap

| Action | Default binding |
|---|---|
| Submit / confirm selected item | Enter |
| Insert newline | Shift+Enter; Ctrl+J fallback where distinguishable |
| Interrupt active task | Esc (when main view is focused) |
| Exit / emergency interrupt | Ctrl+C, with safe shutdown handling |
| Switch agent | Tab |
| Toggle Plan/Build | Shift+Tab |
| Open command palette | `/` or Ctrl+P |
| File references | `@` |
| Expand reasoning/activity | Ctrl+T |
| Expand selected tool | Ctrl+E |
| View selected diff | Ctrl+D |
| View full tool log | Ctrl+O |
| Session picker | Ctrl+R |
| Statistics | `/stats`; Ctrl+S only if supported without conflict |
| Move through list | Up / Down |
| Page conversation | PageUp / PageDown |
| Return to newest output | End when conversation is focused |
| Close overlay | Esc |
| Help | `/help`; `?` when not editing ordinary text |

Keyboard focus determines which commands are active. Esc first dismisses the focused overlay; it must not silently cancel the underlying task. The main view's Esc cancels the active task, not merely its display. When idle, Esc can dismiss autocomplete without clearing a draft. Diff staging is not a default Ctrl+S action; use an explicit, authorized Git workflow if added later. Ctrl+D must not accidentally exit the process while viewing a diff. Ctrl+S can conflict with terminal flow control; Shift+Enter and Ctrl+J may be indistinguishable from Enter on some terminals. Validate the bindings on target platforms and expose command-based fallbacks and remapping where needed.

### 8.3 Slash commands

| Command | Function |
|---|---|
| `/connect` | Configure or reconnect a supported provider |
| `/models` | List/select available models |
| `/agents` | Switch agent profile |
| `/plan`, `/build` | Select coding execution mode |
| `/new` | Start a session |
| `/sessions` | Search, resume, rename or delete sessions |
| `/skills` | Inspect and manage skills |
| `/tools` | View registered and available tools |
| `/mcp` | Inspect/manage supported MCP connections |
| `/context` | Inspect context composition and limits |
| `/compact` | Request safe context compaction |
| `/memory` | Inspect/manage stored memories |
| `/permissions` | Inspect and manage permission rules |
| `/stats` | Usage, cache, cost and execution statistics |
| `/doctor` | Diagnose environment, terminal and provider setup |
| `/help` | Commands and actual current keymap |
| `/exit` | Graceful exit |

Only implemented commands should be enabled. Planned capabilities may be explicitly labeled unavailable but must not appear functional. Optional aliases such as `/model`, `/agent`, `/resume` and `/usage` can map to canonical commands without duplicating handlers.

## 9. Overlay system

Secondary surfaces use one reusable overlay design: a compact temporary view, normally at most 70 columns wide, with a faint boundary if needed, title, focused row, content and compact key hints. No permanent panels. On narrow terminals use a temporary full-width view rather than clipping. The same colors and typography apply everywhere.

Opening an overlay does not alter runtime permissions or stop active operations. Approval prompts take precedence over ordinary editing controls, and the user must be able to navigate back to the active approval. The command palette lists only applicable actions, supports fuzzy search, and displays current key hints. All list views support an empty state, loading state, error state and no-match state.

## 10. Provider and model setup

The first launch without a configured provider offers `/connect`; no mandatory account creation for ALHACKER itself. A configured launch presents the welcome prompt immediately.

The provider flow is: select supported provider → configure endpoint/authentication if required → enter masked API key or use configured environment variable → test connection → discover supported models where the API permits → select default → return to prompt. DeepSeek is the initial implementation; other providers become selectable only when their adapter is actually supported.

Display actual provider/model IDs, model capabilities and context limits only when known. If live discovery is unavailable, use validated configured IDs. Never hardcode illustrative pricing or model lists from the HTML. Report connection failures clearly and allow retry/back/cancel. Do not silently switch providers or transmit a user's data to a different provider. Explain that local-first execution still sends relevant model context to the chosen online API.

Use a secure credential store where available or an explicitly supported environment-variable configuration. Never show the full key after entry, persist it in session history, include it in model context, log it or write it to repository files. If a credential store is unavailable, disclose the limitation and provide a supported alternative; do not promise keychain storage unless implemented.

## 11. Agent profiles and execution modes

Two primary profiles ship with the product: Coding and Personal. The Coding Agent handles repositories, editing, tests, builds and Git; the Personal Agent handles authorized file organization, information retrieval and system tasks. Both use one runtime. Profiles may have different instructions, models, skills and permissions.

Plan and Build are execution modes of Coding, not separate primary agents. Plan permits read-only investigation within enforced policy; Build permits authorized modifications. Changing modes or switching agents never grants permissions. Keep the current profile and mode visible in the compact status line. If a run is active, queue the preference for the next run or require explicit cancellation; never silently change a running task's security context.

Explore, Review and other restricted subagents may be added later. Their summaries appear inline when relevant; no agent swarm dashboard. Any child permissions must remain bounded by its authorization and parent delegation scope.

## 12. Permission and approval UX

Approvals are inline, high-clarity interruptions in the conversation. Show the actual operation, target, working directory, relevant network or filesystem scope, reason and risk, using trusted runtime policy information wherever possible. An LLM-provided explanation may be shown as an explanation, but cannot replace the actual action or policy details.

```text
⚠ Permission required

The agent wants to run:
  bun add zod

  Why    add a validation dependency
  Where  ~/projects/alhacker-harness
  Scope  project dependencies · network access
  Risk   installs package code and changes dependency files

  [a]    allow once
  [s]    allow matching operations for this session
  [d]    deny (optional reason)
  [esc]  dismiss/deny safely

Nothing runs until an applicable approval is granted.
```

Offer scoped approval only when the runtime supports an exact, enforceable matching rule; display the scope before confirmation. No blanket approval option by default. Destructive or broad operations may need additional confirmation and must never default to Allow. Denial returns a structured result to the agent without executing the action. Esc must never approve. If approval is dismissed while remaining pending, clearly show the paused state and how to reopen it; do not silently resume. For concurrent requests, identify each request and its affected tool. All approval decisions pass through the central deterministic permission engine. UI restrictions do not replace OS-level sandboxing or runtime enforcement.

## 13. All 18 canonical screens

The following screens preserve the original HTML prototypes' intent. These text mockups demonstrate character layout rather than exact pixel geometry. Color roles are defined in Section 3. The actual build version, model, paths, timing and statistics come from runtime data.

### 01 — Welcome

```text
✻ ALHACKER
  terminal agent harness · v0.1.0

coding agent · deepseek · plan mode
~/projects/alhacker-harness · main

What would you like to work on?

❯
──────────────────────────────────────────────────────
/connect add a model   @ reference a file   Tab agents
/help all commands     ? keyboard shortcuts
```

Show only useful launch information. If no provider is connected, show a clear setup action instead of a false ready state. On short terminals collapse the tagline and hints first.

### 02 — Provider selection

```text
/connect › provider

Connect a model provider

❯ DeepSeek         available
  OpenAI           not yet supported
  Anthropic        not yet supported
  Google Gemini    not yet supported
  OpenRouter       not yet supported
  Ollama           not yet supported

↑↓ select · Enter continue · Esc back
```

Future adapters are illustrative; omit or clearly disable them in the actual release. Only enabled providers can proceed.

### 03 — Credentials and model selection

```text
/connect › DeepSeek › credentials

Paste your API key
❯ ••••••••••••••••••••••••••••••••

✓ Connection verified

Select a model
❯ <available model ID>   <known capabilities>
  <available model ID>   <known capabilities>

Enter set default · Esc back
```

Show loading, invalid-key and connection-test states. Cost information is optional and must use known current pricing metadata rather than example values.

### 04 — Active coding conversation

```text
You
Fix the failing session tests and verify the changes.

✻ ALHACKER                                ✓ done · 00:24
I'll inspect the failing test first.

✓ Read    src/session.ts                           0.1s
✓ Search  "session initialization"                 0.2s
✓ Edit    src/session.ts                          +8 −3
✓ Run     bun test                         24 passed
✓ Run     bun run typecheck                     clean

Fixed the session initialization issue and added a
regression test. All 24 tests passed.

─ 1 file changed · +8 −3 · tests passing

❯
────────────────────────────────────────────────────────
coding · deepseek · build · ctx 12.4k/128k · 9.7%
```

Example only: test counts, timings and edits are not actual ALHACKER measurements. The real view streams state and chronologically interleaves responses with tool rows.

### 05 — Running tools

```text
✻ ALHACKER                            ● working · 00:31

⠹ Read    src/models/user.ts                    running
⠹ Search  "session_token"                      scanning
· Run     bun test                              pending
✗ Run     bun run typecheck                     failed
  TS2322: Type mismatch
  … more output · Ctrl+E expand
⚠ Edit    src/auth.ts                    needs approval

Esc cancel · Ctrl+E detail · Ctrl+O full log
```

Pending operations are not running. A failed operation remains visible even if a later retry succeeds.

### 06 — Diff review

```diff
Edit src/session.ts                                      +2 −1
@@ -38,3 +38,4 @@ function isExpired
  const now = Date.now();
- return now > session.ttl;
+ const expiresAt = session.createdAt + session.ttl;
+ return now >= expiresAt;
```

Show line numbers in the actual detail view, real hunk headers, horizontal scroll when needed, and a footer for close/copy/navigation. This is an illustrative TypeScript diff, not a proposed production fix. A preview must be distinguished from an applied change.

### 07 — Permission approval

Use the inline approval design in Section 12. The normal prompt must not bypass the focused approval controls. Display the selected decision only after the runtime accepts it; display execution only after execution begins.

### 08 — Agent switcher

```text
┌─ switch agent ───────────────────────────────┐
│ ❯ Coding    software development            │
│   Personal  files, information, automation   │
│                                              │
│ ↑↓ select · Enter confirm · Esc close        │
└──────────────────────────────────────────────┘
```

Tab opens the temporary selector. Keep the current agent identified, preserve the draft, and never automatically transfer elevated permissions. Shift+Tab changes Coding's mode where permitted.

### 09 — Session search

```text
/sessions
Resume a session

❯ auth bug

  Fix authentication bug     coding    today
  Refactor session layer     coding    yesterday

2 matching sessions
↑↓ select · Enter resume · Esc close
```

Search session title and available indexed content. Support rename and explicit confirmation before deletion. Persisted interruptions should be labeled, not reported as completed tasks. Do not resume an unsafe action automatically.

### 10 — Skills browser

```text
/skills
Installed skills · loaded on demand

❯ typescript-development    active
  debugging                 active
  code-review               available
  frontend-development      available
  file-organization         available

2 loaded for this task · 3 available
↑↓ select · Enter inspect · Esc close
```

Distinguish installed, enabled, available, loaded, invalid and disabled skills. Show description, source and relevant trust information on inspection. Loading instructions never grants permissions. Third-party scripts require the appropriate execution authorization. Development skills used by Codex are separate from runtime skills presented to ALHACKER users.

### 11 — Token statistics

```text
/stats

session    alhacker-harness
model      <selected model ID>
context    12.4k / 128k · 9.7%
input      48.2k tokens (cumulative)
output     6.1k tokens (cumulative)
cached     9.1k / 12.4k eligible input (example request)
compacted  2 times
cost       <estimated from known pricing, or unavailable>
tools      34 calls · 31 ok · 3 failed

/context inspect · /compact reclaim context · Esc close
```

All numbers above are hypothetical. Display current context separately from cumulative usage. Define the denominator and time window for cache-hit rates; never infer a hit from context length. Cached input still occupies context. Distinguish provider-reported values, estimates and unknown fields. Calculate costs using the applicable pricing metadata and show currency; do not fabricate cost or tokens saved. Display context capacity reserved for output where relevant.

### 12 — Thinking, collapsed

```text
✻ ALHACKER                              ● thinking · 4s

◌ Analyzing the session initialization logic…
  Ctrl+T activity details

❯
────────────────────────────────────────────────────────
coding · deepseek · plan · Esc interrupt
```

Use a generic `Thinking…` if the provider has not supplied a user-visible summary or there is no real activity detail. Do not invent a description of hidden reasoning. The elapsed time is observed, not a predicted completion time.

### 13 — Thinking, expanded

```text
✻ ALHACKER                              ● thinking · 7s

▾ Activity / reasoning summary              Ctrl+T close
│ Inspecting session initialization and test failures.
│ Checking relevant constraints before selecting a fix.

Only provider-supported summaries or actual activity are shown.
```

This adapts the original expanded-thinking visual treatment. Display only provider-supported user-visible summaries and real execution activity; do not promise access to private reasoning or reconstruct it from guesses. Provider-native opaque metadata needed for tool-call continuation is handled by the provider/runtime, not by the TUI. It may be preserved securely where required, without becoming a visible transcript or debug log.

### 14 — Streaming response

```text
✻ ALHACKER                             ● responding · 2s

Root cause
The session initialization logic currently accepts an
undefined configuration value, which causes the▍
```

Use a subtle cursor if enabled. A throughput hint is optional and should only display a meaningful measured value. Streaming text should not cause scroll jumps or repeatedly reflow the entire session.

### 15 — Complete response

```text
✻ ALHACKER                                 ✓ done · 41s

Root cause
The session initializer did not validate the config.

Fix
  • Validate the configuration before initialization.
  • Add a regression test for missing configuration.

Tests
✓ 24 passed · typecheck clean

─ 1 file changed · tests passing

❯
```

Keep outcomes concise, with evidence and remaining limitations. The conversation may contain longer responses or code blocks when needed; do not impose a rigid ten-line limit on substantive answers.

### 16 — Working with live plan

```text
✻ ALHACKER                        ● working · step 3 of 5

Plan
✓ Inspect the project
✓ Reproduce the failing test
▸ Implement the fix                          in progress
· Run the test suite
· Review the final diff

⠹ Edit    src/session.ts

Esc stop · Ctrl+E detail
```

The step number is derived from the real plan, not an invented estimate. If the plan changes, update its actual state. A completed plan step is not necessarily a successful overall task.

### 17 — Parallel tools

```text
✻ ALHACKER                  ● working · 3 tools active

⠹ Read    src/auth.ts                           running
⠹ Search  "expiry"                             running
⠹ Read    tests/session.test.ts                 running

Waiting on independent tool results.
Esc stop · Ctrl+E details
```

Show independent tool states and failures individually. Parallel execution is controlled by the runtime; the TUI does not schedule tools.

### 18 — Task stopped

```text
✻ ALHACKER                              ⊘ stopped · 19s

Task cancelled by user.

Completed before stop
✓ Read    src/auth.ts
✓ Search  "ttl"

No files were modified. Active commands terminated.

❯
```

Only display the final sentence if the runtime verified both facts. If a process cannot be confirmed stopped, display `Stopping…` or `Process termination unconfirmed` and provide an actionable recovery path. If changes were made, summarize them; cancelling does not imply rollback. Preserve the user's draft and the persisted run outcome.

## 14. Status line, errors and diagnostics

At rest, the single-row status line shows the selected agent, model, mode and current context usage when available. Example: `coding · deepseek · build · ctx 12.4k/128k · 9.7%`. If a compact context bar fits, use nine cells (`▓`/`░`) with a numeric label and a neutral color; warning and error colors indicate genuine utilization thresholds. Do not use it as a task-progress bar. Model context capacity and estimated usage are dynamic, not hardcoded.

During execution, prefer retaining agent and mode with a short live action if space allows. On narrow terminals, display only the most relevant action and an interruption hint; restore normal state after completion. Details remain accessible through `/stats`, `/context` and `/doctor`.

| Situation | Visible behavior |
|---|---|
| Missing provider/key | Setup action and concise explanation |
| Invalid key | Authentication error; reconnect without exposing key |
| Network / rate limit | Actual error and eligible retry status, if retrying |
| Invalid tool input | Validation error in tool details; bounded recovery |
| Permission denied | Denied state, never a completed action |
| Command failed | Exit code and bounded useful error excerpt |
| Context near limit | Warning, safe compaction event or limitation |
| Budget/step limit | Explicit stopped or partial outcome |
| Database failure | Persistence error and available recovery options |
| Missing dependency | Actionable diagnostic, no automatic installation without permission |
| Interrupted prior run | Persisted interrupted status, explicit recovery decision |

Use `/doctor` to inspect runtime, terminal capability, configured provider, database availability, tool dependencies and known isolation limitations. Redact credentials and sensitive paths where appropriate. Normal conversation should not contain stack traces; full logs are available on demand through redacted local artifacts. A successful UI response must never mask a failed runtime operation.

## 15. Terminal compatibility and accessibility

### 15.1 Width and height adaptation

All dimensions are terminal cells, not pixels. Use display width rather than JavaScript string length when aligning Unicode, including wide characters and combining marks.

| Terminal size | Layout behavior |
|---|---|
| 100+ columns | Full compact metadata and aligned outcome columns |
| 80–99 columns | Standard one-column layout; wrap long targets |
| 60–79 columns | Shorter metadata, compressed hints; wrap tool outcomes |
| 40–59 columns | Collapse context bar to percentage; omit nonessential labels |
| Below 40 columns | Keep prompt, agent/mode and essential status; use full-width pickers |
| Below 20 rows | Collapse welcome and shortcut block; cap input/overlay height |

The 80×24 layout is the minimum normal reference target. Smaller terminals should degrade without crashing, clipping critical approvals or losing input. Scroll or paginate long lists and permission text. Maintain keyboard access to every approval choice even at very small sizes.

### 15.2 Color, Unicode and motion fallback

Use true-color when supported; offer a 256-color, 16-color and no-color presentation. Suggested xterm mappings from the original design: Ember 179, Sage 108, Amber 179, Clay 174, Steel 109; in 16-color mode use yellow, green, yellow, red and cyan respectively. These are approximations; terminal themes may change their actual appearance. State labels and distinct symbols remain mandatory when colors coincide. Allow the terminal's default background through a user setting rather than forcing Ink in incompatible environments.

Provide an explicit `--no-unicode` override and an ASCII glyph table. Do not rely on automatic glyph detection alone. Honor `NO_COLOR`, explicit settings and a documented color-mode override. A `--reduced-motion` option or corresponding setting disables spinners and cursor animation. Browser-only `prefers-reduced-motion` is not a terminal capability contract.

Support keyboard-only operation, sensible focus order, readable messages, visible focus independent of color, and noninteractive output suitable for piping and assistive workflows. Screen reader compatibility must be evaluated; offer a plain-text/headless mode as an alternative rather than claiming universal accessibility. Avoid unnecessary live redraws when reduced motion is enabled.

### 15.3 Cross-platform targets

Primary test targets: Windows Terminal (PowerShell and compatible shells) and Linux terminal emulators. macOS and other terminal emulators are additional targets when tested. Test resize, raw input, paste, Ctrl+C, process cancellation, cleanup and key fallback behavior separately by platform. Restore terminal state, cursor visibility and input mode on normal exit and handled errors. Native OpenTUI dependencies and Bun packaging require platform-specific verification before release.

## 16. TypeScript / OpenTUI implementation architecture

The UI consumes the public runtime interface and typed events. It is not a tool executor, permission engine, LLM client, database writer or scheduler. This separation is mandatory so headless usage and future Companion Engine integration do not require React or a terminal.

```text
Interactive CLI / TUI
  ├── input, commands, overlays, approval choices
  └── view state derived from runtime snapshots + events
              │  typed commands / typed events
              ▼
Public harness interface
              │
Core runtime (no dependency on TUI or React)
  ├── agent loop / providers / tools / permissions
  ├── sessions / context / skills / memory
  └── usage / cancellation / persistence / recovery
```

### 16.1 Component inventory

| Component | Responsibility |
|---|---|
| `AppShell` | Terminal lifecycle, layout and focus boundaries |
| `WelcomeView` | Compact startup identity and setup hints |
| `ConversationView` | Scrollable typed turn blocks, viewport and scroll anchor |
| `TurnBlock` | User/assistant message and chronological child blocks |
| `AssistantHeader` | State, identity, elapsed time |
| `ThinkingBlock` | Collapsed activity and supported summaries |
| `ResponseBlock` | Incremental Markdown and code rendering |
| `ToolRow` / `ToolDetail` | Tool state, result preview, log detail |
| `PlanBlock` | Actual runtime plan and step states |
| `DiffView` | Readable changed-file review |
| `PermissionBlock` | Inline approval decisions |
| `InputArea` | Multiline draft, history, file mentions, commands |
| `StatusLine` | Width-aware compact context and action status |
| `OverlayHost` | Shared temporary navigation surface and focus restoration |
| `ProviderSetup` | Masked credentials, verification, model selection |
| `AgentPicker` / `SessionPicker` | Keyboard-driven profile/session selection |
| `SkillsBrowser` | Installed, enabled and loaded skill inspection |
| `StatsView` / `ContextView` | Actual usage and context composition |
| `KeyHint` | Consistent, platform-aware shortcut labels |

Use plain React components and typed state. Prefer a small event reducer/store and focused selectors over a heavy state-management framework. The names above identify responsibilities, not a requirement to create a separate file for every component before implementation.

### 16.2 Proposed source layout

```text
src/
├── core/                       # runtime, independent of UI
│   ├── agent/
│   ├── events/
│   └── ...
├── cli/                        # Commander.js, interactive/headless entry
└── tui/
    ├── app.tsx
    ├── theme/
    │   ├── tokens.ts
    │   └── glyphs.ts
    ├── components/
    ├── screens/
    ├── overlays/
    ├── hooks/
    ├── state/                  # runtime-event projection
    └── input/                  # keymap, draft and focus handling

docs/design/
├── DESIGN.md                   # this specification
├── terminal-screens.html       # original 01–11 references
└── execution-states.html       # original 12–18 references

.agents/skills/terminal-ui/SKILL.md
```

Keep styling centralized. Components consume semantic tokens such as `theme.text.primary`, `theme.brand.accent` and `theme.status.warning`; do not scatter hex literals across components. Use OpenTUI primitives and its React integration where practical. Avoid custom drawing engines, embedded webviews and speculative abstractions. Validate the actual OpenTUI API and platform support in Phase 0; this is a design contract, not a claim that every suggested implementation detail already works.

### 16.3 Runtime boundary and event projection

Use the versioned runtime event contract defined by the core. The following is a conceptual projection, not a second competing event protocol:

```ts
interface TerminalRunView {
  runId: string;
  sessionId: string;
  state: RunState;
  elapsedMs?: number;
  blocks: readonly ConversationBlock[];
  activeToolCount: number;
  pendingApprovalIds: readonly string[];
  usage?: UsageSnapshot;
}
```

Required event information includes session/run IDs, stable tool-call IDs, ordering, timestamps where available, actual state transitions, text deltas, tool requests/results, approval requests/decisions, usage updates and terminal outcomes. A reconnecting UI loads a runtime/session snapshot and reconciles subsequent events. Apply events idempotently, avoid duplicate rows, and never infer successful execution merely from the absence of errors. Out-of-order or missing events must be handled through the runtime's documented synchronization mechanism.

User interactions send typed requests to submit/cancel a run, respond to an approval, change settings, select a session or invoke a supported command. The runtime owns validation and policy. No view-state toggle can elevate permissions, convert Plan to Build mid-run, manipulate a provider credential directly, or execute a shell command without the runtime.

### 16.4 Performance expectations

Keep tool rows compact and render only visible history when necessary. Batch rendering of streamed deltas, keep input responsive while tools run, and avoid whole-transcript Markdown parsing on each chunk. Load secondary views and expensive integrations lazily when practical. Cache layout measurements only while valid; invalidate on resize or content change. Long conversations must remain usable without losing older history. Benchmark cold start, idle/active memory, frame responsiveness, scroll behavior and long-session rendering on representative hardware; optimize measured bottlenecks rather than adding complexity preemptively.

## 17. Headless behavior and interface consistency

Interactive mode is the default when invoked in a supported terminal. Headless mode shares the same runtime and policies but does not mount the TUI. It must not emit escape sequences when output is piped or structured JSON is requested. Interactive approvals are unavailable in a noninteractive invocation; use explicit scoped authorization or return an approval-required outcome rather than hanging or granting permission automatically.

```sh
alhacker
alhacker run "Fix the failing tests" --agent coding
alhacker run "Review this repository" --mode plan
alhacker run "Check system resources" --json
alhacker doctor
```

These are proposed command forms to align with the product plan. Exact exit codes, event serialization and headless output schemas are owned by the CLI/runtime contract. Keep diagnostic logging separate from machine-readable stdout. The terminal UI, CLI and future external interface must agree on task outcomes and permission decisions.

## 18. Implementation sequencing

| Product milestone | Terminal deliverables |
|---|---|
| Phase 0 — Foundation | Compatibility spike: OpenTUI + React, keyboard input, resize, cleanup, color support; preserve reference files |
| Phase 1–2 — Core and tools | Headless execution, typed events, permissions; minimal debug UI only when useful |
| Phase 3 — Context, sessions, skills | Persisted transcript, usage metrics, artifact and session APIs for future views |
| Phase 4 — Core TUI | Welcome, setup, conversation, composer, streaming, tool rows, approval, agent/mode controls, session/skill/stat views |
| Phase 5 — Self-development qualification | Verify daily coding workflows, long sessions, cancellation, permission clarity and usability |
| Phase 6–8 — Expansion | Personal agent, additional skills/providers, MCP and automation interactions as supported |
| Phase 9 — Stable release | All 18 canonical screens, accessibility/compatibility checks, packaging, UI regression tests |

Do not defer runtime safety until the visual approval screen is built. Do not implement inactive buttons or fake features to complete a screenshot. A simpler working screen is preferable to a polished nonfunctional mockup.

## 19. Acceptance criteria and quality gates

### 19.1 Visual and interaction checks

- [ ] Brand mark, prompt and semantic colors match Ink & Ember.
- [ ] No permanent sidebar, dashboard, excessive borders or decorative neon effects.
- [ ] Welcome and all 18 canonical states have appropriate terminal-native implementations by v1.0.
- [ ] Prompt and status remain usable at 80×24, resize and narrow-width fallback.
- [ ] Tool rows align, wrap safely and preserve actual outcomes.
- [ ] Markdown, code and diffs remain readable with long lines and streaming content.
- [ ] User can scroll up during streaming without forced jumps; return-to-bottom works.
- [ ] Draft, focus and scroll position survive overlays and interruption.
- [ ] Keyboard command palette, file mentions, history, multiline input and agent/mode changes work.
- [ ] Modal/overlay key conflicts are resolved; Esc and Ctrl+C are safe and documented.
- [ ] No-color, ASCII and reduced-motion fallbacks preserve essential information.

### 19.2 Runtime and security checks

- [ ] The TUI consumes actual typed runtime events and never executes a tool directly.
- [ ] Tool state is correct for success, failure, denial, cancellation, partial and interrupted runs.
- [ ] Approval displays the actual operation, risk, scope and decision; unauthorized action cannot execute.
- [ ] Plan mode is enforced by the runtime; switching profiles does not transfer unauthorized privileges.
- [ ] API keys are masked and excluded from logs, session text and model context.
- [ ] Untrusted model/tool content cannot inject terminal control sequences.
- [ ] Cancellation preserves verified partial results; unknown process termination is reported honestly.
- [ ] Model lists, token usage, cache data and cost are actual/estimated/unknown as appropriate.
- [ ] Interrupted sessions restore a truthful persisted state; side effects are not blindly replayed.
- [ ] Headless mode shares core behavior and produces clean structured output when requested.

### 19.3 Test strategy

Use mocked runtime events for deterministic UI tests. Test event ordering, duplicate events, state transitions, resize, Unicode widths, overlays, input history, long pastes, cancellation, approval denial, unavailable provider and streamed partial Markdown. Use snapshot tests at representative dimensions (80×24, 120×36, narrow terminal) for canonical screens where the rendering tooling supports it. Add real terminal/PTY smoke tests for input and cleanup, and end-to-end tests with a mock provider in temporary workspaces. Run controlled live-provider smoke tests separately. Check Windows and Linux behavior before claiming support; track macOS as unverified until tested.

Test long transcripts, large tool results and rapid streaming against measured responsiveness and memory targets. Visual regression tests must not substitute for runtime or security tests. Record actual test evidence and unresolved issues in `docs/STATUS.md`.

## 20. Development instructions for Codex and other coding agents

Before modifying the TUI, read this specification and inspect both HTML references. Use `.agents/skills/terminal-ui/SKILL.md` as the short engineering workflow that links to this document. Do not paste the full design specification into every prompt. Reuse the established design tokens, typed runtime events and component patterns. Implement one coherent milestone at a time, preserving working behavior and avoiding unnecessary dependencies.

Every UI change should include an applicable test or documented manual verification, formatting/linting/type-checking, and a short status update describing actual behavior and known limitations. Do not change palette, interaction model or primary layout without a documented design decision. If the terminal framework cannot achieve a reference detail, prefer a terminal-native equivalent that preserves the interaction intent and record the tradeoff rather than silently redesigning the product.

### Reference provenance and adaptations

This specification consolidates the user's original adopted Ink & Ember Markdown, Terminal UI Screens HTML (01–11), Thinking/Response/Working States HTML (12–18), and the final TypeScript engineering blueprint. The original files remain visual references. Implementation-specific adjustments in this version include OpenTUI + React instead of Ratatui + Crossterm; TypeScript/Bun task examples; provider-supported reasoning summaries instead of assuming full private reasoning access; runtime-verified cancellation and usage; safer scoped approval and terminal escape handling; explicit keyboard and contrast fallbacks; and measurable implementation acceptance criteria. These are design/engineering requirements, not assertions of completed implementation.

## 21. Definition of done

When a user types `alhacker`, they should be able to start work immediately, without navigating a dashboard. During a task, they should understand what the agent is doing, what needs approval and what has actually happened. At completion, they should know what changed, what passed, what failed and what remains.

The terminal should feel like a serious developer tool: quiet, precise, familiar and distinctive. Ink & Ember earns its premium quality through restraint, not decoration.
