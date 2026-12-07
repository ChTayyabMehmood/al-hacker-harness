# MCP Integration Guide

ALHACKER supports Model Context Protocol (MCP) servers across `stdio`, `streamable-http`, and legacy `sse` transports (`src/core/mcp/client.ts`), JSON Schema argument validation (`src/core/mcp/json-schema.ts`), resources/prompts inspection, remote OAuth 2.0 PKCE (`src/core/mcp/oauth.ts`), and interactive management via `/mcp` and `alhacker mcp`.

## CLI Commands
```sh
alhacker mcp list
alhacker mcp add <name> --transport stdio --command npx --arg -y @modelcontextprotocol/server-filesystem /tmp [--trusted]
alhacker mcp import ./opencode.json [--trusted]
alhacker mcp connect <name>
alhacker mcp enable <name>
alhacker mcp disable <name>
alhacker mcp remove <name>
alhacker mcp auth <name>
```

## Security & Trust Model
- Both project-level `.alhacker/config.jsonc` entries and imported configs (`alhacker mcp import`) force `trusted: false` by default.
- Untrusted servers cannot execute or register tools until explicitly marked trusted by the user.
- Stdio servers run with stripped secret env variables; remote HTTP servers enforce HTTPS (unless explicit `allowInsecureHttp: true` on local endpoints) and strip credentials on cross-origin redirects.
- Imported `opencode.json` files support both `"type": "local"` (`command: [...]`, `environment`) and `"type": "remote"` (`url`, `headers`, `oauth`) definitions.
