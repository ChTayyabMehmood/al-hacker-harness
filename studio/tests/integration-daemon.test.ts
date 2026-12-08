import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AlhackerMcpAdapter } from "../backend/adapters/alhacker.ts";
import { LocalOperatorAdapter } from "../backend/adapters/local-operator.ts";
import { OpenCodeAdapter } from "../backend/adapters/opencode.ts";
import { StudioDatabase } from "../backend/db.ts";
import { StudioOrchestrator } from "../backend/jobs.ts";
import { StudioSecurity } from "../backend/security.ts";
import type { StudioSettings } from "../shared/types.ts";

async function getFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((e) => (e ? rej(e) : res(port)));
    });
  });
}

describe("Studio <-> Compiled ALHACKER Daemon MCP Integration", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  test("connects over Streamable HTTP to latest harness daemon, discovers all 16 tools, manages projects, memory & automations", async () => {
    const harnessRoot = resolve(import.meta.dir, "..", "..");
    const cliEntry = join(harnessRoot, "src", "cli", "index.ts");
    expect(existsSync(cliEntry)).toBe(true);

    const tmp = mkdtempSync(join(tmpdir(), "alh-studio-daemon-int-"));
    const dataDir = join(tmp, "alh-data");
    const studioData = join(tmp, "studio-data");
    const projectDir = join(tmp, "proj-demo");
    const demoWorkspaces = join(tmp, "demo-ws");
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(studioData, { recursive: true });
    mkdirSync(projectDir, { recursive: true });
    mkdirSync(demoWorkspaces, { recursive: true });
    writeFileSync(join(projectDir, "README.md"), "# Demo Project\n");

    const port = await getFreePort();
    const env = { ...process.env, ALHACKER_DATA_DIR: dataDir };

    const runBin = async (args: string[]) => {
      const proc = Bun.spawn([process.execPath, "run", cliEntry, ...args], { env, stdout: "pipe", stderr: "pipe" });
      const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      if (code !== 0) throw new Error(`${args.join(" ")} failed (${code}): ${err || out}`);
      return out.trim();
    };

    await runBin(["daemon", "start", "--port", String(port), "--schedules"]);
    cleanups.push(async () => {
      await runBin(["daemon", "stop"]).catch(() => {});
      rmSync(tmp, { recursive: true, force: true });
    });

    await runBin(["projects", "add", "demo", projectDir, "--name", "Demo", "--mode", "build"]);
    const clientJson = JSON.parse(await runBin(["mcp", "clients", "add", "studio"])) as {
      client: string;
      token: string;
    };
    await runBin(["mcp", "clients", "grant", "studio", "demo"]);

    const sec = new StudioSecurity(studioData, harnessRoot, "studio_int_tok_123456");
    sec.registerSecret(clientJson.token);
    const db = new StudioDatabase(":memory:");
    cleanups.push(() => db.close());

    const defaults: StudioSettings = {
      mcpUrl: `http://127.0.0.1:${port}/mcp`,
      clientId: "studio",
      defaultEngine: "auto",
      compactMode: false,
      allowOpenCodeWritesInDemoWorkspaces: true,
    };

    const mcp = new AlhackerMcpAdapter(defaults.mcpUrl, clientJson.token, "studio");
    cleanups.push(() => mcp.disconnect());
    const operator = new LocalOperatorAdapter(harnessRoot, sec);
    const oc = new OpenCodeAdapter(db, sec, () => {});
    const orch = new StudioOrchestrator(db, mcp, operator, oc, sec, defaults, demoWorkspaces);
    cleanups.push(() => orch.stop());

    await mcp.connect();
    const status = mcp.getStatus();
    expect(status.connected).toBe(true);
    expect(status.tools.length).toBeGreaterThanOrEqual(16);

    const projects = await mcp.listProjects();
    expect(projects.map((p) => p.id)).toContain("demo");
    expect(await mcp.selectProject("demo")).toBe("demo");

    // Memory roundtrip
    const mem = await mcp.remember("Architecture note", "Use Studio SQLite only for delegated jobs");
    expect(mem.memoryId).toBeTruthy();
    const recalled = await mcp.recall("Studio SQLite");
    expect(recalled.memories.length).toBeGreaterThanOrEqual(1);

    // Automation create -> edit -> pause -> resume -> history -> cancel
    const createdAuto = await mcp.createAutomation({
      natural: { request: "Every 15 minutes, review Demo", project: "demo", timezone: "UTC" },
    });
    expect(createdAuto.state).toBe("active");

    await mcp.manageAutomation({
      action: "edit",
      automationId: createdAuto.automationId,
      patch: { name: "Updated Review" },
    });
    const shown = await mcp.manageAutomation({
      action: "show",
      automationId: createdAuto.automationId,
    });
    expect(shown.name).toBe("Updated Review");

    await mcp.manageAutomation({ action: "pause", automationId: createdAuto.automationId });
    expect(
      (await mcp.manageAutomation({ action: "show", automationId: createdAuto.automationId })).state,
    ).toBe("paused");

    await mcp.manageAutomation({ action: "resume", automationId: createdAuto.automationId });
    expect(
      (await mcp.manageAutomation({ action: "show", automationId: createdAuto.automationId })).state,
    ).toBe("active");

    await mcp.manageAutomation({ action: "cancel", automationId: createdAuto.automationId });
    expect(
      (await mcp.manageAutomation({ action: "show", automationId: createdAuto.automationId })).state,
    ).toBe("cancelled");
  });
});
