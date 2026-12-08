# ALHACKER Studio — Teacher Demonstration Runbook

This runbook uses the fixed Studio flow: stale demo workspaces are filtered, the selected project is validated, and general/web research runs on the local ALHACKER runtime instead of being forced into the Smart Agent coding specialist.

## 1. Prepare (5 minutes before)

From `~/Desktop/alhacker-harness`:

```bash
# 1. Start/verify the persistent harness daemon
bun run src/cli/index.ts daemon start --schedules --port 7410
bun run src/cli/index.ts daemon status

# 2. Make sure the Studio demo project exists and is selected
bun run src/cli/index.ts projects list
bun run src/cli/index.ts projects select demo

# 3. Optional quick coding demo fixture
cat > ~/.alhacker-studio/workspaces/demo/buggy.py <<'PY'
def multiply(a, b):
    return a + b

if __name__ == "__main__":
    assert multiply(6, 7) == 42
    print("ALL_PASS")
PY
```

Start Studio:

```bash
cd studio
bun run build
bun run start
```

Open the authenticated URL printed by Studio (it contains `#token=...`). Check the sidebar footer shows:
- **Daemon MCP Ready**
- **Smart Agent Ready**

In **Projects**, select **Studio Demo**. The stale/deleted demo workspace should no longer appear.

## 2. Demonstration flow

### Demo 1 — Travel research (the headline demo)

In **Assistant**, keep engine on **Auto** or select **ALHACKER Native**.

Prompt:

> I want to travel from Lahore to Multan. Find the cheapest bus.

What to show:
- Route badge says **ALHACKER**, not Smart Agent.
- The task runs on the local unified/Personal runtime with read-only web access.
- The answer lists the cheapest fare (Waraich Express Gold Class, Rs. 930 at the time of this verification), other operators, and the source URL (`pkbuses.com`).
- This normally completes in roughly 10–20 seconds.

Key point for the teacher: the Smart Agent specialist is only for software engineering. General research routes to the native ALHACKER runtime with web/browser tools.

### Demo 2 — Computer inspection

Prompt:

> Tell me about my computer: actual OS, CPU, RAM, disk and network.

Show the real host values. This routes to ALHACKER, not Smart Agent.

### Demo 3 — Native file operation + human approval

Keep **Project: Studio Demo**.

Prompt:

> Create a folder called ALHACKER-Teacher-Demo in this project.

The task routes to the daemon-managed native harness. Open **Approvals**, review the exact `mkdir` target, click **Approve Once** (or use the inline approval card). Verify in a terminal:

```bash
ls -ld ~/.alhacker-studio/workspaces/demo/ALHACKER-Teacher-Demo
```

Explain that managed tasks are deliberately workspace-scoped and require human approval for mutations.

### Demo 4 — Native coding / Smart Agent specialist

For a quick coding demo, use **ALHACKER Native** and select the **Studio Demo** project:

> Fix the bug in buggy.py so multiply(6, 7) returns 42.

Approve the `edit` if prompted; then show the changed file and run:

```bash
python3 ~/.alhacker-studio/workspaces/demo/buggy.py
```

For the Smart Agent demo, create/select a clean **Demo WS** in Projects, switch engine to **Auto** or **Smart Agent**, and prompt:

> Build a small TypeScript task manager with a test file and run bun test.

Show the **Tasks** page for live Smart Agent tool/step activity and the final result. Do not use Smart Agent for travel/general questions.

### Demo 5 — Persistent automation

Open **Automation**.

Natural-language request:

> Every 10 minutes, inspect the demo project files and report changes.

Click **Preview Automation**, then **Confirm & Enable**. Show the persisted record, project, trigger and next-run time. Mention that the daemon is the persistent execution engine.

After the demo, use **Pause** or **Cancel** so it does not keep running.

### Demo 6 — Tasks, MCP and usage

Open:
- **Tasks** — show the travel task, computer task, approval task and any Smart Agent task with real statuses.
- **MCP** — show the connected daemon tools and Playwright browser server.
- **Usage** — show measured token/model usage.
- **Notifications** — show real completion/approval notifications.

## 3. What to say if something fails

- **“Workspace does not exist”** — Studio now filters deleted demo workspaces and recreates missing Studio-managed workspaces automatically. If it still appears, refresh the page and reselect a project/workspace.
- **Wrong “Smart Agent” route** — Smart Agent is coding-only. Auto/native research tasks route to ALHACKER. If Smart Agent is explicitly selected for a non-coding task, Studio shows a warning and routes it to the local ALHACKER runtime.
- **Approval required** — expected for managed mutations. Open **Approvals**, inspect the exact target, approve once, then verify the filesystem in a terminal.
- **Travel search is slow** — use the exact source URL above. It is a server-rendered fare page and completes quickly. Interactive booking sites can take longer because Playwright must wait for JavaScript.

## 4. Clean shutdown

```bash
cd ~/Desktop/alhacker-harness
bun run src/cli/index.ts daemon stop
```
