import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { StudioApprovalItem } from "../../shared/types.ts";
import type { StudioSecurity } from "../security.ts";

function isSqliteLockError(text: string): boolean {
  return /database is locked|SQLITE_BUSY/i.test(text);
}

export class LocalOperatorAdapter {
  private readonly binCmd: string[];
  private cliQueue: Promise<void> = Promise.resolve();
  private personalRunQueue: Promise<void> = Promise.resolve();
  private readonly readCache = new Map<string, { expiresAt: number; value: unknown }>();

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

  private enqueueOn<T>(which: "cli" | "personal", fn: () => Promise<T>): Promise<T> {
    const prev = which === "cli" ? this.cliQueue : this.personalRunQueue;
    const next = prev.then(fn, fn);
    const settled = next.then(
      () => {},
      () => {},
    );
    if (which === "cli") this.cliQueue = settled;
    else this.personalRunQueue = settled;
    return next;
  }

  private async runCliRaw(
    args: string[],
    timeoutMs = 20_000,
    cwd?: string,
    queueKind: "cli" | "personal" = "cli",
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    return this.enqueueOn(queueKind, async () => {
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
        return { code, stdout, stderr };
      } finally {
        clearTimeout(timer);
      }
    });
  }

  private async runCli(
    args: string[],
    timeoutMs = 20_000,
    cwd?: string,
    queueKind: "cli" | "personal" = "cli",
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    const raw = await this.runCliRaw(args, timeoutMs, cwd, queueKind);
    return {
      code: raw.code,
      stdout: this.security.redact(raw.stdout),
      stderr: this.security.redact(raw.stderr),
    };
  }

  private async runCliJsonRaw<T>(args: string[], timeoutMs = 20_000, cwd?: string): Promise<T> {
    const res = await this.runCliRaw(args, timeoutMs, cwd);
    const trimmed = res.stdout.trim();
    if (res.code !== 0 && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      throw new Error(
        this.security.redact(res.stderr.trim()) || `CLI failed with exit code ${res.code}`,
      );
    }
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      throw new Error(
        this.security.redact(res.stderr.trim() || trimmed) ||
          `Unexpected CLI output (exit ${res.code})`,
      );
    }
  }

  private async runCliJson<T>(
    args: string[],
    timeoutMs = 20_000,
    cwd?: string,
    queueKind: "cli" | "personal" = "cli",
  ): Promise<T> {
    const res = await this.runCli(args, timeoutMs, cwd, queueKind);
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

  private async cachedRead<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
  ): Promise<T> {
    const hit = this.readCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value as T;
    }
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const value = await loader();
        this.readCache.set(key, { expiresAt: Date.now() + ttlMs, value });
        return value;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (!isSqliteLockError(msg) || attempt === 2) break;
        await Bun.sleep(150 * (attempt + 1));
      }
    }
    throw lastErr;
  }

  private invalidateReadCache(prefix?: string): void {
    if (!prefix) {
      this.readCache.clear();
      return;
    }
    for (const k of this.readCache.keys()) {
      if (k.startsWith(prefix)) this.readCache.delete(k);
    }
  }

  async daemonStatus(): Promise<{ running: boolean; pid?: number; mcpPort?: number | null }> {
    return this.runCliJson(["daemon", "status"], 5_000);
  }

  async doctor(): Promise<Record<string, unknown>> {
    return this.cachedRead("doctor", 12_000, async () => {
      const raw = await this.runCliJson<Record<string, unknown>>(["doctor", "--json"], 10_000);
      const sanitized = { ...raw };
      if (
        "deepseekCredential" in sanitized &&
        typeof sanitized.deepseekCredential === "object" &&
        sanitized.deepseekCredential
      ) {
        const cred = sanitized.deepseekCredential as Record<string, unknown>;
        sanitized.deepseekCredential = {
          providerId: cred.providerId,
          configured: Boolean(cred.configured),
          source: cred.source,
        };
      }
      return sanitized;
    });
  }

  async addProject(input: {
    id: string;
    path: string;
    name?: string;
    profile?: "unified" | "coding" | "personal";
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
    const res = await this.runCliJson<Record<string, unknown>>(args, 10_000);
    this.invalidateReadCache("projects");
    return res;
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
    return this.cachedRead("skills", 15_000, () =>
      this.runCliJson<unknown[]>(["skills", "list", "--json"], 8_000),
    );
  }

  async inspectSkill(skillId: string): Promise<Record<string, unknown>> {
    return this.cachedRead(`skill:${skillId}`, 15_000, () =>
      this.runCliJson<Record<string, unknown>>(["skills", "inspect", skillId, "--json"], 8_000),
    );
  }

  async listAgents(): Promise<unknown[]> {
    return this.cachedRead("agents", 15_000, () =>
      this.runCliJson<unknown[]>(["agents", "list", "--json"], 8_000),
    );
  }

  async listCustomCommands(): Promise<unknown[]> {
    return this.cachedRead("commands", 15_000, () =>
      this.runCliJson<unknown[]>(["commands", "list", "--json"], 8_000),
    );
  }

  async listExternalMcpServers(): Promise<string> {
    return this.cachedRead("mcpList", 12_000, async () => {
      const res = await this.runCli(["mcp", "list"], 8_000);
      return res.stdout.trim();
    });
  }

  async listHarnessProjects(): Promise<
    Array<{ id: string; name: string; profile: "unified" | "coding" | "personal"; mode: "plan" | "build" }>
  > {
    return this.cachedRead("projects", 10_000, async () => {
      const out = await this.runCliJson<{
        projects?: Array<{
          id: string;
          name?: string;
          profile?: "unified" | "coding" | "personal";
          mode?: "plan" | "build";
        }>;
      }>(["projects", "list"], 5_000);
      return (out.projects ?? []).map((p) => ({
        id: p.id,
        name: p.name ?? p.id,
        profile: p.profile ?? "coding",
        mode: p.mode ?? "plan",
      }));
    });
  }

  async setMcpClientProjectGrant(
    clientId: string,
    projectId: string,
    action: "grant" | "revoke",
  ): Promise<void> {
    const res = await this.runCli(["mcp", "clients", action, clientId, projectId], 8_000);
    this.invalidateReadCache("projects");
    if (res.code !== 0) {
      throw new Error(res.stderr.trim() || res.stdout.trim() || `CLI failed (${res.code})`);
    }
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
    return this.ensureClientCredentialFile(
      join(dataDir, "mcp-client.json"),
      clientId,
      grantProjectIds,
    );
  }

  /**
   * Provision or retrieve a distinct daemon MCP client credential persisted at `credPath` (0600).
   */
  async ensureClientCredentialFile(
    credPath: string,
    clientId: string,
    grantProjectIds: readonly string[] = [],
  ): Promise<string | undefined> {
    if (existsSync(credPath)) {
      try {
        const parsed = JSON.parse(readFileSync(credPath, "utf8")) as {
          clientId?: string;
          token?: string;
        };
        if (
          parsed.token &&
          /^[a-f0-9]{64}$/.test(parsed.token) &&
          (!parsed.clientId || parsed.clientId === clientId)
        ) {
          this.security.registerSecret(parsed.token);
          for (const p of grantProjectIds) {
            await this.runCli(["mcp", "clients", "grant", parsed.clientId ?? clientId, p]).catch(
              () => {},
            );
          }
          return parsed.token;
        }
      } catch {
        // Fall through cleanly to re-provision if corrupted.
      }
    }

    const status = await this.daemonStatus().catch(() => ({ running: false }));
    if (!status.running) return undefined;

    let token: string | undefined;
    try {
      const created = await this.runCliJsonRaw<{ client: string; token: string }>([
        "mcp",
        "clients",
        "add",
        clientId,
      ]);
      token = created.token;
    } catch {
      try {
        const rotated = await this.runCliJsonRaw<{ client: string; token: string }>([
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

    if (token && !token.includes("[REDACTED") && /^[A-Za-z0-9._-]{24,}$/.test(token)) {
      this.security.registerSecret(token);
      mkdirSync(resolve(credPath, ".."), { recursive: true, mode: 0o700 });
      writeFileSync(
        credPath,
        JSON.stringify({ clientId, token, updatedAt: new Date().toISOString() }, null, 2),
        { mode: 0o600 },
      );
      for (const p of grantProjectIds) {
        await this.runCli(["mcp", "clients", "grant", clientId, p]).catch(() => {});
      }
      return token;
    }
    return undefined;
  }

  /**
   * Local unified execution for Studio. This runs the same ALHACKER runtime
   * used by the terminal (browser/MCP, system tools, memory, docs, coding)
   * rather than forcing every task through the workspace-only daemon queue.
   */
  async runLocalUnified(input: {
    prompt: string;
    cwd: string;
    profile?: "unified" | "personal";
    mode?: "plan" | "build";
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
      input.profile ?? "unified",
      "--mode",
      input.mode ?? "build",
      "--cwd",
      input.cwd,
      "--json",
    ];
    if (input.sessionId) args.push("--session", input.sessionId);

    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.runCliJson<{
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
      }>(args, 300_000, input.cwd, "personal");
      if (
        res.outcome === "failed" &&
        res.steps === 0 &&
        res.errorMessage &&
        isSqliteLockError(res.errorMessage) &&
        attempt === 0
      ) {
        await Bun.sleep(300);
        continue;
      }
      return res;
    }
    return this.runCliJson(args, 300_000, input.cwd, "personal");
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
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.runCliJson<{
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
      }>(args, 60_000, input.cwd, "personal");
      if (
        res.outcome === "failed" &&
        res.steps === 0 &&
        res.errorMessage &&
        isSqliteLockError(res.errorMessage) &&
        attempt === 0
      ) {
        await Bun.sleep(300);
        continue;
      }
      return res;
    }
    return this.runCliJson(args, 60_000, input.cwd, "personal");
  }
}
