# ALHACKER HARNESS — Security & Trust Boundaries

## Core Principles
1. **Deterministic Policy:** Permissions (`allow`, `ask`, `deny`) are computed by `src/core/permissions/` from normalized canonical arguments, workspace trust roots, and execution mode (`plan` vs `build`). Model-generated descriptions and repository markdown instructions are untrusted hints, never authorization.
2. **Plan vs Build:** `plan` mode denies all filesystem writes and write-capable commands. Mode switches apply only to new runs.
3. **Profile Isolation:** `coding` and `personal` profiles maintain distinct tool allowlists, memory scopes, and workspace boundaries.
4. **Canonical Path Containment:** Paths are resolved via `realpathSync` (nearest existing ancestor for new files). Traversal (`..`), escaping symlinks, and sensitive credential paths (`.env`, `.git/config`, `~/.ssh`, etc.) are blocked or gated.
5. **Subprocess & Environment Hygiene:** Secret env vars (e.g., `DEEPSEEK_API_KEY`) are stripped from child processes. Process groups are tracked and terminated safely on timeout or cancellation.
6. **Honest Isolation Disclosure:** Path checks and approval dialogs are application-level guardrails, **not** an OS kernel sandbox. Commands run with the current OS user's privileges unless an explicit OS sandbox wrapper is configured and verified.
7. **Credential Protection:** Keys are never written to project config, SQLite transcripts, logs, or prompts. Terminal output neutralizes ANSI/OSC control sequences from untrusted text.
8. **Headless Safety:** Noninteractive runs (`alhacker run`) never auto-approve `ask` decisions or hang; they return a structured `approval_required` outcome and exit code.
