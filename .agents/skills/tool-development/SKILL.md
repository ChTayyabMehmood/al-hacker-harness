---
name: tool-development
description: Tool contract, Zod schemas, canonical path checks, bounded output, artifacts, and fixtures.
---

# Tool Development

## Contract
Every tool implements `ToolDefinition<TInput>` (`src/core/tools/types.ts`) and executes exclusively through `ToolExecutor`.
- Validate inputs with strict Zod schemas.
- Implement `resolvePath(input)` for every filesystem-touching tool so `PermissionEngine` validates canonical containment and sensitive paths before execution.
- Bound returned `outputText` via `ctx.maxOutputChars`; spill large outputs to `ctx.artifacts` and include the `artifactId`.
- Never execute shell strings for native file operations (`read`, `write`, `edit`, `glob`, `ls`, `apply_patch`).
- Compute real unified diffs (`+added -removed`) for `write`, `edit`, and `apply_patch` so UI06 and summaries report exact observed changes.

## Verification
Run `bun test tests/unit tests/security tests/e2e`.
