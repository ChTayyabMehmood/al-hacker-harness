# Persistent execution and MCP

Run the daemon under the same local user as the CLI and terminal interface. It uses the existing SQLite database in the ALHACKER data directory. The daemon owns the task worker and continues to run when the terminal or an MCP client disconnects.

```sh
alhacker daemon start
alhacker projects add demo /absolute/path/to/project --mode build
alhacker projects select demo
alhacker tasks submit "Review the code and write a report" --request-key report-1
alhacker tasks list
alhacker tasks status TASK_ID
alhacker tasks result TASK_ID
alhacker tasks continue TASK_ID "Review the report for omissions"
alhacker tasks cancel TASK_ID
alhacker approvals list
alhacker approvals allow APPROVAL_ID
alhacker daemon status
alhacker daemon logs
alhacker daemon stop
```

Projects default to coding and read-only Plan mode. Set `--agent personal` for the personal profile. `--alias`, `--provider`, and `--model` configure optional project settings. Daemon execution reads the user's provider configuration. Start with `--schedules` to enqueue enabled schedules created with the existing `schedule` commands when their directory, mode, and profile match a registered project. The schedule history includes the queued task ID.

## External clients

Create one credential per client and grant its projects. Save the credential from the command's output in the client's secret store. The daemon stores its hash.

```sh
alhacker mcp clients add demo-client
alhacker mcp clients grant demo-client demo
```

For stdio, configure the client to run `alhacker mcp serve` with `ALHACKER_MCP_TOKEN` set to its credential. For Streamable HTTP, start the daemon with `alhacker daemon start --port 7410` and use `http://127.0.0.1:7410/mcp` with an `Authorization: Bearer …` header. Restart a running daemon to change startup flags. The HTTP listener binds to loopback. Stdio requires an already running daemon.

After MCP initialization, discover the tools with `tools/list`. Call `list_projects` and `select_project`, then call `submit_task` with an `objective` and an optional `requestKey`. A submission with multiple available projects can also supply `project` explicitly. Use the same key for retries of the same request. Poll `get_task_status` for actual model and tool activity and use `get_task_result` to retrieve the stored run, changes, and artifact references. `cancel_task` distinguishes a cancellation request from a queued task that was already cancelled. `continue_task` takes a task ID and new instructions and reuses the existing conversation.

The operator can inspect client tasks with `alhacker tasks list --client CLIENT_ID` and can use `--client` on status, result, cancel, and continue. In the terminal use `/daemon`, `/mcp status`, `/projects`, `/tasks`, or `/approvals`. The task command accepts `submit`, `status`, `result`, `continue`, and `cancel`. Use `/tasks delegated` for local subagent tasks.

## Authorization and recovery

The CLI and TUI issue local operator requests over a Unix socket in the owner-only service directory. MCP credentials authorize only their own tasks, sessions, project grants, and private project memories. MCP can inspect waiting approvals. Only the local operator can approve or deny a pending action. An approval applies to one operation. Revoking a project grant requests cancellation of the client's current work in that project. Rotate a credential with `alhacker mcp clients rotate CLIENT_ID`.

Managed tasks expose workspace file and document operations. Build changes require local approval. Coding shell execution is available only when the operator has explicitly set `sandbox.mode` to `bwrap`; it requires approval and runs without network access. Desktop automation, third-party MCP calls, subagents, and external network tools are available in the existing local runtime according to its policy and are outside the managed tool set. The service uses the configured model provider to process objectives and authorized tool output. Register only directories intended for that use.

The daemon runs one task at a time. Managed work and local Build runs coordinate through workspace locks for registered projects. Startup resumes queued work and marks abandoned claimed work and approvals interrupted. To continue an interrupted task, provide new instructions. No pending tool call resumes automatically after a crash. The service was verified on Linux with a deterministic provider.
