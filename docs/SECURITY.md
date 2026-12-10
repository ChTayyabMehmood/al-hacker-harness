# Security and trust boundaries

The runtime evaluates permissions independently of model output and repository instructions. Plan mode denies mutations; Build operations remain subject to normalized path checks and approval rules. Headless runs return an approval-required result when a decision requires interaction. Trust settings are operator-controlled and do not make destructive commands, credential access, external paths or Git push automatically safe.

Paths are canonicalized to detect traversal, symlink escapes and sensitive targets. Subprocesses receive a filtered environment and are subject to timeouts and cancellation. Tool and model content are untrusted; terminal control sequences and known secrets are sanitized. Partial or abnormal provider streams must not execute emitted tool calls. Never silently replay an operation whose previous effects are uncertain.

These are application-level guardrails, not a complete OS sandbox. Commands may execute with the current user's privileges unless an explicitly configured isolation mechanism is available and verified. See [status](STATUS.md) for platform and qualification limits.
