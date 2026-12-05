---
name: sqlite-persistence
description: SQLite WAL migrations, foreign keys, FTS5 indexing, transactions, and crash reconciliation.
---

# SQLite Persistence

## Rules
- Use `bun:sqlite` with `PRAGMA journal_mode = WAL;`, `PRAGMA foreign_keys = ON;`, and `PRAGMA busy_timeout = 5000;`.
- Add schema changes only as numbered entries in `MIGRATIONS` (`src/infrastructure/database/sqlite.ts`); backup existing DB file before running pending migrations.
- Wrap multi-table updates (e.g., messages + FTS, context summaries + compacted ranges, tool outcomes) in explicit `db.transaction()`.
- On startup, reconcile non-terminal runs as `outcome = 'interrupted'` and running tool calls as `unknown`; never auto-replay uncertain writes or shell commands.

## Verification
Run `bun test tests/integration/sqlite-session.test.ts`.
