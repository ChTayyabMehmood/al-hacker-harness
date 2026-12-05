# ADR-0002: Security Boundaries and Honest Sandbox Disclosure

- **Date:** 2026-12-06
- **Status:** Accepted

## Context
AI agent harnesses invoke filesystem mutations and arbitrary shell commands proposed by an LLM. Relying on prompt instructions or LLM-supplied labels is unsafe, and advertising path checks as an OS sandbox is misleading.

## Decision
1. Enforce all tool permissions in a deterministic central engine (`src/core/permissions/`) before execution.
2. Bind approvals to normalized action kind, canonical target path or command argv, workspace root, and run/session ID; revalidate before execution.
3. Strip API keys and sensitive tokens from subprocess environments; track process groups for cancellation cleanup.
4. Explicitly disclose in `/doctor`, documentation, and security summaries that local command execution runs unsandboxed with host user privileges unless an external OS sandbox is active.

## Consequences
- Model-proposed commands cannot silently elevate privileges or mutate files in `plan` mode.
- Headless invocations without an interactive approval channel fail closed with `approval_required`.
