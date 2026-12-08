import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { z } from "zod";
import { HARNESS_VERSION } from "../shared/version.ts";
import { HarnessError } from "../shared/errors.ts";
import { taskTools } from "./protocol.ts";
import type { ExecutionService } from "./execution.ts";

type Tool = keyof typeof taskTools;
type Invoke = (name: Tool, input: unknown, selected?: string) => Promise<Record<string, unknown>>;

export function publicError(error: unknown): string {
  return error instanceof HarnessError ? error.message : "Request failed or has invalid parameters";
}

export function createTaskMcp(invoke: Invoke): McpServer {
  const server = new McpServer({ name: "alhacker-harness", version: HARNESS_VERSION });
  let selected: string | undefined;
  function register(name: Tool, entry: { description: string; input: z.ZodObject }) {
    server.registerTool(
      name,
      { description: entry.description, inputSchema: entry.input },
      async (args) => {
        try {
          const value = await invoke(name, args, selected);
          if (name === "select_project" && typeof value.project === "string")
            selected = value.project;
          return {
            content: [{ type: "text", text: JSON.stringify(value) }],
            structuredContent: value,
          };
        } catch (error) {
          return { content: [{ type: "text", text: publicError(error) }], isError: true };
        }
      },
    );
  }
  for (const name of Object.keys(taskTools) as Tool[]) register(name, taskTools[name]);
  return server;
}

/** Loopback HTTP with a distinct identity bound to every initialized MCP session. */
export function serveTaskMcp(service: ExecutionService, port: number) {
  const sessions = new Map<
    string,
    { owner: string; transport: WebStandardStreamableHTTPServerTransport; touched: number }
  >();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    maxRequestBodySize: 64 * 1024,
    async fetch(request) {
      const url = new URL(request.url);
      const host = request.headers.get("host");
      const origin = request.headers.get("origin");
      if (host !== url.host || url.hostname !== "127.0.0.1" || (origin && origin !== url.origin)) {
        return new Response("Origin rejected", { status: 403 });
      }
      const auth = request.headers.get("authorization");
      const webhook = /^\/automation-hooks\/(auto_[a-f0-9-]+)$/.exec(url.pathname)?.[1];
      if (webhook) {
        if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
        const key = request.headers.get("idempotency-key")?.trim();
        if (!key || key.length > 120)
          return new Response("Idempotency-Key is required", { status: 400 });
        if (!auth?.startsWith("Bearer ")) return new Response("Unauthorized", { status: 401 });
        try {
          const result = service.triggerWebhook(webhook, auth.slice(7), key);
          return Response.json(result, { status: result.duplicate ? 200 : 202 });
        } catch (error) {
          const status = error instanceof HarnessError && error.code === "CONFLICT" ? 409 : 403;
          return Response.json({ error: publicError(error) }, { status });
        }
      }
      if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 });
      const owner = service.identify(auth?.startsWith("Bearer ") ? auth.slice(7) : null);
      if (!owner)
        return new Response("Unauthorized", {
          status: 401,
          headers: { "WWW-Authenticate": "Bearer" },
        });
      const session = request.headers.get("mcp-session-id");
      if (session) {
        const entry = sessions.get(session);
        if (!entry || entry.owner !== owner)
          return new Response("Session not found", { status: 404 });
        entry.touched = Date.now();
        return entry.transport.handleRequest(request);
      }
      if (request.method !== "POST")
        return new Response("Initialization required", { status: 400 });
      const body: unknown = await request
        .clone()
        .json()
        .catch(() => undefined);
      if (
        typeof body !== "object" ||
        !body ||
        !("method" in body) ||
        body.method !== "initialize"
      ) {
        return new Response("Initialization required", { status: 400 });
      }
      if (sessions.size >= 64) return new Response("Session limit reached", { status: 429 });
      let assigned: string | undefined;
      const transport = new WebStandardStreamableHTTPServerTransport({
        enableJsonResponse: true,
        sessionIdGenerator: randomUUID,
        onsessioninitialized: (id) => {
          assigned = id;
          sessions.set(id, { owner, transport, touched: Date.now() });
        },
        onsessionclosed: (id) => {
          sessions.delete(id);
        },
      });
      const mcp = createTaskMcp(async (name, input, selected) =>
        service.invoke(owner, name, input, selected),
      );
      await mcp.connect(transport);
      try {
        return await transport.handleRequest(request, { parsedBody: body });
      } finally {
        if (!assigned) await mcp.close();
      }
    },
  });
  const expiry = setInterval(() => {
    for (const [id, entry] of sessions) {
      if (Date.now() - entry.touched < 30 * 60_000) continue;
      sessions.delete(id);
      void entry.transport.close();
    }
  }, 60_000);
  return {
    port: server.port,
    async close() {
      clearInterval(expiry);
      await server.stop(true);
      await Promise.allSettled([...sessions.values()].map(({ transport }) => transport.close()));
      sessions.clear();
    },
  };
}
