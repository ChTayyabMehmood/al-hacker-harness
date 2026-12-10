# ALHACKER native coding roadmap

ALHACKER is a local-first, provider-independent terminal coding agent built in strict TypeScript on Bun. The native runtime owns all execution. OpenCode is a product reference, never an execution dependency. The retired assistant, Studio, hardware and automation implementations are preserved in `archive/pre-coding-reset-2026-12-09`.

## Architecture and safety

- Keep one bounded native run loop, one tool dispatcher, one deterministic permission engine, one provider abstraction and SQLite session store. Core must not import the CLI, TUI, React, Commander or OpenTUI.
- Plan is read-only and Build executes only authorized operations. Preserve user work, avoid replaying uncertain side effects, handle cancellation, and never claim unobserved results.
- Retain useful coding tools, skills, scoped AGENTS.md, context compaction, bounded native subagents, Git, LSP, background coding processes and isolated MCP clients.
- Preserve historical databases, session messages and stored profile values. Remove old active runtime integrations without deleting user data. Security checks are not a complete operating-system sandbox.
- Keep Ink & Ember conversation-first, keyboard-first, responsive and honest about outcomes.

## Work and acceptance gates

1. Compare native behavior and evidence in `2b4cdf9` with the current tree; retain later recovery and SQLite improvements where justified. Record actual defects and distinguish hypotheses.
2. Complete removal of obsolete imports, settings, commands, dependencies and product documentation. Verify historical session access and safe migration.
3. Review execution, provider protocol handling, retry and timeout limits, file edits, context and cancellation. Reproduce defects and write meaningful regression tests.
4. Run formatting, lint, type checking, deterministic security/runtime/E2E and PTY tests, build and doctor. Preserve relevant tests when retiring feature-specific suites.
5. Qualify the actual configured provider and TUI in isolated workspaces: create an app, inspect unfamiliar code, fix multiple Python bugs, implement a multi-file TypeScript feature, repair a build, create an API and a frontend, refactor safely, resume interrupted work and complete a long task through compaction. Independently check results; record partial and failed attempts, resource usage and limits.
6. Update architecture, security, status and change history; make focused local commits. Do not push without authorization.

See `docs/STATUS.md` for the current checklist, observed evidence and limitations. Passing deterministic mocks does not establish live-model reliability; this roadmap does not assert that release qualification is complete.
