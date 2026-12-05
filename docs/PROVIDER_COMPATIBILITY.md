# Provider Compatibility & Verification Matrix

This matrix records exact verification evidence per provider and protocol adapter. Live cloud API calls require funded credentials and were **not** claimed unless explicitly run with `ALHACKER_LIVE_TESTS=1`.

| Provider / Adapter | Protocol | Discovery Endpoint | Tool Calling | Reasoning Stream | Verified By (Mock / Local HTTP / SSE Fixture) | Live Paid Smoke Verified |
| --- | --- | --- | --- | --- | --- | --- |
| `deepseek` | DeepSeek (`@ai-sdk/deepseek` + custom fetch) | `GET /models` | Yes | Yes (`reasoning-delta`) | `tests/unit/deepseek-adapter.test.ts` | Pending user API balance |
| `openai` | `openai-compatible` (`max_completion_tokens`) | `GET /models` | Yes (chunked) | Yes (`reasoning_content`/`reasoning`) | `tests/unit/openai-compatible.test.ts` | Pending API key |
| OpenAI Responses (`openai-responses`) | Native `/responses` SSE | `GET /models` | Yes (`function_call`) | Yes (`response.reasoning_summary_text.delta`) | `tests/unit/providers-protocols.test.ts` | Pending API key |
| `anthropic` | Native `/v1/messages` SSE (`x-api-key`) | `GET /v1/models` | Yes (`tool_use`/`tool_result`) | Yes (`thinking_delta`) | `tests/unit/providers-protocols.test.ts` | Pending API key |
| `gemini` | Native `:streamGenerateContent?alt=sse` (`x-goog-api-key`) | `GET /models` | Yes (`functionCall`/`functionResponse`) | Yes (`thought: true`) | `tests/unit/providers-protocols.test.ts` | Pending API key |
| `openrouter`, `groq`, `xai`, `mistral`, `together`, `fireworks`, `cerebras`, `nvidia`, `alibaba`, `moonshot`, `zhipu`, `huggingface` | Shared `OpenAICompatibleProvider` | `GET /models` | Yes | Per model/server | `tests/unit/openai-compatible.test.ts`, `tests/unit/providers-protocols.test.ts` | Pending API keys |
| `ollama` | Local HTTP + OpenAI Chat `/v1` | `/api/tags` + `/api/show` | Yes (probed) | Yes | `tests/unit/providers-protocols.test.ts` | Local daemon optional |
| `lmstudio`, `llamacpp`, `vllm` | Local HTTP + OpenAI Chat `/v1` | `/api/v1/models`, `/v1/models`, `/health` | Yes | Per model | `tests/unit/providers-protocols.test.ts` | Local daemon optional |
| Custom endpoints | Any supported protocol | `/models` or manual model IDs | Configurable | Configurable | `tests/unit/openai-compatible.test.ts`, `tests/unit/provider-ux-switching.test.tsx` | Tested with local HTTP server |
| `aws-bedrock`, `google-vertex`, `azure-openai` (IAM) | Enterprise IAM | N/A | N/A | N/A | Catalog honestly marks unsupported directly | Deferred |

## Cross-Provider Switching Hygiene
`src/core/context/sanitize.ts` (`sanitizeMessagesForProvider`) automatically strips foreign provider `reasoning` parts and `providerMetadata` whenever a session switches providers or models mid-conversation, preventing upstream validation errors on foreign signatures while keeping user/assistant text and tool-call pairs intact (`tests/unit/provider-ux-switching.test.tsx`).
