import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { HarnessDatabase } from "./sqlite.ts";
import { HarnessError } from "../../shared/errors.ts";

function contains(root: string, path: string): boolean {
  const remainder = relative(root, path);
  return (
    remainder === "" ||
    (!isAbsolute(remainder) && remainder !== ".." && !remainder.startsWith(`..${sep}`))
  );
}

/** OS-released locks shared by local builds and managed tasks touching registered roots. */
export function lockRegisteredWorkspaces(database: HarnessDatabase, workspace: string): () => void {
  const getRoots = database.db.query<{ root: string }, []>(
    "SELECT root FROM service_projects ORDER BY root",
  );
  const roots = getRoots.all();
  if (database.path === ":memory:" || roots.length === 0) return () => {};
  const canonical = realpathSync(workspace);
  const projects = roots.filter(
    ({ root }) => contains(root, canonical) || contains(canonical, root),
  );
  if (!projects.length) return () => {};
  const dir = join(dirname(database.path), "service", "workspace-locks");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const leases: Database[] = [];
  const release = () => {
    for (const lease of leases.splice(0)) lease.close();
  };
  try {
    for (const { root } of projects) {
      const filename = createHash("sha256").update(root).digest("hex");
      const lease = new Database(join(dir, `${filename}.sqlite`));
      leases.push(lease);
      lease.run("PRAGMA busy_timeout = 0");
      lease.run("BEGIN IMMEDIATE");
    }
    return release;
  } catch (cause) {
    release();
    throw new HarnessError("CONFLICT", "A conflicting task is using the registered workspace", {
      cause,
    });
  }
}
