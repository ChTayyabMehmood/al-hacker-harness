# Upstream References

This document tracks open-source reference repositories studied and adapted for **ALHACKER HARNESS**.
All upstream code and design patterns listed below were inspected directly from pinned git commits and checked for license compatibility.

## Summary of Pinned Upstreams

| Repository | Commit SHA | License | Role in ALHACKER HARNESS |
| --- | --- | --- | --- |
| `https://github.com/anomalyco/opencode` | `b1134be8f3631b2070a35c49bc7fea60767d55e8` | MIT | Provider presets/capabilities, error taxonomy (`QUOTA_CODES`, `AUTH_CODES`, context overflow exclusions), local server discovery patterns (Ollama `/api/tags` + `/api/show`, LM Studio `/api/v1/models`, vLLM `/health` + `/v1/models`), edit whitespace/Unicode fallback matcher, cross-provider thinking signature hygiene |
| `https://github.com/openclaw/openclaw` | `522485147eb179ad8c5ea4c68cbf242c0322a419` | MIT | Multi-env API key lookup table, Retry-After / rate-limit header parser (`Retry-After`, `retry-after-ms`, bucket reset headers), cross-provider transcript sanitization & reasoning replay compatibility, OpenAI-completions endpoint compatibility rules |

## Reuse Decisions & Provenance Ledger

### 1. OpenCode — Provider Presets, Attribution & Capabilities
- **Source repository:** `https://github.com/anomalyco/opencode`
- **Source files:**
  - `packages/ai/src/providers/{openai,anthropic,google,deepseek,openrouter,groq,xai,mistral,togetherai,fireworks,cerebras,alibaba,moonshot,zai,openai-compatible}.ts`
  - `packages/core/src/plugin/provider/{ollama,lmstudio,vllm,local,attribution}.ts`
  - `packages/core/src/models-dev/snapshot.txt`
- **Upstream commit SHA:** `b1134be8f3631b2070a35c49bc7fea60767d55e8`
- **License:** MIT
- **Purpose:** Verify canonical API base URLs, env var names, auth header mechanisms (`Authorization: Bearer`, `x-api-key`, `x-goog-api-key`), and local model discovery endpoints (`/api/tags` + `/api/show` for Ollama, `/api/v1/models` for LM Studio, `/health` + `/v1/models` for vLLM).
- **Reuse approach:** Adapted into lightweight Effect-free Zod/Bun TypeScript presets (`src/core/providers/presets.ts`, `src/core/providers/openai-compatible.ts`, `src/core/providers/local.ts`).
- **Why not direct import:** OpenCode couples provider definitions to the Effect runtime (`effect/http`), which would pull heavy runtime dependencies into ALHACKER HARNESS's standalone `bun build --compile` binary.
- **Relevant tests:** `tests/unit/openai-compatible.test.ts`, `tests/unit/providers-protocols.test.ts`.

### 2. OpenCode — Provider Error Classification & Context Overflow Patterns
- **Source repository:** `https://github.com/anomalyco/opencode`
- **Source file:** `packages/ai/src/provider-error.ts`
- **Upstream commit SHA:** `b1134be8f3631b2070a35c49bc7fea60767d55e8`
- **License:** MIT
- **Purpose:** Distinguish quota/credit exhaustion (`402`, `insufficient_quota`, `billing_error`, `creditlimitexceeded`) from rate limits (`429` throttle) and auth errors (`401`/`403`, `api_key_invalid`), plus accurate context-overflow detection without false-matching throttling messages.
- **Reuse approach:** Adapted regex sets and error classification logic in `src/core/providers/errors.ts`.
- **Important modifications:** Maps into ALHACKER's `HarnessErrorCode` (`AUTH_ERROR`, `INSUFFICIENT_CREDITS`, `RATE_LIMIT`, `CONTEXT_OVERFLOW`, `PROTOCOL_ERROR`, `NETWORK_ERROR`, `TIMEOUT`).
- **Relevant tests:** `tests/unit/openai-compatible.test.ts`.

### 3. OpenCode — Edit Exact/Normalized Line Matching
- **Source repository:** `https://github.com/anomalyco/opencode`
- **Source file:** `packages/core/src/tool/plugin/edit.ts`
- **Upstream commit SHA:** `b1134be8f3631b2070a35c49bc7fea60767d55e8`
- **License:** MIT
- **Purpose:** Improve `edit` tool resilience against trailing whitespace differences and typographic smart quotes/dashes while preserving strict uniqueness guarantees.
- **Reuse approach:** Adapted `normalizeForMatch` and `findLineOccurrences` fallback into `src/core/tools/builtin/edit.ts`, paired with line-numbered nearby-context mismatch diagnostics.
- **Relevant tests:** `tests/unit/edit-tool.test.ts`.

### 4. OpenClaw — Multi-Provider Env Key Resolution & Retry-After Timing
- **Source repository:** `https://github.com/openclaw/openclaw`
- **Source files:**
  - `packages/ai/src/env-api-keys.ts`
  - `packages/ai/src/internal/retry-after.ts`
  - `packages/ai/src/transcript-transform.ts`
  - `packages/ai/src/transports/openai-completions-compat.ts`
- **Upstream commit SHA:** `522485147eb179ad8c5ea4c68cbf242c0322a419`
- **License:** MIT
- **Purpose:** Safe `Retry-After` / `retry-after-ms` / rate-limit reset header parsing capped to bounded intervals; stripping unsigned/foreign thinking blocks when switching providers mid-session; provider-specific OpenAI-completions field compatibility (e.g. `max_tokens` vs `max_completion_tokens`, `reasoning` vs `reasoning_content`).
- **Reuse approach:** Adapted helper logic into `src/infrastructure/credentials/store.ts`, `src/core/providers/errors.ts`, `src/core/providers/openai-compatible.ts`, and `src/core/context/sanitize.ts`.
- **Relevant tests:** `tests/unit/openai-compatible.test.ts`, `tests/unit/context-switching.test.ts`.
