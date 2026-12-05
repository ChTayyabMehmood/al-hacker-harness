---
name: typescript-engineering
description: Strict TypeScript conventions, explicit error handling, async cancellation, and Biome standards.
---

# TypeScript Engineering

## Rules
- Strict mode (`strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`).
- Ban `any` outside explicitly documented external compatibility shims. Use `unknown` + Zod validation or narrow type guards.
- No empty `catch {}` blocks. Convert caught values into typed `HarnessError` subclasses with `code`, `retryable`, and sanitized `message`.
- Propagate `AbortSignal` through every provider request, tool call, subprocess, and retry backoff.
- Prefer small, cohesive modules and explicit dependency objects over global mutable singletons.

## Verification
```sh
bun run format:check
bun run lint
bun run typecheck
```
