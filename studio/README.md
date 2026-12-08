# ALHACKER Studio

Professional web interface and lightweight orchestration layer built inside `studio/` on top of the existing **ALHACKER HARNESS** (`alhacker`), with optional **OpenCode** specialist delegation for complex multi-file coding tasks.

## Architecture Overview

```text
User Browser (React + Vite + Tailwind · Ink & Ember)
   │  HttpOnly Session Cookie + X-Studio-CSRF + SSE (/api/events)
   ▼
Studio Backend (Bun + Hono + Zod + @modelcontextprotocol/sdk · 127.0.0.1:7420)
   ├── Lightweight Deterministic Router (backend/router.ts)
   ├── ALHACKER MCP Adapter (backend/adapters/alhacker.ts -> http://127.0.0.1:7410/mcp)
   ├── Local Operator Adapter (backend/adapters/local-operator.ts -> CLI / personal read-only)
   └── OpenCode Specialist Adapter (backend/adapters/opencode.ts -> isolated workspaces only)
```

- **Studio SQLite (`studio/.studio-data/studio.sqlite`):** Stores only Studio conversations, delegated OpenCode jobs/events, local UI notifications, authorized demo workspace list, and Studio preferences. It never reads or writes `~/.alhacker/alhacker.sqlite`.
- **Security:** Binds to `127.0.0.1`, validates Host/Origin, enforces `HttpOnly; SameSite=Strict` session cookies + `X-Studio-CSRF` or Bearer token auth, keeps `ALHACKER_MCP_TOKEN` strictly on the backend, requires explicit human confirmation before operator approvals, and blocks OpenCode from writing inside the `alhacker-harness` repository.

## Installation

```bash
cd studio
bun install
```

Copy `.env.example` to `.env` if overriding defaults (otherwise defaults connect to `http://127.0.0.1:7410/mcp` and store a Studio-owned client credential in `studio/.studio-data/mcp-client.json` mode `0600`).

## Connecting to the Existing ALHACKER Harness Daemon

From the `alhacker-harness` repository root:

```bash
# 1. Start the persistent harness daemon with HTTP MCP + automation/schedule ticks
bun run src/cli/index.ts daemon start --port 7410 --schedules

# 2. Register and authorize a project workspace
bun run src/cli/index.ts projects add demo /path/to/your/workspace --name "Demo" --mode build
bun run src/cli/index.ts projects select demo

# 3. Create & grant a Studio client credential (auto-discovered if saved into studio/.studio-data/mcp-client.json,
#    or set ALHACKER_MCP_TOKEN in studio/.env)
bun run src/cli/index.ts mcp clients add studio
bun run src/cli/index.ts mcp clients grant studio demo
```

> **Note:** Use `bun run src/cli/index.ts daemon start ...` to run the latest source daemon exposing all `16` MCP tools (including `automation_*`). If an older compiled `dist/alhacker` binary without `automation_*` is running, Studio detects the advertised tool list cleanly and surfaces that automation tools require launching from latest source.

## Startup Commands

### Production Mode (Single Port `7420`)
```bash
cd studio
bun run build
bun run start
```
Open the authenticated URL printed in the terminal (`http://127.0.0.1:7420/#token=...`) — Studio exchanges the hash token for an `HttpOnly` session cookie, strips the hash, and unlocks the Assistant.

### Development Mode (Vite `5173` + Hono API `7420`)
```bash
cd studio
bun run dev
```
Open `http://127.0.0.1:5173/#token=...` printed at startup.

## Execution Modes (`Auto` / `ALHACKER Native` / `OpenCode`)
- **Auto:** Deterministic zero-LLM router:
  - Host info (`"Tell me about my computer."`) -> `ALHACKER Personal` (`alhacker-local`, read-only `--mode plan`)
  - Memory, folders, files, simple coding, and all automations -> `ALHACKER Daemon MCP`
  - Complex app generation / multi-file refactors / full test suites -> `OpenCode Specialist` (scoped via `OPENCODE_PERMISSION` to an isolated non-harness workspace)
- **ALHACKER Native:** Always executes through ALHACKER.
- **OpenCode:** Delegates coding work directly to the installed `opencode` binary (`opencode v2.4.6`).

## Native Xiaozhi WebSocket MCP Integration
- Studio includes a native TypeScript/Bun outbound WebSocket MCP bridge (`backend/integrations/xiaozhi/`) connecting `alhacker mcp serve` directly to Xiaozhi Cloud (`wss://...`) with **no external Python bridge required**.
- Manage endpoints (stored server-side mode `0600`, masked in UI), dedicated `xiaozhi` project grants, discovered tools, and diagnostics in the **MCP** tab under **Xiaozhi Connections**.
- See [XIAOZHI.md](./XIAOZHI.md) for full architecture, security rules, and migration notes.

## Approval & Automation Workflows
- **Approvals:** Build changes requiring authorization pause in `waiting_approval`. Studio shows an inline prompt in Assistant and in the **Approvals** page requiring a human confirmation modal before invoking `alhacker approvals allow|deny <id>` (with the equivalent CLI command displayed alongside).
- **Automations:** Supports natural-language preview + explicit confirmation, manual structured creation (`schedule` / `once:` / `every:` / cron, `file`, `condition`, `application`, `webhook`), reusable workflows, pause/resume/edit/cancel, execution history, and persistent notifications.

## Verification

```bash
cd studio
bun run typecheck
bun run build
bun test
```

## Troubleshooting
- **`Daemon Offline` / `MCP Disconnected`:** Ensure `bun run src/cli/index.ts daemon start --port 7410 --schedules` is running, grant at least one project (`alhacker mcp clients grant studio <project>`), and click **Reconnect MCP** in the **MCP** tab.
- **OpenCode blocked error:** OpenCode cannot target any directory inside `alhacker-harness`. Use **Projects -> OpenCode Isolated Demo Workspaces -> Create** to create an isolated workspace under `~/.alhacker-studio/workspaces/`.
- **Automation tools missing:** Restart daemon using `bun run src/cli/index.ts daemon start --port 7410 --schedules` so all `16` MCP tools are advertised.
