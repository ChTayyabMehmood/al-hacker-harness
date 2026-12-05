# ADR-0001: Runtime, Provider SDK, and TUI Stack

- **Date:** 2026-12-06
- **Status:** Accepted (Phase 0 compatibility spikes passed)

## Context
`PLAN.md` specifies strict TypeScript on Bun, OpenTUI + React for the terminal interface, and Vercel AI SDK behind our own provider abstraction with DeepSeek as the initial provider. We ran Phase 0 compatibility spikes against Bun `1.4.5` on Linux x64.

## Decision
1. **Runtime:** Bun `1.4.5` with `bun:sqlite` (WAL + FTS5) and `Bun.spawn`.
2. **Provider Communication:** `@ai-sdk/deepseek` (`3.0.94`) + `ai` (`7.1.1`) in single-step manual mode (`streamText` without `execute` callbacks so our central loop owns validation, permissions, and continuation). Spike confirmed `reasoning_content` round-trips cleanly on assistant tool-call turns and `prompt_cache_hit_tokens` maps to `inputTokenDetails.cacheReadTokens`.
3. **Terminal UI:** `@opentui/core` (`0.9.13`) + `@opentui/react` (`0.9.13`) with `react` (`19.3.1`). Spike confirmed `testRender` renders Ink & Ember components on Linux x64.
4. **Configuration:** JSONC via `jsonc-parser` (`3.3.1`) validated with `zod` (`4.6.7`).

## Consequences
- No custom SSE parser is required initially for DeepSeek, while our `ModelProvider` interface allows adding a direct Fetch adapter if any provider quirk arises.
- Windows and macOS OpenTUI native bindings remain unverified on this Linux host and must be recorded honestly in `docs/STATUS.md`.
