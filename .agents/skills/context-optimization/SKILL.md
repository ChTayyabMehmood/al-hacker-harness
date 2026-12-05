---
name: context-optimization
description: Prefix stability, scoped AGENTS.md discovery, safe compaction, bounded outputs, and usage measurement.
---

# Context Optimization

## Rules
- Keep system prompt prefix, profile instructions, and tool definitions in a deterministic order across steps so provider prefix caching works effectively.
- Load only skill names and short descriptions initially; load full `SKILL.md` and `references/` only when activated via the `skill` tool.
- Never split an assistant `tool-call` message from its following `tool` result message during compaction.
- Retain original messages in SQLite (`compacted_into_summary_id`) and store summaries in `context_summaries`.
- If compaction fails, preserve valid context and report the failure instead of corrupting the session.

## Verification
Run `bun test tests/unit/context-skills-memory.test.ts`.
