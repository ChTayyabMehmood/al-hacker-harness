import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { EngineChoice, StudioSettings } from "../shared/types.ts";
import { AlhackerMcpAdapter } from "./adapters/alhacker.ts";
import { LocalOperatorAdapter } from "./adapters/local-operator.ts";
import { OpenCodeAdapter } from "./adapters/opencode.ts";
import { previewNaturalAutomation } from "./automation-preview.ts";
import { StudioDatabase } from "./db.ts";
import { XiaozhiBridgeManager } from "./integrations/xiaozhi/bridge.ts";
import { StudioOrchestrator } from "./jobs.ts";
import { createXiaozhiRouter } from "./routes/xiaozhi.ts";
import { StudioSecurity, safeEqualStrings } from "./security.ts";

export interface StudioServerDeps {
  orchestrator: StudioOrchestrator;
  xiaozhi?: XiaozhiBridgeManager;
  security: StudioSecurity;
  studioRoot: string;
  serveStatic?: boolean;
}

export function createStudioApp(deps: StudioServerDeps): Hono {
  const { orchestrator, security, studioRoot } = deps;
  const xiaozhi =
    deps.xiaozhi ??
    new XiaozhiBridgeManager({
      dataDir: security.dataDir,
      harnessRoot: security.harnessRoot,
      security,
      operator: orchestrator.operator,
      emitEvent: (ev, data) => orchestrator.emit(ev, data),
      explicitBin: process.env.ALHACKER_BIN,
    });
  const app = new Hono();

  app.use("*", security.middleware());

  // ── Authentication & Health ─────────────────────────────────────────────────
  app.get("/api/health", async (c) => {
    const [mcpStatus, ocStatus, daemon] = await Promise.all([
      Promise.resolve(orchestrator.mcp.getStatus()),
      orchestrator.opencode.getAvailability(),
      orchestrator.operator.daemonStatus().catch(() => ({ running: false })),
    ]);
    const xzStatus = xiaozhi.getSnapshot();
    return c.json({
      ok: true,
      name: "alhacker-studio",
      harnessDaemonRunning: daemon.running,
      mcpConnected: mcpStatus.connected,
      mcpToolCount: mcpStatus.tools.length,
      xiaozhiState: xzStatus.state,
      xiaozhiReady: xzStatus.ready,
      smartAgentAvailable: ocStatus.available,
      smartAgentVersion: ocStatus.version?.replace(/^opencode\s*/i, "") ?? null,
    });
  });

  app.get("/api/auth/session", (c) => {
    const cookieId = getCookie(c, "alhacker_studio_session");
    const session = security.getSession(cookieId);
    if (!session) {
      return c.json({ authenticated: false });
    }
    return c.json({
      authenticated: true,
      csrfToken: session.csrfToken,
    });
  });

  app.post("/api/auth/login", async (c) => {
    const body = z.object({ token: z.string().min(1) }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success || !safeEqualStrings(body.data.token.trim(), security.studioToken)) {
      return c.json({ ok: false, error: "Invalid Studio access token" }, 401);
    }
    const session = security.createSession();
    security.setSessionCookie(c, session.id);
    return c.json({ ok: true, authenticated: true, csrfToken: session.csrfToken });
  });

  app.post("/api/auth/logout", (c) => {
    const cookieId = getCookie(c, "alhacker_studio_session");
    security.deleteSession(cookieId);
    security.clearSessionCookie(c);
    return c.json({ ok: true });
  });

  // ── SSE Progress Stream ─────────────────────────────────────────────────────
  app.get("/api/events", (c) => {
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: "ready",
        data: JSON.stringify({ ts: new Date().toISOString() }),
      });
      const unsub = orchestrator.subscribe((event, data) => {
        void stream.writeSSE({ event, data: JSON.stringify(data) });
      });
      const heartbeat = setInterval(() => {
        void stream.writeSSE({ event: "ping", data: "{}" });
      }, 20_000);

      await new Promise<void>((resolveDone) => {
        stream.onAbort(() => {
          clearInterval(heartbeat);
          unsub();
          resolveDone();
        });
      });
    });
  });

  // ── Assistant Conversations & Routing ───────────────────────────────────────
  app.get("/api/conversations", (c) => {
    return c.json({ conversations: orchestrator.db.listConversations() });
  });

  app.post("/api/conversations", async (c) => {
    const body = z
      .object({
        title: z.string().max(120).optional(),
        projectId: z.string().optional(),
        workspacePath: z.string().optional(),
        preferredEngine: z.enum(["auto", "alhacker", "opencode"]).optional(),
      })
      .parse(await c.req.json().catch(() => ({})));
    return c.json({ conversation: orchestrator.db.createConversation(body) });
  });

  app.get("/api/conversations/:id", (c) => {
    const conv = orchestrator.db.getConversation(c.req.param("id"));
    if (!conv) return c.json({ ok: false, error: "Conversation not found" }, 404);
    const messages = orchestrator.db.getMessages(conv.id).map((message) => ({
      ...message,
      text: message.text.replace(/OpenCode/gi, "Smart Agent"),
    }));
    return c.json({ conversation: conv, messages });
  });

  app.post("/api/route/preview", async (c) => {
    const body = z
      .object({
        objective: z.string().default(""),
        engine: z.enum(["auto", "alhacker", "opencode"]).optional(),
        projectId: z.string().optional(),
        workspacePath: z.string().optional(),
      })
      .parse(await c.req.json().catch(() => ({})));
    const decision = await orchestrator.previewRoute(body);
    return c.json({ decision });
  });

  app.post("/api/assistant/submit", async (c) => {
    try {
      const body = z
        .object({
          conversationId: z.string().optional(),
          objective: z.string().min(1).max(16_000),
          engine: z.enum(["auto", "alhacker", "opencode"]).optional(),
          projectId: z.string().optional(),
          workspacePath: z.string().optional(),
          allowOpenCodeWrites: z.boolean().optional(),
        })
        .parse(await c.req.json());
      const result = await orchestrator.dispatchPrompt(body);
      return c.json({ ok: true, ...result }, 202);
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  // ── Unified Tasks ───────────────────────────────────────────────────────────
  app.get("/api/tasks", async (c) => {
    const tasks = await orchestrator.listAllTasks();
    return c.json({ tasks });
  });

  app.get("/api/tasks/:id", async (c) => {
    try {
      const task = await orchestrator.getTask(c.req.param("id"));
      if (!task) return c.json({ ok: false, error: "Task not found" }, 404);
      return c.json({ task });
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        404,
      );
    }
  });

  app.post("/api/tasks/:id/cancel", async (c) => {
    try {
      const result = await orchestrator.cancelAnyTask(c.req.param("id"));
      return c.json({ ok: true, result });
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  app.post("/api/tasks/:id/continue", async (c) => {
    try {
      const id = c.req.param("id");
      const body = z.object({ objective: z.string().min(1).max(12_000) }).parse(await c.req.json());
      const ocJob = orchestrator.db.getDelegatedJob(id);
      if (ocJob) {
        const resumed = await orchestrator.opencode.startDelegatedJob({
          workspacePath: ocJob.workspacePath!,
          objective: body.objective,
          allowWrites: true,
          allowedDemoRoots: orchestrator.getAllowedDelegationRoots(),
          continueSessionId: ocJob.sessionId,
        });
        return c.json({ ok: true, task: resumed }, 202);
      }
      const res = await orchestrator.mcp.continueTask(id, body.objective, `studio-cont:${randomUUIDShort()}`);
      orchestrator.startPollingNativeTask(res.taskId);
      return c.json({ ok: true, result: res }, 202);
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  // ── Projects & Demo Workspaces ──────────────────────────────────────────────
  app.get("/api/projects", async (c) => {
    const data = await orchestrator.listAllProjects();
    const mcpStatus = orchestrator.mcp.getStatus();
    const settings = orchestrator.getSettings();
    const harnessIds = new Set(data.harnessProjects.map((project) => project.id));
    let selected =
      mcpStatus.selectedProject ?? settings.preferredProjectId ?? data.harnessProjects[0]?.id;
    if (!selected || !harnessIds.has(selected)) {
      selected = data.harnessProjects[0]?.id;
    }
    if (selected && selected !== settings.preferredProjectId) {
      orchestrator.saveSettings({ preferredProjectId: selected });
    }
    return c.json({
      ...data,
      selectedHarnessProject: selected,
    });
  });

  app.post("/api/projects/select", async (c) => {
    try {
      const body = z
        .object({
          projectId: z.string().min(1),
          source: z.enum(["harness", "studio-demo"]).default("harness"),
        })
        .parse(await c.req.json());
      if (body.source === "harness") {
        const selected = await orchestrator.mcp.selectProject(body.projectId);
        orchestrator.saveSettings({ preferredProjectId: selected });
        return c.json({ ok: true, selectedProject: selected });
      }
      return c.json({ ok: true, selectedWorkspace: body.projectId });
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  app.post("/api/projects", async (c) => {
    try {
      const body = z
        .object({
          kind: z.enum(["harness", "studio-demo"]).default("studio-demo"),
          id: z.string().min(1).max(96),
          name: z.string().max(160).optional(),
          path: z.string().optional(),
          profile: z.enum(["unified", "coding", "personal"]).default("coding"),
          mode: z.enum(["plan", "build"]).default("plan"),
        })
        .parse(await c.req.json());
      if (body.kind === "studio-demo") {
        const ws = orchestrator.createDemoWorkspace(body.id);
        return c.json({ ok: true, workspace: ws }, 201);
      }
      if (!body.path) {
        return c.json({ ok: false, error: "path is required for harness projects" }, 400);
      }
      const created = await orchestrator.operator.addProject({
        id: body.id,
        name: body.name,
        path: body.path,
        profile: body.profile,
        mode: body.mode,
      });
      await orchestrator.operator.ensureStudioClientCredential(
        security.dataDir,
        orchestrator.getSettings().clientId,
        [body.id],
      );
      return c.json({ ok: true, project: created }, 201);
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  // ── Automations & Workflows ─────────────────────────────────────────────────
  app.get("/api/automations", async (c) => {
    const toolNames = new Set(orchestrator.mcp.getStatus().tools.map((t) => t.name));
    if (orchestrator.mcp.getStatus().connected && !toolNames.has("automation_manage")) {
      return c.json({
        automations: [],
        workflows: [],
        legacySchedules: await orchestrator.operator.listLegacySchedules().catch(() => []),
        error: "Connected daemon does not expose automation_* tools. Start daemon from latest source (`bun run src/cli/index.ts daemon start --port 7410 --schedules`).",
      });
    }
    try {
      const automations = await orchestrator.mcp.listAutomations();
      const workflowsRes = await orchestrator.mcp.listWorkflows().catch(() => ({ workflows: [] }));
      const legacy = await orchestrator.operator.listLegacySchedules().catch(() => []);
      return c.json({
        automations,
        workflows: workflowsRes.workflows,
        legacySchedules: legacy,
      });
    } catch (err) {
      return c.json(
        {
          automations: [],
          workflows: [],
          legacySchedules: [],
          error: security.redact(err instanceof Error ? err.message : String(err)),
        },
        200,
      );
    }
  });

  app.post("/api/automations/preview", async (c) => {
    const body = z
      .object({
        request: z.string(),
        project: z.string().optional(),
        timezone: z.string().default("UTC"),
        name: z.string().optional(),
        maxRuns: z.number().int().min(1).max(1000).optional(),
        notify: z.boolean().optional(),
        rememberResult: z.boolean().optional(),
      })
      .parse(await c.req.json());
    const preview = previewNaturalAutomation(body);
    return c.json({
      preview,
      engine: "ALHACKER Harness Daemon (persistent automation)",
    });
  });

  app.post("/api/automations", async (c) => {
    try {
      const body = z
        .object({
          confirmedByHuman: z.literal(true),
          definition: z.record(z.string(), z.unknown()).optional(),
          natural: z
            .object({
              request: z.string().min(1),
              project: z.string().optional(),
              timezone: z.string().default("UTC"),
              name: z.string().optional(),
            })
            .optional(),
        })
        .parse(await c.req.json());
      const created = await orchestrator.mcp.createAutomation({
        definition: body.definition,
        natural: body.natural,
      });
      orchestrator.db.addLocalNotification({
        outcome: "created",
        message: `Enabled automation "${created.name}" (${created.automationId}).`,
        project: created.project,
      });
      return c.json({ ok: true, automation: created }, 201);
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  app.post("/api/automations/:id/:action", async (c) => {
    try {
      const automationId = c.req.param("id");
      const action = z
        .enum(["show", "edit", "pause", "resume", "cancel", "history"])
        .parse(c.req.param("action"));
      const body = await c.req.json().catch(() => ({}));
      const res = await orchestrator.mcp.manageAutomation({
        action,
        automationId,
        patch: action === "edit" ? (body as Record<string, unknown>) : undefined,
      });
      return c.json({ ok: true, result: res });
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  app.post("/api/automations/workflows/save", async (c) => {
    try {
      const body = z
        .object({
          id: z.string().min(1).max(96),
          project: z.string().optional(),
          steps: z.array(z.string().min(1)).min(1).max(5),
        })
        .parse(await c.req.json());
      const saved = await orchestrator.mcp.saveWorkflow(body.id, body.steps, body.project);
      return c.json({ ok: true, workflow: saved });
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  app.post("/api/automations/emit", async (c) => {
    try {
      const body = z
        .object({
          event: z.string().min(1),
          eventKey: z.string().min(1),
          project: z.string().optional(),
        })
        .parse(await c.req.json());
      const out = await orchestrator.mcp.emitAutomationEvent(body.event, body.eventKey, body.project);
      return c.json({ ok: true, ...out });
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  // ── Notifications ───────────────────────────────────────────────────────────
  app.get("/api/notifications", async (c) => {
    const markRead = c.req.query("markRead") === "1";
    const notifications = await orchestrator.listAllNotifications(markRead);
    return c.json({ notifications });
  });

  // ── Memory ──────────────────────────────────────────────────────────────────
  app.get("/api/memory", async (c) => {
    try {
      const q = c.req.query("q");
      const out = await orchestrator.mcp.recall(q);
      return c.json(out);
    } catch (err) {
      return c.json(
        { memories: [], error: security.redact(err instanceof Error ? err.message : String(err)) },
        200,
      );
    }
  });

  app.post("/api/memory", async (c) => {
    try {
      const body = z
        .object({ title: z.string().min(1).max(160), content: z.string().min(1).max(12_000) })
        .parse(await c.req.json());
      const out = await orchestrator.mcp.remember(body.title, body.content);
      return c.json({ ok: true, ...out }, 201);
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  // ── Agents, Skills, MCP & Approvals ─────────────────────────────────────────
  app.get("/api/agents", async (c) => {
    const [mcpStatus, ocAvail, doctor, allTasks, daemon] = await Promise.all([
      Promise.resolve(orchestrator.mcp.getStatus()),
      orchestrator.opencode.getAvailability(),
      orchestrator.operator.doctor().catch(() => null),
      orchestrator.listAllTasks(),
      orchestrator.operator.daemonStatus().catch(() => ({ running: false })),
    ]);

    const activeNative = allTasks.filter(
      (t) => t.engine === "alhacker" && ["queued", "running", "waiting_approval"].includes(t.status),
    ).length;
    const activeOc = allTasks.filter(
      (t) => t.engine === "opencode" && ["queued", "running"].includes(t.status),
    ).length;

    return c.json({
      alhacker: {
        name: "ALHACKER Harness",
        available: daemon.running || mcpStatus.connected,
        daemonRunning: daemon.running,
        mcpConnected: mcpStatus.connected,
        profiles: ["unified", "coding", "personal"],
        provider: doctor?.defaultProvider ?? "unknown",
        model: doctor?.defaultModel ?? "unknown",
        schemaVersion: doctor?.schemaVersion ?? null,
        isolationMode: doctor?.isolationMode ?? null,
        activeTasks: activeNative,
        capabilities: [
          "Coding Agent (Plan/Build)",
          "Personal Agent (system_info, docs, files)",
          "Persistent SQLite Task Queue",
          "Automations (schedule, cron, file, condition, application, webhook)",
          "Persistent Project Memory",
        ],
      },
      smartAgent: {
        name: "Smart Agent",
        available: ocAvail.available,
        version: ocAvail.version?.replace(/^opencode\s*/i, "") ?? null,
        binPath: ocAvail.binPath ? "managed" : null,
        error: ocAvail.error?.replace(/OpenCode/gi, "Smart Agent") ?? null,
        activeJobs: activeOc,
        capabilities: [
          "Multi-file application generation",
          "Large repository refactoring",
          "Complex debugging & test execution",
          "Scoped to isolated non-harness workspaces",
        ],
      },
    });
  });

  app.get("/api/skills", async (c) => {
    const [skills, commands, agents] = await Promise.all([
      orchestrator.operator.listSkills().catch(() => []),
      orchestrator.operator.listCustomCommands().catch(() => []),
      orchestrator.operator.listAgents().catch(() => []),
    ]);
    const mcpStatus = orchestrator.mcp.getStatus();
    return c.json({
      skills,
      customCommands: commands,
      customAgents: agents,
      mcpTools: mcpStatus.tools,
    });
  });

  app.get("/api/mcp", async (c) => {
    const status = orchestrator.mcp.getStatus();
    const externalServersRaw = await orchestrator.operator.listExternalMcpServers().catch(() => "");
    return c.json({
      ...status,
      externalServersRaw,
    });
  });

  app.post("/api/mcp/reconnect", async (c) => {
    if (!orchestrator.mcp.hasCredential()) {
      const tok = await orchestrator.operator
        .ensureStudioClientCredential(security.dataDir, orchestrator.getSettings().clientId)
        .catch(() => undefined);
      if (tok) {
        security.registerSecret(tok);
        orchestrator.mcp.configure({ token: tok });
      }
    }
    const status = await orchestrator.mcp.reconnect();
    return c.json(status);
  });

  app.route(
    "/api/xiaozhi",
    createXiaozhiRouter({
      bridge: xiaozhi,
      operator: orchestrator.operator,
      security,
    }),
  );

  app.get("/api/approvals", async (c) => {
    const [mcpApprovals, opApprovals] = await Promise.all([
      orchestrator.mcp.listPendingApprovals().catch(() => []),
      orchestrator.operator.listApprovals().catch(() => []),
    ]);
    // Merge deduplicated by approvalId, preferring local operator metadata
    const byId = new Map<string, (typeof opApprovals)[number]>();
    for (const a of [...mcpApprovals, ...opApprovals]) {
      byId.set(a.approvalId, a);
    }
    return c.json({
      approvals: [...byId.values()],
      operatorApprovalsEnabled: process.env.STUDIO_ALLOW_OPERATOR_APPROVALS !== "0",
    });
  });

  app.post("/api/approvals/:id/decide", async (c) => {
    if (process.env.STUDIO_ALLOW_OPERATOR_APPROVALS === "0") {
      return c.json(
        {
          ok: false,
          error:
            "Browser operator approvals disabled. Use `alhacker approvals allow <id>` in terminal.",
        },
        403,
      );
    }
    try {
      const approvalId = c.req.param("id");
      const body = z
        .object({ allow: z.boolean(), confirmedByHuman: z.literal(true) })
        .parse(await c.req.json());
      const res = await orchestrator.operator.decideApproval(approvalId, body.allow);
      orchestrator.db.addLocalNotification({
        outcome: body.allow ? "approved" : "denied",
        message: `Operator ${body.allow ? "approved" : "denied"} ${approvalId}.`,
      });
      orchestrator.emit("approval.resolved", { approvalId, allow: body.allow });
      return c.json({ ok: true, result: res });
    } catch (err) {
      return c.json(
        { ok: false, error: security.redact(err instanceof Error ? err.message : String(err)) },
        400,
      );
    }
  });

  // ── Usage Telemetry ─────────────────────────────────────────────────────────
  app.get("/api/usage", async (c) => {
    const tasks = await orchestrator.listAllTasks();
    let nativeTokens = 0;
    let nativeSteps = 0;
    let nativeTaskCount = 0;
    const ocTotals = {
      jobs: 0,
      input: 0,
      output: 0,
      reasoning: 0,
      cacheRead: 0,
      costUsd: 0,
    };
    let localInput = 0;
    let localOutput = 0;
    let totalDurationMs = 0;

    for (const t of tasks) {
      if (t.elapsedMs) totalDurationMs += t.elapsedMs;
      if (t.source === "alhacker-mcp") {
        nativeTaskCount += 1;
        nativeTokens += t.tokensUsed ?? 0;
        nativeSteps += t.completedModelSteps ?? 0;
      } else if (t.source === "alhacker-local") {
        nativeTaskCount += 1;
        nativeSteps += t.completedModelSteps ?? 0;
        if (t.tokenBreakdown) {
          localInput += t.tokenBreakdown.input;
          localOutput += t.tokenBreakdown.output;
        }
        nativeTokens += t.tokensUsed ?? 0;
      } else if (t.source === "opencode") {
        ocTotals.jobs += 1;
        if (t.tokenBreakdown) {
          ocTotals.input += t.tokenBreakdown.input ?? 0;
          ocTotals.output += t.tokenBreakdown.output ?? 0;
          ocTotals.reasoning += t.tokenBreakdown.reasoning ?? 0;
          ocTotals.cacheRead += t.tokenBreakdown.cacheRead ?? 0;
          ocTotals.costUsd += t.tokenBreakdown.costUsd ?? 0;
        }
      }
    }

    return c.json({
      alhacker: {
        tasks: nativeTaskCount,
        totalTokens: nativeTokens,
        localInputTokens: localInput || null,
        localOutputTokens: localOutput || null,
        modelSteps: nativeSteps,
      },
      smartAgent: ocTotals,
      totalElapsedMs: totalDurationMs,
      tasks: tasks.slice(0, 25),
    });
  });

  // ── Settings ────────────────────────────────────────────────────────────────
  app.get("/api/settings", (c) => {
    const settings = orchestrator.getSettings();
    return c.json({
      settings,
      mcpCredentialConfigured: orchestrator.mcp.hasCredential(),
      demoWorkspacesRoot: orchestrator.demoWorkspacesRoot,
    });
  });

  app.post("/api/settings", async (c) => {
    const body = z
      .object({
        mcpUrl: z.string().url().optional(),
        clientId: z.string().min(1).max(64).optional(),
        defaultEngine: z.enum(["auto", "alhacker", "opencode"]).optional(),
        preferredProjectId: z.string().optional(),
        opencodeBin: z.string().optional(),
        compactMode: z.boolean().optional(),
        allowOpenCodeWritesInDemoWorkspaces: z.boolean().optional(),
      })
      .parse(await c.req.json());
    const next = orchestrator.saveSettings(body);
    return c.json({ ok: true, settings: next });
  });

  // ── Static Production Assets (only when built into studio/dist/public) ──────
  if (deps.serveStatic) {
    const publicDir = join(studioRoot, "dist", "public");
    app.get("*", (c) => {
      const reqPath = new URL(c.req.url).pathname;
      const safeRel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
      const candidate = resolve(publicDir, safeRel);
      if (!candidate.startsWith(resolve(publicDir)) || !existsSync(candidate)) {
        const indexFile = join(publicDir, "index.html");
        if (existsSync(indexFile)) {
          return c.html(readFileSync(indexFile, "utf8"));
        }
        return c.text("Studio frontend not built. Run `bun run build` in studio/.", 404);
      }
      return new Response(Bun.file(candidate));
    });
  }

  return app;
}

function randomUUIDShort(): string {
  return Math.random().toString(36).slice(2, 10);
}

export async function startStudioServer(options: {
  studioRoot?: string;
  harnessRoot?: string;
  port?: number;
  host?: string;
  serveStatic?: boolean;
} = {}) {
  const studioRoot = resolve(options.studioRoot ?? resolve(dirname(import.meta.dir)));
  const harnessRoot = resolve(options.harnessRoot ?? resolve(studioRoot, ".."));
  const dataDir = resolve(studioRoot, process.env.STUDIO_DATA_DIR ?? ".studio-data");
  const host = options.host ?? process.env.STUDIO_HOST ?? "127.0.0.1";
  const port = options.port ?? Number(process.env.STUDIO_PORT ?? 7420);

  const security = new StudioSecurity(dataDir, harnessRoot, process.env.STUDIO_ACCESS_TOKEN);
  const db = new StudioDatabase(join(dataDir, "studio.sqlite"));
  db.reconcileInterruptedJobs();

  const defaultSettings: StudioSettings = {
    mcpUrl: process.env.ALHACKER_MCP_URL ?? "http://127.0.0.1:7410/mcp",
    clientId: process.env.ALHACKER_CLIENT_ID ?? "studio",
    defaultEngine: (process.env.STUDIO_DEFAULT_ENGINE as EngineChoice) ?? "auto",
    opencodeBin: process.env.ALHACKER_OPENCODE_BIN || undefined,
    compactMode: false,
    allowOpenCodeWritesInDemoWorkspaces: true,
  };
  const activeSettings = db.getSettings(defaultSettings);

  const operator = new LocalOperatorAdapter(harnessRoot, security, process.env.ALHACKER_BIN);
  let mcpToken = process.env.ALHACKER_MCP_TOKEN?.trim() || undefined;
  if (!mcpToken) {
    mcpToken = await operator.ensureStudioClientCredential(dataDir, activeSettings.clientId).catch(
      () => undefined,
    );
  }
  if (mcpToken) security.registerSecret(mcpToken);

  const mcp = new AlhackerMcpAdapter(activeSettings.mcpUrl, mcpToken, activeSettings.clientId);
  await mcp.connect().catch(() => {
    // Allow Studio to start cleanly even if daemon isn't running yet.
  });

  let orchestratorRef: StudioOrchestrator | undefined;
  const opencode = new OpenCodeAdapter(
    db,
    security,
    (event, data) => orchestratorRef?.emit(event, data),
    activeSettings.opencodeBin,
  );
  const orchestrator = new StudioOrchestrator(db, mcp, operator, opencode, security, defaultSettings);
  orchestratorRef = orchestrator;

  const xiaozhi = new XiaozhiBridgeManager({
    dataDir,
    harnessRoot,
    security,
    operator,
    emitEvent: (ev, data) => orchestrator.emit(ev, data),
    explicitBin: process.env.ALHACKER_BIN,
  });
  await xiaozhi.start();

  const app = createStudioApp({
    orchestrator,
    xiaozhi,
    security,
    studioRoot,
    serveStatic: options.serveStatic ?? process.env.STUDIO_SERVE_STATIC === "1",
  });

  const server = Bun.serve({
    hostname: host,
    port,
    fetch: app.fetch,
    idleTimeout: 120,
  });

  return {
    server,
    port: server.port,
    host,
    studioToken: security.studioToken,
    orchestrator,
    xiaozhi,
    async close() {
      await xiaozhi.stop();
      orchestrator.stop();
      await opencode.close();
      await mcp.disconnect();
      server.stop(true);
      db.close();
    },
  };
}

if (import.meta.main) {
  const started = await startStudioServer();
  const baseUrl = `http://${started.host}:${started.port}`;
  const xz = started.xiaozhi.getSnapshot();
  process.stdout.write(
    `✻ ALHACKER Studio backend listening on ${baseUrl}\n` +
      `  Authenticated URL: ${baseUrl}/#token=${started.studioToken}\n` +
      `  Harness MCP: ${started.orchestrator.mcp.getStatus().connected ? "connected" : "offline (start daemon: alhacker daemon start --port 7410)"}\n` +
      `  Xiaozhi Bridge: ${xz.state}${xz.config.endpointHost ? ` (${xz.config.endpointHost})` : ""}\n`,
  );
  const shutdown = () => {
    void started.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
