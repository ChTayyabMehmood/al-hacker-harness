# Model Providers

ALHACKER HARNESS supports multi-provider LLM connectivity across native protocols, OpenAI-compatible cloud presets, local inference servers, and custom endpoints without coupling `src/core/` to any UI framework.

## Supported Providers

### Core Providers
| ID | Provider | Protocol | Env Var(s) | Auth | Notes |
| --- | --- | --- | --- | --- | --- |
| `deepseek` | DeepSeek | `deepseek` / Chat Completions | `DEEPSEEK_API_KEY` | API key | Thinking toggle & cache-hit reporting supported |
| `openai` | OpenAI | `openai-compatible` / `openai-responses` | `OPENAI_API_KEY` | API key | Uses `max_completion_tokens` compat; Responses API available via `openai-responses` |
| `anthropic` | Anthropic | `anthropic-messages` | `ANTHROPIC_API_KEY`, `ANTHROPIC_OAUTH_TOKEN` | `x-api-key` | System prompt top-level translation, `tool_use` / `tool_result`, cache read tokens, thinking blocks |
| `gemini` | Google Gemini | `gemini` | `GOOGLE_GENERATIVE_AI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY` | `x-goog-api-key` | Header-only auth (no `?key=` URL query leak), `:streamGenerateContent?alt=sse`, `functionCall` |
| `openrouter` | OpenRouter | `openai-compatible` | `OPENROUTER_API_KEY` | Bearer | Live `/models` discovery + reasoning fields |

### OpenAI-Compatible Cloud Presets
| ID | Provider | Endpoint | Env Var(s) |
| --- | --- | --- | --- |
| `groq` | Groq | `https://api.groq.com/openai/v1` | `GROQ_API_KEY` |
| `xai` | xAI | `https://api.x.ai/v1` | `XAI_API_KEY` |
| `mistral` | Mistral AI | `https://api.mistral.ai/v1` | `MISTRAL_API_KEY` |
| `together` | Together AI | `https://api.together.xyz/v1` | `TOGETHER_API_KEY` |
| `fireworks` | Fireworks AI | `https://api.fireworks.ai/inference/v1` | `FIREWORKS_API_KEY` |
| `cerebras` | Cerebras | `https://api.cerebras.ai/v1` | `CEREBRAS_API_KEY` |
| `nvidia` | NVIDIA NIM | `https://integrate.api.nvidia.com/v1` | `NVIDIA_API_KEY` |
| `alibaba` | Alibaba Cloud (Qwen) | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` | `DASHSCOPE_API_KEY` |
| `moonshot` | Moonshot AI (Kimi) | `https://api.moonshot.ai/v1` | `MOONSHOT_API_KEY`, `KIMI_API_KEY` |
| `zhipu` | Zhipu / Z.ai (GLM) | `https://api.z.ai/api/paas/v4` | `ZHIPU_API_KEY`, `ZAI_API_KEY` |
| `huggingface` | Hugging Face Inference | `https://router.huggingface.co/v1` | `HF_TOKEN`, `HUGGINGFACE_HUB_TOKEN` |

### Local Model Servers (Keyless by Default)
| ID | Server | Default Endpoint | Discovery Behavior |
| --- | --- | --- | --- |
| `ollama` | Ollama | `http://127.0.0.1:11434/v1` | Probes `/api/tags` + `/api/show` for context window & tool/vision capability metadata, falls back to `/v1/models` |
| `lmstudio` | LM Studio | `http://127.0.0.1:1234/v1` | Probes `/api/v1/models` (metadata & `max_context_length`), falls back to `/v1/models` |
| `llamacpp` | llama.cpp | `http://127.0.0.1:8080/v1` | Probes `/v1/models` |
| `vllm` | vLLM | `http://127.0.0.1:8000/v1` | Checks `/health` and `/v1/models` (`max_model_len`) |

### Enterprise Profiles (Documented Limitations)
- `azure-openai`: Requires deployment-specific URL + `api-key` header or Entra ID; configure via Custom Provider with `apiKeyHeader: "api-key"`.
- `aws-bedrock`: Not implemented directly (requires AWS SigV4 signing & binary event-stream decoding).
- `google-vertex`: Not implemented directly (requires GCP ADC OAuth2 bearer exchange).

## Interactive TUI Workflows
- `/connect`: Searchable provider picker with `+ Add Custom OpenAI-Compatible Provider`, API key input/paste (`Ctrl+V` or terminal paste), granular verification states, and optional 1-token `t` inference test probe.
- `/providers`: Live verification (`v`), quick configure (`Enter`), or disconnect (`d`).
- `/models`: Searchable model list across registered providers with recent-model pinning (`★`), capability badges (`tools` / `no-tools` · `reason` · `vision` · context window), and manual model ID fallback.
- `/disconnect`: Safely delete stored keys in `~/.alhacker/credentials.json` (`0600`) or remove custom provider entries.

## Verification States
ALHACKER never conflates credential presence with verified inference:
- `not_configured`: Missing API key on a non-keyless provider.
- `configured_unverified`: Config/endpoint saved or `/models` returned 404/405 without proving inference.
- `discovery_verified`: Authenticated `/models` (or Ollama `/api/tags`) succeeded.
- `inference_verified`: Explicit 1-token test completion (`t` in `/connect`) succeeded.
- `insufficient_credits`: HTTP 402 or billing/quota error (`insufficient_quota`, `insufficient_balance`).
- `auth_failed`: HTTP 401/403 or invalid key error.
- `rate_limited`: HTTP 429 throttle (extracts bounded `Retry-After`).
- `unreachable`: DNS, TCP connection refused, timeout, or 5xx error.
