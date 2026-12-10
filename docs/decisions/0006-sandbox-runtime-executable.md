# ADR 0006: Expose the Bun executable to sandboxed shells

Status: accepted; tested on Linux. Date: 2026-12-10.

A controlled TypeScript qualification showed that a bubblewrap shell could not run Bun installed under the user's home because only system directories and the workspace were mounted. The agent spent additional calls and installed a redundant local copy. For shell commands, mount the resolved host Bun executable read-only at its PATH location when it is outside already-mounted locations. Do not mount its parent directory. Direct executable handling and permission decisions remain unchanged.

An actual bubblewrap `bun --version` and a mount-construction regression test passed on the current Linux host. Shell commands still run only after the existing permission gate. This does not expose other arbitrary home-installed tools, guarantee all Bun installation layouts, or turn application permissions into a complete security boundary.
