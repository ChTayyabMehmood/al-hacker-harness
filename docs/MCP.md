# MCP Integration Guide

ALHACKER supports Model Context Protocol (MCP) servers across `stdio`, `streamable-http`, and legacy `sse` transports (`src/core/mcp/client.ts`), JSON Schema argument validation (`src/core/mcp/json-schema.ts`), resources/prompts inspection, remote OAuth 2.0 PKCE (`src/core/mcp/oauth.ts`), lazy trusted discovery via `discover_tools`, connection recovery (`reconnectServer`), and interactive management via `/mcp` and `alhacker mcp`.

## CLI Commands
```sh
alhacker mcp list
alhacker mcp preset playwright [--headless] [--trusted]
alhacker mcp add <name> --transport stdio --command npx --arg -y @modelcontextprotocol/server-filesystem /tmp [--trusted]
alhacker mcp import ./opencode.json [--trusted]
alhacker mcp connect <name>
alhacker mcp enable <name>
alhacker mcp disable <name>
alhacker mcp remove <name>
alhacker mcp auth <name>
```

## Verified Capabilities & Transports
- **Local stdio:** Tested with fixture MCP servers and live `@playwright/mcp@latest` (`25` browser tools validated cleanly against DeepSeek JSON Schema acceptance and live YouTube playback).
- **Remote Streamable HTTP:** Verified against local Bearer-authenticated servers, `@playwright/mcp --port` (`25` tools), and public read-only HTTPS `https://mcp.deepwiki.com/mcp` (`3` tools).
- **Legacy SSE & Recovery:** Verified SSE transport with Bearer auth (`401` on unauthorized), dropped-transport recovery via `reconnectServer`, and clean mid-call abort cancellation without unhandled `AbortError` rejections.

## Security & Trust Model
- Both project-level `.alhacker/config.jsonc` entries, imported configs (`alhacker mcp import`), and `alhacker mcp preset` force `trusted: false` by default unless explicitly authorized with `--trusted`.
- Untrusted servers cannot execute or register tools until explicitly marked trusted by the user.
- Stdio servers run with stripped secret env variables; remote HTTP servers enforce HTTPS (unless explicit `allowInsecureHttp: true` on local endpoints) and strip credentials on cross-origin redirects.
- Imported `opencode.json` files support both `"type": "local"` (`command: [...]`, `environment`) and `"type": "remote"` (`url`, `headers`, `oauth`) definitions.
