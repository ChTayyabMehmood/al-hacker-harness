# Qualification Report — Multi-Provider Hardening Release

## Summary Verdict
- **Engineering / Deterministic Suite Qualification:** **PASS** (all unit, integration, security, E2E, real PTY UI, Biome format/lint, strict TypeScript typecheck, bundle build, and standalone binary `dist/alhacker` checks verified).
- **Live Paid Cloud Provider Benchmark (`BEN01`):** **NOT RUN / BLOCKED ON USER API BALANCE** — deliberately skipped so no unverified live coding performance claims are fabricated.

## Capabilities Verified Without Live Cloud Spend
1. **Multi-Provider Connectivity Architecture:**
   - Core protocols verified against deterministic local HTTP servers & SSE fixtures: OpenAI Chat Completions & compatible gateways (`OpenAICompatibleProvider`), OpenAI Responses (`OpenAIResponsesProvider`), Anthropic Messages (`AnthropicProvider`), Google Gemini (`GeminiProvider`), DeepSeek (`DeepSeekProvider`), and local servers (`OllamaProvider`, `LmStudioProvider`, `LlamaCppProvider`, `VllmProvider`).
   - Error taxonomy verified for `401`/`403` auth failure, `402`/quota insufficient credits, `429` rate limiting + bounded `Retry-After` parsing, context overflow patterns, non-local `http://` rejection, and cross-origin redirect blocking with credentials attached.
2. **Runtime & Tool Hardening:**
   - Cross-provider mid-session switching hygiene (`sanitizeMessagesForProvider`) strips foreign reasoning blocks and metadata while preserving tool call/result pairs.
   - `edit` tool adds normalized line matching fallback and line-numbered nearby-context mismatch hints while keeping strict uniqueness guarantees.
   - Personal assistant toolset completed with `process_list`, `process_kill` (explicit approval), `launch_app` (explicit approval & safe target checks), and explicitly configured `weather` / `web_search`.
   - `UsageTracker` & `/stats` report API request counts, failed request counts, uncached input tokens, and elapsed duration.
3. **Terminal UI & Standalone Compilation:**
   - Verified in real Linux PTY across `40x15`, `60x20`, `80x24`, `100x30`, `120x40`, `160x50` with `SIGWINCH` resize, `/help`, `/connect`, `Esc`, `Ctrl+C`, `NO_COLOR=1`, `--no-unicode`, and `--reduced-motion`.
   - Standalone compiled executable `./dist/alhacker` verified directly via `doctor --json` and headless commands.

## Remaining Next Action With Funded Credentials
Run live verification once an API key with balance is set:
```sh
ALHACKER_LIVE_TESTS=1 DEEPSEEK_API_KEY=... bun test
ALHACKER_LIVE_TESTS=1 DEEPSEEK_API_KEY=... bun run benchmarks/runner.ts --live
```
