import { Database } from "bun:sqlite";
import { chmodSync, lstatSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { getDefaultDataDir } from "../infrastructure/credentials/store.ts";

export function servicePaths(dataDir = getDefaultDataDir()) {
  const directory = join(resolve(dataDir), "service");
  return {
    directory,
    socket: join(directory, "control.sock"),
    lease: join(directory, "instance.sqlite"),
  };
}

/** A separate SQLite write lock is released by the kernel when the daemon dies. */
export function acquireServiceLease(dataDir?: string): () => void {
  const paths = servicePaths(dataDir);
  mkdirSync(paths.directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(paths.directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.())
    throw new Error("Invalid service directory owner");
  chmodSync(paths.directory, 0o700);
  const lease = new Database(paths.lease);
  try {
    lease.run("PRAGMA busy_timeout = 0");
    lease.run("BEGIN IMMEDIATE");
  } catch (error) {
    lease.close();
    throw new Error("The daemon already owns this data directory or its lock is unavailable", {
      cause: error,
    });
  }
  return () => lease.close();
}
