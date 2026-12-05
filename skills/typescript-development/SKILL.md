---
name: typescript-development
description: Strict TypeScript conventions, module boundaries, typechecking, and Bun workflows.
profiles: coding
---

# TypeScript Development

1. Inspect `package.json` and `tsconfig.json` before editing.
2. Prefer strict types, narrow interfaces, and explicit error handling over `any`.
3. After edits, run `bun run typecheck` and targeted `bun test` checks before reporting success.
