---
name: provider-integration
description: Normalized ModelProvider adapter, streaming chunks, DeepSeek reasoning metadata round-trip, and usage tracking.
---

# Provider Integration

## Contract
All providers implement `ModelProvider` (`src/core/providers/types.ts`).
- Disable automatic multi-step tool execution in external SDKs; return single-step stream events to our runtime loop.
- Accumulate partial tool-call deltas by index/ID and validate before completion.
- Preserve opaque provider metadata (e.g., DeepSeek `reasoning_content` on assistant tool-call turns) in `providerMetadata` for round-trip continuation without leaking it as fabricated reasoning or unredacted logs.
- Distinguish actual provider-reported tokens/costs from local estimates and `unknown`.

## Verification
- Contract tests against recorded/synthetic SSE & chunk fixtures (`tests/unit/providers/`).
- Live smoke tests (`ALHACKER_LIVE_TESTS=1`) are strictly opt-in and skipped cleanly when `DEEPSEEK_API_KEY` is absent.
