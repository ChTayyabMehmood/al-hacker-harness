---
name: release-engineering
description: Reproducible dependency locking, CI checks, standalone binary packaging, and rollback procedures.
---

# Release Engineering

## Build & Packaging
- `bun install --frozen-lockfile`
- `bun run format:check && bun run lint && bun run typecheck && bun test`
- `bun run build` (Bun target bundle in `dist/`)
- `bun run build:exe` (compiled host executable `dist/alhacker`; verify `./dist/alhacker doctor --json`)

## Self-Development Isolation
Never overwrite the currently active stable binary from an unverified working branch. Promote only after full test/security checks pass and retain the previous binary + commit SHA for rollback.
