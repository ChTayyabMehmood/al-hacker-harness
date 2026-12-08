import { join } from "node:path";
import { startStudioServer } from "./server.ts";

const api = await startStudioServer({ serveStatic: false });
const viteBin = join(process.cwd(), "node_modules", ".bin", "vite");
const webProc = Bun.spawn(
  [viteBin, "--config", "frontend/vite.config.ts", "frontend", "--port", "5173", "--host", "127.0.0.1"],
  {
    cwd: process.cwd(),
    stdout: "inherit",
    stderr: "inherit",
    stdin: "ignore",
  },
);

process.stdout.write(
  `\n✻ ALHACKER Studio Dev Ready:\n` +
    `  Web UI (authenticated): http://127.0.0.1:5173/#token=${api.studioToken}\n` +
    `  Backend API:            http://127.0.0.1:${api.port}\n\n`,
);

const shutdown = async () => {
  try {
    webProc.kill("SIGTERM");
  } catch {
    // Ignore already-stopped process.
  }
  await api.close();
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
await webProc.exited;
await shutdown();
