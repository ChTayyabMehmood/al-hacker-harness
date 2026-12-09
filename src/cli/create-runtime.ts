import { resolve } from "node:path";
import { HarnessRuntime, type HarnessRuntimeOptions } from "../core/runtime.ts";

export function createLocalCliRuntime(options: HarnessRuntimeOptions = {}): HarnessRuntime {
  return new HarnessRuntime({
    ...options,
    workspaceRoot: resolve(options.workspaceRoot ?? process.cwd()),
  });
}
