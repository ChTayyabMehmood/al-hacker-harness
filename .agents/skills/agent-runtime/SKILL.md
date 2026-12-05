---
name: agent-runtime
description: Execution loop state transitions, provider/tool sequencing, budget guards, and crash recovery.
---

# Agent Runtime

## Run Lifecycle States
`IDLE` → `PREPARING` → `GENERATING` → `VALIDATING` → `AWAITING_APPROVAL` → `EXECUTING` → `COMPACTING` / `RECOVERING` → terminal (`COMPLETED`, `CANCELLED`, `FAILED`).

- Exactly one active run per session.
- Freeze profile, mode (`plan`/`build`), model, and workspace root at run start.
- Emit exactly one terminal event (`run.completed`, `run.cancelled`, `run.failed`, or `run.interrupted`).
- Non-normal finish reasons (`length`, `error`, `cancelled`, `content_filter`) MUST NOT be reported as `COMPLETED` success unless explicitly verified.

## Tool Sequencing & Safety
- Accumulate streamed tool arguments completely before JSON parsing and Zod validation.
- Preserve exact provider `toolCallId` ordering and pairing when appending tool results.
- Record tool/run intent in SQLite BEFORE side effects; record observed outcome AFTER.
- Never auto-replay ambiguous write/shell calls on restart; mark interrupted runs `interrupted` / `unknown`.
- Enforce step, time, token, cost, and repeated-identical-failure guards across loops and retries.

## Verification
Run `bun test tests/unit tests/e2e` covering RT01–RT07.
