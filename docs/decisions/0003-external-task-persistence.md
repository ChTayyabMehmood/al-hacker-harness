# 0003: External task persistence

Status: in progress — 2026-12-08

External submissions need durable ownership and idempotency independently of the existing subagent task records. Migration 5 adds external task metadata and lifecycle events while referencing the existing session store; it does not create a second conversation engine. A transaction atomically claims a task and excludes active tasks in overlapping canonical workspaces or the same session. The queue does not itself authorize owners or workspaces.

Recovery must only run under an exclusive service ownership mechanism, which is not implemented yet. Claimed tasks are marked interrupted instead of replayed because side effects may have occurred. Queued tasks remain queued. The eventual executor must use the existing runtime and permission engine and persist actual outcomes. No transport is enabled by this decision.
