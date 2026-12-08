# Native Xiaozhi WebSocket MCP Integration

ALHACKER Studio includes a native TypeScript/Bun outbound WebSocket MCP bridge under `studio/backend/integrations/xiaozhi/` that connects ALHACKER directly to the official Xiaozhi Cloud MCP endpoint (`wss://...`) with **no Python bridge required**.

## Architecture

```text
Xiaozhi Cloud (MCP Client)
   ▲
   │  Authenticated Outbound WebSocket (wss://, JSON-RPC 2.0 + PingRequest)
   ▼
Studio Native Xiaozhi Adapter (studio/backend/integrations/xiaozhi/)
   ├── connection.ts : WSS connect/reconnect (exp backoff + jitter), keepalive, state machine
   ├── transport.ts  : Bun stdio subprocess pipe, UTF-8 byte framing, backpressure, stderr ring
   └── bridge.ts     : 0600 server-side config, distinct `xiaozhi` credential, project grants
   ▲
   │  Newline-delimited JSON-RPC over stdin/stdout (env ALHACKER_MCP_TOKEN)
   ▼
alhacker mcp serve (src/cli/index.ts mcp serve)
   ▲
   │  Local Unix socket IPC + client auth + project grants
   ▼
ALHACKER Persistent Daemon (alhacker daemon start --port 7410 --schedules)
```

### Lifecycle & State Machine
- `not_configured` — No Xiaozhi endpoint stored or set via `XIAOZHI_MCP_ENDPOINT`.
- `disconnected` — Configured but stopped manually or awaiting Connect / auto-connect.
- `connecting` — Outbound WebSocket dial in progress.
- `ws_connected` — WebSocket open and `alhacker mcp serve` child stdio process running.
- `mcp_initialized` — Official MCP `initialize` / `notifications/initialized` handshake observed.
- `ready` — `tools/list` succeeded (all `16` daemon MCP tools advertised and ready).
- `reconnecting` — Recoverable drop/disconnect; bounded exponential backoff with jitter active.
- `auth_failed` — Rejected with HTTP `401`/`403` or WS close `4001`/`4003`/`1008` or missing/invalid `ALHACKER_MCP_TOKEN` (auto-retry stops immediately).
- `connection_failed` — Non-recoverable validation failure or retry limit reached.

## Security Model
1. **Endpoint Credential Isolation:** The authenticated `wss://api.xiaozhi.me/mcp/?token=...` URL is saved server-side only in `studio/.studio-data/xiaozhi-config.json` (mode `0600`). API responses, SSE payloads, logs, and errors return only the host and masked URL (`token=••••xxxx`) and strip tokens/JWTs via `redactSensitiveText`.
2. **TLS Enforcement:** Remote connections require `wss://`. Plain `ws://` is rejected unless **both** `allowInsecureLocalWs: true` AND the host is loopback (`127.0.0.1`, `localhost`, or `::1`) for local test fixtures.
3. **Distinct Daemon Client Identity:** Xiaozhi uses its own daemon client credential (`xiaozhi` in `studio/.studio-data/xiaozhi-client.json`, mode `0600`) separate from `studio`'s `mcp-client.json`, passed strictly via child process `env` (`ALHACKER_MCP_TOKEN`), never CLI arguments.
4. **Harness Policy & Least Privilege:** Projects must be explicitly granted (`alhacker mcp clients grant xiaozhi <project>` or via the **Grant** toggle in Studio UI). Plan mode read-only rules, workspace boundaries, client rate limits, `requestKey` task idempotency, and human approvals (`waiting_approval` -> `alhacker approvals allow|deny <id>` or Studio Approvals) remain strictly enforced by the harness daemon.

## Setup & Daily Usage

1. Start the ALHACKER daemon from the repository root:
   ```bash
   bun run src/cli/index.ts daemon start --port 7410 --schedules
   ```
2. Start ALHACKER Studio (`cd studio && bun run start` or `bun run dev`) and open the **MCP** tab (`Xiaozhi Connections`).
3. Configure your endpoint in Studio UI (or set `XIAOZHI_MCP_ENDPOINT` / `XIAOZHI_AUTO_CONNECT=1` in `studio/.env`):
   - Paste the `wss://...` URL from Xiaozhi Console -> Extension Capabilities -> MCP Endpoint.
   - Grant at least one project under **Authorized Projects for xiaozhi**.
   - Click **Save & Connect**.

### Migrating From the Python Fallback (`mcp_pipe.py`)
Running both a Python `mcp_pipe.py` bridge and Studio's native TypeScript bridge concurrently against the same Xiaozhi agent endpoint may cause Xiaozhi Cloud to route or split tool calls between processes. Studio detects active `mcp_pipe.py` processes and displays an advisory warning banner on the MCP page. Keep the fallback until you confirm `ready` + tool execution in Studio, then stop `mcp_pipe.py`.

## Verification Coverage
- **Fixture & Daemon Integration Tests (`cd studio && bun test tests/xiaozhi.test.ts`):**
  - URL validation, `wss://` enforcement, token masking, and log/error secret redaction.
  - Fragmented UTF-8 multi-byte lines, malformed stdout resilience, oversized frame protection (`maxMessageBytes`), separate `stderr` ring capture, and clean `SIGTERM`/`SIGKILL` shutdown.
  - Real `alhacker mcp serve` + real isolated daemon (`ScriptedMockProvider`): MCP initialization, 16-tool discovery, `list_projects` least-privilege isolation, `select_project`, read/write `submit_task`, Plan-mode write block, human approval allow/deny (`waiting_approval`), `remember`/`recall`, `automation_create`/`pause`/`cancel`, `ping` keepalive, `requestKey` dedup across reconnect, and background task survival across WebSocket disconnects.
  - HTTP `401`, WebSocket `4001`, and bounded retry exhaustion (`reconnecting` -> `connection_failed`).
- **Live Browser UI Verification:** Verified end-to-end in Chromium via Studio (`Grant` -> `Granted ✓`, masked `••••abcd` display, `ready` / `mcp initialized` / 16 tools, `Disconnect` -> `disconnected`, `0` console errors).
- **Live Xiaozhi Cloud Handshake:** Verified outbound `wss://api.xiaozhi.me/mcp/` TLS connection using the owner's authorized endpoint in memory (zero secrets logged), completing `ws_connected` -> `mcp_initialized` -> `ready` with all `16` ALHACKER MCP tools advertised. Full live `CallToolRequest` execution on cloud happens when a Xiaozhi console/device conversation triggers a tool call while Studio's bridge is active.
