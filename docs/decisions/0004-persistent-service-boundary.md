# 0004 Persistent service boundary

Accepted 2026-12-08.

The daemon owns one harness runtime and one queue worker. A separate SQLite write transaction provides a process lifetime lock. The shared database keeps project and client grants, task metadata, pending approvals and the existing transcripts. Recovery touches managed sessions only.

The private Unix control socket gives the local operator management access. MCP clients authenticate with individual bearer credentials. Stdio and Streamable HTTP use the SDK server and the same application methods. HTTP sessions bind a client identity and a selected project for the lifetime of the transport. An interrupted approval remains in the audit record and must be requested again by an explicit continuation.

The daemon constructs a scoped registry of existing tools and still dispatches through the central permission engine. This boundary permits workspace tasks without exposing the host-wide tool catalog. The existing scheduler can enqueue registered work in its schedule transaction.
