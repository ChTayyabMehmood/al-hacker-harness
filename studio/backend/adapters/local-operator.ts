import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { StudioApprovalItem } from "../../shared/types.ts";
import type { StudioSecurity } from "../security.ts";

export class LocalOperatorAdapter {
  private readonly binCmd: string[];

  constructor(
    private readonly harnessRoot: string,
    private readonly security: StudioSecurity,
    explicitBin?: string,
  ) {
    if (explicitBin && explicitBin.trim()) {
      this.binCmd = [resolve(explicitBin.trim())];
    } else {
      const cliEntry = join(harnessRoot, "src", "cli", "index.ts");
      const compiled = join(harnessRoot, "dist", "alhacker");
      if (existsSync(cliEntry)) {
        this.binCmd = [process.execPath, "run", cliEntry];
      } else if (existsSync(compiled)) {
        this.binCmd = [compiled];
      } else {
        this.binCmd = ["alhacker"];
      }
    }
  }

  private async runCli(
    args: string[],
    timeoutMs = 20_000,
    cwd?: string,
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    const proc = Bun.spawn([...this.binCmd, ...args], {
      cwd: cwd ?? this.harnessRoot,
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    });
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGTERM");
      } catch {
        // Ignore already-exited child.
      }
    }, timeoutMs);
    try {
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return {
        code,
        stdout: this.security.redact(stdout),
        stderr: this.security.redact(stderr),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async runCliJson<T>(args: string[], timeoutMs = 20_000, cwd?: string): Promise<T> {
    const res = await this.runCli(args, timeoutMs, cwd);
    const trimmed = res.stdout.trim();
    if (res.code !== 0 && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      throw new Error(res.stderr.trim() || `CLI failed with exit code ${res.code}`);
    }
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      throw new Error(res.stderr.trim() || trimmed || `Unexpected CLI output (exit ${res.code})`);
    }
  }

  async daemonStatus(): Promise<{ running: boolean; pid?: number; mcpPort?: number | null }> {
    return this.runCliJson(["daemon", "status"], 5_000);
  }

  async doctor(): Promise<Record<string, unknown>> {
    const raw = await this.runCliJson<Record<string, unknown>>(["doctor", "--json"], 10_000);
    // Strip any credential metadata field before exposing diagnostics to Studio UI.
    const sanitized = { ...raw };
    if ("deepseekCredential" in sanitized && typeof sanitized.deepseekCredential === "object" && sanitized.deepseekCredential) {
      const cred = sanitized.deepseekCredential as Record<string, unknown>;
      sanitized.deepseekCredential = {
        providerId: cred.providerId,
        configured: Boolean(cred.configured),
        source: cred.source,
      };
    }
    return sanitized;
  }

  async addProject(input: {
    id: string;
    path: string;
    name?: string;
    profile?: "coding" | "personal";
    mode?: "plan" | "build";
    aliases?: string[];
  }): Promise<Record<string, unknown>> {
    const args = [
      "projects",
      "add",
      input.id,
      resolve(input.path),
      "--agent",
      input.profile ?? "coding",
      "--mode",
      input.mode ?? "plan",
    ];
    if (input.name) args.push("--name", input.name);
    if (input.aliases && input.aliases.length > 0) {
      args.push("--alias", ...input.aliases);
    }
    return this.runCliJson(args, 10_000);
  }

  async listApprovals(): Promise<StudioApprovalItem[]> {
    const out = await this.runCliJson<{
      approvals?: Array<Omit<StudioApprovalItem, "source">>;
    }>(["approvals", "list"], 5_000);
    return (out.approvals ?? []).map((a) => ({ ...a, source: "operator" }));
  }

  async decideApproval(approvalId: string, allow: boolean): Promise<Record<string, unknown>> {
    return this.runCliJson(["approvals", allow ? "allow" : "deny", approvalId], 5_000);
  }

  async listSkills(): Promise<unknown[]> {
    return this.runCliJson<unknown[]>(["skills", "list", "--json"], 8_000);
  }

  async inspectSkill(skillId: string): Promise<Record<string, unknown>> {
    return this.runCliJson<Record<string, unknown>>(["skills", "inspect", skillId, "--json"], 8_000);
  }

  async listAgents(): Promise<unknown[]> {
    return this.runCliJson<unknown[]>(["agents", "list", "--json"], 8_000);
  }

  async listCustomCommands(): Promise<unknown[]> {
    return this.runCliJson<unknown[]>(["commands", "list", "--json"], 8_000);
  }

  async listExternalMcpServers(): Promise<string> {
    const res = await this.runCli(["mcp", "list"], 8_000);
    return res.stdout.trim();
  }

  async listLegacySchedules(): Promise<unknown[]> {
    return this.runCliJson<unknown[]>(["schedule", "list", "--json"], 8_000);
  }

  /**
   * Provision or retrieve the Studio-owned MCP client token stored inside studio/.studio-data/.
   * Only executed on explicit backend setup/bootstrap; never returned to the browser.
   */
  async ensureStudioClientCredential(
    dataDir: string,
    clientId = "studio",
    grantProjectIds: readonly string[] = [],
  ): Promise<string | undefined> {
    const credPath = join(dataDir, "mcp-client.json");
    if (existsSync(credPath)) {
      const parsed = JSON.parse(readFileSync(credPath, "utf8")) as {
        clientId?: string;
        token?: string;
      };
      if (parsed.token && /^[a-f0-9]{64}$/.test(parsed.token)) {
        this.security.registerSecret(parsed.token);
        for (const p of grantProjectIds) {
          await this.runCli(["mcp", "clients", "grant", parsed.clientId ?? clientId, p]).catch(
            () => {},
          );
        }
        return parsed.token;
      }
    }

    const status = await this.daemonStatus().catch(() => ({ running: false }));
    if (!status.running) return undefined;

    let token: string | undefined;
    try {
      const created = await this.runCliJson<{ client: string; token: string }>([
        "mcp",
        "clients",
        "add",
        clientId,
      ]);
      token = created.token;
    } catch {
      try {
        const rotated = await this.runCliJson<{ client: string; token: string }>([
          "mcp",
          "clients",
          "rotate",
          clientId,
        ]);
        token = rotated.token;
      } catch {
        return undefined;
      }
    }

    if (token) {
      this.security.registerSecret(token);
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      writeFileSync(credPath, JSON.stringify({ clientId, token }, null, 2), { mode: 0o600 });
      for (const p of grantProjectIds) {
        await this.runCli(["mcp", "clients", "grant", clientId, p]).catch(() => {});
      }
    }
    return token;
  }

  /**
   * Narrowly scoped local headless execution for read-only Personal capabilities
   * (such as full CPU/RAM/disk `system_info` when prompt routes to `alhacker-local`).
   * Always enforces `mode=plan` or headless `approvalHandler: undefined` (zero approval bypass).
   */
  async runLocalPersonalReadOnly(input: {
    prompt: string;
    cwd: string;
    sessionId?: string;
  }): Promise<{
    runId: string;
    sessionId: string;
    outcome: string;
    summary: string;
    elapsedMs: number;
    steps: number;
    usage?: {
      inputTokens: number;
      outputTokens: number;
      cachedInputTokens: number;
      reasoningTokens: number;
      totalTokens: number;
    };
    errorMessage?: string;
  }> {
    const args = [
      "run",
      input.prompt,
      "--agent",
      "personal",
      "--mode",
      "plan",
      "--cwd",
      input.cwd,
      "--json",
    ];
    if (input.sessionId) {
      args.push("--session", input.sessionId);
    }
    return this.runCliJson(args, 60_000, input.cwd);
  }
}
