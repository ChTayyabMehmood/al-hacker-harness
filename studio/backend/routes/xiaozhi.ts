import { Hono } from "hono";
import { z } from "zod";
import type { LocalOperatorAdapter } from "../adapters/local-operator.ts";
import type { XiaozhiBridgeManager } from "../integrations/xiaozhi/bridge.ts";
import type { StudioSecurity } from "../security.ts";

export function createXiaozhiRouter(deps: {
  bridge: XiaozhiBridgeManager;
  operator: LocalOperatorAdapter;
  security: StudioSecurity;
}): Hono {
  const { bridge, operator, security } = deps;
  const router = new Hono();

  router.get("/status", async (c) => {
    const [status, harnessProjects] = await Promise.all([
      bridge.getStatusWithDiagnostics(),
      operator.listHarnessProjects().catch(() => []),
    ]);
    return c.json({
      ...status,
      harnessProjects,
    });
  });

  router.post("/config", async (c) => {
    try {
      const body = z
        .object({
          endpointUrl: z.string().optional(),
          clearEndpoint: z.boolean().optional(),
          allowInsecureLocalWs: z.boolean().optional(),
          autoConnect: z.boolean().optional(),
          autoReconnect: z.boolean().optional(),
          clientId: z.string().min(1).max(64).optional(),
          maxReconnectAttempts: z.number().int().min(0).max(1000).optional(),
          reconnectBaseMs: z.number().int().min(50).max(60_000).optional(),
          reconnectMaxMs: z.number().int().min(100).max(600_000).optional(),
          keepaliveIntervalMs: z.number().int().min(0).max(300_000).optional(),
          connectNow: z.boolean().optional(),
        })
        .parse(await c.req.json());
      const status = await bridge.saveConfig(body);
      return c.json({ ok: true, status });
    } catch (err) {
      return c.json(
        {
          ok: false,
          error: security.redact(err instanceof Error ? err.message : String(err)),
        },
        400,
      );
    }
  });

  router.post("/connect", async (c) => {
    try {
      const status = await bridge.connect();
      return c.json({ ok: true, status });
    } catch (err) {
      return c.json(
        {
          ok: false,
          error: security.redact(err instanceof Error ? err.message : String(err)),
        },
        400,
      );
    }
  });

  router.post("/disconnect", async (c) => {
    const status = await bridge.disconnect();
    return c.json({ ok: true, status });
  });

  router.post("/reconnect", async (c) => {
    const status = await bridge.reconnect();
    return c.json({ ok: true, status });
  });

  router.post("/refresh", async (c) => {
    const status = await bridge.refresh();
    return c.json({ ok: true, status });
  });

  router.post("/projects/grant", async (c) => {
    try {
      const body = z
        .object({
          project: z.string().min(1).max(128),
          action: z.enum(["grant", "revoke"]).default("grant"),
        })
        .parse(await c.req.json());
      const status = await bridge.setProjectAccess(body.project, body.action);
      return c.json({ ok: true, status });
    } catch (err) {
      return c.json(
        {
          ok: false,
          error: security.redact(err instanceof Error ? err.message : String(err)),
        },
        400,
      );
    }
  });

  return router;
}
