# AGENTS.md — ALHACKER HARNESS

Read order before making changes:
1. [PLAN.md](PLAN.md) — authoritative scope, roadmap, and acceptance gates.
2. [docs/STATUS.md](docs/STATUS.md) — current verified state, blockers, and next tasks.
3. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/SECURITY.md](docs/SECURITY.md).
4. [docs/design/DESIGN.md](docs/design/DESIGN.md) — mandatory Ink & Ember UI specification.
5. Relevant repository skill(s) in `.agents/skills/*/SKILL.md`.

## Product Scope & Architecture
- **Product:** `alhacker-harness` (`alhacker` CLI/TUI), standalone local-first AI agent harness in strict TypeScript on Bun.
- **Core invariant:** `src/core/` MUST NOT import `src/tui/`, `@opentui/*`, `react`, or `commander`.
- **Single execution engine:** One authoritative run state controller, one central tool dispatcher, one deterministic permission engine, one session store, one provider abstraction.
- **Primary profile:** `unified` (default desktop ALHACKER agent; modes: `plan` read-only, `build` authorized execution; superset of all tool categories). `coding` and `personal` remain supported specialised profiles, and existing sessions keep their stored profile.
- **Delegation:** `delegate_opencode` invokes the installed OpenCode CLI via one shared adapter in `src/core/delegation/opencode.ts`; Studio wraps the same adapter. OpenCode is an optional specialist, not a second execution engine.
- **Out of scope:** Android, ESP32, voice STT/TTS, companion service, web dashboard, vector DB, uncontrolled agent swarms.

## Must-Not Rules
- Never bypass the central permission engine or auto-execute AI SDK tool loops.
- Never hardcode or log API keys, credentials, or unredacted environment secrets.
- Never mark a task `verified` without running actual checks; mock tests do not verify live provider compatibility.
- Never embed `terminal-screens.html` / `execution-states.html` or invent off-token colors/sidebars.
- Never silently replay ambiguous write/shell side effects after a crash or interruption.

## Commands
```sh
bun run format:check
bun run lint
bun run typecheck
bun test
bun run build
bun run doctor
```

## Milestone Workflow & Status Vocabulary
- Vocabulary: `planned`, `in progress`, `implemented`, `tested`, `verified`, `blocked`, `deferred`.
- For each slice: inspect actual state → write/update focused test → implement → run checks → review diff → update `docs/STATUS.md` and `CHANGELOG.md` → logical commit.
- Record consequential architectural decisions as ADRs in `docs/decisions/`.

## Repository Development Skills
- `.agents/skills/harness-architecture/SKILL.md`
- `.agents/skills/typescript-engineering/SKILL.md`
- `.agents/skills/agent-runtime/SKILL.md`
- `.agents/skills/provider-integration/SKILL.md`
- `.agents/skills/security-review/SKILL.md`
- `.agents/skills/testing-quality/SKILL.md`
- `.agents/skills/terminal-ui/SKILL.md`
