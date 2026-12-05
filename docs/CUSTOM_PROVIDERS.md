# Custom Providers & Local Gateways

ALHACKER HARNESS supports arbitrary OpenAI-compatible gateways (LiteLLM, vLLM, OneAPI, OpenAI proxies, corporate gateways) and custom protocol overrides via config or the interactive wizard.

## Option 1: Interactive Wizard (`/connect`)
1. Run `/connect` in the terminal UI.
2. Select `+ Add Custom OpenAI-Compatible Provider`.
3. Fill fields using `Tab` / `↑` / `↓` and `←` / `→`:
   - **Provider ID**: Slug (e.g., `litellm`, `my-vllm`).
   - **Display Name**: Human label shown in overlays.
   - **Base URL**: Full base path (e.g., `https://llm.corp.internal/v1` or `http://127.0.0.1:8000/v1`). Path prefixes like `/api/paas/v4` or `/custom/v1` are preserved verbatim without stripping or mangling.
   - **Protocol**: `openai-compatible` (default), `openai-responses`, `anthropic-messages`, or `gemini`.
   - **Auth Type**: `api-key` or `keyless`.
   - **API Key**: Stored in `~/.alhacker/credentials.json` (`0600`), never written in `config.jsonc`.
   - **Model IDs**: Comma-separated fallback IDs if the server does not expose `/models`.
4. Press `Enter` to validate and save.

## Option 2: `config.jsonc` Declaration
Secrets should stay in environment variables or `~/.alhacker/credentials.json` rather than plaintext in `config.jsonc`:

```jsonc
{
  "providers": {
    "litellm-local": {
      "displayName": "LiteLLM Proxy",
      "protocol": "openai-compatible",
      "baseUrl": "http://127.0.0.1:4000/v1",
      "authType": "keyless",
      "allowInsecureHttp": true,
      "models": [
        {
          "id": "coding-default",
          "contextWindowTokens": 131072,
          "toolCalling": true,
          "reasoning": true
        }
      ]
    },
    "azure-deployment": {
      "displayName": "Azure OpenAI Deployment",
      "protocol": "openai-compatible",
      "baseUrl": "https://my-resource.openai.azure.com/openai/deployments/gpt-41",
      "authType": "custom-header",
      "apiKeyEnv": "AZURE_OPENAI_API_KEY",
      "apiKeyHeader": "api-key",
      "chatPath": "chat/completions?api-version=2025-01-01-preview",
      "models": [{ "id": "gpt-4.1", "contextWindowTokens": 1000000 }]
    }
  }
}
```

## Security Guarantees
- Remote `http://` URLs are rejected unless `allowInsecureHttp: true` is explicitly configured; loopback (`127.0.0.1`, `localhost`, `::1`) HTTP is permitted for local servers.
- Cross-origin HTTP redirects are blocked whenever credentials or custom auth headers are attached.
- API keys stored via `/connect` go strictly to `~/.alhacker/credentials.json` (`0600`) and are registered with `LocalCredentialStore.getKnownSecrets()` for redaction across tool outputs, subprocess errors, and logs.
