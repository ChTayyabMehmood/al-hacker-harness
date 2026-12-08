# ALHACKER Studio — Live Demonstration Runbook

Follow these exact steps for tomorrow's demonstration. Keep all terminals open while demonstrating persistent execution.

## 1. Prepare Demo Workspace & Start Harness Daemon

From `alhacker-harness/`:

```bash
mkdir -p /tmp/studio-demo-project
cat > /tmp/studio-demo-project/buggy.py << 'EOF'
def multiply(a, b):
    return a + b

if __name__ == "__main__":
    assert multiply(6, 7) == 42
    print("ALL_PASS")
EOF

# Start the latest source harness daemon with MCP HTTP + automation/schedule ticks
bun run src/cli/index.ts daemon start --port 7410 --schedules

# Register and grant the demonstration workspace
bun run src/cli/index.ts projects add demo /tmp/studio-demo-project --name "Studio Demo" --mode build
bun run src/cli/index.ts projects select demo
bun run src/cli/index.ts mcp clients grant studio demo
```
*(If `studio/.studio-data/mcp-client.json` does not exist yet, run `bun run src/cli/index.ts mcp clients add studio` and copy its token into `studio/.env` as `ALHACKER_MCP_TOKEN=<token>`, or start Studio so it auto-provisions `studio/.studio-data/mcp-client.json` when the daemon is already up.)*

## 2. Start ALHACKER Studio

```bash
cd studio
bun run build
bun run start
```
Open the printed authenticated link (`http://127.0.0.1:7420/#token=...`) in your browser. Verify sidebar footer shows **Daemon MCP Ready** and **OpenCode Ready**.

## 3. Execute Demonstrations 1–9

1. **Demo 1 — Personal Assistant (`Auto` -> `ALHACKER`):**  
   Prompt: `Tell me about my computer.`  
   Observe routing pill `Route -> ✻ ALHACKER`, real CPU, RAM, disk, and OS details.
2. **Demo 2 — Native Computer Operation:**  
   Prompt: `Create a folder called ALHACKER-Demo.` (`Project: Studio Demo`)  
   Approve `mkdir` if prompted inline via the confirmation modal; verify `/tmp/studio-demo-project/ALHACKER-Demo` exists.
3. **Demo 3 — Native Coding (`ALHACKER Native`):**  
   Prompt: `Find and fix the bug in buggy.py so multiply(6, 7) returns 42.`  
   Approve `edit` when prompted, inspect changed file `buggy.py`, and run `python3 /tmp/studio-demo-project/buggy.py` to observe `ALL_PASS`.
4. **Demo 4 — OpenCode Specialist Delegation (`Auto` -> `OpenCode`):**  
   In **Projects**, create a clean Demo WS (e.g. `task-manager`). In **Assistant**, ensure `Demo WS: task-manager` is selected and prompt:  
   `Build a small task management application in TypeScript (tasks.ts + tasks.test.ts) and run bun test.`  
   Watch live tool/step updates in **Assistant** and **Tasks**.
5. **Demo 5 — Persistent Execution:**  
   Submit any native prompt via `ALHACKER`, refresh the browser tab (`F5`), and verify you remain logged in and the daemon task completes cleanly.
6. **Demo 6 — Persistent Memory:**  
   Open **Memory**, store `"API Style"` -> `"Use Zod validation on all routes"`, then search `"Zod"`.
7. **Demo 7 — Scheduled Automation:**  
   Open **Automation -> Natural Language**, enter `Every 1 minute, inspect the demo project and write a summary.`, click **Preview Automation**, then **Confirm & Enable**. Observe execution in **History** and **Notifications**, then click **Cancel** afterward to disable the demo schedule.
8. **Demo 8 — Condition-Based Automation:**  
   Enter `When file "trigger.flag" exists, read trigger.flag and report its contents.`, preview and confirm. Run `touch /tmp/studio-demo-project/trigger.flag`, verify single execution in **History**, then click **Cancel**.
9. **Demo 9 — Automatic Routing:**  
   Type `"Tell me about my computer."` (routes to **ALHACKER**) vs `"Build a small task management application."` (routes to **OpenCode**) while `Auto` is active, showing live routing reasons without sending duplicate tasks.

## 4. Clean Shutdown After Demo

```bash
cd ..
bun run src/cli/index.ts daemon stop
rm -rf /tmp/studio-demo-project
```
