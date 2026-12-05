---
name: security-review
description: Deterministic permission checks, path containment, subprocess isolation limits, secret redaction, and prompt injection defenses.
---

# Security Review

## Non-Negotiable Boundaries
- Permission decisions (`allow`, `ask`, `deny`) are evaluated deterministically on normalized canonical arguments, NEVER from model-supplied labels or repo markdown instructions.
- `plan` mode denies all file mutations and write-capable shell/MCP actions.
- Canonicalize paths via `fs.realpathSync` (on nearest existing ancestor for new files) and enforce containment within trusted workspace roots. Reject `..` escapes, symlinks pointing outside roots, and sensitive credential files (`.env`, `.git/config`, `~/.ssh`, etc.).
- Strip secret env vars (`DEEPSEEK_API_KEY`, tokens) from subprocess environments.
- Sanitize ANSI/OSC control sequences from untrusted model, file, web, and tool output before terminal rendering.
- Headless invocations with `ask` decision MUST fail/return `approval_required` cleanly—never hang or auto-allow.

## Verification
Run `bun run test:security` covering SEC01–SEC06.
