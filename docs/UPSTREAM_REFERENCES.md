# Upstream References

This document tracks open-source reference repositories studied and adapted for **ALHACKER HARNESS**.
All upstream code and design patterns listed below were inspected directly from pinned git commits and checked for license compatibility.

## Summary of Pinned Upstreams

| Repository | Commit SHA | License | Role in ALHACKER HARNESS |
| --- | --- | --- | --- |
| `https://github.com/anomalyco/opencode` | `b1134be8f3631b2070a35c49bc7fea60767d55e8`, `aaef390ee471ba122b1caea9995c897ce510184c` | MIT | Provider presets/capabilities, error taxonomy (`QUOTA_CODES`, `AUTH_CODES`, context overflow exclusions), local server discovery patterns, edit whitespace/Unicode fallback matcher, cross-provider thinking signature hygiene, OpenTUI renderer hardening (`openConsoleOnError: false`, `autoFocus: false`, `consoleMode: "disabled"`, scrollbox `minHeight: 0` + `layoutMode: "list"`, uncontrolled `<textarea>` prompt), `build` default mode, `read` directory pagination, `grep` `include` filter, and `opencode.json` MCP import compatibility |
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
### 5. OpenCode (`aaef390ee`) — TUI Renderer Stability, Coding Behavior & `opencode.json` MCP Compatibility
- **Source repository:** `https://github.com/anomalyco/opencode`
- **Source files:**
  - `packages/tui/src/app.tsx`, `packages/tui/src/util/{renderer,selection}.ts`, `packages/tui/src/routes/session/index.tsx`, `packages/tui/src/component/prompt/index.tsx`
  - `packages/core/src/agent.ts`, `packages/core/src/session/runner/prompt/system.txt`
  - `packages/core/src/tool/plugin/{read,grep,write,edit,shell}.ts`
- **Upstream commit SHA:** `aaef390ee471ba122b1caea9995c897ce510184c`
- **License:** MIT
- **Purpose:** Eliminate OpenTUI console-overlay bleed (`openConsoleOnError: false`, `consoleMode: "disabled"`, `autoFocus: false`, console redirection to `logs/tui.log`), scrollbox overlap (`minHeight: 0`, `viewportOptions.paddingRight`, `contentOptions.layoutMode: "list"`), controlled-input cursor/echo corruption (uncontrolled `<textarea>` composer), default `build` execution mode with explicit external-directory approvals (`resolveCanonicalTarget` tilde expansion + `mkdir` on Coding/Personal), directory-capable paginated `read`, `grep` `include` glob filter, and `alhacker mcp import` for `opencode.json` (`trusted=false` by default).
- **Reuse approach:** Adapted into ALHACKER's standalone React + OpenTUI shell (`src/tui/`), permission/tool layer (`src/core/`), and MCP importer (`src/core/mcp/importer.ts`) while retaining Ink & Ember branding, SQLite persistence, Personal assistant, Memory, Scheduler, and `src/core/` isolation.
- **Relevant tests:** `tests/unit/p0-permissions.test.ts`, `tests/unit/opencode-parity.test.ts`, `tests/e2e/pty-ui.test.tsx`.


### Persistent service references

- The existing MCP client and MCP service use the official [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) transports. The server builds against the repository's pinned version.
- OpenCode documents separating tool permissions from server connection state in its [MCP guide](https://opencode.ai/docs/mcp-servers). The managed runtime scopes its tool catalog and evaluates invocations independently.
- OpenClaw documents returning from an automation trigger after durable acceptance in its [automation CLI guide](https://docs.openclaw.ai/cli/cron). ALHACKER uses its own SQLite task store and existing scheduler for that lifecycle. No upstream source was copied for this service.
