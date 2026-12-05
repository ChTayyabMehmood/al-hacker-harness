# **ALHACKER HARNESS — Final Product & Engineering Blueprint**

**Version:** 1.0 — Development baseline\
**Language:** TypeScript\
**Runtime:** Bun\
**Design:** Ink & Ember

I have studied your latest engineering blueprint and combined it with our entire previous discussion. The plan below resolves the differences between the two approaches and establishes a single development direction.

We are no longer planning a Rust implementation. We are moving forward with TypeScript, while retaining the original product vision, token optimization strategy, skills architecture and all 18 terminal interface designs.

## **1. Can you eventually ditch OpenCode and use your own coding agent?**

**Yes. That should become one of our main development milestones.**

However, you should not abandon OpenCode or Codex immediately. Initially, we need them to build and verify our own harness.

Once ALHACKER can reliably inspect repositories, modify source code, execute terminal commands, run tests, use skills and maintain context, you can begin using it to develop its own codebase.

This is commonly called **dogfooding** — using your own product during its development.

| Development stage             | Which coding agent to use                                         |
| ----------------------------- | ----------------------------------------------------------------- |
| Initial foundation            | Codex / OpenCode                                                  |
| Core runtime and tools        | Codex / OpenCode                                                  |
| Working ALHACKER coding agent | ALHACKER for small development tasks                              |
| Reliable coding release       | ALHACKER for everyday development                                 |
| Mature release                | ALHACKER as your primary agent, with independent tools for review |

The important distinction is that the LLM supplies much of the reasoning ability, while our harness determines what information the model sees, which tools it can use, how safely it executes actions and how effectively it recovers from mistakes.

Using the same DeepSeek model as OpenCode gives us access to the same underlying model capabilities. It does **not** automatically guarantee equivalent coding performance.

We will establish a specific milestone called **Self-Development Ready**, where ALHACKER must demonstrate that it can safely implement features and fix bugs in its own repository.

## **2. Final product vision**

ALHACKER is a standalone, local-first AI agent harness that combines:

- **OpenCode:** Everyday software engineering and coding capabilities.
- **OpenClaw:** Selected personal assistance and computer automation capabilities.
- **Claude Code:** Minimal, conversation-first terminal experience.
- **Our own engineering:** Token-efficient execution, configurable agents, reusable skills and future physical assistant integration.

We will build our own runtime rather than wrapping OpenCode, OpenClaw or another existing agent platform.

### **Final product identity**

| Item                 | Selected direction                       |
| -------------------- | ---------------------------------------- |
| Product              | ALHACKER HARNESS                         |
| Repository           | `alhacker-harness`                       |
| Executable           | `alhacker`                               |
| Language             | TypeScript                               |
| Runtime              | Bun                                      |
| Architecture         | Modular monolith                         |
| Agent execution      | Our own implementation                   |
| Primary agents       | Coding and Personal                      |
| Initial LLM provider | DeepSeek                                 |
| Terminal framework   | OpenTUI + React                          |
| Visual identity      | Ink & Ember                              |
| Database             | SQLite                                   |
| Extensibility        | Skills and MCP                           |
| Main differentiator  | Efficient context and tool execution     |
| Development approach | Incremental, AI-assisted and test-driven |

The core product priorities, in order, are **correctness, reliability and performance**. This also preserves the engineering priorities in your latest blueprint.&#x20;

Pasted text(20261205-184025).txt

## **3. Important decisions from merging both blueprints**

There were a few differences between our discussion and your latest engineering document. I recommend resolving them as follows.

| Subject                           | Final direction                                                       |
| --------------------------------- | --------------------------------------------------------------------- |
| Rust vs TypeScript                | TypeScript                                                            |
| Number of primary agents          | Two: Coding and Personal                                              |
| Build and Plan                    | Execution modes of the Coding Agent                                   |
| Explore and Review                | Optional specialized subagents                                        |
| Agent runtime                     | Build our own                                                         |
| Vercel AI SDK                     | Use for provider communication, subject to compatibility tests        |
| Utility-based AI                  | Practical utility-aware decisions, not forced mathematical algorithms |
| Memory                            | SQLite and FTS5 initially                                             |
| CLI design                        | Preserve the original Ink & Ember specification                       |
| Scheduler                         | Retain as a later product milestone                                   |
| Token optimization                | Introduce from the first working agent loop                           |
| Repository                        | Single modular TypeScript package initially                           |
| Self-development                  | Explicit release milestone                                            |
| Complex multi-agent orchestration | Deferred                                                              |

We do not need to add a separate engine for every architectural responsibility.

# **Part A — System architecture**

## **4. Complete product architecture**

# **✻**

# **ALHACKER**

v1.0 concept

Personal intelligence, in your terminal.

❯

What would you like to accomplish?

coding · deepseek · build

Terminal TUI

Headless CLI

Future API

**Coding Agent**

Plan / Build

**Personal Agent**

General assistance

## **Core Agent Runtime**

Execution loop · State control · Cancellation · Recovery

Provider

LLM communication

Tools

Real operations

Context

Token efficiency

Permissions

Safe execution

Sessions

Conversation state

Memory

Persistent knowledge

Skills

Reusable instructions

Events

Execution updates

MCP

External tools

Scheduler

Automation

Agents

Profiles

Telemetry

Usage and costs

**Infrastructure Layer**

SQLite · Filesystem · Subprocesses · Network · OS APIs

**LLM providers**

DeepSeek and future models

**Computer and external services**

Authorized execution

The core must never depend on the terminal interface. This is one of the strongest architectural decisions from both blueprints.

The TUI displays events and collects input. The runtime performs the actual work.

## **5. Final technology stack**

| Component                   | Technology                      |
| --------------------------- | ------------------------------- |
| Programming language        | TypeScript, strict mode         |
| Runtime and package manager | Bun                             |
| Terminal rendering          | OpenTUI                         |
| TUI components              | React                           |
| CLI arguments               | Commander.js                    |
| Provider communication      | Vercel AI SDK                   |
| Initial provider            | DeepSeek                        |
| Networking                  | Fetch API                       |
| Schema validation           | Zod                             |
| Async execution             | Async/await                     |
| Cancellation                | AbortController                 |
| Persistence                 | `bun:sqlite`                    |
| Memory retrieval            | SQLite FTS5                     |
| Filesystem                  | Node-compatible filesystem APIs |
| Subprocesses                | Bun.spawn and platform adapters |
| Source code search          | ripgrep                         |
| Configuration               | JSONC or TOML; select one       |
| Logging                     | Pino                            |
| MCP                         | Official MCP TypeScript SDK     |
| Future HTTP API             | Hono                            |
| Automated testing           | Bun test                        |
| Formatting and linting      | Biome                           |
| Type checking               | TypeScript compiler             |
| CI                          | GitHub Actions                  |
| Distribution                | Bun executable compilation      |

The proposed stack is technically suitable. OpenTUI officially supports React, Bun provides native SQLite and executable compilation, and the AI SDK supports manually controlled agent loops.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://opentui.com&sz=32)

OpenTUI Docs+3

Before locking dependency versions, we will run a small compatibility prototype on Windows and Linux. Native dependencies, subprocess handling and executable packaging require real platform tests.

## **6. The Agent Runtime**

This is the heart of our project. We will build it ourselves.

Cancellation, budgets, errors and approval decisions can interrupt the loop. An incomplete model response must not be treated as task completion.

### **Runtime requirements**

| Capability       | Requirement                              |
| ---------------- | ---------------------------------------- |
| Tool calling     | Native structured function calling       |
| Streaming        | Text, tool requests and execution events |
| Planning         | Optional, depending on task complexity   |
| Cancellation     | Stop generation and cancellable tools    |
| Retries          | Bounded and failure-specific             |
| Execution limits | Steps, time, tokens and cost             |
| Recovery         | Resume from known, safe checkpoints      |
| Parallel tools   | Independent operations only              |
| Persistence      | Record messages and execution outcomes   |
| Verification     | Use actual tool results                  |

We will not force every simple request through a planning stage. If the user says "Hello", the model should respond directly.

### **Execution states**

The runtime will use a lightweight typed state controller:

```
IDLE
PREPARING
GENERATING
VALIDATING
AWAITING_APPROVAL
EXECUTING
COMPACTING
RECOVERING
COMPLETED
CANCELLED
FAILED
```

We do not need a large state-machine framework.

### **Proposed initial execution defaults**

| Setting                      | Starting value    |
| ---------------------------- | ----------------- |
| Maximum model steps per run  | 50                |
| Transient retries            | 3                 |
| Concurrent runs per session  | 1                 |
| Independent parallel tools   | Up to 4           |
| Default simple-tool timeout  | 60 seconds        |
| Context compaction threshold | Approximately 80% |
| Subagent nesting             | 1 level           |
| API budget                   | Configurable      |

Build and test commands should have separate configurable timeouts. These values are initial testing defaults taken from the latest blueprint, not permanent limits.&#x20;

Pasted text(20261205-184025).txt

## **7. Provider Engine**

The Provider Engine will hide the differences between individual model APIs.

```
interface ModelProvider {
  listModels(): Promise<ModelInfo[]>;

  stream(
    request: ModelRequest,
    signal: AbortSignal
  ): AsyncIterable<ProviderEvent>;
}
```

This is a conceptual interface. The exact types should be established during implementation.

### **Provider responsibilities**

- Model discovery and selection.
- Stream text and tool calls.
- Preserve provider-native message metadata.
- Normalize API errors and completion reasons.
- Track input, output and cached tokens.
- Report model capabilities and context limits.
- Handle rate limits and request cancellation.
- Secure authentication.
- Explicitly configured provider fallback.

**Important:** The Vercel AI SDK is a communication dependency, not our agent runtime. Its automatic multi-step execution must not bypass our central permission engine.

DeepSeek's current documentation also requires preserving reasoning-related fields during thinking-mode tool interactions. We must test that our provider adapter correctly round-trips this information. If the SDK cannot preserve the necessary data, we will use a direct Fetch-based adapter for DeepSeek.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://api-docs.deepseek.com&sz=32)

DeepSeek API Docs+2

We will not hardcode old model names, example prices or context sizes from the HTML mockups.

# **Part B — Complete product functionality**

## **8. Coding Agent — our primary agent**

This is the component that will eventually replace OpenCode for your everyday development work.

Project understanding

Inspect project structure

Understand existing repositories

Discover AGENTS.md instructions

Identify project conventions

Read configuration and dependencies

Software implementation

Create complete applications

Create and modify source files

Implement new features

Refactor existing code

Apply precise patches

Debugging

Analyze compiler and runtime errors

Find relevant code

Reproduce bugs

Apply targeted fixes

Add regression tests

Development workflow

Execute terminal commands

Install dependencies with approval

Run development servers

Run builds and tests

Use Git status and diffs

Advanced capabilities

Plan complex tasks

Review code

Research documentation

Load development skills

Use external MCP tools

Delegate independent investigations later

### **Coding modes**

| Mode  | Behaviour                               |
| ----- | --------------------------------------- |
| Plan  | Read-only investigation and planning    |
| Build | Authorized implementation and execution |

### **Optional subagents**

| Subagent | Responsibility                                    |
| -------- | ------------------------------------------------- |
| Explore  | Inspect repositories and return relevant findings |
| Review   | Identify bugs and security problems               |
| Research | Investigate documentation                         |
| Test     | Verify specific implementation tasks              |

Subagents are not required for the first coding release. They will use the same runtime, separate execution contexts and restricted permissions.

The primary agent receives useful findings instead of the entire subagent conversation, reducing context consumption.

## **9. Personal Agent**

The Personal Agent extends the same harness beyond software engineering.

| Category            | Capabilities                                      |
| ------------------- | ------------------------------------------------- |
| File management     | Organize, move, copy, rename and find files       |
| Information         | Weather, date, time and web search                |
| Documents           | Find, read and summarize supported documents      |
| Computer monitoring | CPU, RAM, storage and processes                   |
| Applications        | Launch approved applications                      |
| Memory              | Remember user preferences and project information |
| Scheduling          | Reminders and recurring tasks                     |
| Automation          | Execute authorized multi-step workflows           |

For example:

> Find all PDF assignments in my Downloads folder, organize them into a new folder and tell me how many were moved.

The agent will inspect the directory, identify files, preview changes, obtain applicable approval, execute a batch operation and verify the result.

It will not require a separate LLM request for every individual file.

## **10. Native Tool Engine**

Every tool will follow one standard contract.

```
interface Tool<TInput, TOutput> {
  name: string;
  description: string;
  inputSchema: ZodType<TInput>;

  execute(
    input: TInput,
    context: ToolContext
  ): Promise<TOutput>;
}
```

Permission requirements, timeout settings and execution metadata will also be associated with each registered tool.

### **Essential coding tools**

| Tool            | Responsibility                        |
| --------------- | ------------------------------------- |
| `read`          | Read files and selected line ranges   |
| `write`         | Create or replace files               |
| `edit`          | Targeted text replacement             |
| `apply_patch`   | Apply structured code changes         |
| `ls`            | Inspect directories                   |
| `glob`          | Find matching filenames               |
| `grep`          | Search source contents                |
| `shell`         | Execute authorized commands           |
| `git_status`    | Inspect repository state              |
| `git_diff`      | Inspect changes                       |
| `todo`          | Track real task steps                 |
| `ask_user`      | Request essential missing information |
| `skill`         | Discover and load skills              |
| `read_artifact` | Retrieve detailed tool output         |

### **Personal and expansion tools**

| Tool            | Responsibility                          |
| --------------- | --------------------------------------- |
| `mkdir`         | Create directories                      |
| `move`          | Move files                              |
| `copy`          | Copy files                              |
| `delete`        | Authorized deletion                     |
| `batch_move`    | Efficient bulk file organization        |
| `metadata`      | Inspect file information                |
| `system_info`   | Computer resource information           |
| `process`       | Inspect and manage authorized processes |
| `launch_app`    | Open approved applications              |
| `web_search`    | Search via configured provider          |
| `web_fetch`     | Retrieve webpage content                |
| `weather`       | Retrieve weather information            |
| `datetime`      | Current date and time                   |
| `memory_search` | Retrieve relevant memories              |
| `memory_save`   | Save appropriate information            |
| `schedule`      | Schedule authorized work                |
| `task`          | Delegate to restricted subagents        |

Not every operation needs its own native tool. Git operations, builds and tests can initially use the approved shell tool. Dedicated tools should be introduced when they improve safety, reliability or token efficiency.

## **11. Skills Engine**

This is a mandatory part of the product, not an optional decoration.

We will implement the [Agent Skills standard](https://agentskills.io/?utm_source=chatgpt.com) and use progressive disclosure.

### **Runtime skills structure**

```
skills/
├── typescript-development/
│   └── SKILL.md
├── frontend-development/
│   ├── SKILL.md
│   └── references/
├── backend-development/
│   └── SKILL.md
├── ui-ux-design/
│   └── SKILL.md
├── debugging/
│   └── SKILL.md
├── code-review/
│   └── SKILL.md
├── git-workflow/
│   └── SKILL.md
├── research/
│   └── SKILL.md
├── documentation/
│   └── SKILL.md
├── document-creation/
│   └── SKILL.md
└── file-organization/
    └── SKILL.md
```

### **Skill execution flow**

**Discover skills**

Read names and short descriptions only

**Select relevant skills**

Based on the active task

**Load SKILL.md**

Load references only when required

**Execute authorized operations**

Skills guide the agent; tools perform the work

Users should be able to install, inspect, enable, disable and manage skills.

Skills must never grant new permissions automatically. Scripts inside third-party skills must be treated as executable, potentially untrusted code.

## **12. MCP integration**

MCP will allow us to connect external capabilities without writing every integration ourselves.

| Integration           | Possible purpose               |
| --------------------- | ------------------------------ |
| GitHub                | Repositories and pull requests |
| Browser automation    | Website interaction            |
| Database              | Authorized database access     |
| Documentation         | Technical references           |
| External applications | Additional assistant workflows |

We will support local stdio servers first, followed by remote Streamable HTTP servers when needed.

All MCP tools must pass through our permission engine. MCP servers themselves must be treated as trusted or explicitly approved dependencies because starting a local server can execute code on the computer.

# **Part C — Our primary differentiator: efficiency**

## **13. Token Optimization Engine**

We discussed this extensively because repeated input consumption is one of your main concerns with existing agent harnesses.

We should make ALHACKER intelligent about what it sends to the LLM.

| Optimization               | Implementation                                      |
| -------------------------- | --------------------------------------------------- |
| Prefix caching             | Keep reusable prompt prefixes stable                |
| Concise system prompts     | Avoid redundant instructions                        |
| Dynamic tool loading       | Expose relevant tools only                          |
| Progressive skills         | Load detailed instructions when needed              |
| Smart file reading         | Read selected lines rather than entire repositories |
| Context compaction         | Summarize older conversation segments               |
| Bounded tool results       | Prevent massive logs from entering context          |
| Artifact references        | Keep full output locally for on-demand retrieval    |
| Batch operations           | Avoid repeated inference for predictable actions    |
| Relevant memory            | Retrieve only useful stored information             |
| Adaptive reasoning         | Use appropriate model effort                        |
| Model routing              | Select suitable models where configured             |
| Execution budgets          | Prevent expensive and endless loops                 |
| Duplicate action detection | Detect repeated failing operations                  |
| Subagent isolation         | Return findings instead of full transcripts         |

DeepSeek enables provider-side context caching automatically. Stable prompt construction can improve its effectiveness. Its API also supports provider-dependent tool-discovery mechanisms, which we can evaluate later.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://api-docs.deepseek.com&sz=32)

DeepSeek API Docs+1

Caching reduces repeated computation and potentially billing; it does not eliminate cached tokens from the model's context window.

### **Illustrative efficiency simulator**

Original cumulative input

**100,000 tokens**

Context reduction

**40%**

Cache-hit rate

**80%**

Original input

Optimized input

Remaining input

# **60,000**

Eliminated tokens

# **40,000**

Cached input

# **48,000**

Uncached input

# **12,000**

Hypothetical calculation, not a benchmark or promised saving.

## **14. Memory and sessions**

SQLite will be our primary persistent storage.

| Memory category      | Purpose                                 |
| -------------------- | --------------------------------------- |
| Working memory       | Current task and execution state        |
| Conversation history | Previous messages and results           |
| Project memory       | Architecture, conventions and decisions |
| User memory          | Explicitly retained preferences         |
| Task memory          | Previous task outcomes                  |

Initial database tables:

```
sessions
messages
runs
tool_calls
tool_results
permission_rules
permission_decisions
memories
memory_fts
context_summaries
usage_records
artifacts
scheduled_tasks
schema_migrations
```

Use database migrations, transactions, appropriate indexes, foreign keys and backups.

Context compaction must preserve the active objective, constraints, important decisions, changed files, unresolved errors and remaining work. The original conversation remains stored.

Never separate a tool call from its corresponding result during context compaction.

We do not need MongoDB, Redis or a vector database initially.

## **15. Utility-aware intelligence**

Our previous AI theory discussion remains relevant, but we should implement it practically.

| Concept       | Application                                            |
| ------------- | ------------------------------------------------------ |
| Model-based   | Internal state and persistent knowledge                |
| Goal-based    | Multi-step objective completion                        |
| Utility-aware | Cost, speed, quality and risk tradeoffs                |
| Learning      | Optional future improvement based on recorded outcomes |

For instance, the harness could select a batch tool instead of dozens of individual operations, use a faster model for simple tasks, or avoid expensive subagent delegation when unnecessary.

We will not create a complicated utility-scoring system just to satisfy an academic classification. If we later implement explicit evaluation of alternative actions, we can formally describe that portion of the system as utility-based.

# **Part D — Security and execution reliability**

## **16. Permission Engine**

The permission engine must be deterministic and independent of model reasoning.

| Operation                           | Default policy                       |
| ----------------------------------- | ------------------------------------ |
| Read normal trusted workspace files | Allow                                |
| Search trusted workspace            | Allow                                |
| Read outside workspace              | Ask                                  |
| Edit files in Plan mode             | Deny                                 |
| Edit files in Build mode            | Allow after applicable authorization |
| Delete important files              | Ask                                  |
| Execute arbitrary commands          | Ask                                  |
| Install dependencies                | Ask                                  |
| Git push                            | Ask                                  |
| Upload local information externally | Ask unless explicitly authorized     |
| Access credentials                  | Deny by default                      |
| Privilege escalation                | Deny by default                      |
| Modify protected system resources   | Deny by default                      |

Permission decisions need meaningful scopes, such as a specific workspace, session, tool, command or operation.

### **Mandatory safeguards**

| Safeguard                         | Purpose                                               |
| --------------------------------- | ----------------------------------------------------- |
| Workspace trust                   | Establish the authorized project boundary             |
| Safe path resolution              | Prevent path traversal and symlink escapes            |
| Restricted subprocess environment | Avoid exposing unnecessary credentials                |
| Process isolation                 | Prevent commands from bypassing filesystem boundaries |
| Secret redaction                  | Keep API keys out of logs and model context           |
| Prompt injection handling         | Treat external content as untrusted                   |
| Tool validation                   | Reject malformed arguments                            |
| Audit records                     | Track actual side effects                             |
| Cancellation cleanup              | Stop subprocess trees where supported                 |
| Data minimization                 | Avoid uploading irrelevant local files                |

Local-first does not mean fully offline or that all information stays on the computer. When using DeepSeek, relevant prompt and tool content is sent to its API. The application should make that clear during provider setup and workspace authorization.

Permission checks alone are also not a genuine sandbox. If OS-level isolation is unavailable, the harness must explicitly disclose the limitation and restrict sensitive execution rather than pretend it is isolated.

## **17. Reliability and recovery**

| Failure                  | Expected behaviour                               |
| ------------------------ | ------------------------------------------------ |
| Network interruption     | Retry eligible requests with backoff             |
| Invalid API key          | Report authentication failure                    |
| Rate limit               | Respect retry information                        |
| Invalid tool parameters  | Return structured validation feedback            |
| Failed command           | Report actual exit code and error                |
| Permission denied        | Do not execute; seek authorized alternatives     |
| Repeated failing actions | Interrupt the loop                               |
| Context exhausted        | Compact safely or report limitation              |
| User cancellation        | Stop generation and active tools where supported |
| Application crash        | Restore session and interrupted-run status       |
| Unknown tool completion  | Verify before retrying                           |

A task ending because it reached its step limit is not the same as a successful task.

The system must distinguish completed, partially completed, cancelled, interrupted and failed outcomes.

# **Part E — Final terminal interface**

## **18. Ink & Ember design system**

We will preserve the design you selected earlier, including both HTML prototypes.

# **✻**

# **ALHACKER**

terminal agent harness · v0.1.0

coding agent · deepseek · build mode

\~/projects/alhacker-harness · main

What would you like to work on?

**❯**

/connect add a model

@ reference a file

⇥ switch agent

/help all commands · ? keyboard shortcuts

### **Authoritative color palette**

Ink

\#1a1a1f

Ivory

\#e9e5dd

Ash

\#94908a

Dust

\#625f5a

Ember

\#d9a05b

Sage

\#8fbf9f

Amber

\#d9b26a

Clay

\#d97a7a

Steel

\#7d9bb5

Surface

\#202027

Border

\#2b2b33

Ember Dim

\#8a6b42

We are not redesigning the CLI simply because we changed programming languages.

The final implementation will use OpenTUI + React instead of Ratatui + Crossterm.

## **19. All 18 interface designs**

01

Welcome screen

02

Provider selection

03

API key and model setup

04

Coding conversation

05

Running tools

06

Diff review

07

Permission approval

08

Agent switching

09

Session search

10

Skills browser

11

Token statistics

12

Thinking — collapsed

13

Thinking — expanded

14

Streaming response

15

Complete response

16

Working with live plan

17

Parallel tools

18

Task cancellation

All 18 visual references supplied earlier are retained. Implementation remains pending.

### **Example coding conversation**

You

Fix the failing session tests and verify the changes.

**✻**

**ALHACKER**

✓ done

00:24

The session initialization logic is causing the failure. I'll apply a targeted fix.

✓

Read

src/session.ts

0.1s

✓

Search

session tests

0.2s

✓

Edit

src/session.ts

+8 −3

✓

Run

bun test

24 passed

✓

Run

bun run typecheck

clean

Fixed the session initialization issue. All 24 tests pass.

─ 1 file changed · +8 −3 · tests passing

❯

coding · deepseek · build

ctx 12.4k · 9.7%

Illustrative terminal interaction using our TypeScript project as an example.

## **20. Commands and interaction**

| Command        | Responsibility                         |
| -------------- | -------------------------------------- |
| `/connect`     | Connect a provider                     |
| `/models`      | Select model                           |
| `/agents`      | Select agent                           |
| `/new`         | Create session                         |
| `/sessions`    | Resume and manage sessions             |
| `/plan`        | Enter read-only planning mode          |
| `/build`       | Enter implementation mode              |
| `/skills`      | Manage runtime skills                  |
| `/tools`       | Inspect available tools                |
| `/mcp`         | Manage MCP servers                     |
| `/context`     | Inspect context composition            |
| `/compact`     | Compact conversation                   |
| `/memory`      | Manage persistent knowledge            |
| `/permissions` | Manage authorization                   |
| `/stats`       | Tokens, cache hits and costs           |
| `/doctor`      | Diagnose environment and configuration |
| `/help`        | Discover commands                      |
| `/exit`        | Exit safely                            |

The application will also support headless execution:

```
alhacker

alhacker run "Fix the failing tests"

alhacker run "Analyze this project" --agent coding

alhacker run "Organize my Downloads" --agent personal

alhacker run "Review this repository" --mode plan

alhacker run "Check system resources" --json

alhacker sessions list

alhacker skills list

alhacker doctor
```

Headless execution is especially important because our future Companion Engine should not need to launch a graphical terminal interface.

# **Part F — How we will develop the product**

## **21. Final repository structure**

```
alhacker-harness/
│
├── .agents/
│   └── skills/
│
├── src/
│   ├── index.ts
│   │
│   ├── core/
│   │   ├── agent/
│   │   ├── providers/
│   │   ├── tools/
│   │   ├── permissions/
│   │   ├── context/
│   │   ├── sessions/
│   │   ├── memory/
│   │   ├── skills/
│   │   ├── events/
│   │   ├── scheduler/
│   │   ├── telemetry/
│   │   └── mcp/
│   │
│   ├── infrastructure/
│   │   ├── database/
│   │   ├── filesystem/
│   │   ├── process/
│   │   ├── platform/
│   │   └── logging/
│   │
│   ├── cli/
│   │   └── commands/
│   │
│   ├── tui/
│   │   ├── components/
│   │   ├── screens/
│   │   ├── overlays/
│   │   ├── hooks/
│   │   └── theme/
│   │
│   ├── config/
│   └── shared/
│
├── agents/
│   ├── coding.json
│   └── personal.json
│
├── skills/
│   ├── typescript-development/
│   ├── debugging/
│   ├── code-review/
│   ├── frontend-development/
│   └── file-organization/
│
├── migrations/
├── benchmarks/
├── scripts/
│
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── e2e/
│   ├── security/
│   └── fixtures/
│
├── docs/
│   ├── PROJECT_SPEC.md
│   ├── ARCHITECTURE.md
│   ├── ROADMAP.md
│   ├── SECURITY.md
│   ├── DEVELOPMENT.md
│   ├── STATUS.md
│   ├── decisions/
│   └── design/
│       ├── DESIGN.md
│       ├── terminal-screens.html
│       └── execution-states.html
│
├── .github/
│   └── workflows/
│
├── AGENTS.md
├── README.md
├── CHANGELOG.md
├── LICENSE
├── package.json
├── tsconfig.json
├── biome.json
├── bun.lock
├── .env.example
└── .gitignore
```

This represents the intended mature structure. We should create files and directories as their functionality is implemented, rather than generating hundreds of empty scaffolding files.

## **22. Development skills for Codex**

Before implementing complex features, we need to establish the engineering environment.

Development skills will live in `.agents/skills/`. They are separate from the runtime skills shipped with ALHACKER.

| Development skill        | Responsibility                                |
| ------------------------ | --------------------------------------------- |
| `harness-architecture`   | Maintain architectural boundaries             |
| `typescript-engineering` | Strict, maintainable TypeScript               |
| `agent-runtime`          | Execution loop, states and lifecycle          |
| `provider-integration`   | Streaming, tool calling and provider metadata |
| `tool-development`       | Tool contracts and validation                 |
| `security-review`        | Permission and execution security             |
| `context-optimization`   | Caching, compaction and token budgets         |
| `sqlite-persistence`     | Transactions, migrations and recovery         |
| `terminal-ui`            | Faithful Ink & Ember implementation           |
| `testing-quality`        | Unit, integration and end-to-end testing      |
| `reference-research`     | Study reference implementations               |
| `documentation`          | Maintain accurate documentation               |
| `release-engineering`    | Builds, CI and releases                       |

Start with the foundation skills and add specialized skills when their corresponding features enter development.

### **Example development skill structure**

```
.agents/skills/
└── terminal-ui/
    ├── SKILL.md
    ├── references/
    │   ├── design-tokens.md
    │   └── interaction-rules.md
    └── scripts/
```

The skill should reference our original design specification and HTML prototypes instead of duplicating the entire specification into every AI coding request.

## **23. What AGENTS.md should enforce**

The root `AGENTS.md` should remain concise.

Its responsibilities include establishing the project scope, architectural boundaries, coding conventions, security requirements, test commands, documentation requirements and rules for using repository-specific skills.

Detailed engineering instructions belong in relevant skills and documentation.

This applies the same progressive-loading principle to our own development process that we intend to implement inside ALHACKER.

## **24. AI-assisted development workflow**

1. **Research**

   Study official documentation and relevant source implementations.

2. **Define milestone**

   Specify scope, requirements and acceptance tests.

3. **Prepare skills**

   Create or update the relevant engineering instructions.

4. **Implement**

   Codex or another coding agent implements the milestone.

5. **Review**

   Use an independent review session to identify defects.

6. **Verify**

   Run automated tests and real-world scenarios.

7. **Document**

   Record actual functionality and limitations.

8. **Commit**

   Create a meaningful Git milestone.

Do not start multiple agents on overlapping architectural files simultaneously. Independent tasks can use separate branches or Git worktrees.

# **Part G — Final development roadmap**

## **25. Complete implementation phases**

I have adjusted the roadmap to prioritize getting our own coding agent working as early as possible.

We should not wait for personal assistance, MCP, scheduling or all 18 TUI screens before we can start using our own harness.

### **ALHACKER development tracker**

0/10 phases

Phase 00 · Engineering baselineFoundation and compatibilityInspect existing repositoryInitialize strict TypeScript and BunValidate OpenTUI on Windows and LinuxTest DeepSeek streaming and tool metadataCreate AGENTS.md and initial development skillsEstablish CI and architecture documentationCompletion gateWorking environment and verified technical choices.

Phase 01 · v0.1 — RuntimeCore agent runtimeProvider abstractionDeepSeek integrationMock providerCustom bounded execution loopStreaming eventsCancellation and usage trackingCompletion gateA working headless agent executes multiple registered tools.

Phase 02 · v0.2 — Coding AlphaSafe coding tools

Phase 03 · v0.3 — Coding BetaContext, sessions and skills

Phase 04 · v0.4 — Self-Development CandidateCore terminal experience

Phase 05 · v0.5 — Self-Development ReadySelf-development qualification

Phase 06 · v0.6 — Personal AssistantPersonal Agent

Phase 07 · v0.7 — Extensible AgentExtensibility

Phase 08 · v0.8 — AutomationAutomation and scheduling

Phase 09 · v1.0 — Stable ReleaseHardening and integration

Interactive planning checklist. No phases are marked implemented or verified.

**Phase 5 is our most important early milestone.** After that, we can start building the remaining product using ALHACKER itself.

# **Part H — Replacing OpenCode with our own agent**

## **26. What ALHACKER needs before you can replace OpenCode**

You do not need the entire product to be completed first.

### **Self-Development Ready checklist**

0/14

Stable DeepSeek integration

Reliable native tool calling

Repository and source code search

Precise file editing and patching

Terminal command execution

Build and test execution

Project-specific AGENTS.md support

Progressive skill loading

Session persistence

Context compaction

Permission enforcement

Cancellation and recovery

Git diff and change review

Accurate task verification

Each capability must be tested before marking it complete.

Once these capabilities are reliable, the core agent becomes useful for the kind of TypeScript and MERN development you already perform.

## **27. Our coding benchmark**

We should create a benchmark containing 100 practical tasks.

Bug fixing

25 tasks

Feature implementation

25 tasks

Code refactoring

15 tasks

Application creation

10 tasks

Automated testing

10 tasks

Repository analysis

5 tasks

Documentation

5 tasks

Dependency and configuration fixes

5 tasks

**Total**

**100 tasks**

We will compare ALHACKER and OpenCode using the same model, comparable permissions, identical starting repositories and equivalent task instructions.

| Metric           | Evaluation                       |
| ---------------- | -------------------------------- |
| Task success     | Automated acceptance tests       |
| Code correctness | Tests and independent review     |
| Input tokens     | Actual provider usage            |
| Cached tokens    | Provider-reported cache hits     |
| Output tokens    | Actual generated tokens          |
| API cost         | Applicable provider rates        |
| Execution time   | End-to-end task duration         |
| Tool reliability | Actual success and failure rates |
| Resource usage   | CPU and memory                   |
| Security         | Unauthorized operation tests     |

Our proposed target is at least 90 successful tasks out of 100.

However, OpenCode should also be tested on these tasks. If OpenCode completes 95 and we complete 90, that comparison means something different from both completing 70.

Repeated runs will help account for variability in LLM behavior.

## **28. Using ALHACKER to improve itself**

There is a practical self-development workflow we can establish.

**Stable ALHACKER executable**

Last verified working version

**Develop new features**

Modify ALHACKER source code in a Git branch

**Run tests and independent review**

✓ Pass

Build a new executable

✗ Fail

Preserve stable version

Never allow the agent to replace its currently running stable executable with unverified code.

This way, even if ALHACKER introduces a bug while developing itself, you retain a working version and can recover using Git.

### **Will it actually be powerful enough?**

For ordinary development, it potentially will.

| Development task                      | Expected suitability after qualification            |
| ------------------------------------- | --------------------------------------------------- |
| Build CRUD applications               | Strong target                                       |
| Create React components               | Strong target                                       |
| Develop REST APIs                     | Strong target                                       |
| Debug TypeScript                      | Strong target                                       |
| Modify existing repositories          | Strong target                                       |
| Write automated tests                 | Strong target                                       |
| Develop ALHACKER itself               | Explicit target                                     |
| Large architectural refactoring       | Requires additional verification                    |
| Complex security-critical development | Independent review required                         |
| Very large production repositories    | Requires mature context and navigation capabilities |

These are intended capabilities, not verified performance claims.

You may eventually use your own agent as your primary development tool while keeping Codex or OpenCode available as independent reviewers.

# **Part I — Quality standards and release requirements**

## **29. Testing strategy**

We must test our harness independently of the LLM.

A mock provider will simulate deterministic model responses, including malformed tool requests, multiple tool calls, interrupted streams and permission-related scenarios.

| Test category          | Responsibility                            |
| ---------------------- | ----------------------------------------- |
| Unit                   | Individual functions and policies         |
| Integration            | Providers, storage and subprocesses       |
| Agent loop             | Multi-step simulated execution            |
| Security               | Unauthorized access and permission bypass |
| Recovery               | Crashes and interrupted runs              |
| Cancellation           | Model and process interruption            |
| TUI                    | Rendering, keyboard and approvals         |
| End-to-end             | Real project and personal tasks           |
| Provider compatibility | Controlled live API tests                 |
| Benchmark              | Token efficiency and task quality         |

Every milestone must pass its applicable checks.

Proposed development commands:

```
bun run format:check

bun run lint

bun run typecheck

bun test

bun run build
```

These scripts need to be defined in `package.json`; they are not existing commands in our repository yet.

## **30. Documentation**

| Document          | Purpose                           |
| ----------------- | --------------------------------- |
| `AGENTS.md`       | AI coding agent instructions      |
| `README.md`       | Installation and usage            |
| `PROJECT_SPEC.md` | Authoritative product scope       |
| `ARCHITECTURE.md` | System design                     |
| `SECURITY.md`     | Trust and permission model        |
| `ROADMAP.md`      | Development milestones            |
| `STATUS.md`       | Verified implementation progress  |
| `DEVELOPMENT.md`  | Engineering workflow              |
| `DESIGN.md`       | Ink & Ember specification         |
| `CHANGELOG.md`    | Release history                   |
| `docs/decisions/` | Important architectural decisions |

We will add detailed provider, tools and integration guides as those components mature.

## **31. Estimated codebase size**

Early coding agent

# **3k–6k**

Production lines

Self-Development Ready

# **5k–10k**

Production lines

Complete product

# **8k–18k**

Production lines

Automated tests

# **3k–7k**

Additional lines

These are rough engineering estimates. Actual size will depend particularly on cross-platform security, terminal rendering and provider compatibility.

We should never use line count as a measure of project quality.

## **32. What we will not build initially**

| Feature                           | Decision               |
| --------------------------------- | ---------------------- |
| Rust implementation               | Replaced by TypeScript |
| Custom LLM training               | Not required           |
| LangChain-based agent runtime     | Build our own runtime  |
| Complex agent swarms              | Deferred               |
| Forced classical AI algorithms    | Not required           |
| Redis and MongoDB                 | Not required           |
| Separate vector database          | Deferred               |
| Microservices                     | Not required           |
| Kubernetes                        | Not required           |
| Full IDE                          | Not required           |
| Cloud dashboard                   | Not required           |
| Plugin marketplace                | Not required           |
| Unrestricted computer access      | Not permitted          |
| Android application               | Separate future module |
| ESP32 firmware                    | Separate future module |
| Companion Engine                  | Separate future module |
| Speech-to-text and text-to-speech | Outside harness scope  |

This keeps the project focused on building a high-quality standalone agent.

# **Part J — Start coding**

## **33. First prompt to give Codex**

Give Codex our final project specification, original Ink & Ember specification, both HTML design files and the following implementation prompt.

# ALHACKER HARNESS — Phase 0 Implementation Assignment

You are the primary software engineering agent responsible for developing ALHACKER HARNESS.

ALHACKER is a standalone, local-first, token-efficient AI agent harness combining OpenCode-inspired coding capabilities and selected OpenClaw-inspired personal assistant capabilities.

Our eventual objective is to use ALHACKER as our own primary coding agent, including developing ALHACKER itself.

## Selected technical direction

- TypeScript in strict mode.
- Bun runtime and package manager.
- Custom state-controlled, native tool-calling agent loop.
- Vercel AI SDK behind our own provider abstraction, subject to compatibility verification.
- DeepSeek as the initial provider.
- OpenTUI + React for the terminal interface.
- Ink & Ember as the adopted visual and interaction design.
- Bun SQLite and FTS5 for local persistence.
- Zod for validation.
- Commander.js for CLI commands.
- Pino for structured logging.
- Bun test, TypeScript checks and Biome.
- Official MCP TypeScript SDK in a later phase.
- Single modular repository initially.

## Current assignment

Implement Phase 0: Research, Compatibility and Engineering Foundation.

Do not implement the entire harness during this assignment.

## Step 1 — Inspect and research

Inspect the current repository before modifying anything. Preserve existing useful work.

Study the relevant official documentation and selected source implementations of OpenCode, OpenClaw, Codex, DeepSeek, Bun, OpenTUI and the Vercel AI SDK.

Research only the areas relevant to our architecture. Do not spend excessive tokens studying unrelated components.

Validate important decisions through small technical experiments rather than relying entirely on documentation.

In particular, investigate:

- DeepSeek streaming and native tool calling.
- Preservation of provider-specific reasoning metadata.
- Manual execution-loop control with the AI SDK.
- OpenTUI React integration.
- Windows and Linux compatibility.
- Subprocess execution and cancellation.
- SQLite and FTS5 support.
- Executable packaging feasibility.

Do not claim cross-platform compatibility unless it has actually been tested.

## Step 2 — Establish the project foundation

Initialize or update the repository to use strict TypeScript and Bun.

Establish a minimal modular structure with clear separation between core intelligence, infrastructure, CLI and terminal presentation.

Create appropriate development scripts for formatting, linting, type checking, testing and building.

Set up CI checks.

Use a single package initially. Do not generate numerous empty directories, packages or unnecessary architectural abstractions.

## Step 3 — Establish development skills

Create a concise root AGENTS.md and repository-specific skills inside `.agents/skills/`.

Initially establish:

- harness-architecture
- typescript-engineering
- agent-runtime
- provider-integration
- security-review
- testing-quality
- terminal-ui

Each skill must have useful, specific engineering guidance and verification procedures.

Keep development skills separate from ALHACKER's future runtime skills.

Use progressive disclosure. Avoid duplicating all architectural documentation inside AGENTS.md or every skill.

## Step 4 — Preserve the selected terminal design

Store the supplied Ink & Ember specification and both HTML prototypes under `docs/design/`.

These are authoritative visual references.

The final interface must be a real terminal application, not an embedded HTML application.

Preserve the single-column conversation-first layout, restrained Ember accent, semantic colors, inline tool execution, keyboard-driven overlays and compact status line.

Do not redesign the interface or introduce permanent sidebars, dashboards, neon effects or excessive visual decoration.

Create a small OpenTUI compatibility prototype if needed, but do not build all 18 screens in this phase.

## Step 5 — Document architecture

Establish:

- README.md
- AGENTS.md
- docs/PROJECT_SPEC.md
- docs/ARCHITECTURE.md
- docs/ROADMAP.md
- docs/SECURITY.md
- docs/DEVELOPMENT.md
- docs/STATUS.md
- docs/decisions/
- CHANGELOG.md

Use the supplied final project blueprint as the authoritative scope.

Document any architectural adjustments and explain why they are necessary.

## Mandatory engineering rules

- Build our own agent runtime, not a wrapper around OpenCode or OpenClaw.
- Keep the core independent from the TUI.
- Use two primary agent profiles: Coding and Personal.
- Treat Plan and Build as execution modes.
- Do not introduce complex multi-agent orchestration initially.
- Security and permissions must be enforced by the runtime.
- Never hardcode or commit API credentials.
- Introduce token telemetry and execution events from the beginning.
- Do not make unnecessary model requests.
- Reuse suitable libraries rather than reinventing standard infrastructure.
- Do not introduce speculative features or empty abstractions.
- Respect external project licenses.
- Preserve existing working functionality.
- Test and review AI-generated code.
- Never fabricate successful execution or test results.
- Keep documentation aligned with actual implementation.

Android development, ESP32 firmware, voice processing and Companion Engine implementation are outside this assignment.

## Completion requirements

Phase 0 is complete only when:

- The TypeScript development environment works.
- Foundational code builds successfully.
- Formatting and type-checking commands are established.
- Foundational tests pass.
- Important provider and terminal compatibility risks have been investigated.
- Repository-specific development skills exist.
- Architectural boundaries are documented.
- Original design references are preserved.
- Remaining technical risks are recorded.

At completion, report:

1. Existing repository condition.
2. Research findings and source references.
3. Architectural decisions.
4. Files created or modified.
5. Dependency decisions.
6. Actual commands executed.
7. Actual test results.
8. Known limitations and unresolved risks.
9. Recommended Phase 1 implementation scope.

Commit verified changes as a meaningful Git milestone.

Do not begin Phase 1 automatically. Finish Phase 0 with a clear, evidence-based implementation report.

# **Final product overview**

# **✻**

# **ALHACKER**

Intelligent Agent Harness

Language

TypeScript

Runtime

Bun

Core

Our own agent engine

Agents

Coding + Personal

Initial LLM

DeepSeek

Terminal

OpenTUI + React

Design

Ink & Ember

Persistence

SQLite + FTS5

Extensibility

Skills + MCP

Efficiency

Cache-aware context

Security

Deterministic permissions

Development

Codex → ALHACKER

Early milestone

Self-Development Ready

Final release

v1.0

Simple at first glance.

Powerful during real work.

Elegant throughout.

**Current status:** The product scope, architecture direction and visual design are defined. The latest engineering blueprint has been incorporated, and the major technology choices have been checked against official documentation. Actual repository implementation, platform compatibility, security and coding performance remain unverified.

The release numbers, benchmark thresholds, code-size estimates and revised milestone ordering are my proposed engineering decisions.

Our next step is no longer more general brainstorming. It is implementation.

**Use Codex to build ALHACKER. Then make ALHACKER reliable enough to build the rest of ALHACKER.**
